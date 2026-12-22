// Traslados entre bodegas (enviar, recibir, anular), permisos, concurrencia e integridad.
import path from 'node:path';
import mysql from 'mysql2/promise';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type TestAgent from 'supertest/lib/agent.js';
import { restaurarRespaldo } from '../src/respaldo.js';
import { cargarDemo, crearEntorno, entorno, expectOk, migrar, type Entorno } from './ayuda.js';

let e: Entorno;
let admin: TestAgent, bod: TestAgent, ver: TestAgent;
const FECHA = '2026-11-20';
beforeAll(async () => {
  e = await crearEntorno();
  [admin, bod, ver] = await Promise.all([e.agente('admin'), e.agente('bodega1'), e.agente('ver1')]);
  await cargarDemo(admin); // en PRINCIPAL: P001 = 5, P002 = 0, P003 = 8.5, P004 = 23
  expectOk(await admin.post('/api/bodegas').send({ codigo: 'NORTE', nombre: 'Bodega norte' }), 201);
  expectOk(await admin.post('/api/bodegas').send({ codigo: 'SUR', nombre: 'Bodega sur' }), 201);
  // bodega1 trabaja solo en PRINCIPAL (asignación por defecto)
});
afterAll(async () => { await e?.cerrar(); });

const enviar = (ag: TestAgent, datos: Record<string, unknown>) =>
  ag.post('/api/traslados').send({ origen: 'PRINCIPAL', destino: 'NORTE', fecha: FECHA, ...datos });
const stock = async (codigo: string, bodega: string) =>
  (await ver.get('/api/stock?bodega=' + bodega)).body.productos.find((p: { codigo: string }) => p.codigo === codigo) as
    { cantidad: number; total: number; enTransito: number };
const detalle = async (id: number | string, ag: TestAgent = ver) => (await ag.get('/api/traslados/' + id)).body.traslado;
const ultimaAuditoria = async (accion: string) =>
  (await e.sql<{ objeto: string; detalle: string }>('SELECT objeto, detalle FROM auditoria WHERE accion = ? ORDER BY id_evento DESC LIMIT 1', [accion]))[0];

