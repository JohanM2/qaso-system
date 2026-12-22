// Métricas de error del pronóstico.
//
// - MAE (error absoluto medio): cuántas unidades se equivoca, en promedio, cada pronóstico.
// - MAPE (error porcentual absoluto medio): el mismo error como porcentaje de la venta real. Divide por la venta,
//   así que no existe en semanas sin ventas: se calcula solo con las semanas en que hubo venta (se dice siempre).
// - WAPE (error porcentual ponderado): Σ|error| ÷ Σ venta real. Sí admite semanas sin venta.
// - MASE (error absoluto escalado, Hyndman y Koehler, 2006): MAE ÷ MAE del pronóstico ingenuo («lo mismo que la
//   semana pasada») en el entrenamiento. Menor que 1 = mejor que el ingenuo. Sirve para promediar productos de
//   escalas distintas.
// - Sesgo: promedio de (pronóstico − real). Positivo = se pronostica de más; negativo = de menos.

function revisar(reales: readonly number[], pronosticos: readonly number[]) {
  if (reales.length !== pronosticos.length) throw new Error('Reales y pronósticos deben tener el mismo tamaño.');
}

export function mae(reales: readonly number[], pronosticos: readonly number[]): number | null {
  revisar(reales, pronosticos);
  if (!reales.length) return null;
  let s = 0;
  for (let i = 0; i < reales.length; i++) s += Math.abs(reales[i] - pronosticos[i]);
  return s / reales.length;
}

/** En porcentaje (12,5 = 12,5 %). Solo con las semanas con venta real mayor que 0; null si no hay ninguna. */
export function mape(reales: readonly number[], pronosticos: readonly number[]): number | null {
  revisar(reales, pronosticos);
  let s = 0, n = 0;
  for (let i = 0; i < reales.length; i++) {
    if (reales[i] > 0) { s += Math.abs(reales[i] - pronosticos[i]) / reales[i]; n++; }
  }
  return n ? (s / n) * 100 : null;
}

/** En porcentaje; null si no hubo ventas. */
export function wape(reales: readonly number[], pronosticos: readonly number[]): number | null {
  revisar(reales, pronosticos);
  let error = 0, total = 0;
  for (let i = 0; i < reales.length; i++) { error += Math.abs(reales[i] - pronosticos[i]); total += reales[i]; }
  return total > 0 ? (error / total) * 100 : null;
}

export function sesgo(reales: readonly number[], pronosticos: readonly number[]): number | null {
  revisar(reales, pronosticos);
  if (!reales.length) return null;
  let s = 0;
  for (let i = 0; i < reales.length; i++) s += pronosticos[i] - reales[i];
  return s / reales.length;
}

/** Denominador del MASE: error absoluto medio del pronóstico ingenuo de un paso en el entrenamiento. */
export function escalaMase(entrenamiento: readonly number[]): number | null {
  if (entrenamiento.length < 2) return null;
  let s = 0;
  for (let i = 1; i < entrenamiento.length; i++) s += Math.abs(entrenamiento[i] - entrenamiento[i - 1]);
  const escala = s / (entrenamiento.length - 1);
  return escala > 0 ? escala : null;
}

export function mase(reales: readonly number[], pronosticos: readonly number[], escala: number | null): number | null {
  const m = mae(reales, pronosticos);
  return m === null || escala === null ? null : m / escala;
}
