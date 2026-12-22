// Elegir un producto escribiendo parte de su nombre o de su código.
// Busca cada palabra en el nombre, el código, el grupo y el comienzo del código de barras, en cualquier orden y
// sin importar mayúsculas ni tildes (la intercalación utf8mb4_0900_ai_ci de MySQL compara así).
// Orden: código o código de barras exacto; código que empieza por lo escrito; nombre que empieza por lo escrito;
// después, los que tienen más palabras escritas al comienzo de una palabra del nombre. Si empatan, por nombre.
import { consultar, patronLike, type Ejecutor } from '../bd.js';
import { SQL_DELTA, SQL_PRODUCTOS, aProducto, redondear, type Producto } from '../modulos/inventario_comun.js';
import { MIN_LETRAS_CORREGIR, corregirTexto, palabrasDe, separarPalabras, vocabulario } from './texto.js';

export const MAX_SUGERENCIAS = 12;

export interface OpcionesBusqueda {
  /** Incluir los productos inactivos (marcados). Por defecto, solo los activos. */
  inactivos?: boolean;
  limite?: number;
  /** Probar el «¿Quiso decir…?» si nada coincide. Por defecto, sí. */
  corregir?: boolean;
}

export interface ResultadoBusqueda {
  productos: Producto[];
  /** Hay más productos que coinciden: conviene escribir algo más. */
  hayMas: boolean;
  /** Texto corregido con el que se encontraron los productos, si lo escrito no encontró nada. */
  quisoDecir: string | null;
}

/** Productos de la empresa cuyo nombre, código, grupo o código de barras contienen todas las palabras. */
export async function buscarPorPalabras(ej: Ejecutor, idEmpresa: number, palabras: string[], op: OpcionesBusqueda = {}): Promise<{ productos: Producto[]; hayMas: boolean }> {
  if (palabras.length === 0) return { productos: [], hayMas: false };
  const limite = op.limite ?? MAX_SUGERENCIAS;
  const texto = palabras.join(' ');
  let sql = op.inactivos ? '' : ' AND p.activo = 1';
  const params: (string | number)[] = [];
  for (const p of palabras) {
    sql += ' AND (p.nombre LIKE ? OR p.codigo LIKE ? OR g.nombre LIKE ? OR p.codigo_barras LIKE ?)';
    const contiene = patronLike(p);
    params.push(contiene, contiene, contiene, patronLike(p, 'empieza'));
  }
  // Después del código y del comienzo del nombre, primero los que tienen más palabras al comienzo de una palabra del
  // nombre («tornillo» va antes en «Tornillo de acero» que en «Destornillador»). El límite es un número de este código
  // (no viene de la solicitud): va en el texto de la consulta.
  sql += ' ORDER BY CASE WHEN p.codigo = ? OR p.codigo_barras = ? THEN 0 WHEN p.codigo LIKE ? THEN 1 WHEN p.nombre LIKE ? THEN 2 ELSE 3 END, (' +
    palabras.map(() => '(p.nombre LIKE ? OR p.nombre LIKE ?)').join(' + ') + `) DESC, p.nombre, p.codigo LIMIT ${Math.trunc(limite) + 1}`;
  const empieza = patronLike(texto, 'empieza');
  params.push(texto, texto, empieza, empieza);
  for (const p of palabras) params.push(patronLike(p, 'empieza'), '%' + patronLike(' ' + p, 'empieza'));
  const lista = await productosDe(ej, idEmpresa, sql, params);
  return { productos: lista.slice(0, limite), hayMas: lista.length > limite };
}

const productosDe = async (ej: Ejecutor, idEmpresa: number, filtro: string, params: (string | number)[]) =>
  (await consultar<Parameters<typeof aProducto>[0]>(ej, SQL_PRODUCTOS + filtro, [idEmpresa, ...params])).map(aProducto);

/**
 * Busca productos por texto. Si nada coincide, prueba con el texto corregido («¿Quiso decir…?»): el vocabulario son
 * las palabras de los nombres y de los grupos de los productos de la empresa.
 */
export async function buscarProductos(ej: Ejecutor, idEmpresa: number, texto: string, op: OpcionesBusqueda = {}): Promise<ResultadoBusqueda> {
  const { normales: palabras, escritas } = separarPalabras(texto);
  const r = await buscarPorPalabras(ej, idEmpresa, palabras, op);
  if (r.productos.length > 0 || palabras.length === 0 || op.corregir === false) return { ...r, quisoDecir: null };
  // Solo se corrigen palabras de 4 letras o más: si no hay ninguna, no hace falta leer el vocabulario
  // («oc 12» o «R-3» en el buscador general no leen los nombres de todos los productos)
  if (!palabras.some((p) => p.length >= MIN_LETRAS_CORREGIR)) return { ...r, quisoDecir: null };
  const filas = await consultar<{ nombre: string; grupo: string; codigo: string }>(ej,
    'SELECT p.nombre, g.nombre AS grupo, p.codigo FROM productos p JOIN grupos g ON g.id_grupo = p.id_grupo WHERE p.id_empresa = ?' +
    (op.inactivos ? '' : ' AND p.activo = 1'), [idEmpresa]);
  const voc = vocabulario(filas.flatMap((f) => [f.nombre, f.grupo]));
  const corregido = corregirTexto(palabras, voc, filas.map((f) => f.codigo), escritas);
  if (!corregido) return { productos: [], hayMas: false, quisoDecir: null };
  const r2 = await buscarPorPalabras(ej, idEmpresa, palabrasDe(corregido), op);
  return r2.productos.length > 0 ? { ...r2, quisoDecir: corregido } : { productos: [], hayMas: false, quisoDecir: null };
}

/**
 * Stock de unos productos: en una bodega o, sin bodega, sumando todas las de la empresa. Solo suma los movimientos
 * de esos productos (índice ix_mov_producto), no los de toda la empresa.
 */
export async function stockDeProductos(ej: Ejecutor, idEmpresa: number, ids: number[], idBodega: number | null): Promise<Map<number, number>> {
  if (ids.length === 0) return new Map();
  const filas = await consultar<{ id_producto: number; stock: number }>(ej,
    `SELECT m.id_producto, SUM(${SQL_DELTA}) AS stock FROM movimientos m WHERE m.id_empresa = ? AND m.id_producto IN (${ids.map(() => '?').join(', ')})` +
    (idBodega === null ? '' : ' AND m.id_bodega = ?') + ' GROUP BY m.id_producto',
    [idEmpresa, ...ids, ...(idBodega === null ? [] : [idBodega])]);
  return new Map(filas.map((f) => [f.id_producto, Math.max(0, redondear(Number(f.stock)))]));
}
