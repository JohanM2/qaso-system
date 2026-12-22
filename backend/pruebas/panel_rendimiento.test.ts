import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type TestAgent from 'supertest/lib/agent.js';
import { sumarDias } from '../src/modulos/panel.js';
import { crearEntorno, expectOk, type Entorno } from './ayuda.js';

const PRODUCTOS = 100;
const MOVIMIENTOS = 50_000;
const LIMITE_MS = 1000;
const EVIDENCIA = path.join(import.meta.dirname, 'resultados', 'rendimiento_panel.txt');

let e: Entorno;
let admin: TestAgent;
let H = '';

beforeAll(async () => {
  e = await crearEntorno();
  admin = await e.agente('admin');
  H = e.deps.reloj.hoy();
  expectOk(await admin.post('/api/bodegas').send({ codigo: 'NORTE', nombre: 'Bodega norte' }), 201);
  for (let i = 0; i < PRODUCTOS; i++) {
    const codigo = 'R' + String(i).padStart(3, '0');
    expectOk(await admin.post('/api/productos').send({ codigo, nombre: 'Producto de carga ' + i, unidad: 'Unidades', grupo: 'Grupo ' + (i % 8), stockMin: 20 }), 201);
  }
  const ids = await e.sql<{ id_producto: number }>('SELECT id_producto FROM productos WHERE id_empresa = 1 ORDER BY codigo');
  const bodegas = await e.sql<{ id_bodega: number; codigo: string }>('SELECT id_bodega, codigo FROM bodegas WHERE id_empresa = 1');
  const idBodega = (c: string) => bodegas.find((b) => b.codigo === c)!.id_bodega;
  const usuario = (await e.sql<{ id_usuario: number }>("SELECT id_usuario FROM usuarios WHERE usuario = 'admin'"))[0].id_usuario;

  // Movimientos generados con una regla fija (siempre los mismos): cada 5.º es una compra con costo,
  // cada 50.º un ajuste por daño y el resto salidas; el stock nunca queda negativo.
  const porProducto = MOVIMIENTOS / PRODUCTOS;
  let filas: unknown[][] = [];
  for (let p = 0; p < PRODUCTOS; p++) {
    const bodega = p < 80 ? idBodega('PRINCIPAL') : idBodega('NORTE');
    let stock = 0;
    for (let i = 0; i < porProducto; i++) {
      const fecha = sumarDias(H, -365 + Math.floor((i * 366) / porProducto));
      let tipo = i % 5 === 0 ? 'INGRESO' : i % 50 === 7 ? 'AJUSTE_NEGATIVO' : 'SALIDA';
      let cantidad = tipo === 'INGRESO' ? 60 + (p % 7) * 5 : tipo === 'SALIDA' ? 8 + ((i + p) % 9) : 1;
      if (tipo !== 'INGRESO' && stock < cantidad) { tipo = 'INGRESO'; cantidad = 60; }
      stock += tipo === 'INGRESO' ? cantidad : -cantidad;
      filas.push([1, bodega, ids[p].id_producto, fecha, tipo, cantidad, tipo === 'INGRESO' ? 1000 + p * 10 + (i % 13) : null,
        tipo === 'AJUSTE_NEGATIVO' ? 'Daño' : null, stock, usuario]);
      if (filas.length === 2000) {
        await e.sql('INSERT INTO movimientos (id_empresa, id_bodega, id_producto, fecha, tipo, cantidad, costo_unitario, motivo, stock_resultante, id_usuario) VALUES ?', [filas]);
        filas = [];
      }
    }
  }
  if (filas.length) await e.sql('INSERT INTO movimientos (id_empresa, id_bodega, id_producto, fecha, tipo, cantidad, costo_unitario, motivo, stock_resultante, id_usuario) VALUES ?', [filas]);
}, 300_000);
afterAll(async () => { await e?.cerrar(); });

async function medir(consulta: Record<string, string>) {
  await admin.get('/api/panel').query(consulta); // calentamiento
  const tiempos: number[] = [];
  let cuerpo: Record<string, unknown> = {};
  for (let i = 0; i < 5; i++) {
    const t = performance.now();
    cuerpo = expectOk(await admin.get('/api/panel').query(consulta)).body;
    tiempos.push(performance.now() - t);
  }
  tiempos.sort((a, b) => a - b);
  return { mediana: tiempos[2], maximo: tiempos[4], cuerpo };
}

