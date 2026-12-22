// Definición de los indicadores del panel (título, fórmula, formato y qué dirección es mejor)
// y el cálculo de la variación frente al período anterior. Las fórmulas son las mismas del backend
// (backend/src/modulos/panel.ts) y se muestran con el botón «?» de cada tarjeta.
import type { Agrupacion, PanelDatos, Par } from '../api/tipos';
import { fechaLegible, fmtNum, fmtPesos } from '../util/formato';

export type Formato = 'unidades' | 'pesos' | 'porcentaje' | 'dias' | 'veces' | 'productos' | 'ordenes';
/** Qué dirección es buena: «sube» (más es mejor), «baja» (menos es mejor) o «neutral» (depende del negocio). */
export type Mejor = 'sube' | 'baja' | 'neutral';

const plural = (n: number, uno: string, varios: string) => (n === 1 ? uno : varios);

/** Pesos abreviados para las tarjetas: $ 1.754 · $ 125.430 · $ 2,5 M (millones) · $ 1.250 M. */
export function fmtPesosCorto(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return '';
  if (Math.abs(n) < 1_000_000) return fmtPesos(Math.round(n));
  return '$ ' + fmtNum(Math.round(n / 100_000) / 10) + ' M';
}

/** Valor de un indicador como texto (corto: pesos abreviados). null → «—». */
export function formatear(v: number | null, formato: Formato, corto = false): string {
  if (v === null || Number.isNaN(v)) return '—';
  switch (formato) {
    case 'pesos': return corto ? fmtPesosCorto(v) : fmtPesos(v);
    case 'porcentaje': return `${fmtNum(v)} %`;
    case 'dias': return `${fmtNum(v)} ${plural(v, 'día', 'días')}`;
    case 'veces': return `${fmtNum(v)} ${plural(v, 'vez', 'veces')}`;
    case 'productos': return `${fmtNum(v)} ${plural(v, 'producto', 'productos')}`;
    case 'ordenes': return `${fmtNum(v)} ${plural(v, 'orden', 'órdenes')}`;
    default: return fmtNum(v);
  }
}

/** El valor en dos partes, para mostrar el número grande y la unidad pequeña: { numero: '3', unidad: 'productos' }. */
export function partesValor(v: number | null, formato: Formato): { numero: string; unidad: string } {
  if (v === null || Number.isNaN(v)) return { numero: '—', unidad: '' };
  switch (formato) {
    case 'pesos': return { numero: fmtPesosCorto(v), unidad: '' };
    case 'porcentaje': return { numero: fmtNum(v), unidad: '%' };
    case 'dias': return { numero: fmtNum(v), unidad: plural(v, 'día', 'días') };
    case 'veces': return { numero: fmtNum(v), unidad: plural(v, 'vez', 'veces') };
    case 'productos': return { numero: fmtNum(v), unidad: plural(v, 'producto', 'productos') };
    case 'ordenes': return { numero: fmtNum(v), unidad: plural(v, 'orden', 'órdenes') };
    default: return { numero: fmtNum(v), unidad: '' };
  }
}