describe('Enviar un traslado', () => {
  let id: number;

  it('la mercancía sale del origen y queda en tránsito (no está en ninguna bodega)', async () => {
    const r = await enviar(bod, { lineas: [{ codigo: 'p004', cantidad: 3 }, { codigo: 'P001', cantidad: '2' }], observaciones: 'Reposición semanal' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ ok: true, numero: 'T-000001', mensaje: 'Traslado T-000001 enviado. Queda en camino hasta que NORTE lo reciba.' });
    id = r.body.id;
    expect(await stock('P001', 'PRINCIPAL')).toMatchObject({ cantidad: 3, total: 3, enTransito: 0 });
    expect(await stock('P001', 'NORTE')).toMatchObject({ cantidad: 0, enTransito: 2 });
    expect(await stock('P004', 'TODAS')).toMatchObject({ cantidad: 20, total: 20, enTransito: 3 });
    expect((await ver.get('/api/resumen?bodega=NORTE')).body.trasladosEnTransito).toBe(1);
    expect((await ver.get('/api/productos/P001')).body.enTransito).toBe(2);
  });

  it('queda registrado con sus productos, sus movimientos y en la auditoría', async () => {
    const t = await detalle(id);
    expect(t).toMatchObject({
      numero: 'T-000001', estado: 'EN_TRANSITO', fechaIso: FECHA, origen: { codigo: 'PRINCIPAL' }, destino: { codigo: 'NORTE' },
      productos: 2, unidades: 5, enviadoPor: 'bodega1', observaciones: 'Reposición semanal', puedeRecibir: false, puedeAnular: false
    });
    expect(t.lineas).toEqual([
      { codigo: 'P001', nombre: 'Tornillo 1/4"', unidad: 'Unidades', cantidad: 2 },
      { codigo: 'P004', nombre: 'Disco de corte', unidad: 'Unidades', cantidad: 3 }
    ]);
    expect((await detalle(id, admin))).toMatchObject({ puedeRecibir: true, puedeAnular: true });
    expect((await detalle('T-000001')).id).toBe(id);
    const movs = await e.sql<{ tipo: string; stock_resultante: number; observaciones: string }>(
      'SELECT tipo, stock_resultante, observaciones FROM movimientos WHERE id_traslado = ? ORDER BY id_movimiento', [id]);
    expect(movs).toEqual([
      { tipo: 'TRASLADO_SALIDA', stock_resultante: 3, observaciones: 'Traslado T-000001 hacia NORTE' },
      { tipo: 'TRASLADO_SALIDA', stock_resultante: 20, observaciones: 'Traslado T-000001 hacia NORTE' }
    ]);
    expect(await ultimaAuditoria('Traslado enviado')).toEqual({ objeto: 'T-000001', detalle: 'PRINCIPAL → NORTE · P001 × 2, P004 × 3 · Reposición semanal' });
    const hist = (await ver.get('/api/movimientos?desde=2026-11-01&hasta=2026-11-30&tipo=TRASLADO_SALIDA')).body.movimientos;
    expect(hist[0]).toMatchObject({ bodega: 'PRINCIPAL', traslado: 'T-000001' });
  });

  it.each([
    [{ destino: 'PRINCIPAL', lineas: [{ codigo: 'P001', cantidad: 1 }] }, 400, 'La mercancía debe ir a otra bodega: elija una bodega de destino distinta.'],
    [{ destino: '', lineas: [{ codigo: 'P001', cantidad: 1 }] }, 400, 'Elija de qué bodega sale la mercancía y a cuál llega.'],
    [{ lineas: [] }, 400, 'Agregue al menos un producto al traslado.'],
    [{ lineas: [{ codigo: '', cantidad: 1 }] }, 400, 'A un producto le falta el código. Escríbalo o quite esa línea.'],
    [{ lineas: [{ codigo: 'P001', cantidad: 1 }, { codigo: 'p001', cantidad: 1 }] }, 400, 'El producto P001 está dos veces en el traslado. Déjelo una sola vez con la cantidad total.'],
    [{ lineas: [{ codigo: 'P001', cantidad: 0 }] }, 400, 'Escriba una cantidad mayor que 0 para P001.'],
    [{ lineas: [{ codigo: 'P001', cantidad: 'abc' }] }, 400, 'Escriba una cantidad mayor que 0 para P001.'],
    [{ lineas: [{ codigo: 'P001', cantidad: 2e9 }] }, 400, 'La cantidad de P001 es demasiado grande. Revise que esté bien escrita.'],
    [{ lineas: [{ codigo: 'P001', cantidad: 4 }] }, 400, 'No alcanza el stock de P001 en PRINCIPAL: hay 3 y quiere enviar 4. Escriba una cantidad menor.'],
    [{ lineas: [{ codigo: 'P002', cantidad: 1 }] }, 400, 'No alcanza el stock de P002 en PRINCIPAL: hay 0 y quiere enviar 1. Escriba una cantidad menor.'],
    [{ lineas: [{ codigo: 'NADA', cantidad: 1 }] }, 404, 'No hay ningún producto con el código NADA. Revise el código o créelo primero.'],
    [{ destino: 'NADA', lineas: [{ codigo: 'P001', cantidad: 1 }] }, 404, 'Esa bodega no existe. Elija una de la lista.'],
    [{ fecha: '2026-02-31', lineas: [{ codigo: 'P001', cantidad: 1 }] }, 400, 'La fecha del traslado no existe. Elíjala en el calendario.'],
    [{ fecha: '2099-01-01', lineas: [{ codigo: 'P001', cantidad: 1 }] }, 400, 'La fecha del traslado no puede ser de un día que no ha llegado. Use la de hoy o una anterior.']
  ])('rechaza %o', async (datos, estado, mensaje) => {
    const r = await enviar(admin, datos);
    expect(r.status).toBe(estado);
    expect(r.body.mensaje).toBe(mensaje);
  });

  it('si una línea falla no se registra nada (todo o nada)', async () => {
    const antes = await e.sql<{ n: number }>('SELECT COUNT(*) AS n FROM movimientos');
    await enviar(admin, { lineas: [{ codigo: 'P003', cantidad: 1 }, { codigo: 'P001', cantidad: 99 }] });
    expect(await e.sql('SELECT COUNT(*) AS n FROM movimientos')).toEqual(antes);
    expect((await stock('P003', 'PRINCIPAL')).cantidad).toBe(8.5);
  });

  it('acepta hasta 100 productos distintos', async () => {
    const lineas = Array.from({ length: 101 }, (_, i) => ({ codigo: 'X' + i, cantidad: 1 }));
    expect((await enviar(admin, { lineas })).status).toBe(400);
  });

  it('BODEGA solo envía desde sus bodegas; CONSULTA no envía', async () => {
    expectOk(await admin.post('/api/movimientos').send({ codigo: 'P003', fecha: FECHA, tipo: 'INGRESO', cantidad: 4, bodega: 'SUR' }), 201);
    const r = await enviar(bod, { origen: 'SUR', destino: 'PRINCIPAL', lineas: [{ codigo: 'P003', cantidad: 1 }] });
    expect(r.body.mensaje).toBe('No tiene asignada la bodega SUR para enviar traslados. Pida a un administrador que se la asigne en Usuarios.');
    expect((await enviar(ver, { lineas: [{ codigo: 'P001', cantidad: 1 }] })).status).toBe(403);
  });

  it('no envía a una bodega inactiva ni un producto inactivo', async () => {
    expectOk(await admin.post('/api/bodegas').send({ codigo: 'CERRADA', nombre: 'Bodega cerrada' }), 201);
    expectOk(await admin.patch('/api/bodegas/CERRADA/estado').send({ activo: false }));
    expect((await enviar(admin, { destino: 'CERRADA', lineas: [{ codigo: 'P001', cantidad: 1 }] })).body.mensaje).toBe('La bodega CERRADA está inactiva. Elija otra, o actívela de nuevo en Bodegas.');
    expectOk(await admin.post('/api/productos').send({ codigo: 'VIEJO', nombre: 'Producto viejo' }), 201);
    expectOk(await admin.post('/api/movimientos').send({ codigo: 'VIEJO', fecha: FECHA, tipo: 'INGRESO', cantidad: 3 }), 201);
    expectOk(await admin.patch('/api/productos/VIEJO/estado').send({ activo: false }));
    expect((await enviar(admin, { lineas: [{ codigo: 'VIEJO', cantidad: 1 }] })).body.mensaje).toBe('El producto VIEJO está inactivo, así que no se puede usar. Actívelo de nuevo primero.');
  });

  it('una bodega con traslados en tránsito no se puede inactivar', async () => {
    const r = await admin.patch('/api/bodegas/NORTE/estado').send({ activo: false });
    expect(r.body.mensaje).toBe('La bodega tiene traslados en camino. Primero hay que recibirlos o anularlos.');
  });
});

