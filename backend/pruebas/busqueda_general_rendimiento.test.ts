// Rendimiento del buscador general GET /api/busqueda con una empresa grande:
// 10.000 productos (40.000 movimientos), 5.000 documentos (2.000 órdenes de compra, 1.500 recepciones, 1.000 traslados y
// 500 conteos), 300 proveedores y 50 usuarios. Cada búsqueda debe responder, en la mediana de 9 llamadas, en menos de
// 100 ms. Los tiempos quedan en pruebas/resultados/rendimiento_busqueda_general.txt (evidencia).
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type TestAgent from 'supertest/lib/agent.js';
import { crearEntorno, expectOk, type Entorno } from './ayuda.js';

const PRODUCTOS = 10_000;
const MOVIMIENTOS_POR_PRODUCTO = 4;
const DOCUMENTOS = { ordenes: 2_000, recepciones: 1_500, traslados: 1_000, conteos: 500 };
const PROVEEDORES = 300;
const USUARIOS = 50;
// QASO_LIMITE_PRUEBA_MS solo sirve para revisar las repeticiones y el diagnóstico con un límite más bajo
const LIMITE_MS = Number(process.env.QASO_LIMITE_PRUEBA_MS) || 100;
const EVIDENCIA = path.join(import.meta.dirname, 'resultados', 'rendimiento_busqueda_general.txt');

const COSAS = ['Tornillo', 'Tuerca', 'Arandela', 'Clavo', 'Martillo', 'Destornillador', 'Llave', 'Alicate', 'Cinta', 'Pintura', 'Brocha',
  'Rodillo', 'Lija', 'Pegante', 'Silicona', 'Guante', 'Casco', 'Gafas', 'Manguera', 'Tubo', 'Codo', 'Válvula', 'Cable', 'Bombillo',
  'Interruptor', 'Enchufe', 'Candado', 'Bisagra', 'Cerrojo', 'Disco'];
const MATERIALES = ['de acero', 'galvanizado', 'inoxidable', 'de bronce', 'de cobre', 'plástico', 'de madera', 'de nitrilo', 'de PVC',
  'de aluminio', 'negro', 'blanco', 'rojo', 'industrial', 'reforzado', 'eléctrico', 'hidráulico', 'térmico', 'de látex', 'de caucho'];
const MEDIDAS = ['1/4"', '3/8"', '1/2"', '3/4"', '1"', '2"', '5 mm', '8 mm', '10 mm', '12 mm', '1 m', '5 m', '10 m', 'pequeño', 'mediano',
  'grande', 'x 100'];
const CIUDADES = ['Andina', 'del Norte', 'del Sur', 'Central', 'del Caribe', 'del Pacífico', 'de Oriente', 'Llanera', 'Cafetera', 'Paisa'];
const TIPOS = ['Distribuidora', 'Ferretería', 'Suministros', 'Importadora', 'Comercializadora', 'Depósito'];

let e: Entorno;
let admin: TestAgent;

/** Inserta filas de a 1.000 (una sola consulta por bloque). */
async function insertar(tabla: string, columnas: string[], filas: unknown[][]): Promise<void> {
  for (let i = 0; i < filas.length; i += 1000) {
    await e.sql(`INSERT INTO ${tabla} (${columnas.join(', ')}) VALUES ?`, [filas.slice(i, i + 1000)]);
  }
}

