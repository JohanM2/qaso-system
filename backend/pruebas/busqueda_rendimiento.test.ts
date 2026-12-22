// Rendimiento de GET /api/productos/sugerencias?texto= con un catálogo grande.
// 10.000 productos con nombres parecidos a los de una ferretería (muchos comparten palabras) y 40.000 movimientos.
// Cada búsqueda debe responder, en la mediana de 9 llamadas, en menos de 100 ms: también las que no encuentran nada
// y tienen que armar el vocabulario para «¿Quiso decir…?». Los tiempos quedan en
// pruebas/resultados/rendimiento_busqueda.txt (evidencia).
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type TestAgent from 'supertest/lib/agent.js';
import { codigoInterno } from '../src/modulos/codigos_barras.js';
import { crearEntorno, expectOk, type Entorno } from './ayuda.js';

const PRODUCTOS = 10_000;
const MOVIMIENTOS_POR_PRODUCTO = 4;
const LIMITE_MS = 100;
const EVIDENCIA = path.join(import.meta.dirname, 'resultados', 'rendimiento_busqueda.txt');

const COSAS = ['Tornillo', 'Tuerca', 'Arandela', 'Clavo', 'Martillo', 'Destornillador', 'Llave', 'Alicate', 'Cinta', 'Pintura', 'Brocha',
  'Rodillo', 'Lija', 'Pegante', 'Silicona', 'Guante', 'Casco', 'Gafas', 'Manguera', 'Tubo', 'Codo', 'Válvula', 'Cable', 'Bombillo',
  'Interruptor', 'Enchufe', 'Candado', 'Bisagra', 'Cerrojo', 'Disco'];
const MATERIALES = ['de acero', 'galvanizado', 'inoxidable', 'de bronce', 'de cobre', 'plástico', 'de madera', 'de nitrilo', 'de PVC',
  'de aluminio', 'negro', 'blanco', 'rojo', 'industrial', 'reforzado', 'eléctrico', 'hidráulico', 'térmico', 'de látex', 'de caucho'];
const MEDIDAS = ['1/4"', '3/8"', '1/2"', '3/4"', '1"', '2"', '5 mm', '8 mm', '10 mm', '12 mm', '1 m', '5 m', '10 m', 'pequeño', 'mediano',
  'grande', 'x 100'];
const GRUPOS = ['Tornillería', 'Herramientas', 'Pinturas', 'Seguridad', 'Plomería', 'Eléctricos', 'Cerrajería', 'Adhesivos', 'Abrasivos', 'General'];

let e: Entorno;
let admin: TestAgent;

beforeAll(async () => {
  e = await crearEntorno();
  admin = await e.agente('admin');
  const H = e.deps.reloj.hoy();
  const ahora = e.deps.reloj.ahora();
  await e.sql('INSERT IGNORE INTO grupos (id_empresa, nombre) VALUES ?', [GRUPOS.map((g) => [1, g])]);
  await e.sql("INSERT IGNORE INTO unidades (id_empresa, nombre) VALUES (1, 'Unidades')");
  const grupos = await e.sql<{ id_grupo: number; nombre: string }>('SELECT id_grupo, nombre FROM grupos WHERE id_empresa = 1');
  const [unidad] = await e.sql<{ id_unidad: number }>("SELECT id_unidad FROM unidades WHERE id_empresa = 1 AND nombre = 'Unidades'");
  const [usuario] = await e.sql<{ id_usuario: number }>("SELECT id_usuario FROM usuarios WHERE usuario = 'admin'");
  const idGrupo = (n: string) => grupos.find((g) => g.nombre === n)!.id_grupo;

  // Nombres con una regla fija (siempre los mismos): cosa + material + medida, sin repetir
  let filas: unknown[][] = [];
  for (let i = 0; i < PRODUCTOS; i++) {
    const cosa = COSAS[i % COSAS.length];
    const material = MATERIALES[Math.floor(i / COSAS.length) % MATERIALES.length];
    const medida = MEDIDAS[Math.floor(i / (COSAS.length * MATERIALES.length)) % MEDIDAS.length];
    const vuelta = Math.floor(i / (COSAS.length * MATERIALES.length * MEDIDAS.length));
    const nombre = `${cosa} ${material} ${medida}` + (vuelta ? ` modelo ${vuelta + 1}` : '');
    filas.push([1, 'C' + String(i).padStart(5, '0'), i % 3 === 0 ? codigoInterno(i + 1) : null, nombre, unidad.id_unidad,
      idGrupo(GRUPOS[i % GRUPOS.length]), 5, true, usuario.id_usuario, ahora]);
    if (filas.length === 1000) {
      await e.sql('INSERT INTO productos (id_empresa, codigo, codigo_barras, nombre, id_unidad, id_grupo, stock_minimo, activo, creado_por, creado_en) VALUES ?', [filas]);
      filas = [];
    }
  }
  const ids = await e.sql<{ id_producto: number }>('SELECT id_producto FROM productos WHERE id_empresa = 1 ORDER BY id_producto');
  const [bodega] = await e.sql<{ id_bodega: number }>("SELECT id_bodega FROM bodegas WHERE id_empresa = 1 AND codigo = 'PRINCIPAL'");
  for (const [k, { id_producto }] of ids.entries()) {
    for (let j = 0; j < MOVIMIENTOS_POR_PRODUCTO; j++) {
      const entrada = j % 2 === 0;
      filas.push([1, bodega.id_bodega, id_producto, H, entrada ? 'INGRESO' : 'SALIDA', entrada ? 10 + (k % 7) : 3, entrada ? 1000 : null, null, 0, usuario.id_usuario]);
    }
    if (filas.length >= 4000) {
      await e.sql('INSERT INTO movimientos (id_empresa, id_bodega, id_producto, fecha, tipo, cantidad, costo_unitario, motivo, stock_resultante, id_usuario) VALUES ?', [filas]);
      filas = [];
    }
  }
  if (filas.length) await e.sql('INSERT INTO movimientos (id_empresa, id_bodega, id_producto, fecha, tipo, cantidad, costo_unitario, motivo, stock_resultante, id_usuario) VALUES ?', [filas]);
}, 300_000);
afterAll(async () => { await e?.cerrar(); });