describe('Recibir un traslado', () => {
  it('BODEGA solo recibe en sus bodegas y CONSULTA no recibe', async () => {
    expect((await bod.post('/api/traslados/1/recepcion')).body.mensaje).toBe('No tiene asignada la bodega NORTE para recibir traslados. Pida a un administrador que se la asigne en Usuarios.');
    expect((await ver.post('/api/traslados/1/recepcion')).status).toBe(403);
  });

  it('al recibir, toda la mercancía entra al destino y el traslado queda RECIBIDO', async () => {
    const r = expectOk(await admin.post('/api/traslados/T-000001/recepcion'));
    expect(r.body.mensaje).toBe('Traslado T-000001 recibido. La mercancía ya está en el destino.');
    expect(await stock('P001', 'NORTE')).toMatchObject({ cantidad: 2, enTransito: 0 });
    expect(await stock('P004', 'NORTE')).toMatchObject({ cantidad: 3, total: 23 });
    const t = await detalle(1, admin);
    expect(t).toMatchObject({ estado: 'RECIBIDO', recibidoPor: 'admin', puedeRecibir: false, puedeAnular: false });
    expect(t.recibido).not.toBe('');
    expect(await ultimaAuditoria('Traslado recibido')).toEqual({ objeto: 'T-000001', detalle: 'PRINCIPAL → NORTE · P001 × 2, P004 × 3' });
    const entradas = await e.sql<{ stock_resultante: number; fecha: string }>(
      "SELECT stock_resultante, fecha FROM movimientos WHERE id_traslado = 1 AND tipo = 'TRASLADO_ENTRADA' ORDER BY id_movimiento");
    expect(entradas.map((x) => x.stock_resultante)).toEqual([2, 3]);
    expect(entradas[0].fecha).toBe(e.deps.reloj.hoy());
  });

  it('no se puede recibir dos veces, ni anular lo ya recibido', async () => {
    const r = await admin.post('/api/traslados/1/recepcion');
    expect(r.status).toBe(409);
    expect(r.body.mensaje).toBe('El traslado T-000001 ya se recibió. No hay que hacer nada más.');
    expect((await admin.post('/api/traslados/1/anulacion').send({ motivo: 'Ya no se necesita' })).status).toBe(409);
  });

  it('un traslado inexistente da 404', async () => {
    for (const id of ['999', 'abc', '0', 'T-', '-1']) {
      expect((await admin.post('/api/traslados/' + id + '/recepcion')).status, id).toBe(404);
      expect((await ver.get('/api/traslados/' + id)).status, id).toBe(404);
    }
  });

  it('BODEGA recibe en su bodega asignada', async () => {
    const t = expectOk(await enviar(admin, { origen: 'NORTE', destino: 'PRINCIPAL', lineas: [{ codigo: 'P004', cantidad: 1 }] }), 201).body;
    expect((await detalle(t.id, bod)).puedeRecibir).toBe(true);
    expectOk(await bod.post('/api/traslados/' + t.id + '/recepcion'));
    expect((await detalle(t.id)).recibidoPor).toBe('bodega1');
  });
});

