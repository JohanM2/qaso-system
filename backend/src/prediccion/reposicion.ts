// Pedido sugerido con una política de revisión periódica (R, S).
//
// Cada R días (período de revisión) se pide lo necesario para llegar a un nivel objetivo S. Lo que se pide hoy
// llega en L días (tiempo de entrega) y debe alcanzar hasta que llegue el pedido siguiente, es decir, durante
// P = L + R días (el «período de protección»):
//   demanda esperada  = pronóstico semanal sumado durante P (P ÷ 7 semanas; la última semana, en proporción)
//   stock de seguridad = z × σ × √(P ÷ 7), con z según el nivel de servicio (95 % → 1,645) y σ la desviación de
//                        los errores semanales del pronóstico; nunca menos que el stock mínimo del producto
//   objetivo S         = demanda esperada + stock de seguridad
//   posición           = stock + en tránsito entre bodegas + por recibir de proveedores
//   cantidad sugerida  = S − posición, redondeada hacia arriba a unidades enteras (0 si no hace falta pedir)
// Supuesto: los errores de semanas distintas son independientes (por eso σ crece con la raíz de las semanas).
import { normalInversa } from './estadistica.js';

export const NIVEL_SERVICIO_PREDETERMINADO = 95;
export const DIAS_REVISION_PREDETERMINADOS = 7;
export const DIAS_ENTREGA_PREDETERMINADOS = 7;
export const LIMITES_REPOSICION = {
  nivelMinimo: 50, nivelMaximo: 99.9, revisionMinima: 1, revisionMaxima: 90, entregaMinima: 0, entregaMaxima: 365
} as const;

/** Semanas de pronóstico que hacen falta para cubrir el período de protección (al menos 4). */
export const horizonteNecesario = (diasEntrega: number, diasRevision: number) => Math.max(4, Math.ceil((diasEntrega + diasRevision) / 7));

/** Suma el pronóstico semanal durante «semanas» semanas (la última, en proporción). */
export function demandaEnSemanas(pronostico: readonly number[], semanas: number): number {
  if (semanas <= 0 || !pronostico.length) return 0;
  let total = 0;
  const completas = Math.floor(semanas);
  for (let h = 0; h < completas; h++) total += pronostico[Math.min(h, pronostico.length - 1)];
  const resto = semanas - completas;
  if (resto > 0) total += resto * pronostico[Math.min(completas, pronostico.length - 1)];
  return total;
}

export interface DatosReposicion {
  /** Pronóstico de las próximas semanas (al menos horizonteNecesario semanas). */
  pronostico: readonly number[];
  sigma: number;
  diasEntrega: number;
  diasRevision: number;
  /** Porcentaje (95 = 95 %). */
  nivelServicio: number;
  stockMinimo: number;
  stock: number;
  enTransito: number;
  porRecibir: number;
}

export interface CalculoReposicion {
  diasProteccion: number;
  semanasProteccion: number;
  demandaProteccion: number;
  z: number;
  stockSeguridadCalculado: number;
  stockSeguridad: number;
  /** true si el stock de seguridad calculado era menor que el stock mínimo y se usó el mínimo. */
  usaStockMinimo: boolean;
  objetivo: number;
  posicion: number;
  cantidad: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export function calcularReposicion(d: DatosReposicion): CalculoReposicion {
  const diasProteccion = d.diasEntrega + d.diasRevision;
  const semanasProteccion = diasProteccion / 7;
  const demandaProteccion = demandaEnSemanas(d.pronostico, semanasProteccion);
  const z = normalInversa(d.nivelServicio / 100);
  const calculado = Math.max(0, z * d.sigma * Math.sqrt(semanasProteccion));
  const usaStockMinimo = d.stockMinimo > calculado;
  const stockSeguridad = usaStockMinimo ? d.stockMinimo : calculado;
  const objetivo = demandaProteccion + stockSeguridad;
  const posicion = d.stock + d.enTransito + d.porRecibir;
  const falta = objetivo - posicion;
  // El margen evita pedir 1 unidad por un residuo de coma flotante (por ejemplo 0,0000000001)
  const cantidad = falta > 1e-9 ? Math.ceil(falta - 1e-9) : 0;
  return {
    diasProteccion, semanasProteccion: r2(semanasProteccion), demandaProteccion: r2(demandaProteccion), z: Math.round(z * 1000) / 1000,
    stockSeguridadCalculado: r2(calculado), stockSeguridad: r2(stockSeguridad), usaStockMinimo,
    objetivo: r2(objetivo), posicion: r2(posicion), cantidad
  };
}
