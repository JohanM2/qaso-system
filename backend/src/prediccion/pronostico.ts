// Motor de pronóstico: elige, para cada producto, el modelo que menos se equivocó en sus últimas semanas.
//
// Pasos con la serie semanal y[0..n−1] (lo observado hasta hoy, nada del futuro):
// 1. Validación: se separan las últimas V semanas (13, o un tercio de la serie si es corta). Cada modelo estima
//    sus parámetros SOLO con las semanas anteriores y luego pronostica, semana a semana, las V semanas
//    reservadas, de 1 a H semanas hacia adelante. Su error es el MAE de esos pronósticos.
// 2. Elección: gana el modelo del motor (SES, Holt amortiguado, Croston-SBA o TSB) con menor MAE de validación;
//    la línea base (promedio móvil) elige su ventana (4, 8 o 12 semanas) con el mismo criterio.
// 3. Pronóstico: el modelo elegido vuelve a estimar sus parámetros con toda la serie y pronostica H semanas.
// Con menos de 8 semanas de historia no hay con qué validar: se usa el promedio móvil de lo que haya
// («historia corta»). El cálculo es determinista: los mismos datos dan siempre el mismo resultado.
import { clasificar, type Clasificacion } from './clasificacion.js';
import { ajustar, correr, estadoInicial, type NombreModelo, type Parametros } from './modelos.js';

export const MODELOS_MOTOR = ['SES', 'HOLT_AMORTIGUADO', 'SBA', 'TSB'] as const satisfies readonly NombreModelo[];
export const VENTANAS_PROMEDIO_MOVIL = [4, 8, 12] as const;
export const HORIZONTE = 4;
export const SEMANAS_VALIDACION = 13;
export const MINIMO_SEMANAS = 8;
/** Historia máxima que se usa (las semanas más antiguas casi no influyen y alargan el cálculo). */
export const MAXIMO_SEMANAS = 156;

export interface ResultadoModelo {
  modelo: NombreModelo;
  parametros: Parametros;
  /** MAE de validación (null si la historia es corta y no hubo validación). */
  maeValidacion: number | null;
  /** MAPE de validación en %, con las semanas con venta (null si no hubo ventas o validación). */
  mapeValidacion: number | null;
  /** Pronóstico de las semanas 1..H siguientes al final de la serie (nunca negativo). */
  pronostico: number[];
  /** Desviación de los errores de un paso dentro de la muestra (raíz del error cuadrático medio). */
  sigma: number;
  /** Desviación de los errores de un paso en la validación, fuera de la muestra (null sin validación). */
  sigmaValidacion: number | null;
}

export interface Pronostico extends Clasificacion {
  semanas: number;
  historiaCorta: boolean;
  semanasValidacion: number;
  /** El modelo del motor que se usa. */
  elegido: ResultadoModelo;
  /** La línea base: el promedio móvil con la mejor ventana. */
  promedioMovil: ResultadoModelo;
  /** Todos los modelos probados (los del motor y las ventanas del promedio móvil), en orden fijo. */
  modelos: ResultadoModelo[];
}

export interface OpcionesPronostico {
  horizonte?: number;
  /** Semanas de validación; si no se indica, min(13, n ÷ 3). */
  semanasValidacion?: number;
}

interface Candidato { modelo: NombreModelo; parametros?: Parametros }
const CANDIDATOS: Candidato[] = [
  ...MODELOS_MOTOR.map((modelo) => ({ modelo })),
  ...VENTANAS_PROMEDIO_MOVIL.map((ventana) => ({ modelo: 'PROMEDIO_MOVIL' as const, parametros: { ventana } }))
];

