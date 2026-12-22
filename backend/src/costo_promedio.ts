export type TipoValorado = 'INGRESO' | 'SALIDA' | 'AJUSTE_POSITIVO' | 'AJUSTE_NEGATIVO';
export const TIPOS_VALORADOS: readonly string[] = ['INGRESO', 'SALIDA', 'AJUSTE_POSITIVO', 'AJUSTE_NEGATIVO'];
/** Lista SQL de los tipos valorados, para «m.tipo IN (…)». */
export const SQL_TIPOS_VALORADOS = "('INGRESO','SALIDA','AJUSTE_POSITIVO','AJUSTE_NEGATIVO')";

export interface MovimientoValorable {
  tipo: string;
  cantidad: number;
  /** Costo por unidad del movimiento, si lo trae (solo las entradas lo usan). */
  costo: number | null;
}

export interface Valoracion {
  /** true si suma al saldo (entrada o ajuste positivo). */
  entra: boolean;
  /** Costo por unidad con el que se valoró: el propio de la entrada o el promedio del momento; null si aún no hay costo. */
  costoUnitario: number | null;
  /** cantidad × costoUnitario; null si aún no hay costo. */
  valor: number | null;
  /** true si es una entrada que trajo su propio costo (y por eso puede cambiar el promedio). */
  costoPropio: boolean;
  /** true si con esta entrada el saldo que no tenía costo tomó el costo de la entrada. */
  saldoSinCostoValorado: boolean;
  /** Saldo, costo promedio y valor después del movimiento. */
  saldo: number;
  promedio: number | null;
  valorSaldo: number | null;
}

export class CostoPromedio {
  saldo = 0;
  promedio: number | null = null;

  get valorSaldo(): number | null {
    return this.promedio === null ? null : this.saldo * this.promedio;
  }

  aplicar(m: MovimientoValorable): Valoracion {
    const q = m.cantidad;
    const entra = m.tipo === 'INGRESO' || m.tipo === 'AJUSTE_POSITIVO';
    if (!entra && m.tipo !== 'SALIDA' && m.tipo !== 'AJUSTE_NEGATIVO') {
      throw new Error('Tipo de movimiento que no se valora: ' + m.tipo);
    }
    const costoPropio = m.tipo === 'INGRESO' && m.costo !== null && Number.isFinite(m.costo);
    let costoUnitario: number | null;
    let saldoSinCostoValorado = false;

    if (costoPropio) {
      const c = m.costo as number;
      costoUnitario = c;
      if (this.promedio === null || this.saldo <= 0) {
        // Primer costo conocido, o no había saldo (un saldo negativo solo aparece con fechas registradas hacia atrás):
        // el promedio es el costo de esta entrada
        saldoSinCostoValorado = this.promedio === null && this.saldo > 0;
        this.promedio = c;
      } else {
        this.promedio = (this.saldo * this.promedio + q * c) / (this.saldo + q);
      }
    } else {
      costoUnitario = this.promedio;
    }
    this.saldo += entra ? q : -q;
    // Evita un «-0» o restos como 1e-13 cuando el saldo vuelve a cero
    if (Math.abs(this.saldo) < 1e-9) this.saldo = 0;

    return {
      entra, costoUnitario, valor: costoUnitario === null ? null : q * costoUnitario, costoPropio, saldoSinCostoValorado,
      saldo: this.saldo, promedio: this.promedio, valorSaldo: this.valorSaldo
    };
  }
}
