// Movimientos, ajustes con motivo, ajuste por conteo y concurrencia.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type TestAgent from 'supertest/lib/agent.js';
import { cargarDemo, crearEntorno, type Entorno } from './ayuda.js';

let e: Entorno;
let admin: TestAgent, bod: TestAgent, ver: TestAgent;
beforeAll(async () => {
  e = await crearEntorno();
  [admin, bod, ver] = await Promise.all([e.agente('admin'), e.agente('bodega1'), e.agente('ver1')]);
  await cargarDemo(admin);
  await bod.post('/api/productos').send({ codigo: 'NUEVO-1', nombre: 'Producto nuevo' });
});
afterAll(async () => { await e?.cerrar(); });

const mov = (ag: TestAgent, datos: Record<string, unknown>) => ag.post('/api/movimientos').send({ fecha: '2026-11-13', ...datos });
const stock = async (codigo: string) => (await ver.get('/api/productos/' + codigo)).body.stock as number;
const ultimo = async () => (await e.sql<{ tipo: string; cantidad: number; motivo: string | null; stock_resultante: number; observaciones: string | null }>(
  'SELECT tipo, cantidad, motivo, stock_resultante, observaciones FROM movimientos ORDER BY id_movimiento DESC LIMIT 1'))[0];

describe('Entradas y salidas', () => {
  it('registra un ingreso con decimales y una salida, con su saldo resultante', async () => {
    expect((await mov(bod, { codigo: 'nuevo-1', tipo: 'INGRESO', cantidad: '10.5', observaciones: '=HYPERLINK(1)' })).body.mensaje).toBe('Listo: movimiento guardado.');
    expect((await ultimo()).observaciones).toBe('=HYPERLINK(1)');
    expect((await mov(bod, { codigo: 'NUEVO-1', tipo: 'SALIDA', cantidad: 4 })).status).toBe(201);
    expect(await ultimo()).toMatchObject({ tipo: 'SALIDA', cantidad: 4, stock_resultante: 6.5 });
  });

  it('rechaza una salida mayor al stock e indica lo disponible', async () => {
    const r = await mov(bod, { codigo: 'NUEVO-1', tipo: 'SALIDA', cantidad: 11 });
    expect(r.status).toBe(400);
    expect(r.body.mensaje).toBe('No alcanza el stock: hay 6.5 y quiere sacar 11. Escriba una cantidad menor o registre primero la entrada.');
  });

  it.each([
    [{ codigo: 'P001', tipo: 'INGRESO' }, /Faltan datos/],
    [{ codigo: 'P001', tipo: 'INGRESO', cantidad: 'abc' }, /mayor que 0/],
    [{ codigo: 'P001', tipo: 'INGRESO', cantidad: -1 }, /mayor que 0/],
    [{ codigo: 'P001', tipo: 'INGRESO', cantidad: 1e12 }, /demasiado grande/],
    [{ codigo: 'P001', tipo: 'REGALO', cantidad: 1 }, /entrada, una salida o un ajuste/],
    [{ codigo: 'P001', tipo: 'TRASLADO_SALIDA', cantidad: 1 }, /entrada, una salida o un ajuste/],
    [{ codigo: 'P001', tipo: 'INGRESO', cantidad: 1, fecha: '2026-02-31' }, /no existe/],
    [{ codigo: 'P001', tipo: 'INGRESO', cantidad: 1, fecha: '13/11/2026' }, /mal escrita/],
    [{ codigo: 'P001', tipo: 'INGRESO', cantidad: 1, fecha: '1999-01-01' }, /no existe/]
  ])('valida los datos (%#)', async (datos, mensaje) => {
    const r = await mov(bod, datos);
    expect(r.status).toBe(400);
    expect(r.body.mensaje).toMatch(mensaje);
  });

  it('un producto inexistente da 404 con el mensaje', async () => {
    const r = await mov(bod, { codigo: 'NOEXISTE', tipo: 'INGRESO', cantidad: 1 });
    expect(r.status).toBe(404);
    expect(r.body.mensaje).toBe('No hay ningún producto con ese código. Revise el código o créelo en «Nuevo producto».');
  });

  it('CONSULTA no puede registrar movimientos', async () => {
    expect((await mov(ver, { codigo: 'P001', tipo: 'INGRESO', cantidad: 1 })).status).toBe(403);
  });

  it('las observaciones se recortan a 250 caracteres', async () => {
    await mov(bod, { codigo: 'P001', tipo: 'INGRESO', cantidad: 1, observaciones: 'x'.repeat(400) });
    expect((await ultimo()).observaciones).toHaveLength(250);
  });
});

