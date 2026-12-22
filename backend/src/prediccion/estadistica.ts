// Funciones estadísticas: distribución normal y prueba de Wilcoxon de rangos con signo.
// Sin paquetes externos; cada fórmula cita su fuente para que se pueda revisar.

/**
 * Función de error complementaria, erfc(x).
 * Aproximación de Chebyshev de Numerical Recipes (Press et al., 2.ª ed., §6.2, «erfcc»):
 * error relativo menor que 1,2 × 10⁻⁷ en todo el rango, también en las colas.
 */
export function erfc(x: number): number {
  const z = Math.abs(x);
  const t = 1 / (1 + 0.5 * z);
  const r = t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 +
    t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
  return x >= 0 ? r : 2 - r;
}

/** Probabilidad acumulada de la normal estándar, P(Z ≤ z). */
export const normalAcumulada = (z: number) => 0.5 * erfc(-z / Math.SQRT2);

/**
 * Inversa de la normal estándar: el z tal que P(Z ≤ z) = p.
 * Algoritmo de Peter J. Acklam (2003), error relativo menor que 1,15 × 10⁻⁹.
 * Se usa para pasar del nivel de servicio (95 %) al factor z del stock de seguridad (1,645).
 */
export function normalInversa(p: number): number {
  if (!(p > 0 && p < 1)) throw new RangeError('La probabilidad debe estar entre 0 y 1 (sin incluirlos).');
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const bajo = 0.02425;
  const cola = (q: number) => (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  if (p < bajo) return cola(Math.sqrt(-2 * Math.log(p)));
  if (p > 1 - bajo) return -cola(Math.sqrt(-2 * Math.log(1 - p)));
  const q = p - 0.5;
  const r = q * q;
  return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) /
    (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

export interface ResultadoWilcoxon {
  /** Pares con diferencia distinta de cero (los empates en cero se descartan, método de Wilcoxon). */
  n: number;
  /** Pares descartados por diferencia cero. */
  ceros: number;
  /** Suma de rangos de las diferencias positivas y negativas. */
  wMas: number;
  wMenos: number;
  /** Estadístico z (aproximación normal, con corrección por empates y sin corrección de continuidad). */
  z: number;
  /** Valor p de dos colas. */
  p: number;
  /** Tamaño del efecto r = |z| / √n (Rosenthal): 0,1 pequeño, 0,3 mediano, 0,5 grande. */
  r: number;
  /** Mediana de las diferencias (incluidas las que son cero). */
  medianaDiferencias: number;
}

/**
 * Prueba de Wilcoxon de rangos con signo para datos pareados (Wilcoxon, 1945).
 * Compara, producto por producto, el error de dos métodos: H₀ = la mediana de las diferencias es 0.
 * Con cientos de pares la aproximación normal es muy precisa (se exige n ≥ 10).
 */
export function wilcoxon(a: readonly number[], b: readonly number[]): ResultadoWilcoxon {
  if (a.length !== b.length) throw new Error('Las dos listas deben tener el mismo tamaño.');
  // Las diferencias se redondean a 12 cifras para que el ruido de coma flotante no rompa los empates
  const todas = a.map((x, i) => Number((x - b[i]).toPrecision(12)));
  const dif = todas.filter((x) => x !== 0);
  const n = dif.length;
  if (n < 10) throw new Error('La prueba de Wilcoxon necesita al menos 10 pares con diferencia distinta de cero.');
  const orden = dif.map((x, i) => ({ abs: Math.abs(x), signo: Math.sign(x), i })).sort((x, y) => x.abs - y.abs);
  let wMas = 0, wMenos = 0, empates = 0;
  for (let i = 0; i < n;) {
    let j = i;
    while (j + 1 < n && orden[j + 1].abs === orden[i].abs) j++;
    const rango = (i + j + 2) / 2; // promedio de los rangos i+1 ... j+1
    const t = j - i + 1;
    if (t > 1) empates += t * t * t - t;
    for (let k = i; k <= j; k++) { if (orden[k].signo > 0) wMas += rango; else wMenos += rango; }
    i = j + 1;
  }
  const media = (n * (n + 1)) / 4;
  const varianza = (n * (n + 1) * (2 * n + 1)) / 24 - empates / 48;
  const z = (wMas - media) / Math.sqrt(varianza);
  const ordenadas = [...todas].sort((x, y) => x - y);
  const m = Math.floor(ordenadas.length / 2);
  return {
    n, ceros: todas.length - n, wMas, wMenos, z,
    p: Math.min(1, erfc(Math.abs(z) / Math.SQRT2)),
    r: Math.abs(z) / Math.sqrt(n),
    medianaDiferencias: ordenadas.length % 2 ? ordenadas[m] : (ordenadas[m - 1] + ordenadas[m]) / 2
  };
}