function evaluarCandidato(y: readonly number[], c: Candidato, H: number, V: number): ResultadoModelo {
  const n = y.length;
  let maeValidacion: number | null = null, mapeValidacion: number | null = null, sigmaValidacion: number | null = null;
  if (V > 0) {
    // Parámetros y arranque estimados sin las semanas de validación; luego el modelo recorre la serie completa
    const nAjuste = n - V;
    const ajusteParcial = ajustar(c.modelo, y.slice(0, nAjuste), c.parametros);
    const corrida = correr(c.modelo, y, ajusteParcial.parametros, ajusteParcial.inicial);
    let sumaAbs = 0, cuenta = 0, sumaPct = 0, cuentaPct = 0, sumaCuad1 = 0, cuenta1 = 0;
    for (let t = nAjuste - 1; t < n - 1; t++) {
      for (let h = 1; h <= H && t + h < n; h++) {
        const real = y[t + h];
        const e = Math.abs(real - Math.max(0, corrida.pronostico(t, h)));
        sumaAbs += e;
        cuenta++;
        if (real > 0) { sumaPct += e / real; cuentaPct++; }
        if (h === 1) { sumaCuad1 += e * e; cuenta1++; }
      }
    }
    maeValidacion = cuenta ? sumaAbs / cuenta : null;
    mapeValidacion = cuentaPct ? (sumaPct / cuentaPct) * 100 : null;
    sigmaValidacion = cuenta1 ? Math.sqrt(sumaCuad1 / cuenta1) : null;
  }
  const final = ajustar(c.modelo, y, c.parametros);
  const pronostico: number[] = [];
  for (let h = 1; h <= H; h++) pronostico.push(n ? Math.max(0, final.corrida.pronostico(n - 1, h)) : 0);
  return { modelo: c.modelo, parametros: final.parametros, maeValidacion, mapeValidacion, pronostico, sigma: Math.sqrt(final.ecm), sigmaValidacion };
}

const mejorPorValidacion = (lista: ResultadoModelo[]) =>
  lista.reduce((m, x) => ((x.maeValidacion ?? Infinity) < (m.maeValidacion ?? Infinity) - 1e-12 ? x : m));

export function pronosticar(serie: readonly number[], op: OpcionesPronostico = {}): Pronostico {
  const H = Math.max(1, op.horizonte ?? HORIZONTE);
  const y = serie.length > MAXIMO_SEMANAS ? serie.slice(-MAXIMO_SEMANAS) : serie;
  const n = y.length;
  const clasificacion = clasificar(y);

  if (n < MINIMO_SEMANAS) {
    const ventana = Math.max(1, Math.min(4, n));
    const ini = estadoInicial(y);
    const corrida = correr('PROMEDIO_MOVIL', y, { ventana }, ini);
    let s = 0;
    for (let t = 1; t < n; t++) s += (y[t] - corrida.pronostico(t - 1, 1)) ** 2;
    const unico: ResultadoModelo = {
      modelo: 'PROMEDIO_MOVIL', parametros: { ventana }, maeValidacion: null, mapeValidacion: null,
      pronostico: Array.from({ length: H }, () => (n ? corrida.pronostico(n - 1, 1) : 0)),
      sigma: n > 1 ? Math.sqrt(s / (n - 1)) : 0,
      sigmaValidacion: null
    };
    return { ...clasificacion, semanas: n, historiaCorta: true, semanasValidacion: 0, elegido: unico, promedioMovil: unico, modelos: [unico] };
  }

  const V = Math.max(1, Math.min(op.semanasValidacion ?? Math.min(SEMANAS_VALIDACION, Math.floor(n / 3)), n - 2));
  const modelos = CANDIDATOS.map((c) => evaluarCandidato(y, c, H, V));
  return {
    ...clasificacion,
    semanas: n,
    historiaCorta: false,
    semanasValidacion: V,
    elegido: mejorPorValidacion(modelos.filter((m) => m.modelo !== 'PROMEDIO_MOVIL')),
    promedioMovil: mejorPorValidacion(modelos.filter((m) => m.modelo === 'PROMEDIO_MOVIL')),
    modelos
  };
}
