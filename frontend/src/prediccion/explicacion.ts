// Textos y cálculos de presentación del pronóstico y del pedido sugerido (sin React, se prueban aparte).
import type { ClaseDemanda, GrupoPedido, LineaPedido, OrigenDiasEntrega, PedidoSugerido, PronosticoProducto } from '../api/tipos';
import { armarCsv, fechaLegible, fmtNum, fmtPesos } from '../util/formato';

/** Qué significa cada tipo de demanda, en palabras sencillas. */
export const DESCRIPCION_CLASE: Record<ClaseDemanda, string> = {
  SUAVE: 'se vende casi todas las semanas y en cantidades parecidas',
  ERRATICA: 'se vende casi todas las semanas, pero las cantidades cambian mucho',
  INTERMITENTE: 'se vende de vez en cuando, en cantidades parecidas',
  IRREGULAR: 'se vende de vez en cuando y en cantidades muy distintas',
  SIN_DEMANDA: 'no ha tenido ventas'
};

/** Qué hace cada modelo, en una frase. */
export const DESCRIPCION_MODELO: Record<string, string> = {
  PROMEDIO_MOVIL: 'el promedio de las últimas semanas',
  SES: 'un promedio que pesa más las semanas recientes',
  HOLT_AMORTIGUADO: 'sigue la tendencia (si las ventas suben o bajan), pero la frena con el tiempo',
  SBA: 'estima por separado cuánto se vende cada vez y cada cuánto se vende; pensado para ventas esporádicas',
  TSB: 'estima cuánto se vende cada vez y la probabilidad de vender en cada semana; pensado para ventas esporádicas'
};

export const ORIGEN_ENTREGA: Record<OrigenDiasEntrega, string> = {
  HISTORIA: 'promedio real de sus órdenes recibidas',
  ACORDADO: 'días acordados con el proveedor',
  PREDETERMINADO: 'supuesto: aún no hay órdenes recibidas ni días acordados'
};

/** "Entrega en 3 días (promedio real de 4 órdenes recibidas)". */
export function textoEntrega(g: Pick<GrupoPedido, 'diasEntrega' | 'origenDiasEntrega' | 'ordenesMedidas'>): string {
  const dias = `${fmtNum(g.diasEntrega)} ${g.diasEntrega === 1 ? 'día' : 'días'}`;
  if (g.origenDiasEntrega === 'HISTORIA') return `Entrega en ${dias} (promedio real de ${g.ordenesMedidas} ${g.ordenesMedidas === 1 ? 'orden recibida' : 'órdenes recibidas'})`;
  return `Entrega en ${dias} (${ORIGEN_ENTREGA[g.origenDiasEntrega]})`;
}

const semanas = (n: number) => `${fmtNum(n)} ${n === 1 ? 'semana' : 'semanas'}`;
/** El factor z con sus 3 decimales (1,645), como en las tablas de la distribución normal. */
const fmtZ = (z: number) => z.toLocaleString('es-CO', { maximumFractionDigits: 3 });

/**
 * Explicación de la cantidad sugerida, paso a paso y con los números del producto.
 * Es la misma fórmula del servidor (backend/src/prediccion/reposicion.ts).
 */
export function explicarLinea(l: LineaPedido, nivelServicio: number, diasRevision: number, diasEntrega: number): string[] {
  const u = l.unidad.toLowerCase();
  const r: string[] = [];
  r.push(l.historiaCorta
    ? `Tiene ${semanas(l.semanasHistoria)} de historia (menos de 8): se pronostica con el promedio de lo que hay, ${fmtNum(l.pronosticoSemanal)} ${u} por semana.`
    : `Se pronostican ${fmtNum(l.pronosticoSemanal)} ${u} para la próxima semana, con ${l.nombreModelo} (${DESCRIPCION_MODELO[l.modelo] ?? ''}). La demanda es ${l.nombreClase.toLowerCase()}: ${DESCRIPCION_CLASE[l.clase]}.`);
  r.push(`Lo que se pida hoy llega en ${fmtNum(diasEntrega)} días y debe alcanzar hasta que llegue el pedido siguiente (${diasRevision} días después): ` +
    `${fmtNum(l.diasProteccion)} días = ${fmtNum(l.semanasProteccion)} semanas. Demanda esperada en ese tiempo: ${fmtNum(l.demandaProteccion)} ${u}.`);
  r.push(l.usaStockMinimo
    ? `Stock de seguridad: ${fmtNum(l.stockSeguridad)} ${u}, el stock mínimo del producto (el cálculo para un servicio del ${fmtNum(nivelServicio)} % daba ${fmtNum(l.stockSeguridadCalculado)}, menos que el mínimo).`
    : `Stock de seguridad para atender el ${fmtNum(nivelServicio)} % de la demanda: z × σ × √semanas = ${fmtZ(l.z)} × ${fmtNum(l.sigma)} × √${fmtNum(l.semanasProteccion)} = ${fmtNum(l.stockSeguridad)} ${u}. ` +
      'σ mide cuánto se equivoca el pronóstico en una semana.');
  r.push(`Hay que llegar a ${fmtNum(l.demandaProteccion)} + ${fmtNum(l.stockSeguridad)} = ${fmtNum(l.objetivo)} ${u}. ` +
    `Ya hay ${fmtNum(l.posicion)}: ${fmtNum(l.stock)} en stock` +
    (l.enTransito ? ` + ${fmtNum(l.enTransito)} en camino entre bodegas` : '') +
    (l.porRecibir ? ` + ${fmtNum(l.porRecibir)} pedidos al proveedor que aún no llegan` : '') + '.');
  r.push(l.cantidad > 0
    ? `Pedir ${fmtNum(l.objetivo)} − ${fmtNum(l.posicion)}, redondeado hacia arriba: ${fmtNum(l.cantidad)} ${u}.`
    : 'No hace falta pedir: lo que hay alcanza.');
  if (l.enBorrador > 0) r.push(`Atención: ya hay ${fmtNum(l.enBorrador)} ${u} en órdenes en borrador que no se han enviado (no se descuentan hasta enviarlas).`);
  return r;
}

