// Simulación del inventario con la política de revisión periódica (R, S), semana a semana.
//
// Sirve para medir qué pasa con el inventario si se pide con un pronóstico o con otro: no basta con que un
// método acierte más; lo que importa al negocio es cuánta demanda se atiende y cuánto inventario se mantiene.
// Reglas de cada semana k:
//   1. llega lo pedido hace L semanas;
//   2. cada R semanas se revisa: objetivo S_k = demanda esperada en L + R semanas + z × σ × √(L + R);
//      se pide S_k − (stock + lo pedido que no ha llegado), si es positivo;
//   3. se atiende la demanda con el stock; lo que falta se pierde (venta perdida, no se acumula);
//   4. se anota el stock al final de la semana.
// Se arranca con el stock en el objetivo de la primera semana y sin pedidos en camino.
// Las cantidades no se redondean (se mide la política, no el redondeo).

export interface PasoPlan {
  /** Demanda esperada durante L + R semanas, pronosticada con lo observado antes de la semana k. */
  demandaProteccion: number;
  /** Desviación de los errores semanales del pronóstico. */
  sigma: number;
}

export interface OpcionesSimulacion {
  semanasEntrega: number;
  semanasRevision: number;
  z: number;
}

export interface ResultadoSimulacion {
  demanda: number;
  atendida: number;
  /** Fracción de la demanda atendida con stock (fill rate); null si no hubo demanda. */
  tasaServicio: number | null;
  semanasConFaltante: number;
  /** Stock promedio al final de cada semana (unidades). */
  inventarioPromedio: number;
  unidadesPedidas: number;
  pedidos: number;
}

export function simularInventario(demanda: readonly number[], plan: readonly PasoPlan[], op: OpcionesSimulacion): ResultadoSimulacion {
  if (plan.length !== demanda.length) throw new Error('Debe haber un paso del plan por cada semana de demanda.');
  const K = demanda.length;
  const L = Math.max(0, Math.round(op.semanasEntrega));
  const R = Math.max(1, Math.round(op.semanasRevision));
  const P = L + R;
  const objetivo = (k: number) => plan[k].demandaProteccion + op.z * plan[k].sigma * Math.sqrt(P);
  const llegadas = new Float64Array(K + L + 1);
  let stock = K ? Math.max(0, objetivo(0)) : 0;
  let enCamino = 0, total = 0, atendida = 0, faltantes = 0, sumaStock = 0, pedido = 0, pedidos = 0;
  for (let k = 0; k < K; k++) {
    stock += llegadas[k];
    enCamino -= llegadas[k];
    if (k % R === 0) {
      const q = objetivo(k) - (stock + enCamino);
      if (q > 1e-9) {
        pedido += q;
        pedidos++;
        if (L === 0) stock += q;
        else { llegadas[k + L] += q; enCamino += q; }
      }
    }
    const d = demanda[k];
    const servida = Math.min(stock, d);
    stock -= servida;
    total += d;
    atendida += servida;
    if (d - servida > 1e-9) faltantes++;
    sumaStock += stock;
  }
  return {
    demanda: total, atendida, tasaServicio: total > 0 ? atendida / total : null, semanasConFaltante: faltantes,
    inventarioPromedio: K ? sumaStock / K : 0, unidadesPedidas: pedido, pedidos
  };
}
