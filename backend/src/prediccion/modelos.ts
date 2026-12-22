// Modelos de pronóstico de la demanda semanal.
//
// Todos trabajan sobre una serie y[0..n−1] de unidades vendidas por semana y producen el pronóstico de la
// semana t+h hecho con lo observado hasta la semana t. Son los métodos clásicos de la gestión de inventarios:
// - Promedio móvil de k semanas (la línea base contra la que se compara).
// - Suavización exponencial simple, SES (Brown, 1956): nivel_t = nivel_{t−1} + α (y_t − nivel_{t−1}).
// - Holt con tendencia amortiguada (Gardner y McKenzie, 1985): sigue la tendencia, pero la frena con φ < 1
//   para no proyectarla sin fin.
// - Croston con la corrección de Syntetos y Boylan, SBA (2005): para productos que se venden de vez en cuando;
//   suaviza por separado el tamaño de las ventas y el intervalo entre ellas.
// - TSB (Teunter, Syntetos y Babai, 2011): como Croston, pero suaviza la probabilidad de venta en cada semana,
//   así baja el pronóstico de un producto que se dejó de vender.
// Los parámetros se eligen en una rejilla fija (siempre el mismo resultado): el que da el menor error
// cuadrático medio de un paso dentro de la muestra.

export type NombreModelo = 'PROMEDIO_MOVIL' | 'SES' | 'HOLT_AMORTIGUADO' | 'SBA' | 'TSB';

export const NOMBRE_MODELO: Record<NombreModelo, string> = {
  PROMEDIO_MOVIL: 'Promedio móvil',
  SES: 'Suavización exponencial simple',
  HOLT_AMORTIGUADO: 'Holt con tendencia amortiguada',
  SBA: 'Croston-SBA',
  TSB: 'TSB'
};

export interface Parametros {
  ventana?: number;
  alfa?: number;
  beta?: number;
  phi?: number;
}

/** Valores de arranque de los modelos, calculados con la parte de la serie que se usa para ajustar. */
export interface EstadoInicial {
  /** Promedio de las primeras 4 semanas (SES y Holt). */
  nivel: number;
  /** (promedio de las semanas 5 a 8 − promedio de las semanas 1 a 4) ÷ 4, o 0 con menos de 8 semanas (Holt). */
  tendencia: number;
  /** Promedio de las semanas con venta (Croston y TSB). */
  tamano: number;
  /** Semanas ÷ semanas con venta (Croston). */
  intervalo: number;
  /** Semanas con venta ÷ semanas (TSB). */
  probabilidad: number;
}

function promedio(y: readonly number[], desde: number, hasta: number): number {
  let s = 0;
  for (let i = desde; i < hasta; i++) s += y[i];
  return hasta > desde ? s / (hasta - desde) : 0;
}

export function estadoInicial(y: readonly number[]): EstadoInicial {
  const n = y.length;
  const nivel = promedio(y, 0, Math.min(4, n));
  const tendencia = n >= 8 ? (promedio(y, 4, 8) - promedio(y, 0, 4)) / 4 : 0;
  let suma = 0, ventas = 0;
  for (const v of y) if (v > 0) { suma += v; ventas++; }
  return {
    nivel,
    tendencia,
    tamano: ventas ? suma / ventas : 0,
    intervalo: ventas ? n / ventas : Math.max(1, n),
    probabilidad: n ? ventas / n : 0
  };
}

export interface Corrida {
  /** Pronóstico de la semana t+h (h ≥ 1) con lo observado hasta la semana t (t = −1: antes del primer dato). */
  pronostico(t: number, h: number): number;
}

