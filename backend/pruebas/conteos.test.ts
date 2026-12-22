// Conteo físico con escáner (abrir, contar, aplicar, anular), conteo a ciegas, permisos,
// lecturas simultáneas, integridad y respaldo.
import path from 'node:path';
import mysql from 'mysql2/promise';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type TestAgent from 'supertest/lib/agent.js';
import { restaurarRespaldo } from '../src/respaldo.js';
import { cargarDemo, crearEntorno, entorno, expectOk, migrar, type Entorno } from './ayuda.js';

let e: Entorno;
let admin: TestAgent, bod: TestAgent, ver: TestAgent;
beforeAll(async () => {
  e = await crearEntorno();
  [admin, bod, ver] = await Promise.all([e.agente('admin'), e.agente('bodega1'), e.agente('ver1')]);
  await cargarDemo(admin); // en PRINCIPAL: P001 = 5, P002 = 0, P003 = 8.5, P004 = 23
  expectOk(await admin.post('/api/bodegas').send({ codigo: 'NORTE', nombre: 'Bodega norte' }), 201);
  expectOk(await admin.put('/api/productos/P001').send({ nombre: 'Tornillo 1/4"', unidad: 'Unidades', grupo: 'Repuestos', stockMin: 2, codigoBarras: '7702004003508' }));
  // bodega1 trabaja solo en PRINCIPAL (asignación por defecto)
});
afterAll(async () => { await e?.cerrar(); });

const leer = (id: string, valor: string, ag: TestAgent = bod, cantidad?: number | string) =>
  ag.post(`/api/conteos/${id}/lecturas`).send(cantidad === undefined ? { valor } : { valor, cantidad });
const detalle = async (id: string, ag: TestAgent = ver) => expectOk(await ag.get('/api/conteos/' + id)).body.conteo;
const stock = async (codigo: string, bodega = 'PRINCIPAL') =>
  (await ver.get('/api/stock?bodega=' + bodega)).body.productos.find((p: { codigo: string }) => p.codigo === codigo).cantidad as number;
const linea = (c: { lineas: { codigo: string }[] }, codigo: string) => c.lineas.find((l) => l.codigo === codigo);
const ultimaAuditoria = async (accion: string) =>
  (await e.sql<{ objeto: string; detalle: string; usuario: string }>('SELECT objeto, detalle, usuario FROM auditoria WHERE accion = ? ORDER BY id_evento DESC LIMIT 1', [accion]))[0];

describe('Abrir un conteo', () => {
  it('un usuario BODEGA abre el conteo de su bodega; queda numerado y en la auditoría', async () => {
    const r = expectOk(await bod.post('/api/conteos').send({ bodega: 'principal', observaciones: 'Cierre de mes' }), 201);
    expect(r.body).toMatchObject({ ok: true, id: 1, numero: 'CF-000001', mensaje: 'Conteo CF-000001 abierto en la bodega PRINCIPAL. Ya puede escanear los productos.' });
    expect(await ultimaAuditoria('Conteo físico abierto')).toEqual({ objeto: 'CF-000001', detalle: 'Bodega PRINCIPAL · Cierre de mes', usuario: 'bodega1' });
    expect(await detalle('CF-000001')).toMatchObject({ estado: 'ABIERTO', bodega: { codigo: 'PRINCIPAL' }, abiertoPor: 'bodega1', productos: 0, lecturas: 0 });
  });
  it('solo hay un conteo abierto por bodega', async () => {
    const r = await admin.post('/api/conteos').send({ bodega: 'PRINCIPAL' });
    expect(r.status).toBe(409);
    expect(r.body.mensaje).toBe('Ya hay un conteo abierto en la bodega PRINCIPAL: el CF-000001. Siga contando en ese, o aplíquelo o anúlelo primero.');
  });
  it('BODEGA no abre en bodegas que no tiene asignadas, CONSULTA no abre, y el ADMIN abre en cualquiera', async () => {
    expect((await bod.post('/api/conteos').send({ bodega: 'NORTE' })).status).toBe(400);
    expect((await ver.post('/api/conteos').send({ bodega: 'PRINCIPAL' })).status).toBe(403);
    expect(expectOk(await admin.post('/api/conteos').send({ bodega: 'NORTE' }), 201).body.numero).toBe('CF-000002');
  });
  it('lista los conteos con lo que cada usuario puede hacer', async () => {
    const lista = (await ver.get('/api/conteos')).body.conteos;
    expect(lista.map((c: { numero: string }) => c.numero)).toEqual(['CF-000002', 'CF-000001']);
    expect(lista[1]).toMatchObject({ puedeContar: false, puedeAplicar: false, puedeAnular: false, veStock: false });
    expect((await bod.get('/api/conteos?bodega=PRINCIPAL')).body.conteos).toEqual([expect.objectContaining({ numero: 'CF-000001', puedeContar: true, puedeAplicar: false })]);
    expect((await admin.get('/api/conteos?estado=ABIERTO')).body.conteos[0]).toMatchObject({ puedeContar: true, puedeAplicar: true, puedeAnular: true, veStock: true });
    expect((await ver.get('/api/conteos?estado=OTRO')).status).toBe(400);
  });
});

