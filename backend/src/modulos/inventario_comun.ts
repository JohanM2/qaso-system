// Reglas y consultas compartidas del inventario (portadas de Codigo.gs).
// Regla central: el stock no se guarda; es la suma de los movimientos de la bodega.
import { consultar, consultarUno, ejecutar, type Ejecutor } from '../bd.js';
import type { Alcance } from './bodegas_comun.js';
import { leerValorEscaneado } from './codigos_barras.js';

export const CANTIDAD_MAXIMA = 1_000_000_000;
export const MAX_CODIGO = 40;
export const MAX_NOMBRE = 100;
export const MAX_UNIDAD = 40;
export const MAX_GRUPO = 60;
export const MAX_OBSERVACIONES = 250;

export const MOTIVO_OTRO = 'Otro';
export const MOTIVOS_AJUSTE = ['Conteo físico', 'Daño', 'Vencimiento', 'Pérdida o robo', 'Devolución', 'Corrección de registro', MOTIVO_OTRO] as const;

export const TIPOS_MOVIMIENTO = ['INGRESO', 'SALIDA', 'AJUSTE_POSITIVO', 'AJUSTE_NEGATIVO', 'TRASLADO_ENTRADA', 'TRASLADO_SALIDA'] as const;
export type TipoMovimiento = (typeof TIPOS_MOVIMIENTO)[number];
/** Tipos que se registran directamente (los de traslado solo los crea el módulo de traslados). */
export const TIPOS_REGISTRABLES = ['INGRESO', 'SALIDA', 'AJUSTE_POSITIVO', 'AJUSTE_NEGATIVO'] as const;
export const TIPOS_ENTRADA: readonly string[] = ['INGRESO', 'AJUSTE_POSITIVO', 'TRASLADO_ENTRADA'];

/** Expresión SQL del efecto de un movimiento en el saldo. */
export const SQL_DELTA = "CASE WHEN m.tipo IN ('INGRESO','AJUSTE_POSITIVO','TRASLADO_ENTRADA') THEN m.cantidad ELSE -m.cantidad END";

export const UNIDADES_PREDETERMINADAS = ['Unidades', 'Kilogramos', 'Gramos', 'Toneladas', 'Litros', 'Mililitros', 'Metros', 'Centímetros',
  'Metros Cuadrados', 'Metros Cúbicos', 'Piezas', 'Cajas', 'Paquetes', 'Docenas'];
export const GRUPOS_PREDETERMINADOS = ['Materia Prima', 'Producto Terminado', 'Producto en Proceso', 'Herramientas', 'Consumibles', 'Repuestos',
  'Equipos', 'Suministros', 'Empaques', 'Químicos', 'General'];

export const redondear = (n: number) => Math.round(n * 100) / 100;

export function delta(tipo: string, cantidad: number): number {
  return TIPOS_ENTRADA.includes(tipo) ? cantidad : -cantidad;
}

export type Estado = 'Inactivo' | 'Sin Stock' | 'Stock Bajo' | 'Normal';

export function estadoDe(p: { activo: boolean; cantidad: number; stockMin: number }): Estado {
  if (!p.activo) return 'Inactivo';
  if (p.cantidad <= 0) return 'Sin Stock';
  if (p.cantidad <= p.stockMin && p.stockMin > 0) return 'Stock Bajo';
  return 'Normal';
}

export interface Producto {
  id: number;
  codigo: string;
  /** Código de barras o QR; null si no tiene. */
  codigoBarras: string | null;
  nombre: string;
  unidad: string;
  grupo: string;
  stockMin: number;
  activo: boolean;
  creado: string;
}

interface FilaProducto {
  id_producto: number;
  codigo: string;
  codigo_barras: string | null;
  nombre: string;
  unidad: string;
  grupo: string;
  stock_minimo: number;
  activo: number;
  creado_en: string;
}

export const SQL_PRODUCTOS =
  'SELECT p.id_producto, p.codigo, p.codigo_barras, p.nombre, un.nombre AS unidad, g.nombre AS grupo, p.stock_minimo, p.activo, p.creado_en ' +
  'FROM productos p JOIN unidades un ON un.id_unidad = p.id_unidad JOIN grupos g ON g.id_grupo = p.id_grupo WHERE p.id_empresa = ?';

export const aProducto = (f: FilaProducto): Producto => ({
  id: f.id_producto, codigo: f.codigo, codigoBarras: f.codigo_barras, nombre: f.nombre, unidad: f.unidad, grupo: f.grupo,
  stockMin: Number(f.stock_minimo), activo: f.activo === 1, creado: f.creado_en
});

export async function productos(ej: Ejecutor, idEmpresa: number, filtro = '', params: (string | number)[] = []): Promise<Producto[]> {
  return (await consultar<FilaProducto>(ej, SQL_PRODUCTOS + filtro, [idEmpresa, ...params])).map(aProducto);
}

export async function productoPorCodigo(ej: Ejecutor, idEmpresa: number, codigo: string, bloquear = false): Promise<Producto | null> {
  const f = await consultarUno<FilaProducto>(ej, SQL_PRODUCTOS + ' AND p.codigo = ?' + (bloquear ? ' FOR UPDATE' : ''), [idEmpresa, codigo]);
  return f ? aProducto(f) : null;
}

export type Coincidencia = 'QR' | 'BARRAS' | 'CODIGO';

