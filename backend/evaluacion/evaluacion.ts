// Evaluación del pronóstico con origen móvil (rolling origin) sobre la demanda semanal.
//
// Diseño (todo se decide con información anterior a la prueba):
// - Prueba: las últimas 26 semanas del conjunto (junio a noviembre de 2011, con la temporada de fin de año).
// - Productos: los que tienen al menos 52 semanas desde su primera venta hasta el inicio de la prueba y al menos
//   una venta en las 13 semanas anteriores a la prueba (es decir, seguían activos cuando empezó la prueba).
// - Origen móvil: en cada semana de la prueba el motor se vuelve a ejecutar completo (clasifica, valida, elige y
//   estima parámetros) solo con lo vendido hasta la semana anterior, y pronostica de 1 a 4 semanas.
// - Métodos: el motor (elección automática), la línea base (promedio móvil con ventana elegida igual) y cada
//   modelo por separado, para ver de dónde viene la diferencia.
import { clasificar, type ClaseDemanda } from '../src/prediccion/clasificacion.js';
import { normalInversa, wilcoxon, type ResultadoWilcoxon } from '../src/prediccion/estadistica.js';
import { escalaMase, mae, mape, mase, sesgo, wape } from '../src/prediccion/metricas.js';
import type { NombreModelo } from '../src/prediccion/modelos.js';
import { pronosticar } from '../src/prediccion/pronostico.js';
import { simularInventario } from '../src/prediccion/simulacion.js';
import type { DemandaSemanal } from './limpieza.js';

export const SEMANAS_PRUEBA = 26;
export const HISTORIA_MINIMA = 52;
export const SEMANAS_ACTIVIDAD = 13;
export const HORIZONTE = 4;
/** Supuestos de la simulación: el proveedor entrega en 1 semana y se revisa (y se pide) cada semana. */
export const SEMANAS_ENTREGA = 1;
export const SEMANAS_REVISION = 1;
export const NIVELES_SERVICIO = [90, 95, 98, 99] as const;

export const METODOS = ['MOTOR', 'PROMEDIO_MOVIL', 'SES', 'HOLT_AMORTIGUADO', 'SBA', 'TSB', 'PM4', 'PM8', 'PM12'] as const;
export type Metodo = (typeof METODOS)[number];
export const NOMBRE_METODO: Record<Metodo, string> = {
  MOTOR: 'Motor (elección automática)',
  PROMEDIO_MOVIL: 'Promedio móvil (ventana elegida)',
  SES: 'Suavización exponencial simple',
  HOLT_AMORTIGUADO: 'Holt amortiguado',
  SBA: 'Croston-SBA',
  TSB: 'TSB',
  PM4: 'Promedio móvil de 4 semanas',
  PM8: 'Promedio móvil de 8 semanas',
  PM12: 'Promedio móvil de 12 semanas'
};

export interface ProductoEvaluado {
  codigo: string;
  descripcion: string;
  precio: number;
  /** Tipo de demanda con la historia anterior a la prueba. */
  clase: ClaseDemanda;
  adi: number | null;
  cv2: number | null;
  semanasHistoria: number;
  /** Denominador del MASE (ingenuo de un paso en la historia anterior a la prueba). */
  escala: number | null;
  /** Ventas reales de las semanas de prueba. */
  reales: number[];
  /** pronosticos[método][k][h−1]: hecho al cierre de la semana anterior a la k-ésima de prueba, para la semana k+h−1. */
  pronosticos: Record<Metodo, number[][]>;
  /** sigmas[método][k]: desviación de los errores de un paso del modelo usado en ese origen (dentro de la muestra). */
  sigmas: Record<Metodo, number[]>;
  /** Igual, pero con los errores de un paso de la validación (fuera de la muestra); null si no hubo validación. */
  sigmasValidacion: Record<Metodo, (number | null)[]>;
  /** Modelo que eligió el motor en cada origen. */
  elegidos: NombreModelo[];
}

/** Índice de la primera semana de prueba y productos que cumplen las condiciones (con su primera venta). */
export function productosElegibles(d: DemandaSemanal, semanasPrueba = SEMANAS_PRUEBA) {
  const inicio = d.semanas.length - semanasPrueba;
  if (inicio <= 0) throw new Error('No hay semanas suficientes para la prueba.');
  const elegibles = d.productos.flatMap((p) => {
    const primera = p.demanda.findIndex((v) => v > 0);
    if (primera < 0 || inicio - primera < HISTORIA_MINIMA) return [];
    const activa = p.demanda.slice(inicio - SEMANAS_ACTIVIDAD, inicio).some((v) => v > 0);
    return activa ? [{ producto: p, primera }] : [];
  });
  return { inicio, elegibles };
}

function vacio<T>(f: () => T): Record<Metodo, T> {
  return Object.fromEntries(METODOS.map((m) => [m, f()])) as Record<Metodo, T>;
}