beforeAll(async () => {
  e = await crearEntorno();
  admin = await e.agente('admin');
  const H = e.deps.reloj.hoy();
  const ahora = e.deps.reloj.ahora();
  await e.sql("INSERT IGNORE INTO grupos (id_empresa, nombre) VALUES (1, 'Ferretería')");
  await e.sql("INSERT IGNORE INTO unidades (id_empresa, nombre) VALUES (1, 'Unidades')");
  await e.sql("INSERT INTO bodegas (id_empresa, codigo, nombre) VALUES (1, 'NORTE', 'Bodega norte')");
  const [grupo] = await e.sql<{ id_grupo: number }>("SELECT id_grupo FROM grupos WHERE id_empresa = 1 AND nombre = 'Ferretería'");
  const [unidad] = await e.sql<{ id_unidad: number }>("SELECT id_unidad FROM unidades WHERE id_empresa = 1 AND nombre = 'Unidades'");
  const [usuario] = await e.sql<{ id_usuario: number }>("SELECT id_usuario FROM usuarios WHERE usuario = 'admin'");
  const bodegas = await e.sql<{ id_bodega: number; codigo: string }>('SELECT id_bodega, codigo FROM bodegas WHERE id_empresa = 1');
  const principal = bodegas.find((b) => b.codigo === 'PRINCIPAL')!.id_bodega;
  const norte = bodegas.find((b) => b.codigo === 'NORTE')!.id_bodega;

  // Productos: cosa + material + medida (siempre los mismos nombres), con 4 movimientos cada uno
  const productos: unknown[][] = [];
  for (let i = 0; i < PRODUCTOS; i++) {
    const cosa = COSAS[i % COSAS.length];
    const material = MATERIALES[Math.floor(i / COSAS.length) % MATERIALES.length];
    const medida = MEDIDAS[Math.floor(i / (COSAS.length * MATERIALES.length)) % MEDIDAS.length];
    const vuelta = Math.floor(i / (COSAS.length * MATERIALES.length * MEDIDAS.length));
    productos.push([1, 'C' + String(i).padStart(5, '0'), `${cosa} ${material} ${medida}` + (vuelta ? ` modelo ${vuelta + 1}` : ''),
      unidad.id_unidad, grupo.id_grupo, 5, true, usuario.id_usuario, ahora]);
  }
  await insertar('productos', ['id_empresa', 'codigo', 'nombre', 'id_unidad', 'id_grupo', 'stock_minimo', 'activo', 'creado_por', 'creado_en'], productos);
  const ids = await e.sql<{ id_producto: number }>('SELECT id_producto FROM productos WHERE id_empresa = 1 ORDER BY id_producto');
  const movimientos: unknown[][] = [];
  for (const [k, { id_producto }] of ids.entries()) {
    for (let j = 0; j < MOVIMIENTOS_POR_PRODUCTO; j++) {
      const entrada = j % 2 === 0;
      movimientos.push([1, principal, id_producto, H, entrada ? 'INGRESO' : 'SALIDA', entrada ? 10 + (k % 7) : 3, entrada ? 1000 : null, null, 0, usuario.id_usuario]);
    }
  }
  await insertar('movimientos', ['id_empresa', 'id_bodega', 'id_producto', 'fecha', 'tipo', 'cantidad', 'costo_unitario', 'motivo', 'stock_resultante', 'id_usuario'], movimientos);

  // Proveedores, usuarios y documentos (los números los pone la base de datos: numero = 0)
  const proveedores: unknown[][] = [];
  for (let i = 0; i < PROVEEDORES; i++) {
    proveedores.push([1, String(900_000_000 + i * 7), `${TIPOS[i % TIPOS.length]} ${CIUDADES[Math.floor(i / TIPOS.length) % CIUDADES.length]} ${i + 1}`,
      `Contacto ${i + 1}`]);
  }
  await insertar('proveedores', ['id_empresa', 'nit', 'nombre', 'contacto'], proveedores);
  const [prov] = await e.sql<{ id_proveedor: number }>('SELECT MIN(id_proveedor) AS id_proveedor FROM proveedores WHERE id_empresa = 1');
  const usuarios: unknown[][] = [];
  for (let i = 0; i < USUARIOS; i++) usuarios.push([1, 'bodeguero.' + (i + 1), 'Bodeguero número ' + (i + 1), 2, true]);
  await insertar('usuarios', ['id_empresa', 'usuario', 'nombre', 'id_rol', 'activo'], usuarios);
  const fila = (n: number, extra: unknown[]) => [1, 0, ...extra, n];
  await insertar('ordenes_compra', ['id_empresa', 'numero', 'id_proveedor', 'id_bodega', 'fecha', 'estado', 'id_usuario'],
    Array.from({ length: DOCUMENTOS.ordenes }, (_, i) => fila(usuario.id_usuario, [prov.id_proveedor + (i % PROVEEDORES), principal, H, 'BORRADOR'])));
  await insertar('recepciones', ['id_empresa', 'numero', 'id_proveedor', 'id_bodega', 'fecha', 'documento_proveedor', 'id_usuario'],
    Array.from({ length: DOCUMENTOS.recepciones }, (_, i) => fila(usuario.id_usuario, [prov.id_proveedor + (i % PROVEEDORES), principal, H, 'FV-' + String(i + 1).padStart(6, '0')])));
  await insertar('traslados', ['id_empresa', 'numero', 'id_bodega_origen', 'id_bodega_destino', 'fecha', 'estado', 'id_usuario'],
    Array.from({ length: DOCUMENTOS.traslados }, () => fila(usuario.id_usuario, [principal, norte, H, 'EN_TRANSITO'])));
  await insertar('conteos', ['id_empresa', 'numero', 'id_bodega', 'estado', 'bodega_abierta', 'id_usuario_anula', 'anulado_en', 'motivo_anulacion', 'id_usuario'],
    Array.from({ length: DOCUMENTOS.conteos }, () => fila(usuario.id_usuario, [norte, 'ANULADO', null, usuario.id_usuario, ahora, 'Conteo de prueba'])));
  // Parte C: los productos de cada documento (3 por orden, 2 por recepción y 2 por traslado) y observaciones en las
  // órdenes, para que «Buscar…» de cada lista tenga dónde buscar
  const idsOrdenes = await e.sql<{ id_orden: number; numero: number }>('SELECT id_orden, numero FROM ordenes_compra WHERE id_empresa = 1 ORDER BY numero');
  await insertar('ordenes_compra_detalle', ['id_empresa', 'id_orden', 'id_producto', 'cantidad', 'costo_unitario'],
    idsOrdenes.flatMap((o, i) => [0, 1, 2].map((j) => [1, o.id_orden, ids[(i * 3 + j) % PRODUCTOS].id_producto, 5, 1000])));
  await e.sql("UPDATE ordenes_compra SET observaciones = CONCAT('Pedido de la semana ', numero DIV 10) WHERE id_empresa = 1 AND numero % 10 = 0");
  const idsRecepciones = await e.sql<{ id_recepcion: number }>('SELECT id_recepcion FROM recepciones WHERE id_empresa = 1 ORDER BY numero');
  await insertar('recepciones_detalle', ['id_empresa', 'id_recepcion', 'id_producto', 'id_detalle_orden', 'cantidad', 'costo_unitario'],
    idsRecepciones.flatMap((r, i) => [0, 1].map((j) => [1, r.id_recepcion, ids[(i * 2 + j + 5000) % PRODUCTOS].id_producto, null, 2, 1000])));
  const idsTraslados = await e.sql<{ id_traslado: number }>('SELECT id_traslado FROM traslados WHERE id_empresa = 1 ORDER BY numero');
  await insertar('movimientos', ['id_empresa', 'id_bodega', 'id_producto', 'fecha', 'tipo', 'cantidad', 'costo_unitario', 'motivo', 'stock_resultante', 'id_usuario', 'id_traslado'],
    idsTraslados.flatMap((t, i) => [0, 1].map((j) => [1, principal, ids[(i * 2 + j + 7000) % PRODUCTOS].id_producto, H, 'TRASLADO_SALIDA', 1, null, null, 0, usuario.id_usuario, t.id_traslado])));
  // Estadísticas al día, como después de ANALYZE en el servidor
  await e.sql('ANALYZE TABLE productos, movimientos, proveedores, usuarios, ordenes_compra, ordenes_compra_detalle, recepciones, recepciones_detalle, traslados, conteos');
}, 300_000);
afterAll(async () => { await e?.cerrar(); });

