// Formatos de Colombia (es-CO): números 1.234,5 y fechas dd/mm/aaaa.
import type { Estado, EstadoOrden, TipoMovimiento } from '../api/tipos';

const numero = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 2 });

export const fmtNum = (n: number | null | undefined) => (n === null || n === undefined || Number.isNaN(n) ? '' : numero.format(n));

/** 'AAAA-MM-DD' → 'dd/mm/aaaa' */
export function fechaLegible(iso: string): string {
  const p = String(iso).split('-');
  return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : iso;
}

/** Fecha local de hoy (o de la fecha dada) como 'AAAA-MM-DD'. */
export function fechaIso(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function haceDias(dias: number, desde = new Date()): string {
  const d = new Date(desde);
  d.setDate(d.getDate() - dias);
  return fechaIso(d);
}

export function haceUnMes(desde = new Date()): string {
  const d = new Date(desde);
  d.setMonth(d.getMonth() - 1);
  return fechaIso(d);
}

export const TIPOS: Record<TipoMovimiento, { texto: string; entrada: boolean }> = {
  // «Entrada», la palabra del glosario y de los botones «+ Entrada» (en la base sigue siendo INGRESO)
  INGRESO: { texto: 'Entrada', entrada: true },
  SALIDA: { texto: 'Salida', entrada: false },
  AJUSTE_POSITIVO: { texto: 'Ajuste +', entrada: true },
  AJUSTE_NEGATIVO: { texto: 'Ajuste −', entrada: false },
  TRASLADO_ENTRADA: { texto: 'Traslado (entra)', entrada: true },
  TRASLADO_SALIDA: { texto: 'Traslado (sale)', entrada: false }
};

export const textoTipo = (t: string) => TIPOS[t as TipoMovimiento]?.texto ?? t;
export const esEntrada = (t: string) => TIPOS[t as TipoMovimiento]?.entrada ?? false;

export function estadoDe(p: { activo: boolean; cantidad: number; stockMin: number }): Estado {
  if (!p.activo) return 'Inactivo';
  if (p.cantidad <= 0) return 'Sin Stock';
  if (p.cantidad <= p.stockMin && p.stockMin > 0) return 'Stock Bajo';
  return 'Normal';
}

/** Si la API envía el estado (calculado con el total de la empresa), se usa ese. */
export const enAlerta = (p: { activo: boolean; cantidad: number; stockMin: number; estado?: Estado }) => {
  const e = p.estado ?? estadoDe(p);
  return e === 'Sin Stock' || e === 'Stock Bajo';
};

export const ESTADOS_TRASLADO: Record<string, string> = { EN_TRANSITO: 'En camino', RECIBIDO: 'Recibido', ANULADO: 'Anulado' };

// ---------- compras ----------

const pesos = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', minimumFractionDigits: 0, maximumFractionDigits: 2 });
/** Valor en pesos colombianos: $ 125.000 o $ 1.500,50. */
export const fmtPesos = (n: number | null | undefined) => (n === null || n === undefined || Number.isNaN(n) ? '' : pesos.format(n));

export const ESTADOS_ORDEN: Record<EstadoOrden, string> = {
  BORRADOR: 'Borrador', ENVIADA: 'Enviada', PARCIAL: 'Parcial', RECIBIDA: 'Recibida', CERRADA: 'Cerrada', ANULADA: 'Anulada'
};
/** Franja de color: lo que espera mercancía en ámbar, lo recibido en verde y lo que ya no sigue en gris. */
export const CLASE_ESTADO_ORDEN: Record<EstadoOrden, string> = {
  BORRADOR: 'estado-inactivo', ENVIADA: 'estado-bajo', PARCIAL: 'estado-bajo', RECIBIDA: 'estado-normal', CERRADA: 'estado-inactivo', ANULADA: 'estado-inactivo'
};

/** Suma de cantidad × costo, redondeada a centavos. */
export const valorLineas = (lineas: { cantidad: number; costo: number }[]) =>
  Math.round(lineas.reduce((s, l) => s + (Number.isFinite(l.cantidad * l.costo) ? l.cantidad * l.costo : 0), 0) * 100) / 100;

/** Clase CSS de cada estado (la franja de color de la etiqueta). */
export const claseEstado: Record<Estado, string> = {
  Normal: 'estado-normal',
  'Stock Bajo': 'estado-bajo',
  'Sin Stock': 'estado-sin',
  Inactivo: 'estado-inactivo'
};

/** Celda de CSV segura: escapa comillas y neutraliza fórmulas al abrir en Excel. */
export function celdaCsv(valor: unknown): string {
  let t = valor === null || valor === undefined ? '' : String(valor);
  if (/^[=+\-@\t\r]/.test(t)) t = "'" + t;
  return '"' + t.replace(/"/g, '""') + '"';
}

export function armarCsv(encabezados: string[], filas: unknown[][]): string {
  return '﻿' + [encabezados.map(celdaCsv), ...filas.map((f) => f.map(celdaCsv))].map((f) => f.join(',')).join('\n') + '\n';
}

export const ROLES: Record<string, string> = { ADMIN: 'Administrador', BODEGA: 'Bodega', CONSULTA: 'Consulta', PLATAFORMA: 'Operador de la plataforma' };

export function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${fmtNum(Math.round(n / 102.4) / 10)} KB`;
  return `${fmtNum(Math.round(n / 104857.6) / 10)} MB`;
}
