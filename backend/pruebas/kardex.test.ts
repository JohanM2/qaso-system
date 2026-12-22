// Kardex valorizado y costo promedio ponderado permanente.
// Los resultados esperados se calcularon a mano (ver los comentarios).
//
// H = hoy. K001 (grupo GK):
//   H-20 compra directa R-000001: 10 × $10            → saldo 10 · promedio 10 · valor 100
//   H-15 salida de 4 (a $10 = 40)                      → 6 · 10 · 60
//   H-12 compra directa R-000002: 10 × $20            → 16 · (60 + 200) ÷ 16 = 16,25 · 260
//   H-10 ajuste negativo de 1 por daño (16,25)        → 15 · 16,25 · 243,75
//   H-8  traslado de 5 a NORTE (no aparece: no cambia la empresa)
//   H-5  entrada de 5 sin costo (al promedio, 81,25)  → 20 · 16,25 · 325
//   H-3  salida de 3 en NORTE (48,75)                 → 17 · 16,25 · 276,25
//   H    recepción R-000004 de la orden OC-000001: 3 × $30 → 20 · (276,25 + 90) ÷ 20 = 18,3125 · 366,25
//        (la R-000003 es la compra de K002)
//   H    traslado de 2 a NORTE que sigue en camino (el kardex lo incluye; las bodegas tienen 18)
// Con el método anterior del Panel (promedio de todas las compras) el costo sería (100 + 200 + 90) ÷ 23 = 16,96.
// K002: H-6 entrada de 4 sin costo, H-4 salida de 1 (sin costo todavía), H-2 compra 2 × $50 (el saldo toma ese costo).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type TestAgent from 'supertest/lib/agent.js';
import { CostoPromedio } from '../src/costo_promedio.js';
import { calcularKardex, periodoKardex, type MovimientoKardex } from '../src/modulos/kardex.js';
import { sumarDias } from '../src/modulos/panel.js';
import { crearEntorno, expectOk, type Entorno } from './ayuda.js';

let e: Entorno;
let admin: TestAgent, bod: TestAgent, ver: TestAgent;
let H = '';
const dia = (n: number) => sumarDias(H, n);

beforeAll(async () => {
  e = await crearEntorno();
  admin = await e.agente('admin');
  H = e.deps.reloj.hoy();
  for (const [codigo, nombre] of [['K001', 'Producto del kardex'], ['K002', 'Producto sin costo al inicio']]) {
    expectOk(await admin.post('/api/productos').send({ codigo, nombre, unidad: 'Unidades', grupo: codigo === 'K001' ? 'GK' : 'GK2' }), 201);
  }
  expectOk(await admin.post('/api/bodegas').send({ codigo: 'NORTE', nombre: 'Bodega norte' }), 201);
  const prv = expectOk(await admin.post('/api/proveedores').send({ nombre: 'Proveedor del kardex' }), 201).body.id;
  const compra = async (fecha: string, codigo: string, cantidad: number, costo: number) =>
    expectOk(await admin.post('/api/recepciones').send({ proveedor: prv, bodega: 'PRINCIPAL', fecha, lineas: [{ codigo, cantidad, costo }] }), 201);
  const mov = async (fecha: string, codigo: string, tipo: string, cantidad: number, extra: Record<string, string> = {}) =>
    expectOk(await admin.post('/api/movimientos').send({ codigo, fecha, tipo, cantidad, ...extra }), 201);

  await compra(dia(-20), 'K001', 10, 10);
  await mov(dia(-15), 'K001', 'SALIDA', 4);
  await compra(dia(-12), 'K001', 10, 20);
  await mov(dia(-10), 'K001', 'AJUSTE_NEGATIVO', 1, { motivo: 'Daño' });
  expectOk(await admin.post('/api/traslados').send({ origen: 'PRINCIPAL', destino: 'NORTE', fecha: dia(-8), lineas: [{ codigo: 'K001', cantidad: 5 }] }), 201);
  expectOk(await admin.post('/api/traslados/T-000001/recepcion'));
  await mov(dia(-6), 'K002', 'INGRESO', 4);
  await mov(dia(-5), 'K001', 'INGRESO', 5);
  await mov(dia(-4), 'K002', 'SALIDA', 1);
  await mov(dia(-3), 'K001', 'SALIDA', 3, { bodega: 'NORTE' });
  await compra(dia(-2), 'K002', 2, 50);
  expectOk(await admin.post('/api/ordenes-compra').send({ proveedor: prv, bodega: 'PRINCIPAL', lineas: [{ codigo: 'K001', cantidad: 3, costo: 30 }] }), 201);
  expectOk(await admin.post('/api/ordenes-compra/OC-000001/envio'));
  expectOk(await admin.post('/api/recepciones').send({ orden: 'OC-000001', fecha: H, lineas: [{ codigo: 'K001', cantidad: 3 }] }), 201);
  expectOk(await admin.post('/api/traslados').send({ origen: 'PRINCIPAL', destino: 'NORTE', fecha: H, lineas: [{ codigo: 'K001', cantidad: 2 }] }), 201);
  [bod, ver] = await Promise.all([e.agente('bodega1'), e.agente('ver1')]);
});
afterAll(async () => { await e?.cerrar(); });

