// Bodegas, consultas por bodega y bodegas asignadas a los usuarios BODEGA.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type TestAgent from 'supertest/lib/agent.js';
import { cargarDemo, crearEntorno, expectOk, type Entorno } from './ayuda.js';

let e: Entorno;
let admin: TestAgent, bod: TestAgent, ver: TestAgent;
beforeAll(async () => {
  e = await crearEntorno();
  [admin, bod, ver] = await Promise.all([e.agente('admin'), e.agente('bodega1'), e.agente('ver1')]);
  await cargarDemo(admin); // en PRINCIPAL: P001 = 5, P002 = 0, P003 = 8.5, P004 = 23
});
afterAll(async () => { await e?.cerrar(); });

const mov = (ag: TestAgent, datos: Record<string, unknown>) => ag.post('/api/movimientos').send({ fecha: '2026-11-13', ...datos });
const ultimaAuditoria = async (accion: string) =>
  (await e.sql<{ objeto: string; detalle: string; usuario: string }>('SELECT objeto, detalle, usuario FROM auditoria WHERE accion = ? ORDER BY id_evento DESC LIMIT 1', [accion]))[0];
const stockEn = async (codigo: string, bodega?: string) =>
  (await ver.get('/api/stock' + (bodega ? '?bodega=' + bodega : ''))).body.productos.find((p: { codigo: string }) => p.codigo === codigo);
const bodegaDe = async (ag: TestAgent, codigo: string) =>
  (await ag.get('/api/bodegas')).body.bodegas.find((b: { codigo: string }) => b.codigo === codigo);

describe('Listar y crear bodegas', () => {
  it('todos ven la bodega PRINCIPAL, marcada como predeterminada, con su stock', async () => {
    const r = expectOk(await ver.get('/api/bodegas')).body;
    expect(r.predeterminada).toBe('PRINCIPAL');
    expect(r.bodegas).toHaveLength(1);
    expect(r.bodegas[0]).toMatchObject({ codigo: 'PRINCIPAL', activo: true, predeterminada: true, productosConStock: 3, unidades: 36.5, trasladosEnTransito: 0 });
    // CONSULTA no registra en ninguna bodega y no ve a quién está asignada
    expect(r.bodegas[0].puedeRegistrar).toBe(false);
    expect(r.bodegas[0].usuarios).toBeUndefined();
    expect((await bodegaDe(bod, 'PRINCIPAL')).puedeRegistrar).toBe(true);
    expect((await bodegaDe(admin, 'PRINCIPAL')).usuarios).toEqual(['bodega1']);
  });

  it('ADMIN crea una bodega con el código en mayúsculas y queda en la auditoría', async () => {
    const r = await admin.post('/api/bodegas').send({ codigo: ' norte ', nombre: 'Bodega norte', direccion: 'Calle 1 # 2-3' });
    expect(r.status).toBe(201);
    expect(r.body.mensaje).toBe('Listo: bodega creada.');
    expect(await ultimaAuditoria('Bodega creada')).toMatchObject({ objeto: 'NORTE', detalle: 'Bodega norte · Calle 1 # 2-3', usuario: 'admin' });
    expectOk(await admin.post('/api/bodegas').send({ codigo: 'SUR', nombre: 'Bodega sur' }), 201);
    expect((await ver.get('/api/bodegas')).body.bodegas.map((b: { codigo: string }) => b.codigo)).toEqual(['NORTE', 'PRINCIPAL', 'SUR']);
  });

  it.each([
    [{ codigo: '', nombre: 'Sin código' }, /código corto para la bodega/],
    [{ codigo: 'CON ESPACIO', nombre: 'Mala' }, /código corto para la bodega/],
    [{ codigo: 'Ñ1', nombre: 'Mala' }, /código corto para la bodega/],
    [{ codigo: 'A'.repeat(21), nombre: 'Muy larga' }, /código corto para la bodega/],
    [{ codigo: 'todas', nombre: 'Reservada' }, /ya usa «TODAS»/],
    [{ codigo: 'OK1', nombre: 'x' }, /nombre para la bodega de 2 a 100/],
    [{ codigo: 'OK1', nombre: 'Bodega', direccion: 'd'.repeat(201) }, /dirección es muy larga/]
  ])('rechaza datos inválidos: %o', async (datos, mensaje) => {
    const r = await admin.post('/api/bodegas').send(datos);
    expect(r.status).toBe(400);
    expect(r.body.mensaje).toMatch(mensaje);
  });

  it('el código es único en la empresa', async () => {
    const r = await admin.post('/api/bodegas').send({ codigo: 'Norte', nombre: 'Otra' });
    expect(r.status).toBe(409);
    expect(r.body.mensaje).toBe('Ya hay una bodega con ese código. Use otro.');
  });

  it('solo ADMIN crea, edita e inactiva bodegas', async () => {
    for (const ag of [bod, ver]) {
      expect((await ag.post('/api/bodegas').send({ codigo: 'X', nombre: 'Bodega X' })).status).toBe(403);
      expect((await ag.put('/api/bodegas/NORTE').send({ nombre: 'Otra' })).status).toBe(403);
      expect((await ag.patch('/api/bodegas/NORTE/estado').send({ activo: false })).status).toBe(403);
    }
  });

  it('ADMIN edita nombre y dirección; el cambio queda auditado y el código no cambia', async () => {
    expectOk(await admin.put('/api/bodegas/norte').send({ nombre: 'Bodega del norte', direccion: '' }));
    expect((await ultimaAuditoria('Bodega editada')).detalle).toBe('nombre: Bodega norte → Bodega del norte; dirección: Calle 1 # 2-3 → (vacía)');
    expect(await bodegaDe(ver, 'NORTE')).toMatchObject({ nombre: 'Bodega del norte', direccion: '' });
    expect((await admin.put('/api/bodegas/NADA').send({ nombre: 'Nada' })).status).toBe(404);
  });
});