describe('Contar con el escáner', () => {
  it('cada lectura suma 1 al producto leído (por código de barras, código o QR)', async () => {
    for (let i = 0; i < 3; i++) expectOk(await leer('1', '7702004003508'));
    const r = expectOk(await leer('CF-000001', 'https://inventario.ejemplo.co/productos/P004', bod, 20));
    expect(r.body).toMatchObject({ producto: { codigo: 'P004' }, cantidad: 20, lecturas: 1, mensaje: 'P004 · Disco de corte: cantidad contada 20.' });
    const c = await detalle('1');
    expect(linea(c, 'P001')).toMatchObject({ cantidad: 3, lecturas: 3, actualizadoPor: 'bodega1' });
    expect(c).toMatchObject({ productos: 2, lecturas: 4 });
  });
  it('rechaza productos que no existen o están inactivos y cantidades no válidas', async () => {
    expect((await leer('1', '7790001000001')).status).toBe(404);
    expect((await leer('1', '')).status).toBe(400);
    expect((await leer('1', 'P003', bod, 0)).status).toBe(400);
    expect((await leer('1', 'P003', bod, -2)).status).toBe(400);
    expect((await leer('1', 'P003', bod, 2_000_000_000)).status).toBe(400);
    expectOk(await admin.post('/api/productos').send({ codigo: 'P009', nombre: 'Producto inactivo' }), 201);
    expectOk(await admin.patch('/api/productos/P009/estado').send({ activo: false }));
    expect((await leer('1', 'P009')).body.mensaje).toBe('El producto P009 está inactivo, así que no se cuenta.');
  });
  it('CONSULTA no cuenta, y BODEGA no cuenta en bodegas que no tiene asignadas', async () => {
    expect((await leer('1', 'P001', ver)).status).toBe(403);
    expect((await leer('2', 'P001', bod)).status).toBe(400);
    expect((await leer('99', 'P001', bod)).status).toBe(404);
  });
  it('conteo a ciegas: quien cuenta no ve el stock del sistema; el ADMIN sí, con las diferencias y lo que falta por contar', async () => {
    const ciego = await detalle('1', bod);
    expect(ciego.veStock).toBe(false);
    expect(linea(ciego, 'P001')).toMatchObject({ cantidad: 3, enSistema: null, diferencia: null });
    expect(ciego.resumen).toBeNull();
    expect(ciego.sinContar).toEqual([{ codigo: 'P003', nombre: 'Aceite hidráulico', unidad: 'Litros', enSistema: null }]);

    const visto = await detalle('1', admin);
    expect(linea(visto, 'P001')).toMatchObject({ cantidad: 3, enSistema: 5, diferencia: -2 });
    expect(linea(visto, 'P004')).toMatchObject({ cantidad: 20, enSistema: 23, diferencia: -3 });
    expect(visto.sinContar).toEqual([{ codigo: 'P003', nombre: 'Aceite hidráulico', unidad: 'Litros', enSistema: 8.5 }]);
    expect(visto.resumen).toEqual({ coinciden: 0, sobrantes: 0, faltantes: 2, unidadesSobrantes: 0, unidadesFaltantes: 5 });
  });
  it('la cantidad se puede escribir (reemplaza lo contado) y un producto se puede quitar', async () => {
    expectOk(await leer('1', 'P003', bod, '8.5'));
    expectOk(await bod.put('/api/conteos/1/productos/p004').send({ cantidad: 25 }));
    expect(linea(await detalle('1'), 'P004')).toMatchObject({ cantidad: 25, lecturas: 1 });
    expect((await bod.put('/api/conteos/1/productos/P004').send({ cantidad: -1 })).status).toBe(400);
    expect((await bod.put('/api/conteos/1/productos/NOEXISTE').send({ cantidad: 1 })).status).toBe(404);
    expectOk(await bod.put('/api/conteos/1/productos/P002').send({ cantidad: 1 }));
    expectOk(await bod.delete('/api/conteos/1/productos/P002'));
    expect(linea(await detalle('1'), 'P002')).toBeUndefined();
    expect((await bod.delete('/api/conteos/1/productos/P002')).status).toBe(404);
  });
  it('30 lecturas simultáneas de dos personas no se pierden', async () => {
    const lecturas = await Promise.all(Array.from({ length: 30 }, (_, i) => leer('1', 'P002', i % 2 ? admin : bod)));
    lecturas.forEach((r) => expectOk(r));
    expect(linea(await detalle('1'), 'P002')).toMatchObject({ cantidad: 30, lecturas: 30 });
    // Se revisa y resulta que no había ninguno: se escribe 0 (contado, sin existencias)
    expectOk(await bod.put('/api/conteos/1/productos/P002').send({ cantidad: 0 }));
  });
});