type Cuerpo = { productos: { codigo: string }[]; documentos: { numero: string }[]; proveedores: { nombre: string }[]; usuarios?: { usuario: string }[]; quisoDecir: string | null };

async function medir(consulta: Record<string, string>) {
  await admin.get('/api/busqueda').query(consulta); // calentamiento
  const tiempos: number[] = [];
  let cuerpo = {} as Cuerpo;
  for (let i = 0; i < 9; i++) {
    const t = performance.now();
    cuerpo = expectOk(await admin.get('/api/busqueda').query(consulta)).body;
    tiempos.push(performance.now() - t);
  }
  tiempos.sort((a, b) => a - b);
  return { mediana: tiempos[4], maximo: tiempos[8], cuerpo };
}

// Medidas repetidas: dos veces, justo después de las pruebas de db/, el primer
// caso dio más de 1 s y no se pudo repetir a mano (17 a 25 ms en 6 corridas). Si una medida pasa del límite, se espera 3 s y
// se mide otra vez, hasta 2 veces más: una lentitud de la aplicación seguiría en las tres; un computador ocupado con otra
// cosa, no. Todas las medianas y lo que hacía MySQL en ese momento quedan en el informe.
const REPETICIONES = 2;
const PAUSA_MS = 3_000;

async function medirConRepeticiones<T>(medida: () => Promise<{ mediana: number; maximo: number; cuerpo: T }>, nombre: string, diagnosticos: string[]) {
  let r = await medida();
  const medianas = [r.mediana];
  for (let i = 0; i < REPETICIONES && r.mediana >= LIMITE_MS; i++) {
    diagnosticos.push(...(await diagnostico(nombre, r.mediana)));
    await new Promise((listo) => setTimeout(listo, PAUSA_MS));
    r = await medida();
    medianas.push(r.mediana);
  }
  return { ...r, medianas };
}