describe('Rendimiento del panel', () => {
  it(`responde en menos de ${LIMITE_MS} ms con ${MOVIMIENTOS.toLocaleString('es-CO')} movimientos`, async () => {
    expect((await e.sql<{ n: number }>('SELECT COUNT(*) AS n FROM movimientos'))[0].n).toBe(MOVIMIENTOS);
    const casos: [string, Record<string, string>][] = [
      ['30 días, todas las bodegas', { bodega: 'TODAS' }],
      ['366 días, todas las bodegas', { bodega: 'TODAS', desde: sumarDias(H, -365), hasta: H }],
      ['366 días, bodega PRINCIPAL', { bodega: 'PRINCIPAL', desde: sumarDias(H, -365), hasta: H }]
    ];
    const lineas: string[] = [];
    for (const [nombre, consulta] of casos) {
      const r = await medir(consulta);
      lineas.push(`  ${nombre.padEnd(30)} mediana ${r.mediana.toFixed(0).padStart(5)} ms · máximo ${r.maximo.toFixed(0).padStart(5)} ms`);
      expect(r.mediana, nombre).toBeLessThan(LIMITE_MS);
    }
    // Evidencia: se reescribe en cada ejecución
    fs.mkdirSync(path.dirname(EVIDENCIA), { recursive: true });
    fs.writeFileSync(EVIDENCIA, `Rendimiento del panel (GET /api/panel) · ${e.deps.reloj.ahora()}\n` +
      `${MOVIMIENTOS.toLocaleString('es-CO')} movimientos, ${PRODUCTOS} productos, 2 bodegas; 5 llamadas por caso después de una de calentamiento.\n` +
      `Límite: mediana menor que ${LIMITE_MS} ms.\n` + lineas.join('\n') + '\n', 'utf8');
  }, 120_000);

  it('con muchos datos, las salidas y el valor del inventario cuadran con un cálculo directo en SQL', async () => {
    const desde = sumarDias(H, -365);
    const r = expectOk(await admin.get('/api/panel').query({ bodega: 'TODAS', desde, hasta: H })).body;
    const [salidas] = await e.sql<{ n: number }>("SELECT SUM(cantidad) AS n FROM movimientos WHERE tipo = 'SALIDA' AND fecha BETWEEN ? AND ?", [desde, H]);
    expect(r.indicadores.salidas.actual).toBe(Number(salidas.n));
    // Valor con el costo promedio permanente, calculado aparte y escrito de la forma más simple:
    // valor y cantidad del saldo; una compra suma su valor; una salida o un ajuste resta al costo promedio del momento
    const movs = await e.sql<{ id_producto: number; tipo: string; cantidad: string; costo_unitario: string | null }>(
      'SELECT id_producto, tipo, cantidad, costo_unitario FROM movimientos ORDER BY id_producto, fecha, id_movimiento');
    const saldos = new Map<number, { q: number; v: number }>();
    for (const m of movs) {
      const s = saldos.get(m.id_producto) ?? { q: 0, v: 0 };
      saldos.set(m.id_producto, s);
      const q = Number(m.cantidad);
      if (m.tipo === 'INGRESO') { s.q += q; s.v += q * Number(m.costo_unitario); }
      else { const promedio = s.v / s.q; s.q -= q; s.v -= q * promedio; }
    }
    const valor = [...saldos.values()].reduce((t, s) => t + s.v, 0);
    expect(r.valores.inventario.actual).toBeCloseTo(valor, 0);
    expect(r.abc.productos.length).toBe(PRODUCTOS);
    expect(r.abc.resumen.map((x: { productos: number }) => x.productos).reduce((a: number, b: number) => a + b, 0)).toBe(PRODUCTOS);
    // Y el Panel cuadra con los kardex: la suma del valor final de los 100 kardex es el valor del inventario, y la
    // suma de sus salidas en pesos (salidas y ajustes negativos) es el costo de las salidas más las mermas.
    // Cada kardex llega redondeado al centavo: la suma de 100 redondeos puede diferir en menos de 1 peso.
    let valorKardex = 0, salidasKardex = 0;
    for (let i = 0; i < PRODUCTOS; i++) {
      const k = expectOk(await admin.get('/api/productos/R' + String(i).padStart(3, '0') + '/kardex').query({ desde, hasta: H })).body;
      valorKardex += k.final.valor;
      salidasKardex += k.totales.valorSalidas;
    }
    expect(Math.abs(r.valores.inventario.actual - valorKardex)).toBeLessThan(1);
    expect(Math.abs(r.valores.costoSalidas.actual + r.valores.mermas.actual - salidasKardex)).toBeLessThan(1);
  }, 60_000);
});