describe('Movimientos y consultas por bodega', () => {
  it('ADMIN registra en cualquier bodega activa y el stock de cada bodega es independiente', async () => {
    expectOk(await mov(admin, { codigo: 'P001', tipo: 'INGRESO', cantidad: 7, bodega: 'NORTE' }), 201);
    expect(await stockEn('P001', 'NORTE')).toMatchObject({ cantidad: 7, total: 12, enTransito: 0, estado: 'Normal' });
    expect(await stockEn('P001', 'PRINCIPAL')).toMatchObject({ cantidad: 5, total: 12 });
    expect(await stockEn('P001')).toMatchObject({ cantidad: 5 }); // sin bodega: la predeterminada
    expect(await stockEn('P001', 'TODAS')).toMatchObject({ cantidad: 12, total: 12 });
    expect((await ver.get('/api/stock?bodega=TODAS')).body.bodega).toBe('TODAS');
  });

  it('una salida mayor al stock de la bodega se rechaza aunque otra bodega tenga', async () => {
    const r = await mov(admin, { codigo: 'P001', tipo: 'SALIDA', cantidad: 8, bodega: 'NORTE' });
    expect(r.body.mensaje).toBe('No alcanza el stock: hay 7 y quiere sacar 8. Escriba una cantidad menor o registre primero la entrada.');
  });

  it('el estado (stock bajo, sin stock) usa el total de la empresa', async () => {
    // P002 tiene mínimo 1 y 0 en todas partes; con 1 en NORTE queda en stock bajo en todas las vistas
    expectOk(await mov(admin, { codigo: 'P002', tipo: 'INGRESO', cantidad: 1, bodega: 'NORTE' }), 201);
    expect(await stockEn('P002', 'PRINCIPAL')).toMatchObject({ cantidad: 0, total: 1, estado: 'Stock Bajo' });
    const resumen = (await ver.get('/api/resumen?bodega=NORTE')).body;
    expect(resumen).toMatchObject({ bodega: 'NORTE', unidadesTotales: 8, totalMovimientos: 2, trasladosEnTransito: 0 });
    expect((await ver.get('/api/resumen')).body.unidadesTotales).toBe(36.5);
    expect((await ver.get('/api/resumen?bodega=TODAS')).body.unidadesTotales).toBe(44.5);
  });

  it('una bodega inexistente da 404 en las consultas, y TODAS no sirve para registrar', async () => {
    expect((await ver.get('/api/stock?bodega=NADA')).status).toBe(404);
    expect((await ver.get('/api/productos/P001?bodega=NADA')).status).toBe(404);
    expect((await mov(admin, { codigo: 'P001', tipo: 'INGRESO', cantidad: 1, bodega: 'NADA' })).status).toBe(404);
    expect((await mov(admin, { codigo: 'P001', tipo: 'INGRESO', cantidad: 1, bodega: 'TODAS' })).body.mensaje).toBe('Elija una sola bodega, no «Todas».');
  });

  it('el historial de movimientos filtra por bodega e indica la bodega de cada uno', async () => {
    const q = '/api/movimientos?desde=2026-01-01&hasta=2026-12-31';
    const norte = (await ver.get(q + '&bodega=NORTE')).body.movimientos;
    expect(norte).toHaveLength(2);
    expect(norte.every((m: { bodega: string }) => m.bodega === 'NORTE')).toBe(true);
    expect((await ver.get(q)).body.movimientos.every((m: { bodega: string }) => m.bodega === 'PRINCIPAL')).toBe(true);
    expect((await ver.get(q + '&bodega=TODAS')).body.movimientos).toHaveLength(11);
  });

  it('la ficha muestra el stock por bodega y el historial de la bodega pedida', async () => {
    const f = (await ver.get('/api/productos/P001?bodega=NORTE')).body;
    expect(f).toMatchObject({ bodega: 'NORTE', stock: 7, stockTotal: 12, enTransito: 0, totales: { ingresos: 7, salidas: 0, movimientos: 1 } });
    expect(f.porBodega).toEqual([
      { codigo: 'NORTE', nombre: 'Bodega del norte', activo: true, stock: 7 },
      { codigo: 'PRINCIPAL', nombre: 'Bodega principal', activo: true, stock: 5 },
      { codigo: 'SUR', nombre: 'Bodega sur', activo: true, stock: 0 }
    ]);
    expect(f.movimientos[0]).toMatchObject({ bodega: 'NORTE', traslado: '' });
    expect((await ver.get('/api/productos/P001?bodega=TODAS')).body).toMatchObject({ stock: 12, totales: { ingresos: 17, salidas: 5 } });
  });

  it('la búsqueda y el análisis también aceptan la bodega', async () => {
    expect((await ver.get('/api/productos?texto=tornillo&bodega=NORTE')).body.productos[0].cantidad).toBe(7);
    const a = (await ver.get('/api/analisis?desde=2026-01-01&hasta=2026-12-31&bodega=NORTE')).body;
    expect(a).toMatchObject({ bodega: 'NORTE', productosConMovimiento: 2 });
  });

  it('el conteo físico ajusta solo la bodega indicada', async () => {
    const r = expectOk(await admin.post('/api/ajustes/conteo').send({ codigo: 'P001', stockContado: 6, motivo: 'Conteo físico', bodega: 'NORTE' }));
    expect(r.body.mensaje).toBe('Ajuste registrado: el stock pasó de 7 a 6.');
    expect((await ultimaAuditoria('Ajuste de inventario')).detalle).toContain('Bodega NORTE');
    expect((await stockEn('P001', 'PRINCIPAL')).cantidad).toBe(5);
    expect((await admin.post('/api/ajustes/conteo').send({ codigo: 'P001', stockContado: 6, motivo: 'Conteo físico', bodega: 'NORTE' })).body.sinCambio).toBe(true);
  });

  it('el CSV se exporta por bodega', async () => {
    const r = await admin.get('/api/stock/exportacion?bodega=NORTE').buffer(true);
    expect(r.headers['content-disposition']).toMatch(/Inventario_NORTE_/);
    expect(r.text).toContain('"P001","Tornillo 1/4""","Unidades","Repuestos",2,6,"Normal",9,"SI","NORTE",11,0');
  });
});