describe('Anular un traslado', () => {
  let id: number;
  beforeAll(async () => {
    id = expectOk(await enviar(bod, { lineas: [{ codigo: 'P003', cantidad: 2.5 }] }), 201).body.id;
  });

  it('solo ADMIN anula, y siempre con motivo', async () => {
    expect((await bod.post(`/api/traslados/${id}/anulacion`).send({ motivo: 'Me equivoqué' })).status).toBe(403);
    expect((await admin.post(`/api/traslados/${id}/anulacion`).send({ motivo: ' no ' })).body.mensaje)
      .toBe('Explique por qué anula el traslado (al menos 5 letras).');
    expect((await admin.post(`/api/traslados/${id}/anulacion`).send({ motivo: 'x'.repeat(251) })).status).toBe(400);
  });

  it('al anular, la mercancía vuelve al origen y el traslado queda ANULADO', async () => {
    expect((await stock('P003', 'PRINCIPAL')).cantidad).toBe(6);
    const r = expectOk(await admin.post(`/api/traslados/${id}/anulacion`).send({ motivo: 'Se envió a la bodega equivocada' }));
    expect(r.body.mensaje).toMatch(/anulado\. La mercancía volvió a la bodega de origen\./);
    expect(await stock('P003', 'PRINCIPAL')).toMatchObject({ cantidad: 8.5, enTransito: 0 });
    expect((await stock('P003', 'NORTE')).cantidad).toBe(0);
    expect(await detalle(id)).toMatchObject({ estado: 'ANULADO', anuladoPor: 'admin', motivoAnulacion: 'Se envió a la bodega equivocada' });
    expect((await ultimaAuditoria('Traslado anulado')).detalle).toBe('PRINCIPAL → NORTE · Motivo: Se envió a la bodega equivocada · Devuelto a PRINCIPAL: P003 × 2.5');
    expect((await admin.post(`/api/traslados/${id}/recepcion`)).body.mensaje).toMatch(/está anulado/);
  });
});