const lineaMedida = (nombre: string, ancho: number, r: { mediana: number; maximo: number; medianas: number[] }) =>
  `  ${nombre.padEnd(ancho)} mediana ${r.mediana.toFixed(1).padStart(6)} ms · máximo ${r.maximo.toFixed(1).padStart(6)} ms` +
  (r.medianas.length > 1 ? ` · repetida: ${r.medianas.map((m) => m.toFixed(1)).join(' → ')} ms` : '');

/** Qué pasaba cuando una medida pasó del límite: una consulta mínima, las conexiones activas y el plan de dos consultas. */
async function diagnostico(nombre: string, mediana: number): Promise<string[]> {
  const t = performance.now();
  await e.sql('SELECT 1');
  const minima = performance.now() - t;
  const activas = await e.sql<{ tiempo: number; estado: string | null; consulta: string | null }>(
    "SELECT TIME AS tiempo, STATE AS estado, LEFT(INFO, 100) AS consulta FROM information_schema.PROCESSLIST WHERE COMMAND <> 'Sleep' AND ID <> CONNECTION_ID()");
  const ids = (await e.sql<{ id_producto: number }>("SELECT id_producto FROM productos WHERE id_empresa = 1 AND nombre LIKE '%tornillo%' ORDER BY nombre LIMIT 5"))
    .map((f) => f.id_producto);
  const [principal] = await e.sql<{ id_bodega: number }>("SELECT id_bodega FROM bodegas WHERE id_empresa = 1 AND codigo = 'PRINCIPAL'");
  const plan = async (sql: string, params: unknown[] = []) =>
    Object.values((await e.sql<Record<string, string>>('EXPLAIN ANALYZE ' + sql, params))[0]).join('').split('\n').map((l) => '      ' + l);
  return [
    `  «${nombre}»: mediana ${mediana.toFixed(1)} ms. SELECT 1 tardó ${minima.toFixed(1)} ms. Conexiones activas: ${activas.length}` +
      (activas.length ? ' → ' + activas.map((a) => `${a.tiempo} s ${a.estado ?? ''} ${a.consulta ?? ''}`.trim()).join(' | ') : ''),
    '    Plan del stock de los productos encontrados:',
    ...(await plan(`SELECT m.id_producto, SUM(m.cantidad) FROM movimientos m WHERE m.id_empresa = 1 AND m.id_producto IN (${ids.map(() => '?').join(', ')}) ` +
      'AND m.id_bodega = ? GROUP BY m.id_producto', [...ids, principal.id_bodega])),
    '    Plan de la búsqueda de productos:',
    ...(await plan("SELECT p.id_producto FROM productos p JOIN grupos g ON g.id_grupo = p.id_grupo WHERE p.id_empresa = 1 AND p.activo = 1 " +
      "AND (p.nombre LIKE '%tornillo%' OR p.codigo LIKE '%tornillo%' OR g.nombre LIKE '%tornillo%') ORDER BY p.nombre LIMIT 6"))
  ];
}

