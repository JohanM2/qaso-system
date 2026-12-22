// Reglas compartidas de las compras: números visibles, NIT, costos y lo que falta por recibir.
import { consultar, type Ejecutor } from '../bd.js';
import { errores } from '../errores.js';
import { aNumero, redondear } from './inventario_comun.js';

export const ESTADOS_ORDEN = ['BORRADOR', 'ENVIADA', 'PARCIAL', 'RECIBIDA', 'CERRADA', 'ANULADA'] as const;
export type EstadoOrden = (typeof ESTADOS_ORDEN)[number];
/** Órdenes de las que todavía puede llegar mercancía. */
export const ESTADOS_ABIERTOS: readonly EstadoOrden[] = ['ENVIADA', 'PARCIAL'];

export const MAX_LINEAS_COMPRA = 100;
/** Costo unitario máximo (cabe en DECIMAL(14,2) con margen para el subtotal). */
export const COSTO_MAXIMO = 1_000_000_000;
export const MAX_DOCUMENTO = 40;
export const MIN_MOTIVO = 5;

/** Número visible de una orden de compra: OC-000012 (consecutivo por empresa). */
export const numeroOrden = (n: number) => 'OC-' + String(n).padStart(6, '0');
/** Número visible de una recepción: R-000012 (consecutivo por empresa). */
export const numeroRecepcion = (n: number) => 'R-' + String(n).padStart(6, '0');

/**
 * Número consecutivo que la base de datos le asignó a un documento recién insertado con numero = 0
 * (disparadores oc_numero, tra_numero y rec_numero de la migración 008).
 */
export async function numeroAsignado(ej: Ejecutor, tabla: 'ordenes_compra' | 'traslados' | 'recepciones',
  columnaId: 'id_orden' | 'id_traslado' | 'id_recepcion', id: number): Promise<number> {
  const f = await consultar<{ numero: number }>(ej, `SELECT numero FROM ${tabla} WHERE ${columnaId} = ?`, [id]);
  return Number(f[0].numero);
}

/** Lee "12", "OC-12" o "OC-000012" (o "R-..." con el prefijo indicado). */
export function leerNumero(texto: string, prefijo: 'OC' | 'R', mensaje: string): number {
  const m = new RegExp('^(?:' + prefijo + '-)?(\\d{1,12})$', 'i').exec(texto.trim());
  const n = m ? Number(m[1]) : NaN;
  if (!Number.isSafeInteger(n) || n <= 0) throw errores.noEncontrado(mensaje);
  return n;
}

/** Costo unitario: 0 o más, con 2 decimales. */
export function leerCosto(v: unknown, codigo: string): number {
  const n = redondear(aNumero(v));
  if (!Number.isFinite(n) || n < 0) throw errores.solicitud(`Escriba el costo de cada unidad de ${codigo} (0 o más).`);
  if (n > COSTO_MAXIMO) throw errores.solicitud(`El costo de ${codigo} es demasiado grande. Revise que esté bien escrito.`);
  return n;
}

// ---------- NIT (Colombia) ----------
// El dígito de verificación (DV) se calcula con los pesos de la DIAN sobre los dígitos del NIT,
// de derecha a izquierda: el residuo de la suma entre 11 da el DV (0 y 1 quedan igual; los demás, 11 - residuo).
const PESOS_DIAN = [3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71];

export function digitoVerificacion(base: string): number {
  const d = base.split('').reverse();
  const suma = d.reduce((s, x, i) => s + Number(x) * PESOS_DIAN[i], 0);
  const r = suma % 11;
  return r > 1 ? 11 - r : r;
}

/**
 * Normaliza el NIT a "900123456-7". Acepta puntos, espacios y guion: "900.123.456-7" o "900123456".
 * Si trae DV debe ser correcto; si no lo trae, se calcula. Vacío = sin NIT.
 */
export function normalizarNit(v: string | undefined): string | null {
  const t = (v ?? '').trim();
  if (!t) return null;
  const m = /^([\d.\s]+?)(?:\s*-\s*(\d))?$/.exec(t);
  const base = m ? m[1].replace(/[.\s]/g, '') : '';
  if (!/^\d{5,15}$/.test(base)) throw errores.solicitud('Escriba el NIT con 5 a 15 números, con o sin el número después del guion. Por ejemplo: 900123456-7.');
  const dv = digitoVerificacion(base);
  if (m![2] !== undefined && Number(m![2]) !== dv) throw errores.solicitud(`El número después del guion no corresponde a ese NIT: para ${base} debe ser ${dv}.`);
  return base + '-' + dv;
}

/** Parte numérica del NIT (sin DV), para detectar duplicados aunque uno se haya guardado sin DV. */
export const baseNit = (nit: string) => nit.split('-')[0];

// ---------- Lo que falta por recibir ----------

/** { id_producto: cantidad pendiente } de las órdenes ENVIADA y PARCIAL (opcionalmente de una bodega). */
export async function mapaPorRecibir(ej: Ejecutor, idEmpresa: number, idBodega?: number): Promise<Map<number, number>> {
  const filas = await consultar<{ id_producto: number; pendiente: number }>(ej,
    'SELECT id_producto, SUM(pendiente) AS pendiente FROM v_compras_pendientes WHERE id_empresa = ?' +
    (idBodega ? ' AND id_bodega = ?' : '') + ' GROUP BY id_producto',
    idBodega ? [idEmpresa, idBodega] : [idEmpresa]);
  return new Map(filas.map((f) => [f.id_producto, redondear(Number(f.pendiente))]));
}