export interface Variacion {
  direccion: 'sube' | 'baja' | 'igual' | null;
  /** Texto corto que se ve: «▲ 12,5 %», «▼ 3 puntos», «= sin cambio». */
  texto: string;
  /** Texto completo para lectores de pantalla. */
  lectura: string;
  calidad: 'buena' | 'mala' | 'neutral';
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Variación frente al período anterior. Los porcentajes cambian en puntos (90 % → 95 % = +5 puntos);
 * lo demás, en porcentaje del valor anterior. Si el anterior es 0 no hay porcentaje: se dice «antes: 0».
 */
export function variacion(par: Par<number | null>, formato: Formato, mejor: Mejor): Variacion {
  const { actual, anterior } = par;
  if (actual === null) {
    return { direccion: null, texto: 'Sin datos del período', lectura: 'No hay datos en el período para calcularlo.', calidad: 'neutral' };
  }
  if (anterior === null) {
    return { direccion: null, texto: 'Sin dato anterior', lectura: 'No hay datos del período anterior para comparar.', calidad: 'neutral' };
  }
  const antes = formatear(anterior, formato);
  let direccion: Variacion['direccion'];
  let cuanto: string;
  if (formato === 'porcentaje') {
    const d = r1(actual - anterior);
    direccion = d > 0 ? 'sube' : d < 0 ? 'baja' : 'igual';
    cuanto = `${fmtNum(Math.abs(d))} ${plural(Math.abs(d), 'punto', 'puntos')}`;
  } else if (anterior === 0) {
    direccion = actual > 0 ? 'sube' : actual < 0 ? 'baja' : 'igual';
    cuanto = '';
  } else {
    const p = r1(((actual - anterior) / Math.abs(anterior)) * 100);
    direccion = p > 0 ? 'sube' : p < 0 ? 'baja' : 'igual';
    cuanto = `${fmtNum(Math.abs(p))} %`;
  }
  const calidad: Variacion['calidad'] = mejor === 'neutral' || direccion === 'igual' ? 'neutral' : direccion === mejor ? 'buena' : 'mala';
  if (direccion === 'igual') return { direccion, texto: '= sin cambio', lectura: `Igual que en el período anterior (${antes}).`, calidad };
  const flecha = direccion === 'sube' ? '▲' : '▼';
  const verbo = direccion === 'sube' ? 'Subió' : 'Bajó';
  return cuanto
    ? { direccion, texto: `${flecha} ${cuanto}`, lectura: `${verbo} ${cuanto} frente al período anterior (${antes}).`, calidad }
    // Sin porcentaje (el anterior fue 0): solo la flecha; la tarjeta agrega «antes 0» con su formato
    : { direccion, texto: flecha, lectura: `${verbo} frente al período anterior, que tuvo ${antes}.`, calidad };
}

export interface DefIndicador {
  id: string;
  titulo: string;
  formato: Formato;
  mejor: Mejor;
  formula: string;
  par: (d: PanelDatos) => Par<number | null>;
  detalle?: (d: PanelDatos) => string;
}

export interface GrupoIndicadores { titulo: string; indicadores: DefIndicador[] }

const v = (d: PanelDatos) => d.valores!;

/** Indicadores del panel en tres grupos. Los de pesos solo aparecen cuando la respuesta los trae (ADMIN). */
export function gruposIndicadores(d: PanelDatos): GrupoIndicadores[] {
  const conValores = !!d.valores;
  const i = d.indicadores;
  const inventario: DefIndicador[] = [
    ...(conValores ? [
      {
        id: 'valor-inventario', titulo: 'Valor del inventario', formato: 'pesos', mejor: 'neutral',
        formula: 'Cuánto vale la mercancía que hay, a lo que costó. Cálculo: suma de (stock al final × costo promedio) de cada producto. ' +
          'El costo promedio cambia con cada compra, como en el kardex: (valor de lo que había + cantidad × costo) ÷ (lo que había + cantidad).',
        par: (x) => v(x).inventario,
        detalle: (x) => v(x).productosSinCosto > 0
          ? `${v(x).productosSinCosto} ${plural(v(x).productosSinCosto, 'producto con stock no tiene', 'productos con stock no tienen')} costo conocido (cuentan como $ 0).`
          : 'Todos los productos con stock tienen costo.'
      },
      {
        id: 'rotacion', titulo: 'Rotación del inventario', formato: 'veces', mejor: 'sube',
        formula: 'Cuántas veces se vendió y se repuso el inventario. Cálculo: costo de las salidas ÷ valor promedio del inventario. ' +
          'El promedio es (valor al empezar + valor al terminar) ÷ 2.',
        par: (x) => v(x).rotacion
      },
      {
        id: 'dias-inventario', titulo: 'Días de inventario', formato: 'dias', mejor: 'baja',
        formula: 'Para cuántos días alcanza el inventario al ritmo de salidas del período. Cálculo: días del período ÷ rotación.',
        par: (x) => v(x).diasInventario
      }
    ] satisfies DefIndicador[] : []),
    {
      id: 'por-agotarse', titulo: 'Por agotarse', formato: 'productos', mejor: 'baja',
      formula: 'Productos a los que el stock les alcanza para menos de 7 días al ritmo de salidas del período. ' +
        'Cálculo: stock ÷ (salidas ÷ días del período) < 7, en productos activos con stock y con salidas.',
      par: () => i.porAgotarse
    },
    {
      id: 'mercancia-quieta', titulo: 'Mercancía quieta', formato: 'productos', mejor: 'baja',
      formula: 'Productos con stock que llevan 90 días o más sin ninguna salida.',
      par: () => i.sinSalidas,
      detalle: conValores ? (x) => `Valor inmovilizado: ${fmtPesos(v(x).sinSalidas.actual)}.` : undefined
    }
  ];
  const movimiento: DefIndicador[] = [
    {
      id: 'entradas', titulo: 'Entradas', formato: 'unidades', mejor: 'neutral',
      formula: 'Cuánto entró en el período: compras y otras entradas. No cuenta traslados ni ajustes. ' +
        'Suma todas las unidades, aunque sean distintas (cajas, kilos…).',
      par: () => i.entradas,
      detalle: conValores ? (x) => `Valor: ${fmtPesos(v(x).entradas.actual)}.` : undefined
    },
    {
      id: 'salidas', titulo: 'Salidas', formato: 'unidades', mejor: 'neutral',
      formula: 'Cuánto salió en el período: ventas o consumo. No cuenta traslados ni ajustes.',
      par: () => i.salidas,
      detalle: conValores ? (x) => `Costo de las salidas: ${fmtPesos(v(x).costoSalidas.actual)}.` : undefined
    },
    {
      id: 'mermas', titulo: 'Mermas', formato: conValores ? 'pesos' : 'unidades', mejor: 'baja',
      formula: 'Lo que se perdió por daño, vencimiento, pérdida o robo. Son los ajustes que restan' + (conValores ? ', a su costo promedio.' : ', en unidades.'),
      par: (x) => (conValores ? v(x).mermas : i.mermas),
      detalle: (x) => x.mermasPorMotivo.map((m) => `${m.motivo}: ${fmtNum(m.unidades)}`).join(' · ') + ' (unidades)'
    }
  ];
  inventario.push(
    {
      id: 'exactitud', titulo: 'Exactitud del inventario', formato: 'porcentaje', mejor: 'sube',
      formula: 'De los productos contados en los conteos físicos del período, cuántos coincidieron con la aplicación. ' +
        'Cálculo: productos que coincidieron ÷ productos contados.',
      par: () => i.exactitud,
      detalle: () => i.conteosAplicados.actual === 0 ? 'Sin conteos aplicados en el período.'
        : `${i.productosContados.actual} ${plural(i.productosContados.actual, 'producto contado', 'productos contados')} en ${i.conteosAplicados.actual} ${plural(i.conteosAplicados.actual, 'conteo', 'conteos')}.`
    }
  );
  const sinOrdenes = i.ordenesTerminadas.actual === 0 ? 'Ninguna orden terminó en el período.' : `${formatear(i.ordenesTerminadas.actual, 'ordenes')} terminadas en el período.`;
  const proveedores: DefIndicador[] = [
    {
      id: 'otif', titulo: 'Compras a tiempo y completas (OTIF)', formato: 'porcentaje', mejor: 'sube',
      formula: 'De las órdenes de compra que terminaron en el período, cuántas llegaron completas y a tiempo. ' +
        'Cálculo: órdenes recibidas completas hasta su fecha esperada ÷ órdenes con fecha esperada que terminaron. ' +
        'Una orden cerrada con faltantes no cuenta como completa.',
      par: () => i.otif,
      detalle: () => sinOrdenes
    },
    {
      id: 'lineas-completas', titulo: 'Líneas de compra completas', formato: 'porcentaje', mejor: 'sube',
      formula: 'De los productos pedidos en las órdenes terminadas, cuántos llegaron completos. Cálculo: líneas completas ÷ total de líneas.',
      par: () => i.lineasCompletas
    },
    {
      id: 'dias-entrega', titulo: 'Días de entrega', formato: 'dias', mejor: 'baja',
      formula: 'Cuántos días tardan los proveedores en entregar. Cálculo: promedio de los días entre el envío de cada orden y su primera recepción.',
      par: () => i.diasEntrega
    }
  ];
  return [
    { titulo: 'Inventario', indicadores: inventario },
    { titulo: 'Movimiento', indicadores: movimiento },
    { titulo: 'Proveedores', indicadores: proveedores }
  ];
}

// ---------- Período ----------

export const PERIODOS = [
  { valor: '7', texto: 'Últimos 7 días' },
  { valor: '30', texto: 'Últimos 30 días' },
  { valor: '90', texto: 'Últimos 90 días' },
  { valor: '365', texto: 'Último año (365 días)' },
  { valor: 'rango', texto: 'Personalizado' }
] as const;

const MESES = ['ene.', 'feb.', 'mar.', 'abr.', 'may.', 'jun.', 'jul.', 'ago.', 'sep.', 'oct.', 'nov.', 'dic.'];

/** Etiqueta de una barra de la gráfica en el tiempo: «05/11», «sem. 02/11» o «nov. 2026». */
export function etiquetaCubeta(inicio: string, agrupacion: Agrupacion): string {
  const [a, m, d] = inicio.split('-');
  if (agrupacion === 'mes') return `${MESES[Number(m) - 1]} ${a}`;
  return (agrupacion === 'semana' ? 'sem. ' : '') + `${d}/${m}`;
}

export const textoRango = (desde: string, hasta: string) => (desde === hasta ? fechaLegible(desde) : `${fechaLegible(desde)} a ${fechaLegible(hasta)}`);
