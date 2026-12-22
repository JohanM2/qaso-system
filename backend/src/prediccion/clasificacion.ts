// Clasificación de la demanda (Syntetos, Boylan y Croston, 2005).
//
// Dos números describen cómo se vende un producto:
// - ADI (intervalo medio entre demandas): semanas ÷ semanas con venta. 1 = se vende todas las semanas.
// - CV² (variación de las cantidades): (desviación ÷ promedio)² de las semanas con venta. 0 = siempre lo mismo.
// Con los cortes del artículo (ADI 1,32 y CV² 0,49) quedan cuatro tipos:
//   suave (se vende casi siempre y en cantidades parecidas), errática (casi siempre, cantidades muy variables),
//   intermitente (de vez en cuando, cantidades parecidas) e irregular (de vez en cuando y muy variable).

export type ClaseDemanda = 'SUAVE' | 'ERRATICA' | 'INTERMITENTE' | 'IRREGULAR' | 'SIN_DEMANDA';
export const CLASES: readonly ClaseDemanda[] = ['SUAVE', 'ERRATICA', 'INTERMITENTE', 'IRREGULAR', 'SIN_DEMANDA'];
export const CORTE_ADI = 1.32;
export const CORTE_CV2 = 0.49;

export const NOMBRE_CLASE: Record<ClaseDemanda, string> = {
  SUAVE: 'Suave', ERRATICA: 'Errática', INTERMITENTE: 'Intermitente', IRREGULAR: 'Irregular', SIN_DEMANDA: 'Sin ventas'
};

export interface Clasificacion {
  clase: ClaseDemanda;
  adi: number | null;
  cv2: number | null;
  semanasConDemanda: number;
}

export function clasificar(y: readonly number[]): Clasificacion {
  const positivos = y.filter((v) => v > 0);
  if (!positivos.length) return { clase: 'SIN_DEMANDA', adi: null, cv2: null, semanasConDemanda: 0 };
  const adi = y.length / positivos.length;
  const media = positivos.reduce((s, v) => s + v, 0) / positivos.length;
  const varianza = positivos.reduce((s, v) => s + (v - media) ** 2, 0) / positivos.length;
  const cv2 = varianza / (media * media);
  const frecuente = adi < CORTE_ADI;
  const estable = cv2 < CORTE_CV2;
  const clase: ClaseDemanda = frecuente ? (estable ? 'SUAVE' : 'ERRATICA') : estable ? 'INTERMITENTE' : 'IRREGULAR';
  return { clase, adi, cv2, semanasConDemanda: positivos.length };
}