describe('Listar traslados', () => {
  it('lista los más recientes primero y filtra por estado, bodega y fecha', async () => {
    const todos = (await ver.get('/api/traslados')).body.traslados;
    expect(todos.map((t: { numero: string }) => t.numero)).toEqual(['T-000003', 'T-000002', 'T-000001']);
    expect((await ver.get('/api/traslados?estado=anulado')).body.traslados).toHaveLength(1);
    expect((await ver.get('/api/traslados?estado=RECIBIDO&bodega=norte')).body.traslados).toHaveLength(2);
    expect((await ver.get('/api/traslados?bodega=SUR')).body.traslados).toHaveLength(0);
    expect((await ver.get('/api/traslados?bodega=TODAS&desde=2026-11-20&hasta=2026-11-20')).body.traslados).toHaveLength(3);
    expect((await ver.get('/api/traslados?desde=2026-11-21')).body.traslados).toHaveLength(0);
  });

  it('rechaza filtros inválidos', async () => {
    expect((await ver.get('/api/traslados?estado=PERDIDO')).body.mensaje).toBe('Ese estado de traslado no existe. Elija uno de la lista.');
    expect((await ver.get('/api/traslados?bodega=NADA')).status).toBe(404);
    expect((await ver.get('/api/traslados?desde=2026-13-01')).status).toBe(400);
    expect((await ver.get('/api/traslados?desde=2026-11-21&hasta=2026-11-20')).status).toBe(400);
  });
});

describe('Concurrencia', () => {
  it('10 traslados simultáneos de 10 sobre un stock de 50: pasan exactamente 5', async () => {
    expectOk(await admin.post('/api/productos').send({ codigo: 'CONC-T', nombre: 'Producto concurrente' }), 201);
    expectOk(await admin.post('/api/movimientos').send({ codigo: 'CONC-T', fecha: FECHA, tipo: 'INGRESO', cantidad: 50 }), 201);
    const rs = await Promise.all(Array.from({ length: 10 }, (_, i) =>
      enviar(admin, { destino: i % 2 ? 'NORTE' : 'SUR', lineas: [{ codigo: 'CONC-T', cantidad: 10 }] })));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(5);
    expect(rs.filter((r) => /No alcanza el stock/.test(r.body.mensaje))).toHaveLength(5);
    expect(await stock('CONC-T', 'PRINCIPAL')).toMatchObject({ cantidad: 0, enTransito: 0 });
    expect((await stock('CONC-T', 'TODAS')).enTransito).toBe(50);
  });

  it('dos recepciones simultáneas del mismo traslado: solo una entra', async () => {
    const t = expectOk(await enviar(admin, { lineas: [{ codigo: 'P004', cantidad: 2 }] }), 201).body;
    const antes = (await stock('P004', 'NORTE')).cantidad;
    const rs = await Promise.all([admin.post(`/api/traslados/${t.id}/recepcion`), admin.post(`/api/traslados/${t.id}/recepcion`)]);
    expect(rs.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await stock('P004', 'NORTE')).cantidad).toBe(antes + 2);
  });

  it('recibir y anular a la vez: solo gana uno', async () => {
    const t = expectOk(await enviar(admin, { lineas: [{ codigo: 'P004', cantidad: 1 }] }), 201).body;
    const rs = await Promise.all([
      admin.post(`/api/traslados/${t.id}/recepcion`),
      admin.post(`/api/traslados/${t.id}/anulacion`).send({ motivo: 'Prueba de concurrencia' })
    ]);
    expect(rs.map((r) => r.status).sort()).toEqual([200, 409]);
    const entradas = await e.sql<{ n: number }>("SELECT COUNT(*) AS n FROM movimientos WHERE id_traslado = ? AND tipo = 'TRASLADO_ENTRADA'", [t.id]);
    expect(Number(entradas[0].n)).toBe(1);
  });
});

