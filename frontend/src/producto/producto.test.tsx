import { describe, expect, it } from 'vitest';
import { previaAjuste } from './Formularios';
import { prepararSerie } from './GraficaStock';

describe('Vista previa del ajuste por conteo', () => {
  it('dice qué ajuste se registrará', () => {
    expect(previaAjuste(23, '20', 'Cajas')).toBe('Se registrará un ajuste negativo de 3 Cajas.');
    expect(previaAjuste(23, '26,5'.replace(',', '.'), 'Cajas')).toBe('Se registrará un ajuste positivo de 3,5 Cajas.');
    expect(previaAjuste(23, '23', 'Cajas')).toBe('Coincide con el sistema: no se registrará ningún ajuste.');
    expect(previaAjuste(23, '', 'Cajas')).toBe('');
    expect(previaAjuste(23, 'abc', 'Cajas')).toBe('');
  });
});

describe('Serie de la gráfica de stock', () => {
  it('deja un punto por día (el último saldo) y extiende la línea hasta hoy', () => {
    const s = prepararSerie([
      { fecha: '2026-11-01', stock: 10 }, { fecha: '2026-11-01', stock: 7 }, { fecha: '2026-11-03', stock: 12 }
    ], '2026-11-10');
    expect(s.map((p) => [p.fecha, p.stock])).toEqual([['2026-11-01', 7], ['2026-11-03', 12], ['2026-11-10', 12]]);
    expect(s[1].t - s[0].t).toBe(2 * 86_400_000);
  });
  it('sin movimientos no hay puntos, y si el último es de hoy no se repite', () => {
    expect(prepararSerie([], '2026-11-10')).toEqual([]);
    expect(prepararSerie([{ fecha: '2026-11-10', stock: 4 }], '2026-11-10')).toHaveLength(1);
  });
});