describe('Aplicar un conteo', () => {
  it('solo el ADMIN aplica', async () => {
    expect((await bod.post('/api/conteos/1/aplicacion').send({})).status).toBe(403);
  });
  it('cada diferencia queda como ajuste con motivo «Conteo físico» que apunta al conteo', async () => {
    const r = expectOk(await admin.post('/api/conteos/CF-000001/aplicacion').send({}));
    expect(r.body).toMatchObject({ productos: 4, ajustes: 2, sobran: 2, faltan: 2, enCero: 0, mensaje: 'Conteo CF-000001 aplicado: se hicieron 2 ajustes (+2 / −2 unidades).' });
    expect(await stock('P001')).toBe(3);
    expect(await stock('P004')).toBe(25);
    expect(await stock('P003')).toBe(8.5);
    const movs = await e.sql<{ codigo: string; tipo: string; cantidad: number; motivo: string; observaciones: string; stock_resultante: number }>(
      'SELECT p.codigo, m.tipo, m.cantidad, m.motivo, m.observaciones, m.stock_resultante FROM movimientos m JOIN productos p ON p.id_producto = m.id_producto ' +
      'WHERE m.id_conteo IS NOT NULL ORDER BY p.codigo');
    expect(movs).toEqual([
      { codigo: 'P001', tipo: 'AJUSTE_NEGATIVO', cantidad: 2, motivo: 'Conteo físico', observaciones: 'Conteo físico CF-000001', stock_resultante: 3 },
      { codigo: 'P004', tipo: 'AJUSTE_POSITIVO', cantidad: 2, motivo: 'Conteo físico', observaciones: 'Conteo físico CF-000001', stock_resultante: 25 }
    ]);
    expect(await ultimaAuditoria('Conteo físico aplicado')).toMatchObject({
      objeto: 'CF-000001', usuario: 'admin', detalle: 'Bodega PRINCIPAL · 4 producto(s) contado(s) · 2 ajuste(s): +2 / −2 unidades'
    });
    expect((await ultimaAuditoria('Ajuste de inventario')).detalle).toBe('Aumento de 2 · Motivo: Conteo físico · Bodega PRINCIPAL · Stock 23 → 25 · Conteo físico CF-000001');
  });
  it('ya aplicado, todos ven el stock que había al aplicarlo, y nada cambia', async () => {
    const c = await detalle('1', bod);
    expect(c).toMatchObject({ estado: 'APLICADO', aplicadoPor: 'admin', veStock: true, puedeContar: false, sinContar: [] });
    expect(linea(c, 'P001')).toMatchObject({ cantidad: 3, enSistema: 5, diferencia: -2 });
    expect(c.resumen).toEqual({ coinciden: 2, sobrantes: 1, faltantes: 1, unidadesSobrantes: 2, unidadesFaltantes: 2 });
    expect((await leer('1', 'P001')).status).toBe(409);
    expect((await bod.put('/api/conteos/1/productos/P001').send({ cantidad: 1 })).status).toBe(409);
    expect((await admin.post('/api/conteos/1/aplicacion').send({})).status).toBe(409);
    expect((await admin.post('/api/conteos/1/anulacion').send({ motivo: 'Ya no se puede' })).status).toBe(409);
  });
  it('si todo coincide, no registra ajustes', async () => {
    const n = expectOk(await bod.post('/api/conteos').send({ bodega: 'PRINCIPAL' }), 201).body.numero;
    expectOk(await leer(n, 'P001', bod, 3));
    const r = expectOk(await admin.post(`/api/conteos/${n}/aplicacion`).send({}));
    expect(r.body).toMatchObject({ ajustes: 0, mensaje: `Conteo ${n} aplicado. Todo coincide con el sistema: no hizo falta ajustar.` });
  });
  it('un conteo vacío no se aplica', async () => {
    const r = await admin.post('/api/conteos/2/aplicacion').send({});
    expect(r.status).toBe(400);
    expect(r.body.mensaje).toBe('El conteo todavía no tiene productos. Cuente al menos uno antes de aplicarlo.');
  });
  it('con «no contados en cero», lo que tenía stock y no se contó queda en 0', async () => {
    const n = expectOk(await admin.post('/api/conteos').send({ bodega: 'PRINCIPAL' }), 201).body.numero;
    expectOk(await leer(n, 'P001', admin, 3));
    const r = expectOk(await admin.post(`/api/conteos/${n}/aplicacion`).send({ noContadosEnCero: true }));
    expect(r.body).toMatchObject({ productos: 3, ajustes: 2, sobran: 0, faltan: 33.5, enCero: 2 });
    expect([await stock('P001'), await stock('P003'), await stock('P004')]).toEqual([3, 0, 0]);
    expect((await ultimaAuditoria('Conteo físico aplicado')).detalle).toBe('Bodega PRINCIPAL · 3 producto(s) contado(s) (2 no contado(s) en 0) · 2 ajuste(s): +0 / −33.5 unidades');
  });
});