/**
 * Pronósticos de un producto en cada origen de la prueba. «serie» empieza en la primera venta y «inicio» es el
 * índice (dentro de la serie) de la primera semana de prueba. En el origen k solo se usa serie[0 .. inicio+k−1].
 */
export function evaluarSerie(serie: readonly number[], inicio: number, semanasPrueba = SEMANAS_PRUEBA) {
  const pronosticos = vacio<number[][]>(() => []);
  const sigmas = vacio<number[]>(() => []);
  const sigmasValidacion = vacio<(number | null)[]>(() => []);
  const elegidos: NombreModelo[] = [];
  for (let k = 0; k < semanasPrueba; k++) {
    const historia = serie.slice(0, inicio + k);
    const p = pronosticar(historia, { horizonte: HORIZONTE });
    const de = (m: Metodo) => {
      if (m === 'MOTOR') return p.elegido;
      if (m === 'PROMEDIO_MOVIL') return p.promedioMovil;
      if (m.startsWith('PM')) return p.modelos.find((x) => x.modelo === 'PROMEDIO_MOVIL' && x.parametros.ventana === Number(m.slice(2)))!;
      return p.modelos.find((x) => x.modelo === m)!;
    };
    for (const m of METODOS) {
      const r = de(m);
      pronosticos[m].push(r.pronostico);
      sigmas[m].push(r.sigma);
      sigmasValidacion[m].push(r.sigmaValidacion);
    }
    elegidos.push(p.elegido.modelo);
  }
  return { pronosticos, sigmas, sigmasValidacion, elegidos };
}

/** Evalúa los productos elegibles (o solo los primeros «limite», para una corrida de prueba). */
export function evaluarProductos(d: DemandaSemanal, semanasPrueba = SEMANAS_PRUEBA, alAvanzar?: (hechos: number, total: number) => void, limite?: number | null):
  { inicio: number; elegibles: number; productos: ProductoEvaluado[] } {
  const { inicio, elegibles: todos } = productosElegibles(d, semanasPrueba);
  const elegibles = limite ? todos.slice(0, limite) : todos;
  const productos = elegibles.map(({ producto, primera }, i) => {
    const serie = producto.demanda.slice(primera);
    const inicioSerie = inicio - primera;
    const historia = serie.slice(0, inicioSerie);
    const c = clasificar(historia);
    const r = evaluarSerie(serie, inicioSerie, semanasPrueba);
    alAvanzar?.(i + 1, elegibles.length);
    return {
      codigo: producto.codigo, descripcion: producto.descripcion, precio: producto.precio,
      clase: c.clase, adi: c.adi, cv2: c.cv2, semanasHistoria: historia.length, escala: escalaMase(historia),
      reales: serie.slice(inicioSerie, inicioSerie + semanasPrueba), ...r
    };
  });
  return { inicio, elegibles: todos.length, productos };
}

/** Pares (real, pronóstico) de un producto y método para un horizonte (o todos si h es null). */
export function pares(p: ProductoEvaluado, m: Metodo, h: number | null): { reales: number[]; pron: number[] } {
  const reales: number[] = [], pron: number[] = [];
  const K = p.reales.length;
  for (let k = 0; k < K; k++) {
    for (let hh = 1; hh <= HORIZONTE; hh++) {
      if (h !== null && hh !== h) continue;
      const objetivo = k + hh - 1;
      if (objetivo >= K) continue;
      reales.push(p.reales[objetivo]);
      pron.push(p.pronosticos[m][k][hh - 1]);
    }
  }
  return { reales, pron };
}

export interface MetricasPorProducto { mae: number; mape: number | null; wape: number | null; mase: number | null; sesgo: number }

export function metricasProducto(p: ProductoEvaluado, m: Metodo, h: number | null): MetricasPorProducto {
  const { reales, pron } = pares(p, m, h);
  return { mae: mae(reales, pron)!, mape: mape(reales, pron), wape: wape(reales, pron), mase: mase(reales, pron, p.escala), sesgo: sesgo(reales, pron)! };
}

export interface ResumenMetodo {
  metodo: Metodo;
  productos: number;
  /** Promedio por producto del MAE (unidades). */
  mae: number;
  /** Promedio por producto del MAPE (%), con los productos que tuvieron semanas con venta. */
  mape: number;
  productosMape: number;
  /** Σ|error| ÷ Σ venta de todos los productos (%). */
  wape: number;
  /** Promedio y mediana por producto del MASE (productos con escala). */
  mase: number;
  maseMediana: number;
  productosMase: number;
  /** Promedio por producto del sesgo (unidades). */
  sesgo: number;
}

const promedio = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : NaN);
function mediana(xs: number[]) {
  const o = [...xs].sort((a, b) => a - b);
  const k = Math.floor(o.length / 2);
  return o.length ? (o.length % 2 ? o[k] : (o[k - 1] + o[k]) / 2) : NaN;
}