const kardex = async (ag: TestAgent, codigo: string, consulta: Record<string, string> = {}) =>
  expectOk(await ag.get(`/api/productos/${codigo}/kardex`).query(consulta)).body;

describe('Kardex valorizado (ADMIN)', () => {
  it('saldo inicial, cada movimiento al costo de su momento, totales y saldo final', async () => {
    const k = await kardex(admin, 'k001', { desde: dia(-12), hasta: H });
    expect(k.producto).toEqual({ codigo: 'K001', nombre: 'Producto del kardex', unidad: 'Unidades', grupo: 'GK', activo: true });
    expect(k.metodo).toBe('Promedio ponderado permanente');
    expect(k.verValores).toBe(true);
    expect(k.inicial).toEqual({ cantidad: 6, costoPromedio: 10, valor: 60 });
    const filas = k.filas.map((f: Record<string, unknown>) => [f.fecha, f.tipo, f.documento, f.detalle, f.bodega, f.entrada, f.salida, f.costoUnitario, f.valor, f.costoPropio, f.saldo, f.costoPromedio, f.valorSaldo]);
    expect(filas).toEqual([
      [dia(-12), 'INGRESO', 'R-000002', 'Compra a Proveedor del kardex', 'PRINCIPAL', 10, null, 20, 200, true, 16, 16.25, 260],
      [dia(-10), 'AJUSTE_NEGATIVO', '', 'Daño', 'PRINCIPAL', null, 1, 16.25, 16.25, false, 15, 16.25, 243.75],
      [dia(-5), 'INGRESO', '', '', 'PRINCIPAL', 5, null, 16.25, 81.25, false, 20, 16.25, 325],
      [dia(-3), 'SALIDA', '', '', 'NORTE', null, 3, 16.25, 48.75, false, 17, 16.25, 276.25],
      [H, 'INGRESO', 'R-000004 · OC-000001', 'Compra a Proveedor del kardex', 'PRINCIPAL', 3, null, 30, 90, true, 20, 18.31, 366.25]
    ]);
    expect(k.totales).toEqual({ entradas: 18, salidas: 4, valorEntradas: 371.25, valorSalidas: 65 });
    expect(k.final).toEqual({ cantidad: 20, costoPromedio: 18.31, valor: 366.25 });
    // El saldo incluye los 2 que van en camino: las bodegas tienen 18 (la ficha) y 2 van hacia NORTE
    expect(k.enCamino).toBe(2);
    expect(expectOk(await admin.get('/api/productos/K001').query({ bodega: 'TODAS' })).body.stockTotal).toBe(18);
    expect(k.sinCosto).toBe(false);
  });

  it('un producto sin costo al inicio: sus primeros movimientos no tienen valor y el saldo toma el costo de la primera compra', async () => {
    const k = await kardex(admin, 'K002', { desde: dia(-30) });
    expect(k.inicial).toEqual({ cantidad: 0, costoPromedio: null, valor: null });
    expect(k.filas.map((f: Record<string, unknown>) => [f.tipo, f.costoUnitario, f.valor, f.saldo, f.costoPromedio, f.valorSaldo, f.saldoValorado])).toEqual([
      ['INGRESO', null, null, 4, null, null, false],
      ['SALIDA', null, null, 3, null, null, false],
      ['INGRESO', 50, 100, 5, 50, 250, true]
    ]);
    expect(k.totales).toEqual({ entradas: 6, salidas: 1, valorEntradas: 100, valorSalidas: 0 });
    expect(k.sinCosto).toBe(true);
  });

  it('el período: por defecto del 1 del mes a hoy; un período sin movimientos solo tiene el saldo', async () => {
    const k = await kardex(admin, 'K001');
    expect(k.periodo).toEqual({ desde: H.slice(0, 8) + '01', hasta: H });
    const antes = await kardex(admin, 'K001', { desde: dia(-14), hasta: dia(-13) });
    expect(antes.filas).toEqual([]);
    expect(antes.inicial).toEqual(antes.final);
    expect(antes.final).toEqual({ cantidad: 6, costoPromedio: 10, valor: 60 });
    // Una fecha final anterior a hoy no dice qué iba en camino
    expect(antes.enCamino).toBeNull();
  });

  it('valida las fechas y el producto', async () => {
    const casos: [Record<string, string>, string][] = [
      [{ desde: H, hasta: dia(-1) }, 'La fecha «desde» debe ser antes de la fecha «hasta».'],
      [{ hasta: dia(1) }, 'La fecha final no puede ser de un día que no ha llegado. Use hoy o una fecha anterior.'],
      [{ desde: dia(-366), hasta: H }, 'El período es muy largo: elija como máximo 366 días.'],
      [{ desde: '2026-02-30' }, 'Una de las fechas del período no existe. Elíjalas en el calendario.']
    ];
    for (const [q, mensaje] of casos) {
      const r = await admin.get('/api/productos/K001/kardex').query(q);
      expect(r.status, JSON.stringify(q)).toBe(400);
      expect(r.body.mensaje).toBe(mensaje);
    }
    expect((await admin.get('/api/productos/NOEXISTE/kardex')).status).toBe(404);
  });
});