describe('Rendimiento del buscador general', () => {
  it(`responde en menos de ${LIMITE_MS} ms con ${PRODUCTOS.toLocaleString('es-CO')} productos y 5.000 documentos`, async () => {
    const [{ n }] = await e.sql<{ n: number }>('SELECT (SELECT COUNT(*) FROM ordenes_compra) + (SELECT COUNT(*) FROM recepciones) + ' +
      '(SELECT COUNT(*) FROM traslados) + (SELECT COUNT(*) FROM conteos) AS n');
    expect(Number(n)).toBe(5_000);
    const casos: [string, Record<string, string>, (c: Cuerpo) => void][] = [
      ['Una palabra frecuente, con stock', { texto: 'tornillo', bodega: 'PRINCIPAL' }, (c) => expect(c.productos).toHaveLength(5)],
      ['Una orden por su número («oc 1500»)', { texto: 'oc 1500' }, (c) => expect(c.documentos.map((d) => d.numero)).toEqual(['OC-001500'])],
      ['Solo un número («480»: los 4 tipos)', { texto: '480' }, (c) => expect(c.documentos.map((d) => d.numero)).toEqual(['OC-000480', 'R-000480', 'T-000480', 'CF-000480'])],
      ['Factura del proveedor', { texto: 'FV-001234' }, (c) => expect(c.documentos.map((d) => d.numero)).toEqual(['R-001234'])],
      ['Un proveedor por su nombre', { texto: 'distribuidora andina' }, (c) => expect(c.proveedores[0].nombre).toBe('Distribuidora Andina 1')],
      ['Un proveedor por su NIT', { texto: '900.000.700' }, (c) => expect(c.proveedores.map((p) => p.nombre)).toEqual(['Comercializadora de Oriente 101'])],
      ['Un usuario (ADMIN)', { texto: 'bodeguero 37' }, (c) => expect(c.usuarios!.map((u) => u.usuario)).toEqual(['bodeguero.37'])],
      ['Con un error («¿Quiso decir…?»)', { texto: 'tornilo galvanisado' }, (c) => expect(c.quisoDecir).toBe('tornillo galvanizado')],
      ['Sin resultados ni sugerencia', { texto: 'xyzqw' }, (c) => { expect(c.productos).toHaveLength(0); expect(c.quisoDecir).toBeNull(); }]
    ];
    const lineas: string[] = [];
    const diagnosticos: string[] = [];
    const resultados: [string, number][] = [];
    for (const [nombre, consulta, revisar] of casos) {
      const r = await medirConRepeticiones(() => medir(consulta), nombre, diagnosticos);
      revisar(r.cuerpo);
      lineas.push(lineaMedida(nombre, 38, r));
      resultados.push([nombre, r.mediana]);
    }
    // El informe se escribe antes de revisar los límites: si algo falla, queda cuánto dio cada caso
    fs.mkdirSync(path.dirname(EVIDENCIA), { recursive: true });
    fs.writeFileSync(EVIDENCIA, `Rendimiento del buscador general (GET /api/busqueda?texto=) · ${e.deps.reloj.ahora()}\n` +
      `${PRODUCTOS.toLocaleString('es-CO')} productos y ${(PRODUCTOS * MOVIMIENTOS_POR_PRODUCTO).toLocaleString('es-CO')} movimientos; ` +
      `5.000 documentos (${DOCUMENTOS.ordenes.toLocaleString('es-CO')} órdenes de compra, ${DOCUMENTOS.recepciones.toLocaleString('es-CO')} recepciones, ` +
      `${DOCUMENTOS.traslados.toLocaleString('es-CO')} traslados y ${DOCUMENTOS.conteos} conteos); ${PROVEEDORES} proveedores y ${USUARIOS} usuarios más.\n` +
      '9 llamadas por caso después de una de calentamiento, como ADMIN (también busca usuarios).\n' +
      `Límite: mediana menor que ${LIMITE_MS} ms. Si pasa, se mide otra vez ${PAUSA_MS / 1000} s después (hasta ${REPETICIONES} veces más).\n` +
      lineas.join('\n') + '\n' + (diagnosticos.length ? '\nDiagnóstico de las medidas repetidas:\n' + diagnosticos.join('\n') + '\n' : ''), 'utf8');
    for (const [nombre, mediana] of resultados) expect(mediana, nombre).toBeLessThan(LIMITE_MS);
  }, 180_000);
});