export interface PuntoGrafica {
  semana: string;
  etiqueta: string;
  real?: number;
  pronostico?: number;
  rango?: [number, number];
}

/** Historial y pronóstico en una sola serie de semanas; el pronóstico arranca en la última semana real para que la línea no se corte. */
export function datosGrafica(p: Pick<PronosticoProducto, 'historial' | 'pronostico'>): PuntoGrafica[] {
  const corta = (s: string) => fechaLegible(s).slice(0, 5);
  const puntos: PuntoGrafica[] = p.historial.map((h) => ({ semana: h.semana, etiqueta: corta(h.semana), real: h.cantidad }));
  const ultimo = puntos[puntos.length - 1];
  if (ultimo) { ultimo.pronostico = ultimo.real; ultimo.rango = [ultimo.real!, ultimo.real!]; }
  for (const f of p.pronostico) puntos.push({ semana: f.semana, etiqueta: corta(f.semana), pronostico: f.cantidad, rango: [f.minimo, f.maximo] });
  return puntos;
}

/** Cantidades a pedir que el usuario ajustó (código → cantidad); si no ajustó, la sugerida. */
export const cantidadElegida = (l: LineaPedido, ajustes: Record<string, string>) => {
  const v = ajustes[l.codigo];
  if (v === undefined) return l.cantidad;
  const n = Number(v.replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** El pedido en CSV (para abrir en Excel). Los costos solo si el usuario los puede ver. */
export function csvPedido(p: PedidoSugerido, verValores: boolean): string {
  const enc = ['Proveedor', 'Días de entrega', 'Código', 'Producto', 'Unidad', 'Tipo de demanda', 'Modelo', 'Pronóstico semanal', 'Demanda en el período',
    'Stock de seguridad', 'Stock', 'En camino', 'Por recibir', 'En borrador', 'Objetivo', 'Cantidad sugerida', ...(verValores ? ['Costo unitario', 'Valor'] : [])];
  const filas = p.grupos.flatMap((g) => g.lineas.map((l) => [
    g.proveedor?.nombre ?? 'Sin proveedor habitual', g.diasEntrega, l.codigo, l.nombre, l.unidad, l.nombreClase, l.nombreModelo, l.pronosticoSemanal,
    l.demandaProteccion, l.stockSeguridad, l.stock, l.enTransito, l.porRecibir, l.enBorrador, l.objetivo, l.cantidad,
    ...(verValores ? [l.costo ?? 0, l.valor ?? 0] : [])
  ]));
  return armarCsv(enc, filas);
}

/** Resumen en una frase del error de validación del modelo frente al promedio móvil. */
export function textoError(p: PronosticoProducto): string {
  if (!p.error) return 'Todavía no hay suficientes semanas para medir el error del pronóstico (se necesitan 8).';
  const e = p.error;
  const mejor = e.mae < e.maePromedioMovil - 1e-9 ? 'menos que' : e.mae > e.maePromedioMovil + 1e-9 ? 'más que' : 'lo mismo que';
  return `En las últimas ${e.semanasValidacion} semanas, con valores calculados antes de ellas, ${p.modelo.nombre} se equivocó en promedio ` +
    `${fmtNum(e.mae)} ${p.producto.unidad.toLowerCase()} por semana${e.mape !== null ? ` (${fmtNum(e.mape)} %)` : ''}: ${mejor} el promedio móvil de ` +
    `${e.ventanaPromedioMovil} semanas, que se equivocó en ${fmtNum(e.maePromedioMovil)}${e.mapePromedioMovil !== null ? ` (${fmtNum(e.mapePromedioMovil)} %)` : ''}.`;
}

/** Valor en pesos o vacío (para las columnas que solo ve el ADMIN). */
export const pesosODash = (v: number | undefined) => (v === undefined ? '—' : fmtPesos(v));