describe('Roles y descarga', () => {
  it('BODEGA y CONSULTA ven el mismo kardex en unidades, sin ningún valor en pesos', async () => {
    const completo = await kardex(admin, 'K001', { desde: dia(-12), hasta: H });
    for (const ag of [bod, ver]) {
      const k = await kardex(ag, 'K001', { desde: dia(-12), hasta: H });
      expect(k.verValores).toBe(false);
      expect(JSON.stringify(k)).not.toMatch(/"valor|costo/i);
      expect(k.inicial).toEqual({ cantidad: 6 });
      expect(k.final).toEqual({ cantidad: 20 });
      expect(k.totales).toEqual({ entradas: 18, salidas: 4 });
      expect(k.filas.map((f: { saldo: number }) => f.saldo)).toEqual(completo.filas.map((f: { saldo: number }) => f.saldo));
    }
  });

  it('descarga en CSV: el ADMIN con pesos, BODEGA sin pesos, CONSULTA no descarga; queda en la auditoría', async () => {
    const r = expectOk(await admin.get('/api/productos/K001/kardex/exportacion').query({ desde: dia(-12), hasta: H }));
    expect(r.headers['content-type']).toMatch(/text\/csv/);
    expect(r.headers['content-disposition']).toContain(`Kardex_K001_${dia(-12)}_a_${H}.csv`);
    const lineas = r.text.replace(/^﻿/, '').trim().split('\n');
    expect(lineas[0]).toBe('"Kardex de K001 · Producto del kardex (Unidades)"');
    expect(lineas[2]).toContain('"Costo promedio","Saldo (valor)","Nota"');
    expect(lineas[3]).toMatch(/"Saldo inicial".*,6,10,60,""$/);
    expect(lineas).toContainEqual(expect.stringContaining('"Entró al costo promedio"'));
    expect(lineas[lineas.length - 1]).toBe('"","Totales del período","","","",18,"",371.25,4,"",65,20,18.31,366.25,""');

    const sinPesos = expectOk(await bod.get('/api/productos/K001/kardex/exportacion').query({ desde: dia(-12), hasta: H })).text;
    expect(sinPesos).not.toMatch(/Costo|valor/);
    expect(sinPesos.trim().split('\n').pop()).toBe('"","Totales del período","","","",18,4,20');
    expect((await ver.get('/api/productos/K001/kardex/exportacion')).status).toBe(403);

    const eventos = await e.sql<{ usuario: string; objeto: string }>("SELECT usuario, objeto FROM auditoria WHERE accion = 'Kardex descargado' ORDER BY id_evento");
    expect(eventos).toEqual([{ usuario: 'admin', objeto: 'K001' }, { usuario: 'bodega1', objeto: 'K001' }]);
  });
});

describe('El Panel usa el mismo costo que el kardex', () => {
  it('valor del inventario de K001 = lo que tienen las bodegas × el costo promedio del kardex (no el promedio de las compras)', async () => {
    const p = expectOk(await admin.get('/api/panel').query({ bodega: 'TODAS', desde: dia(-12), hasta: H })).body;
    // 18 en bodegas × 18,3125 = 329,63 (con el método anterior: 18 × 16,96 = 305,22)
    expect(p.valorPorGrupo.find((g: { grupo: string }) => g.grupo === 'GK').valor).toBe(329.63);
    // Salidas del período a su costo del momento: K001 3 × 16,25 (la salida de K002 no tenía costo todavía)
    expect(p.valores.costoSalidas.actual).toBe(48.75);
    expect(p.valores.mermas.actual).toBe(16.25);
    // Entradas: K001 200 + 81,25 + 90; K002 la compra de 100 (la entrada sin costo de H-6 no tenía costo)
    expect(p.valores.entradas.actual).toBe(471.25);
    // ABC: K001 se clasifica con su salida valorada; la única salida de K002 fue antes de su primera compra con costo
    expect(p.abc.productos.map((x: { codigo: string; valor: number }) => [x.codigo, x.valor])).toEqual([['K001', 48.75]]);
    expect(p.abc.sinCosto).toBe(1);
  });
});

describe('Cálculo (funciones puras)', () => {
  it('costo promedio permanente: cambia con cada compra; las salidas y los ajustes salen al promedio del momento', () => {
    const cp = new CostoPromedio();
    expect(cp.aplicar({ tipo: 'INGRESO', cantidad: 10, costo: 10 })).toMatchObject({ costoUnitario: 10, valor: 100, saldo: 10, promedio: 10, valorSaldo: 100 });
    expect(cp.aplicar({ tipo: 'SALIDA', cantidad: 5, costo: null })).toMatchObject({ costoUnitario: 10, valor: 50, saldo: 5, promedio: 10 });
    const v = cp.aplicar({ tipo: 'INGRESO', cantidad: 10, costo: 20 });
    expect(v.promedio).toBeCloseTo(250 / 15, 10); // 16,67, no el 15 del promedio de las dos compras
    expect(cp.aplicar({ tipo: 'AJUSTE_POSITIVO', cantidad: 3, costo: 99 })).toMatchObject({ costoPropio: false, saldo: 18 });
    expect(cp.promedio).toBeCloseTo(250 / 15, 10);
    expect(cp.valorSaldo).toBeCloseTo(300, 10);
    expect(() => cp.aplicar({ tipo: 'TRASLADO_SALIDA', cantidad: 1, costo: null })).toThrow();
  });

  it('una salida registrada con fecha anterior a la entrada que la cubre: el saldo pasa por negativo y la entrada fija el costo', () => {
    const m = (fecha: string, tipo: string, cantidad: number, costo: number | null): MovimientoKardex =>
      ({ fecha, tipo, cantidad, costo, motivo: null, observaciones: null, bodega: 'PRINCIPAL', recepcion: null, orden: null, proveedor: null, conteo: null });
    const k = calcularKardex([m('2026-01-02', 'SALIDA', 5, null), m('2026-01-03', 'INGRESO', 10, 8)], '2026-01-01');
    expect(k.filas.map((f) => [f.saldo, f.costoPromedio, f.valorSaldo, f.saldoValorado])).toEqual([[-5, null, null, false], [5, 8, 40, false]]);
    expect(k.final).toEqual({ cantidad: 5, costoPromedio: 8, valor: 40 });
  });

  it('el período del kardex', () => {
    expect(periodoKardex(undefined, undefined, '2026-12-02')).toEqual({ desde: '2026-12-01', hasta: '2026-12-02' });
    expect(periodoKardex(undefined, '2026-03-15', '2026-12-02')).toEqual({ desde: '2026-03-01', hasta: '2026-03-15' });
    expect(periodoKardex('2025-12-02', '2026-12-02', '2026-12-02')).toEqual({ desde: '2025-12-02', hasta: '2026-12-02' });
  });
});