describe('Bodegas asignadas a los usuarios BODEGA', () => {
  it('un usuario BODEGA nuevo queda asignado a la bodega predeterminada', async () => {
    const u = (await admin.get('/api/usuarios')).body.usuarios;
    expect(u.find((x: { usuario: string }) => x.usuario === 'bodega1').bodegas).toEqual(['PRINCIPAL']);
    expect(u.find((x: { usuario: string }) => x.usuario === 'admin').bodegas).toEqual([]);
    expect((await bod.get('/api/sesion')).body.bodegas).toEqual([{ codigo: 'PRINCIPAL', nombre: 'Bodega principal' }]);
    expect((await ver.get('/api/sesion')).body.bodegas).toEqual([]);
    expect((await admin.get('/api/sesion')).body.bodegas.map((b: { codigo: string }) => b.codigo)).toEqual(['NORTE', 'PRINCIPAL', 'SUR']);
  });

  it('no puede registrar en una bodega que no tiene asignada, pero sí consultarla', async () => {
    const r = await mov(bod, { codigo: 'P001', tipo: 'INGRESO', cantidad: 1, bodega: 'NORTE' });
    expect(r.status).toBe(400);
    expect(r.body.mensaje).toBe('No tiene asignada la bodega NORTE para registrar movimientos. Pida a un administrador que se la asigne en Usuarios.');
    expect((await bod.get('/api/stock?bodega=NORTE')).status).toBe(200);
  });

  it('ADMIN le asigna bodegas; el cambio se audita y se aplica de inmediato', async () => {
    expectOk(await admin.put('/api/usuarios/bodega1').send({ nombre: 'Bodeguero', rol: 'BODEGA', activo: true, bodegas: ['norte', 'PRINCIPAL', 'NORTE'] }));
    expect((await ultimaAuditoria('Usuario modificado')).detalle).toBe('bodegas: PRINCIPAL → NORTE, PRINCIPAL');
    expectOk(await mov(bod, { codigo: 'P001', tipo: 'INGRESO', cantidad: 1, bodega: 'NORTE' }), 201);
    expect((await bodegaDe(admin, 'NORTE')).usuarios).toEqual(['bodega1']);
    // Sin «bodegas» en la solicitud, se conservan las asignadas
    expectOk(await admin.put('/api/usuarios/bodega1').send({ nombre: 'Bodeguero', rol: 'BODEGA', activo: true }));
    expect((await bod.get('/api/sesion')).body.bodegas).toHaveLength(2);
  });

  it('valida las bodegas asignadas', async () => {
    const put = (bodegas: string[]) => admin.put('/api/usuarios/bodega1').send({ nombre: 'Bodeguero', rol: 'BODEGA', activo: true, bodegas });
    expect((await put([])).body.mensaje).toBe('Un usuario de bodega necesita al menos una bodega. Márquela en «Bodegas donde registra».');
    expect((await put(['NADA'])).status).toBe(404);
  });

  it('al crear un usuario BODEGA se pueden indicar sus bodegas', async () => {
    expectOk(await admin.post('/api/usuarios').send({ usuario: 'bodega.sur', nombre: 'Bodega Sur', rol: 'BODEGA', clave: 'ClaveSur#2026', bodegas: ['SUR'] }), 201);
    expect((await ultimaAuditoria('Usuario creado')).detalle).toBe('Rol: BODEGA · bodegas: (ninguna) → SUR');
    expect((await admin.get('/api/usuarios')).body.usuarios.find((x: { usuario: string }) => x.usuario === 'bodega.sur').bodegas).toEqual(['SUR']);
    // Si deja de ser BODEGA, ya no guarda asignaciones (ADMIN y CONSULTA ven todas)
    expectOk(await admin.put('/api/usuarios/bodega.sur').send({ nombre: 'Bodega Sur', rol: 'CONSULTA', activo: true }));
    expect((await ultimaAuditoria('Usuario modificado')).detalle).toBe('rol BODEGA → CONSULTA; bodegas: SUR → (todas)');
    expect(await e.sql("SELECT * FROM usuarios_bodegas ub JOIN usuarios u ON u.id_usuario = ub.id_usuario WHERE u.usuario = 'bodega.sur'")).toEqual([]);
  });
});