// «Buscar…» de cada lista con los mismos datos. Los resultados esperados se calculan con las
// reglas de los datos de arriba: la orden i (desde 0) tiene los productos 3i, 3i+1 y 3i+2; la recepción i, los productos
// 5000 + 2i y 5001 + 2i; el traslado i, los productos 7000 + 2i y 7001 + 2i. «Guante de nitrilo» son los productos
// 600m + 225 y «Disco de cobre», los 600m + 149.
describe('Rendimiento de «Buscar…» en las listas (parte C)', () => {
  const EVIDENCIA_LISTAS = path.join(import.meta.dirname, 'resultados', 'rendimiento_busqueda_listas.txt');

  async function medirLista(ruta: string, consulta: Record<string, string>) {
    await admin.get(ruta).query(consulta); // calentamiento
    const tiempos: number[] = [];
    let cuerpo: Record<string, { numero: string }[]> = {};
    for (let i = 0; i < 9; i++) {
      const t = performance.now();
      cuerpo = expectOk(await admin.get(ruta).query(consulta)).body;
      tiempos.push(performance.now() - t);
    }
    tiempos.sort((a, b) => a - b);
    return { mediana: tiempos[4], maximo: tiempos[8], cuerpo };
  }

  it(`cada búsqueda responde en menos de ${LIMITE_MS} ms con 5.000 documentos y sus productos`, async () => {
    const numeros = (c: Record<string, { numero: string }[]>, clave: string) => c[clave].map((x) => x.numero);
    const casos: [string, string, string, Record<string, string>, (n: string[]) => void][] = [
      ['Órdenes: un producto («guante nitrilo»)', '/api/ordenes-compra', 'ordenes', { texto: 'guante nitrilo' }, (n) => expect(n).toHaveLength(10)],
      ['Órdenes: un proveedor', '/api/ordenes-compra', 'ordenes', { texto: 'distribuidora andina' }, (n) => expect(n).toHaveLength(34)],
      ['Órdenes: su número («oc 1500»)', '/api/ordenes-compra', 'ordenes', { texto: 'oc 1500' }, (n) => expect(n).toEqual(['OC-001500'])],
      ['Órdenes: solo un número («480»)', '/api/ordenes-compra', 'ordenes', { texto: '480' }, (n) => expect(n).toContain('OC-000480')],
      ['Órdenes: nada coincide', '/api/ordenes-compra', 'ordenes', { texto: 'xyzqw' }, (n) => expect(n).toEqual([])],
      ['Recepciones: la factura', '/api/recepciones', 'recepciones', { texto: 'FV-001234' }, (n) => expect(n).toEqual(['R-001234'])],
      ['Recepciones: un producto', '/api/recepciones', 'recepciones', { texto: 'guante nitrilo' }, (n) => expect(n).toHaveLength(5)],
      ['Traslados: un producto («disco de cobre»)', '/api/traslados', 'traslados', { texto: 'disco de cobre' }, (n) => expect(n).toHaveLength(3)],
      ['Traslados: su número («t 999»)', '/api/traslados', 'traslados', { texto: 't 999' }, (n) => expect(n).toEqual(['T-000999'])],
      ['Conteos: su número («cf 250»)', '/api/conteos', 'conteos', { texto: 'cf 250' }, (n) => expect(n).toEqual(['CF-000250'])]
    ];
    const lineas: string[] = [];
    const diagnosticos: string[] = [];
    const resultados: [string, number][] = [];
    for (const [nombre, ruta, clave, consulta, revisar] of casos) {
      const r = await medirConRepeticiones(() => medirLista(ruta, consulta), nombre, diagnosticos);
      revisar(numeros(r.cuerpo, clave));
      lineas.push(lineaMedida(nombre, 42, r));
      resultados.push([nombre, r.mediana]);
    }
    fs.writeFileSync(EVIDENCIA_LISTAS, `Rendimiento de «Buscar…» en las listas (GET /api/ordenes-compra, /recepciones, /traslados y /conteos con texto) · ${e.deps.reloj.ahora()}\n` +
      `Los mismos datos del buscador general: ${PRODUCTOS.toLocaleString('es-CO')} productos; ${DOCUMENTOS.ordenes.toLocaleString('es-CO')} órdenes de compra ` +
      `(3 productos cada una), ${DOCUMENTOS.recepciones.toLocaleString('es-CO')} recepciones (2), ${DOCUMENTOS.traslados.toLocaleString('es-CO')} traslados (2) ` +
      `y ${DOCUMENTOS.conteos} conteos; ${PROVEEDORES} proveedores.\n` +
      '9 llamadas por caso después de una de calentamiento, como ADMIN. Cada respuesta trae la lista completa (máximo 500).\n' +
      `Límite: mediana menor que ${LIMITE_MS} ms. Si pasa, se mide otra vez ${PAUSA_MS / 1000} s después (hasta ${REPETICIONES} veces más).\n` +
      lineas.join('\n') + '\n' + (diagnosticos.length ? '\nDiagnóstico de las medidas repetidas:\n' + diagnosticos.join('\n') + '\n' : ''), 'utf8');
    for (const [nombre, mediana] of resultados) expect(mediana, nombre).toBeLessThan(LIMITE_MS);
  }, 180_000);
});
