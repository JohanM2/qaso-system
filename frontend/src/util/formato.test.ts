import { describe, expect, it } from 'vitest';
import { armarCsv, celdaCsv, enAlerta, estadoDe, fechaIso, fechaLegible, fmtBytes, fmtNum, haceDias, haceUnMes, textoTipo, esEntrada } from './formato';

describe('Formatos de Colombia', () => {
  it('números con coma decimal y punto de miles', () => {
    expect(fmtNum(1234.5)).toBe('1.234,5');
    expect(fmtNum(8.25)).toBe('8,25');
    expect(fmtNum(0)).toBe('0');
    expect(fmtNum(null)).toBe('');
    expect(fmtNum(Number.NaN)).toBe('');
  });
  it('fechas dd/mm/aaaa', () => {
    expect(fechaLegible('2026-11-05')).toBe('05/11/2026');
    expect(fechaLegible('texto')).toBe('texto');
    expect(fechaIso(new Date(2026, 0, 9))).toBe('2026-01-09');
    expect(haceDias(7, new Date(2026, 10, 3))).toBe('2026-10-27');
    expect(haceUnMes(new Date(2026, 2, 31))).toBe('2026-03-03');
  });
  it('tamaños de archivo', () => {
    expect(fmtBytes(512)).toBe('512 B');
    expect(fmtBytes(75 * 1024)).toBe('75 KB');
    expect(fmtBytes(3.5 * 1024 * 1024)).toBe('3,5 MB');
  });
});

describe('Reglas', () => {
  it('estado del producto', () => {
    expect(estadoDe({ activo: false, cantidad: 5, stockMin: 1 })).toBe('Inactivo');
    expect(estadoDe({ activo: true, cantidad: 0, stockMin: 1 })).toBe('Sin Stock');
    expect(estadoDe({ activo: true, cantidad: 5, stockMin: 5 })).toBe('Stock Bajo');
    expect(estadoDe({ activo: true, cantidad: 5, stockMin: 0 })).toBe('Normal');
  });
  it('alerta solo para sin stock o stock bajo', () => {
    expect(enAlerta({ activo: true, cantidad: 0, stockMin: 0 })).toBe(true);
    expect(enAlerta({ activo: true, cantidad: 3, stockMin: 5 })).toBe(true);
    expect(enAlerta({ activo: true, cantidad: 9, stockMin: 5 })).toBe(false);
  });
  it('tipos de movimiento', () => {
    expect(textoTipo('AJUSTE_NEGATIVO')).toBe('Ajuste −');
    expect(textoTipo('OTRO')).toBe('OTRO');
    expect(esEntrada('TRASLADO_ENTRADA')).toBe(true);
    expect(esEntrada('SALIDA')).toBe(false);
  });
});

describe('CSV seguro para Excel', () => {
  it('neutraliza fórmulas y escapa comillas', () => {
    expect(celdaCsv('=HYPERLINK("x")')).toBe('"\'=HYPERLINK(""x"")"');
    expect(celdaCsv('+1')).toBe('"\'+1"');
    expect(celdaCsv(null)).toBe('""');
    expect(celdaCsv(10)).toBe('"10"');
  });
  it('arma el archivo con BOM para que Excel lea las tildes', () => {
    const csv = armarCsv(['Código', 'Nombre'], [['P1', 'Té']]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv.slice(1)).toBe('"Código","Nombre"\n"P1","Té"\n');
  });
});