describe('Ajustes con motivo (solo ADMIN)', () => {
  it('BODEGA no puede hacer ajustes aunque mande motivo', async () => {
    const r = await mov(bod, { codigo: 'P001', tipo: 'AJUSTE_POSITIVO', cantidad: 1, motivo: 'Daño' });
    expect(r.body.mensaje).toBe('Los ajustes los hace solo un administrador. Pídale que lo registre.');
  });

  it('exige un motivo de la lista, y "Otro" exige explicación', async () => {
    expect((await mov(admin, { codigo: 'P001', tipo: 'AJUSTE_NEGATIVO', cantidad: 1 })).body.mensaje).toBe('Elija el motivo del ajuste.');
    expect((await mov(admin, { codigo: 'P001', tipo: 'AJUSTE_NEGATIVO', cantidad: 1, motivo: 'Inventado' })).body.mensaje).toBe('Elija el motivo del ajuste.');
    expect((await mov(admin, { codigo: 'P001', tipo: 'AJUSTE_NEGATIVO', cantidad: 1, motivo: 'Otro', observaciones: 'x' })).body.mensaje).toMatch(/explique el ajuste/);
  });

  it('un ajuste con motivo se registra y se audita con el stock antes y después', async () => {
    const antes = await stock('P001');
    expect((await mov(admin, { codigo: 'P001', tipo: 'AJUSTE_NEGATIVO', cantidad: 2, motivo: 'Daño', observaciones: 'Caja mojada' })).status).toBe(201);
    expect(await ultimo()).toMatchObject({ tipo: 'AJUSTE_NEGATIVO', motivo: 'Daño', stock_resultante: antes - 2 });
    const [a] = await e.sql<{ detalle: string }>("SELECT detalle FROM auditoria WHERE accion = 'Ajuste de inventario' ORDER BY id_evento DESC LIMIT 1");
    expect(a.detalle).toBe(`Disminución de 2 · Motivo: Daño · Bodega PRINCIPAL · Stock ${antes} → ${antes - 2} · Caja mojada`);
  });

  it('el tipo "AJUSTE" se toma como ajuste positivo', async () => {
    await mov(admin, { codigo: 'P001', tipo: 'ajuste', cantidad: 1, motivo: 'Devolución' });
    expect((await ultimo()).tipo).toBe('AJUSTE_POSITIVO');
  });

  it('un ingreso normal no guarda motivo aunque lo envíen', async () => {
    await mov(bod, { codigo: 'P001', tipo: 'INGRESO', cantidad: 4, motivo: 'Daño' });
    expect((await ultimo()).motivo).toBeNull();
  });
});