/** Ejecuta un modelo sobre toda la serie con parámetros y arranque fijos. */
export function correr(modelo: NombreModelo, y: readonly number[], p: Parametros, ini: EstadoInicial): Corrida {
  const n = y.length;
  switch (modelo) {
    case 'PROMEDIO_MOVIL': {
      const k = p.ventana ?? 4;
      const acumulado = new Float64Array(n + 1);
      for (let i = 0; i < n; i++) acumulado[i + 1] = acumulado[i] + y[i];
      return {
        pronostico(t) {
          if (t < 0) return ini.nivel;
          const desde = Math.max(0, t - k + 1);
          return (acumulado[t + 1] - acumulado[desde]) / (t + 1 - desde);
        }
      };
    }
    case 'SES': {
      const a = p.alfa!;
      const nivel = new Float64Array(n + 1);
      nivel[0] = ini.nivel;
      for (let t = 0; t < n; t++) nivel[t + 1] = nivel[t] + a * (y[t] - nivel[t]);
      return { pronostico: (t) => nivel[t + 1] };
    }
    case 'HOLT_AMORTIGUADO': {
      const a = p.alfa!, b = p.beta!, phi = p.phi!;
      const nivel = new Float64Array(n + 1), tend = new Float64Array(n + 1);
      nivel[0] = ini.nivel;
      tend[0] = ini.tendencia;
      for (let t = 0; t < n; t++) {
        const previsto = nivel[t] + phi * tend[t];
        nivel[t + 1] = a * y[t] + (1 - a) * previsto;
        tend[t + 1] = b * (nivel[t + 1] - nivel[t]) + (1 - b) * phi * tend[t];
      }
      return {
        pronostico(t, h) {
          // φ + φ² + ... + φ^h
          let suma = 0, f = 1;
          for (let i = 0; i < h; i++) { f *= phi; suma += f; }
          return Math.max(0, nivel[t + 1] + suma * tend[t + 1]);
        }
      };
    }
    case 'SBA': {
      const a = p.alfa!;
      const tam = new Float64Array(n + 1), inter = new Float64Array(n + 1);
      tam[0] = ini.tamano;
      inter[0] = ini.intervalo;
      let q = 1; // semanas desde la última venta, contando la actual
      for (let t = 0; t < n; t++) {
        if (y[t] > 0) {
          tam[t + 1] = tam[t] + a * (y[t] - tam[t]);
          inter[t + 1] = inter[t] + a * (q - inter[t]);
          q = 1;
        } else {
          tam[t + 1] = tam[t];
          inter[t + 1] = inter[t];
          q++;
        }
      }
      const correccion = 1 - a / 2;
      return { pronostico: (t) => (inter[t + 1] > 0 ? (correccion * tam[t + 1]) / inter[t + 1] : 0) };
    }
    case 'TSB': {
      const a = p.alfa!, b = p.beta!;
      const tam = new Float64Array(n + 1), prob = new Float64Array(n + 1);
      tam[0] = ini.tamano;
      prob[0] = ini.probabilidad;
      for (let t = 0; t < n; t++) {
        const vende = y[t] > 0;
        prob[t + 1] = prob[t] + b * ((vende ? 1 : 0) - prob[t]);
        tam[t + 1] = vende ? tam[t] + a * (y[t] - tam[t]) : tam[t];
      }
      return { pronostico: (t) => prob[t + 1] * tam[t + 1] };
    }
  }
}

/** Rejillas de parámetros (en orden: ante un empate gana el primero, que es el más suave). */
export const REJILLAS: Record<Exclude<NombreModelo, 'PROMEDIO_MOVIL'>, Parametros[]> = {
  SES: [0.02, 0.05, 0.1, 0.15, 0.2, 0.3, 0.4, 0.5, 0.7, 0.9].map((alfa) => ({ alfa })),
  HOLT_AMORTIGUADO: [0.05, 0.1, 0.2, 0.3, 0.5].flatMap((alfa) =>
    [0.02, 0.05, 0.1, 0.2].filter((beta) => beta <= alfa).flatMap((beta) => [0.8, 0.9, 0.98].map((phi) => ({ alfa, beta, phi })))),
  SBA: [0.02, 0.05, 0.1, 0.15, 0.2, 0.3].map((alfa) => ({ alfa })),
  TSB: [0.05, 0.1, 0.2, 0.3].flatMap((alfa) => [0.02, 0.05, 0.1, 0.2, 0.3].map((beta) => ({ alfa, beta })))
};

/** Error cuadrático medio de un paso dentro de la muestra (desde la segunda semana). */
export function errorCuadraticoMedio(y: readonly number[], c: Corrida): number {
  if (y.length < 2) return 0;
  let s = 0;
  for (let t = 1; t < y.length; t++) { const e = y[t] - c.pronostico(t - 1, 1); s += e * e; }
  return s / (y.length - 1);
}

export interface Ajuste {
  modelo: NombreModelo;
  parametros: Parametros;
  inicial: EstadoInicial;
  corrida: Corrida;
  /** Error cuadrático medio de un paso dentro de la muestra. */
  ecm: number;
}

/** Elige los parámetros del modelo con la serie dada (y su propio arranque). */
export function ajustar(modelo: NombreModelo, y: readonly number[], parametrosFijos?: Parametros): Ajuste {
  const inicial = estadoInicial(y);
  const opciones = modelo === 'PROMEDIO_MOVIL' ? [parametrosFijos ?? { ventana: 4 }] : parametrosFijos ? [parametrosFijos] : REJILLAS[modelo];
  let mejor: Ajuste | null = null;
  for (const parametros of opciones) {
    const corrida = correr(modelo, y, parametros, inicial);
    const ecm = errorCuadraticoMedio(y, corrida);
    if (!mejor || ecm < mejor.ecm - 1e-12) mejor = { modelo, parametros, inicial, corrida, ecm };
  }
  return mejor!;
}