export function resumir(productos: readonly ProductoEvaluado[], m: Metodo, h: number | null): ResumenMetodo {
  const metricas = productos.map((p) => metricasProducto(p, m, h));
  let error = 0, total = 0;
  for (const p of productos) {
    const { reales, pron } = pares(p, m, h);
    for (let i = 0; i < reales.length; i++) { error += Math.abs(reales[i] - pron[i]); total += reales[i]; }
  }
  const mapes = metricas.map((x) => x.mape).filter((x): x is number => x !== null);
  const mases = metricas.map((x) => x.mase).filter((x): x is number => x !== null);
  return {
    metodo: m, productos: productos.length,
    mae: promedio(metricas.map((x) => x.mae)),
    mape: promedio(mapes), productosMape: mapes.length,
    wape: total > 0 ? (error / total) * 100 : NaN,
    mase: promedio(mases), maseMediana: mediana(mases), productosMase: mases.length,
    sesgo: promedio(metricas.map((x) => x.sesgo))
  };
}

export interface Comparacion {
  metrica: 'MAE' | 'MASE';
  /** Productos en que el motor tuvo menor error, igual y mayor que el promedio móvil. */
  gana: number;
  empata: number;
  pierde: number;
  prueba: ResultadoWilcoxon;
}

/** Prueba de Wilcoxon pareada por producto: error del motor contra el del promedio móvil (todos los horizontes). */
export function compararConPromedioMovil(productos: readonly ProductoEvaluado[], metrica: 'MAE' | 'MASE'): Comparacion {
  const filas = productos.map((p) => {
    const a = metricasProducto(p, 'MOTOR', null), b = metricasProducto(p, 'PROMEDIO_MOVIL', null);
    return metrica === 'MAE' ? [a.mae, b.mae] : [a.mase, b.mase];
  }).filter((x): x is [number, number] => x[0] !== null && x[1] !== null);
  const motor = filas.map((x) => x[0]), base = filas.map((x) => x[1]);
  const dif = filas.map(([a, b]) => Number((a - b).toPrecision(12)));
  return {
    metrica,
    gana: dif.filter((x) => x < 0).length,
    empata: dif.filter((x) => x === 0).length,
    pierde: dif.filter((x) => x > 0).length,
    prueba: wilcoxon(motor, base)
  };
}

export interface ResultadoInventario {
  metodo: Metodo;
  nivelServicio: number;
  /** Demanda atendida ÷ demanda, sumando todos los productos (fill rate). */
  tasaServicio: number;
  /** Semanas con faltante ÷ semanas (todas las de todos los productos). */
  semanasConFaltante: number;
  /** Σ (stock promedio × precio) de los productos, en libras esterlinas. */
  valorInventario: number;
  unidadesInventario: number;
}

/**
 * De dónde sale la σ del stock de seguridad: «MUESTRA» = errores de un paso dentro de la muestra (diseño original);
 * «MAYOR» = la mayor entre esa y la de los errores de validación (fuera de la muestra).
 */
export type FuenteSigma = 'MUESTRA' | 'MAYOR';

/** Simula la política (R, S) con los pronósticos de un método en las semanas de prueba de cada producto. */
export function simularMetodo(productos: readonly ProductoEvaluado[], m: Metodo, nivelServicio: number, fuente: FuenteSigma = 'MUESTRA'): ResultadoInventario {
  const z = normalInversa(nivelServicio / 100);
  const P = SEMANAS_ENTREGA + SEMANAS_REVISION;
  let demanda = 0, atendida = 0, faltantes = 0, semanas = 0, valor = 0, unidades = 0;
  for (const p of productos) {
    const sigma = (k: number) => (fuente === 'MAYOR' ? Math.max(p.sigmas[m][k], p.sigmasValidacion[m][k] ?? 0) : p.sigmas[m][k]);
    const plan = p.pronosticos[m].map((f, k) => ({ demandaProteccion: f.slice(0, P).reduce((s, x) => s + x, 0), sigma: sigma(k) }));
    const r = simularInventario(p.reales, plan, { semanasEntrega: SEMANAS_ENTREGA, semanasRevision: SEMANAS_REVISION, z });
    demanda += r.demanda;
    atendida += r.atendida;
    faltantes += r.semanasConFaltante;
    semanas += p.reales.length;
    valor += r.inventarioPromedio * p.precio;
    unidades += r.inventarioPromedio;
  }
  return { metodo: m, nivelServicio, tasaServicio: demanda > 0 ? atendida / demanda : NaN, semanasConFaltante: faltantes / semanas, valorInventario: valor, unidadesInventario: unidades };
}

/** Cuántas veces eligió el motor cada modelo, por tipo de demanda. */
export function eleccionesPorClase(productos: readonly ProductoEvaluado[]): Record<string, Record<string, number>> {
  const r: Record<string, Record<string, number>> = {};
  for (const p of productos) {
    r[p.clase] ??= {};
    for (const e of p.elegidos) r[p.clase][e] = (r[p.clase][e] ?? 0) + 1;
  }
  return r;
}