/**
 * Busca, en la empresa, el producto que corresponde a lo que leyó un escáner.
 * Orden: dirección del QR de una etiqueta, código de barras y, por último, código del producto.
 * El backend impide que el código de barras de un producto sea igual al código de otro, así que no hay ambigüedad.
 */
export async function productoEscaneado(ej: Ejecutor, idEmpresa: number, valor: string, bloquear = false): Promise<{ producto: Producto; coincidencia: Coincidencia } | null> {
  const v = leerValorEscaneado(valor);
  const sufijo = bloquear ? ' FOR UPDATE' : '';
  if (v.codigoQr) {
    const p = await productoPorCodigo(ej, idEmpresa, v.codigoQr, bloquear);
    return p ? { producto: p, coincidencia: 'QR' } : null;
  }
  for (const b of v.barras) {
    const f = await consultarUno<FilaProducto>(ej, SQL_PRODUCTOS + ' AND p.codigo_barras = ?' + sufijo, [idEmpresa, b]);
    if (f) return { producto: aProducto(f), coincidencia: 'BARRAS' };
  }
  const p = v.codigo.length <= MAX_CODIGO ? await productoPorCodigo(ej, idEmpresa, v.codigo, bloquear) : null;
  return p ? { producto: p, coincidencia: 'CODIGO' } : null;
}

/** { id_producto: saldo } de todos los productos en una bodega (calculado por la base de datos). */
export async function mapaStock(ej: Ejecutor, idEmpresa: number, idBodega: number): Promise<Map<number, number>> {
  const filas = await consultar<{ id_producto: number; stock: number }>(ej,
    'SELECT id_producto, stock FROM v_stock WHERE id_empresa = ? AND id_bodega = ?', [idEmpresa, idBodega]);
  return new Map(filas.map((f) => [f.id_producto, Number(f.stock)]));
}

/** { id_producto: saldo } en una bodega o, con "TODAS", el total de la empresa (sin lo que está en tránsito). */
export async function mapaStockAlcance(ej: Ejecutor, idEmpresa: number, a: Alcance): Promise<Map<number, number>> {
  if (!a.todas) return mapaStock(ej, idEmpresa, a.bodega.id);
  return mapaTotal(ej, idEmpresa);
}

/**
 * { id_producto: saldo } sumando todas las bodegas de la empresa (los productos sin movimientos no aparecen: stockDe da 0).
 * Suma los movimientos directamente, en una sola pasada. Antes leía la vista v_stock_producto, que justo después de
 * una carga masiva tomaba un mal plan: 49,6 s con 79.000 movimientos (la migración 011 corrige también la vista).
 */
export async function mapaTotal(ej: Ejecutor, idEmpresa: number): Promise<Map<number, number>> {
  const filas = await consultar<{ id_producto: number; stock: number }>(ej,
    'SELECT m.id_producto, SUM(' + SQL_DELTA + ') AS stock FROM movimientos m WHERE m.id_empresa = ? GROUP BY m.id_producto', [idEmpresa]);
  return new Map(filas.map((f) => [f.id_producto, Number(f.stock)]));
}

/** { id_producto: cantidad en camino } de los traslados EN_TRANSITO (opcionalmente solo los que van hacia una bodega). */
export async function mapaTransito(ej: Ejecutor, idEmpresa: number, idBodegaDestino?: number): Promise<Map<number, number>> {
  const filas = await consultar<{ id_producto: number; cantidad: number }>(ej,
    'SELECT id_producto, SUM(cantidad) AS cantidad FROM v_stock_transito WHERE id_empresa = ?' +
    (idBodegaDestino ? ' AND id_bodega_destino = ?' : '') + ' GROUP BY id_producto',
    idBodegaDestino ? [idEmpresa, idBodegaDestino] : [idEmpresa]);
  return new Map(filas.map((f) => [f.id_producto, redondear(Number(f.cantidad))]));
}

export const stockDe = (mapa: Map<number, number>, idProducto: number) => Math.max(0, redondear(mapa.get(idProducto) ?? 0));

export async function stockProducto(ej: Ejecutor, idEmpresa: number, idBodega: number, idProducto: number): Promise<number> {
  const f = await consultarUno<{ saldo: number }>(ej,
    'SELECT COALESCE(SUM(' + SQL_DELTA + '), 0) AS saldo FROM movimientos m WHERE m.id_empresa = ? AND m.id_bodega = ? AND m.id_producto = ?',
    [idEmpresa, idBodega, idProducto]);
  return redondear(Number(f?.saldo ?? 0));
}

/** Devuelve el id de la unidad o grupo con ese nombre en la empresa; lo crea si no existe. */
export async function idCatalogo(ej: Ejecutor, tabla: 'unidades' | 'grupos', idEmpresa: number, nombre: string): Promise<number> {
  const campo = tabla === 'unidades' ? 'id_unidad' : 'id_grupo';
  const f = await consultarUno<{ id: number }>(ej, `SELECT ${campo} AS id FROM ${tabla} WHERE id_empresa = ? AND nombre = ?`, [idEmpresa, nombre]);
  if (f) return f.id;
  const r = await ejecutar(ej, `INSERT INTO ${tabla} (id_empresa, nombre) VALUES (?, ?)`, [idEmpresa, nombre]);
  return r.insertId;
}

/** Valores numéricos que llegan como texto o número desde la interfaz. */
export const aNumero = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);