describe('Ajuste por conteo físico', () => {
  it('valida stock contado, motivo y producto', async () => {
    expect((await admin.post('/api/ajustes/conteo').send({ codigo: 'P004', stockContado: -1, motivo: 'Conteo físico' })).status).toBe(400);
    expect((await admin.post('/api/ajustes/conteo').send({ codigo: 'P004', stockContado: 20 })).body.mensaje).toBe('Elija el motivo del ajuste.');
    expect((await admin.post('/api/ajustes/conteo').send({ codigo: 'NOPE', stockContado: 2, motivo: 'Daño' })).status).toBe(404);
    expect((await admin.post('/api/ajustes/conteo').send({ stockContado: 2, motivo: 'Daño' })).body.mensaje).toBe('Escriba el código del producto.');
  });

  it('BODEGA y CONSULTA no pueden ajustar por conteo', async () => {
    expect((await bod.post('/api/ajustes/conteo').send({ codigo: 'P004', stockContado: 1, motivo: 'Daño' })).status).toBe(403);
    expect((await ver.post('/api/ajustes/conteo').send({})).status).toBe(403);
  });

  it('conteo menor: registra un ajuste negativo por la diferencia (23 → 20)', async () => {
    const r = await admin.post('/api/ajustes/conteo').send({ codigo: 'p004', stockContado: 20, motivo: 'Conteo físico', observaciones: 'Conteo mensual' });
    expect(r.body).toMatchObject({ ok: true, sinCambio: false, mensaje: 'Ajuste registrado: el stock pasó de 23 a 20.' });
    expect(await ultimo()).toMatchObject({ tipo: 'AJUSTE_NEGATIVO', cantidad: 3, motivo: 'Conteo físico' });
    expect(await stock('P004')).toBe(20);
  });

  it('conteo mayor: registra un ajuste positivo de 6,5', async () => {
    await admin.post('/api/ajustes/conteo').send({ codigo: 'P004', stockContado: 26.5, motivo: 'Conteo físico' });
    expect(await ultimo()).toMatchObject({ tipo: 'AJUSTE_POSITIVO', cantidad: 6.5 });
    expect(await stock('P004')).toBe(26.5);
  });

  it('conteo igual al sistema: no crea movimiento, pero queda auditado', async () => {
    const [{ n: antes }] = await e.sql<{ n: number }>('SELECT COUNT(*) AS n FROM movimientos');
    const r = await admin.post('/api/ajustes/conteo').send({ codigo: 'P004', stockContado: 26.5, motivo: 'Conteo físico' });
    expect(r.body).toMatchObject({ ok: true, sinCambio: true });
    const [{ n: despues }] = await e.sql<{ n: number }>('SELECT COUNT(*) AS n FROM movimientos');
    expect(despues).toBe(antes);
    expect((await e.sql("SELECT 1 FROM auditoria WHERE accion = 'Conteo sin diferencia' AND objeto = 'P004'")).length).toBe(1);
  });

  it('el motivo "Otro" también exige explicación en el conteo', async () => {
    expect((await admin.post('/api/ajustes/conteo').send({ codigo: 'P004', stockContado: 1, motivo: 'Otro' })).body.mensaje).toMatch(/explique/);
  });

  it('un producto inactivo no se puede ajustar', async () => {
    await admin.patch('/api/productos/P002/estado').send({ activo: false });
    expect((await admin.post('/api/ajustes/conteo').send({ codigo: 'P002', stockContado: 1, motivo: 'Conteo físico' })).body.mensaje).toBe('El producto está inactivo, así que no se puede usar. Actívelo de nuevo primero.');
    await admin.patch('/api/productos/P002/estado').send({ activo: true });
  });
});

describe('Concurrencia (bloqueo de fila)', () => {
  it('20 salidas simultáneas de 10 sobre un stock de 100: pasan exactamente 10 y el stock queda en 0', async () => {
    await bod.post('/api/productos').send({ codigo: 'CONC-1', nombre: 'Producto concurrente' });
    await mov(bod, { codigo: 'CONC-1', tipo: 'INGRESO', cantidad: 100 });
    const respuestas = await Promise.all(Array.from({ length: 20 }, () => mov(bod, { codigo: 'CONC-1', tipo: 'SALIDA', cantidad: 10 })));
    expect(respuestas.filter((r) => r.status === 201)).toHaveLength(10);
    expect(respuestas.filter((r) => r.status === 400 && /No alcanza el stock/.test(r.body.mensaje))).toHaveLength(10);
    expect(await stock('CONC-1')).toBe(0);
    const saldos = (await e.sql<{ stock_resultante: number }>(
      "SELECT m.stock_resultante FROM movimientos m JOIN productos p ON p.id_producto = m.id_producto WHERE p.codigo = 'CONC-1' AND m.tipo = 'SALIDA' ORDER BY m.id_movimiento"))
      .map((x) => x.stock_resultante);
    expect(saldos).toEqual([90, 80, 70, 60, 50, 40, 30, 20, 10, 0]);
  });
});
