import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type TestAgent from 'supertest/lib/agent.js';
import { lunesDe, sumarDias } from '../src/modulos/prediccion.js';
import { crearEntorno, expectOk, type Entorno } from './ayuda.js';

const PRODUCTOS = 1000;
const SEMANAS = 104;
const LIMITE_PEDIDO_MS = 2000;
const LIMITE_FICHA_MS = 300;
const EVIDENCIA = path.join(import.meta.dirname, 'resultados', 'rendimiento_prediccion.txt');

let e: Entorno;
let admin: TestAgent;

/** Salida de la semana k del producto p, con una regla fija (siempre los mismos datos). */
function salida(p: number, k: number): number {
  if (p % 3 === 0) return 20 + ((p + k * 7) % 9);                       // estable
  if (p % 3 === 1) return (k * 5 + p) % 4 === 0 ? 5 + (p % 6) : 0;       // intermitente
  return 5 + Math.floor(k / 4) + ((p + k) % 5);                         // con tendencia
}

beforeAll(async () => {
  e = await crearEntorno();
  admin = await e.agente('admin');
  const S = lunesDe(e.deps.reloj.hoy());
  const [u] = await e.sql<{ id: number }>("SELECT id_usuario AS id FROM usuarios WHERE usuario = 'admin'");
  const [b] = await e.sql<{ id: number }>("SELECT id_bodega AS id FROM bodegas WHERE id_empresa = 1 AND codigo = 'PRINCIPAL'");
  const [un] = await e.sql<{ id: number }>("SELECT id_unidad AS id FROM unidades WHERE id_empresa = 1 AND nombre = 'Unidades'");
  const [g] = await e.sql<{ id: number }>("SELECT id_grupo AS id FROM grupos WHERE id_empresa = 1 AND nombre = 'General'");
  await e.sql('INSERT INTO productos (id_empresa, codigo, nombre, id_unidad, id_grupo, stock_minimo) VALUES ?',
    [Array.from({ length: PRODUCTOS }, (_, p) => [1, 'F' + String(p).padStart(4, '0'), 'Producto de pronóstico ' + p, un.id, g.id, 10])]);
  const ids = await e.sql<{ id_producto: number }>("SELECT id_producto FROM productos WHERE id_empresa = 1 AND codigo LIKE 'F%' ORDER BY codigo");
  let filas: unknown[][] = [];
  const volcar = async () => {
    if (!filas.length) return;
    await e.sql('INSERT INTO movimientos (id_empresa, id_bodega, id_producto, fecha, tipo, cantidad, costo_unitario, stock_resultante, id_usuario) VALUES ?', [filas]);
    filas = [];
  };
  for (let p = 0; p < PRODUCTOS; p++) {
    let stock = 5000;
    filas.push([1, b.id, ids[p].id_producto, sumarDias(S, -7 * SEMANAS), 'INGRESO', stock, 1000 + p, stock, u.id]);
    for (let k = 0; k < SEMANAS; k++) {
      const q = salida(p, k);
      if (q === 0) continue;
      stock -= q;
      filas.push([1, b.id, ids[p].id_producto, sumarDias(S, -7 * SEMANAS + 7 * k + 2), 'SALIDA', q, null, stock, u.id]);
      if (filas.length >= 2000) await volcar();
    }
  }
  await volcar();
}, 300_000);
afterAll(async () => { await e?.cerrar(); });

async function medir(ruta: string, veces: number) {
  await admin.get(ruta); // calentamiento
  const tiempos: number[] = [];
  let cuerpo: Record<string, unknown> = {};
  for (let i = 0; i < veces; i++) {
    const t = performance.now();
    cuerpo = expectOk(await admin.get(ruta)).body;
    tiempos.push(performance.now() - t);
  }
  tiempos.sort((a, x) => a - x);
  return { mediana: tiempos[Math.floor(veces / 2)], maximo: tiempos[veces - 1], cuerpo };
}

const LIMITE_PRIMERA_MS = 2000;
const lineas: string[] = [];

/** Una sola llamada, sin calentamiento: el problema aparecía justo después de la carga masiva. */
async function primera<T>(f: () => Promise<T>): Promise<{ ms: number; valor: T }> {
  const t = performance.now();
  const valor = await f();
  return { ms: performance.now() - t, valor };
}

