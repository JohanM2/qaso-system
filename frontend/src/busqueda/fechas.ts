// Fechas con un toque. En lugar de elegir dos fechas en el calendario, un botón:
// «Hoy», «Esta semana», «Este mes», «Mes pasado» o «Últimos 30 días» (como los períodos del Panel). Los calendarios
// siguen en «Otras fechas». Lo elegido queda en la dirección como «periodo» (?periodo=mes-pasado), así al volver atrás o
// al compartir la dirección se ven las mismas fechas; con «Otras fechas», también «desde» y «hasta».
import { fechaIso, fechaLegible } from '../util/formato';

export type Periodo = '' | 'hoy' | 'semana' | 'mes' | 'mes-pasado' | '30' | 'otras';

/** Los botones de las fechas con un toque, en el orden en que se muestran. */
export const PERIODOS_RAPIDOS = [
  { valor: 'hoy', texto: 'Hoy' },
  { valor: 'semana', texto: 'Esta semana' },
  { valor: 'mes', texto: 'Este mes' },
  { valor: 'mes-pasado', texto: 'Mes pasado' },
  { valor: '30', texto: 'Últimos 30 días' }
] as const satisfies readonly { valor: Periodo; texto: string }[];

const VALIDOS: readonly string[] = ['', 'hoy', 'semana', 'mes', 'mes-pasado', '30', 'otras'];

/** El período escrito en la dirección, o el predeterminado si no es uno de los conocidos. */
export function leerPeriodo(valor: string | null | undefined, predeterminado: Periodo): Periodo {
  return valor !== null && valor !== undefined && VALIDOS.includes(valor) ? (valor as Periodo) : predeterminado;
}

const dia = (anio: number, mes: number, d: number) => fechaIso(new Date(anio, mes, d));

/**
 * Fechas «desde» y «hasta» (AAAA-MM-DD) de un período, contado desde «hoy». La semana empieza el lunes. Sin período
 * (''), sin fechas. «otras» usa las fechas escritas.
 */
export function rangoDe(periodo: Periodo, desde = '', hasta = '', hoy = new Date()): { desde: string; hasta: string } {
  const a = hoy.getFullYear(), m = hoy.getMonth(), d = hoy.getDate();
  const h = dia(a, m, d);
  switch (periodo) {
    case 'hoy': return { desde: h, hasta: h };
    case 'semana': return { desde: dia(a, m, d - ((hoy.getDay() + 6) % 7)), hasta: h };
    case 'mes': return { desde: dia(a, m, 1), hasta: h };
    case 'mes-pasado': return { desde: dia(a, m - 1, 1), hasta: dia(a, m, 0) };
    case '30': return { desde: dia(a, m, d - 29), hasta: h };
    case 'otras': return { desde, hasta };
    default: return { desde: '', hasta: '' };
  }
}

/** «Del 01/12/2026 al 07/12/2026», «El 07/12/2026», «Desde el 01/12/2026» o «Hasta el 07/12/2026». */
export function textoRango(desde: string, hasta: string): string {
  if (desde && hasta) return desde === hasta ? `El ${fechaLegible(desde)}` : `Del ${fechaLegible(desde)} al ${fechaLegible(hasta)}`;
  if (desde) return `Desde el ${fechaLegible(desde)}`;
  if (hasta) return `Hasta el ${fechaLegible(hasta)}`;
  return '';
}