describe('Anular un conteo', () => {
  it('solo el ADMIN anula, con motivo; el inventario no cambia y la bodega queda libre para otro conteo', async () => {
    expect((await bod.post('/api/conteos/2/anulacion').send({ motivo: 'Se contó mal' })).status).toBe(403);
    expect((await admin.post('/api/conteos/2/anulacion').send({ motivo: 'no' })).status).toBe(400);
    const r = expectOk(await admin.post('/api/conteos/2/anulacion').send({ motivo: 'Se contó la bodega equivocada' }));
    expect(r.body.mensaje).toBe('Listo: el conteo CF-000002 quedó anulado. El stock no cambió.');
    const c = await detalle('2', admin);
    expect(c).toMatchObject({ estado: 'ANULADO', anuladoPor: 'admin', motivoAnulacion: 'Se contó la bodega equivocada', resumen: null });
    expect((await ultimaAuditoria('Conteo físico anulado')).detalle).toBe('Bodega NORTE · Motivo: Se contó la bodega equivocada');
    expect(expectOk(await admin.post('/api/conteos').send({ bodega: 'NORTE' }), 201).body.numero).toBe('CF-000005');
  });
});

describe('Integridad y respaldo', () => {
  it('la validación de integridad no encuentra problemas y avisa de los conteos abiertos desde antes de hoy', async () => {
    let r = (await admin.get('/api/sistema/integridad')).body;
    expect(r.errores).toEqual([]);
    expect(r.avisos.join(' ')).not.toMatch(/conteo/);
    // Un conteo abierto hace tiempo (la base de datos no deja cambiar la fecha de uno que ya existe)
    await e.sql("INSERT INTO conteos (id_empresa, id_bodega, bodega_abierta, id_usuario, abierto_en) " +
      "SELECT 1, b.id_bodega, b.id_bodega, u.id_usuario, '2026-01-01 08:00:00' FROM bodegas b JOIN usuarios u ON u.usuario = 'admin' WHERE b.codigo = 'PRINCIPAL'");
    r = (await admin.get('/api/sistema/integridad')).body;
    expect(r.avisos).toContain('Hay 1 conteo físico abierto desde antes de hoy: aplíquelo o anúlelo.');
  });

  it('el respaldo incluye los conteos y sus líneas, y se restaura igual', async () => {
    const { archivo } = expectOk(await (await e.agente('plataforma')).post('/api/respaldos'), 201).body;
    await restaurarRespaldo(path.join(e.cfg.rutaRespaldos, archivo), entorno.bdRestauracion);
    const c = await migrar.conectar(entorno, entorno.bdRestauracion);
    try {
      for (const sql of ['SELECT COUNT(*) AS n FROM conteos', 'SELECT COUNT(*) AS n FROM conteos_detalle', 'SELECT COUNT(*) AS n FROM movimientos WHERE id_conteo IS NOT NULL']) {
        const [[a]] = await e.deps.pool.query<mysql.RowDataPacket[]>(sql);
        const [[b]] = await c.query<mysql.RowDataPacket[]>(sql);
        expect(Number(b.n), sql).toBe(Number(a.n));
      }
      const [[f]] = await c.query<mysql.RowDataPacket[]>("SELECT ultimo FROM consecutivos WHERE documento = 'CONTEO'");
      expect(f.ultimo).toBe(6);
    } finally {
      await c.end();
    }
  });

  it('detecta un ajuste de conteo que no corresponde a ninguna diferencia', async () => {
    // P002 se contó en 0 con stock 0 en CF-000001: no debía tener ajuste. Se inserta uno a mano.
    const [k] = await e.sql<{ id: number }>('SELECT id_conteo AS id FROM conteos WHERE numero = 1');
    const [p] = await e.sql<{ id: number }>("SELECT id_producto AS id FROM productos WHERE codigo = 'P002'");
    const [b] = await e.sql<{ id: number }>("SELECT id_bodega AS id FROM bodegas WHERE codigo = 'PRINCIPAL'");
    const [u] = await e.sql<{ id: number }>("SELECT id_usuario AS id FROM usuarios WHERE usuario = 'admin'");
    await e.sql("INSERT INTO movimientos (id_empresa, id_bodega, id_producto, fecha, tipo, cantidad, motivo, stock_resultante, id_conteo, id_usuario) VALUES (1, ?, ?, ?, 'AJUSTE_POSITIVO', 1, 'Conteo físico', 1, ?, ?)",
      [b.id, p.id, e.deps.reloj.hoy(), k.id, u.id]);
    expect((await admin.get('/api/sistema/integridad')).body.errores).toContain('En el conteo físico CF-000001 no cuadran las diferencias con sus ajustes. Avise al soporte técnico.');
  });
});