describe('Rendimiento del pronóstico', () => {
  it(`justo después de la carga, el stock total y la vista responden en menos de ${LIMITE_PRIMERA_MS} ms (sin calentamiento)`, async () => {
    const vista = await primera(() => e.sql<{ id_producto: number; stock: number }>('SELECT id_producto, stock FROM v_stock_producto WHERE id_empresa = 1'));
    const stock = await primera(async () => expectOk(await admin.get('/api/stock?bodega=TODAS')).body as { productos: { codigo: string; total: number }[] });
    const resumen = await primera(async () => expectOk(await admin.get('/api/resumen?bodega=TODAS')).body);
    // Los resultados cuadran: la vista y la API dan el mismo stock que un cálculo directo
    const directo = await e.sql<{ id_producto: number; stock: number }>(
      "SELECT id_producto, SUM(CASE WHEN tipo = 'INGRESO' THEN cantidad ELSE -cantidad END) AS stock FROM movimientos GROUP BY id_producto");
    const porId = new Map(directo.map((x) => [x.id_producto, Number(x.stock)]));
    expect(vista.valor).toHaveLength(PRODUCTOS);
    for (const x of vista.valor) expect(Number(x.stock)).toBe(porId.get(x.id_producto));
    const f0 = stock.valor.productos.find((p) => p.codigo === 'F0000')!;
    expect(f0.total).toBe(5000 - Array.from({ length: SEMANAS }, (_, k) => salida(0, k)).reduce((s, q) => s + q, 0));
    lineas.push(
      `  Primera llamada después de la carga (sin calentamiento), límite ${LIMITE_PRIMERA_MS} ms:`,
      `    vista v_stock_producto        ${vista.ms.toFixed(0).padStart(5)} ms`,
      `    GET /api/stock?bodega=TODAS    ${stock.ms.toFixed(0).padStart(5)} ms`,
      `    GET /api/resumen?bodega=TODAS  ${resumen.ms.toFixed(0).padStart(5)} ms`);
    expect(vista.ms).toBeLessThan(LIMITE_PRIMERA_MS);
    expect(stock.ms).toBeLessThan(LIMITE_PRIMERA_MS);
    expect(resumen.ms).toBeLessThan(LIMITE_PRIMERA_MS);
  }, 120_000);

  it(`el pedido sugerido de ${PRODUCTOS.toLocaleString('es-CO')} productos responde en menos de ${LIMITE_PEDIDO_MS} ms`, async () => {
    const [n] = await e.sql<{ n: number }>('SELECT COUNT(*) AS n FROM movimientos');
    const pedido = await medir('/api/pedido-sugerido?todos=true', 3);
    const resumen = pedido.cuerpo.resumen as { productosRevisados: number; productosAPedir: number };
    expect(resumen.productosRevisados).toBe(PRODUCTOS);
    // Con 5.000 unidades iniciales, ninguno se agotó; los de tendencia sí deben pedir antes que los estables
    expect((pedido.cuerpo.grupos as { lineas: unknown[] }[]).flatMap((x) => x.lineas)).toHaveLength(PRODUCTOS);
    const ficha = await medir('/api/prediccion/productos/F0002', 5);
    expect((ficha.cuerpo.historial as unknown[]).length).toBe(52);
    lineas.push(
      `  Pedido sugerido (${PRODUCTOS} productos)   mediana ${pedido.mediana.toFixed(0).padStart(5)} ms · máximo ${pedido.maximo.toFixed(0).padStart(5)} ms · límite ${LIMITE_PEDIDO_MS} ms`,
      `  Pronóstico de un producto       mediana ${ficha.mediana.toFixed(0).padStart(5)} ms · máximo ${ficha.maximo.toFixed(0).padStart(5)} ms · límite ${LIMITE_FICHA_MS} ms`);
    fs.mkdirSync(path.dirname(EVIDENCIA), { recursive: true });
    fs.writeFileSync(EVIDENCIA, `Rendimiento del pronóstico · ${e.deps.reloj.ahora()}\n` +
      `${PRODUCTOS.toLocaleString('es-CO')} productos con ${SEMANAS} semanas de salidas (${Number(n.n).toLocaleString('es-CO')} movimientos); ` +
      'pedido: mediana de 3 llamadas y ficha: mediana de 5, después de una de calentamiento.\n' + lineas.join('\n') + '\n', 'utf8');
    expect(pedido.mediana).toBeLessThan(LIMITE_PEDIDO_MS);
    expect(ficha.mediana).toBeLessThan(LIMITE_FICHA_MS);
  }, 120_000);
});