describe('Desactivar y reactivar bodegas', () => {
  it('la bodega predeterminada no se puede inactivar', async () => {
    const r = await admin.patch('/api/bodegas/PRINCIPAL/estado').send({ activo: false });
    expect(r.body.mensaje).toBe('La bodega principal no se puede desactivar: es la que se usa si no se elige otra.');
  });

  it('una bodega con stock no se puede inactivar', async () => {
    const r = await admin.patch('/api/bodegas/NORTE/estado').send({ activo: false });
    expect(r.status).toBe(400);
    expect(r.body.mensaje).toBe('La bodega todavía tiene 2 productos con stock. Páselos a otra bodega o ajústelos antes de desactivarla.');
  });

  it('una bodega vacía se inactiva: no recibe movimientos, sale de la sesión y se puede reactivar', async () => {
    expectOk(await admin.patch('/api/bodegas/SUR/estado').send({ activo: false }));
    expect(await ultimaAuditoria('Bodega inactivada')).toMatchObject({ objeto: 'SUR', detalle: 'Bodega sur' });
    expect((await mov(admin, { codigo: 'P001', tipo: 'INGRESO', cantidad: 1, bodega: 'SUR' })).body.mensaje).toBe('La bodega SUR está inactiva. Elija otra o pida a un administrador que la reactive.');
    expect((await admin.get('/api/sesion')).body.bodegas.map((b: { codigo: string }) => b.codigo)).toEqual(['NORTE', 'PRINCIPAL']);
    // Se sigue pudiendo consultar su historial
    expect((await ver.get('/api/stock?bodega=SUR')).status).toBe(200);
    // Una asignación nueva a una bodega inactiva se rechaza
    const r = await admin.put('/api/usuarios/bodega1').send({ nombre: 'Bodeguero', rol: 'BODEGA', activo: true, bodegas: ['SUR'] });
    expect(r.body.mensaje).toBe('La bodega SUR está inactiva. Elija otra, o actívela de nuevo en Bodegas.');
    expectOk(await admin.patch('/api/bodegas/SUR/estado').send({ activo: true }));
    expect((await ultimaAuditoria('Bodega reactivada')).objeto).toBe('SUR');
    expect((await admin.patch('/api/bodegas/NADA/estado').send({ activo: true })).status).toBe(404);
  });
});

describe('Validación de integridad', () => {
  it('no reporta problemas con bodegas en uso normal', async () => {
    const r = expectOk(await admin.get('/api/sistema/integridad')).body;
    expect(r.errores).toEqual([]);
  });

  it('avisa si un usuario BODEGA no tiene bodegas activas y detecta una bodega inactiva con stock', async () => {
    await e.sql("UPDATE bodegas SET activo = FALSE WHERE codigo = 'NORTE'");
    const r = (await admin.get('/api/sistema/integridad')).body;
    expect(r.errores).toContain('La bodega NORTE está inactiva pero tiene stock. Reactívela y pase la mercancía a otra bodega.');
    await e.sql("DELETE ub FROM usuarios_bodegas ub JOIN bodegas b ON b.id_bodega = ub.id_bodega WHERE b.codigo = 'PRINCIPAL'");
    expect((await admin.get('/api/sistema/integridad')).body.avisos)
      .toContain('Hay 1 usuario de bodega sin ninguna bodega activa. Así no puede trabajar: asígnele una en Usuarios.');
    await e.sql("UPDATE bodegas SET activo = TRUE WHERE codigo = 'NORTE'");
  });
});