describe('Integridad y respaldo', () => {
  it('la validación de integridad no encuentra problemas', async () => {
    expect((await admin.get('/api/sistema/integridad')).body.errores).toEqual([]);
  });

  it('el respaldo incluye traslados y asignaciones, y se restaura igual', async () => {
    expectOk(await admin.put('/api/usuarios/bodega1').send({ nombre: 'Bodeguero', rol: 'BODEGA', activo: true, bodegas: ['PRINCIPAL', 'SUR'] }));
    const { archivo } = expectOk(await (await e.agente('plataforma')).post('/api/respaldos'), 201).body;
    await restaurarRespaldo(path.join(e.cfg.rutaRespaldos, archivo), entorno.bdRestauracion);
    const c = await migrar.conectar(entorno, entorno.bdRestauracion);
    try {
      for (const t of ['traslados', 'usuarios_bodegas', 'bodegas', 'movimientos']) {
        const [[a]] = await e.deps.pool.query<mysql.RowDataPacket[]>('SELECT COUNT(*) AS n FROM `' + t + '`');
        const [[b]] = await c.query<mysql.RowDataPacket[]>('SELECT COUNT(*) AS n FROM `' + t + '`');
        expect(Number(b.n), t).toBe(Number(a.n));
      }
      const [estados] = await c.query<mysql.RowDataPacket[]>('SELECT estado, COUNT(*) AS n FROM traslados GROUP BY estado ORDER BY estado');
      expect(estados.map((x) => x.estado)).toEqual(['EN_TRANSITO', 'RECIBIDO', 'ANULADO']);
      const [transito] = await c.query<mysql.RowDataPacket[]>('SELECT SUM(cantidad) AS n FROM v_stock_transito');
      expect(Number(transito[0].n)).toBe(50);
    } finally {
      await c.end();
    }
  });

  it('detecta un traslado en tránsito con entradas o uno recibido que no cuadra', async () => {
    const [t] = await e.sql<{ id_traslado: number; id_bodega_destino: number }>(
      "SELECT id_traslado, id_bodega_destino FROM traslados WHERE estado = 'EN_TRANSITO' ORDER BY id_traslado LIMIT 1");
    const [p] = await e.sql<{ id_producto: number }>("SELECT id_producto FROM productos WHERE codigo = 'CONC-T'");
    const [u] = await e.sql<{ id_usuario: number }>("SELECT id_usuario FROM usuarios WHERE usuario = 'admin'");
    await e.sql("INSERT INTO movimientos (id_empresa, id_bodega, id_producto, fecha, tipo, cantidad, stock_resultante, id_traslado, id_usuario) VALUES (1, ?, ?, ?, 'TRASLADO_ENTRADA', 1, 1, ?, ?)",
      [t.id_bodega_destino, p.id_producto, FECHA, t.id_traslado, u.id_usuario]);
    const errores = (await admin.get('/api/sistema/integridad')).body.errores as string[];
    expect(errores.some((x) => /sigue en camino pero ya tiene entradas/.test(x))).toBe(true);
    await e.sql("UPDATE traslados SET estado = 'RECIBIDO', recibido_en = NOW(), id_usuario_recibe = ? WHERE id_traslado = ?", [u.id_usuario, t.id_traslado]);
    const errores2 = (await admin.get('/api/sistema/integridad')).body.errores as string[];
    expect(errores2.some((x) => /no cuadra lo que salió con lo que entró/.test(x))).toBe(true);
  });
});