async function medir(consulta: Record<string, string>) {
  await admin.get('/api/productos/sugerencias').query(consulta); // calentamiento
  const tiempos: number[] = [];
  let cuerpo: { productos: { codigo: string; cantidad?: number }[]; hayMas: boolean; quisoDecir: string | null } = { productos: [], hayMas: false, quisoDecir: null };
  for (let i = 0; i < 9; i++) {
    const t = performance.now();
    cuerpo = expectOk(await admin.get('/api/productos/sugerencias').query(consulta)).body;
    tiempos.push(performance.now() - t);
  }
  tiempos.sort((a, b) => a - b);
  return { mediana: tiempos[4], maximo: tiempos[8], cuerpo };
}

describe('Rendimiento de la búsqueda de productos', () => {
  it(`responde en menos de ${LIMITE_MS} ms con ${PRODUCTOS.toLocaleString('es-CO')} productos`, async () => {
    expect((await e.sql<{ n: number }>('SELECT COUNT(*) AS n FROM productos'))[0].n).toBe(PRODUCTOS);
    const barras = codigoInterno(4_000);
    const casos: [string, Record<string, string>, (c: Awaited<ReturnType<typeof medir>>['cuerpo']) => void][] = [
      ['Una palabra frecuente, con stock', { texto: 'tornillo', bodega: 'PRINCIPAL' }, (c) => { expect(c.productos).toHaveLength(12); expect(c.hayMas).toBe(true); expect(c.productos[0].cantidad).toBeGreaterThan(0); }],
      // «Tornillo de acero 1/2"» (i = 1200) primero: tiene las tres palabras al comienzo de una palabra. Después,
      // «Destornillador de acero 1/2"» (i = 1205) y los del grupo «Tornillería» de acero y de 1/2"
      ['Tres palabras en desorden', { texto: '1/2 acero tornill', bodega: 'PRINCIPAL' }, (c) => {
        expect(c.productos[0].codigo).toBe('C01200');
        expect(c.productos.map((p) => p.codigo)).toContain('C01205');
      }],
      ['Código exacto', { texto: 'C04567' }, (c) => expect(c.productos[0].codigo).toBe('C04567')],
      ['Código de barras exacto', { texto: barras }, (c) => expect(c.productos[0].codigo).toBe('C03999')],
      ['Dos letras', { texto: 'ca', bodega: 'TODAS' }, (c) => expect(c.productos).toHaveLength(12)],
      ['Con un error («¿Quiso decir…?»)', { texto: 'tornilo galvanisado' }, (c) => expect(c.quisoDecir).toBe('tornillo galvanizado')],
      ['Sin resultados ni sugerencia', { texto: 'xyzqw' }, (c) => { expect(c.productos).toHaveLength(0); expect(c.quisoDecir).toBeNull(); }]
    ];
    const lineas: string[] = [];
    for (const [nombre, consulta, revisar] of casos) {
      const r = await medir(consulta);
      revisar(r.cuerpo);
      lineas.push(`  ${nombre.padEnd(36)} mediana ${r.mediana.toFixed(1).padStart(6)} ms · máximo ${r.maximo.toFixed(1).padStart(6)} ms`);
      expect(r.mediana, nombre).toBeLessThan(LIMITE_MS);
    }
    fs.mkdirSync(path.dirname(EVIDENCIA), { recursive: true });
    fs.writeFileSync(EVIDENCIA, `Rendimiento de la búsqueda de productos (GET /api/productos/sugerencias?texto=) · ${e.deps.reloj.ahora()}\n` +
      `${PRODUCTOS.toLocaleString('es-CO')} productos y ${(PRODUCTOS * MOVIMIENTOS_POR_PRODUCTO).toLocaleString('es-CO')} movimientos; ` +
      '9 llamadas por caso después de una de calentamiento.\n' +
      `Límite: mediana menor que ${LIMITE_MS} ms.\n` + lineas.join('\n') + '\n', 'utf8');
  }, 120_000);
});
