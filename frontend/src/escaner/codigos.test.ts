// Reglas de los códigos de barras en la interfaz, lecturas sobre listas y reparto en hojas.
import { describe, expect, it } from 'vitest';
import { textoDiferencia } from '../paginas/Conteos';
import { repartirEnHojas } from '../paginas/Etiquetas';
import { digitoGtin, direccionQr, errorCodigoBarras, gtinValido, pareceEscaneado, simbologia, sumarLectura, type LineaConCantidad } from './codigos';

describe('Códigos de barras', () => {
  it('calcula el dígito de verificación igual que el servidor', () => {
    expect(digitoGtin('770200400350')).toBe(8);
    expect(digitoGtin('9638507')).toBe(4);
    expect(digitoGtin('03600029145')).toBe(2);
    expect(gtinValido('2009000000018')).toBe(true);
    expect(gtinValido('2009000000019')).toBe(false);
  });
  it('avisa los errores antes de enviar', () => {
    expect(errorCodigoBarras('')).toBe('');
    expect(errorCodigoBarras('7702004003508')).toBe('');
    expect(errorCodigoBarras('ABC-12')).toBe('');
    expect(errorCodigoBarras('7702004003509')).toMatch(/último número del código de barras/);
    expect(errorCodigoBarras('Código')).toMatch(/sin tilde/);
    expect(errorCodigoBarras('x'.repeat(65))).toMatch(/64/);
  });
  it('elige con qué tipo de código se imprime', () => {
    expect(simbologia('7702004003508')).toBe('ean13');
    expect(simbologia('96385074')).toBe('ean8');
    expect(simbologia('036000291452')).toBe('upca');
    expect(simbologia('7702004003509')).toBe('code128'); // EAN mal escrito: se imprime tal cual
    expect(simbologia('P-001')).toBe('code128');
  });
  it('arma la dirección del QR y reconoce lo que viene de un lector', () => {
    expect(direccionQr('CAJA 12', 'https://qaso.ejemplo.co')).toBe('https://qaso.ejemplo.co/productos/CAJA%2012');
    expect(pareceEscaneado('7702004003508')).toBe(true);
    expect(pareceEscaneado('https://x.co/productos/P1')).toBe(true);
    expect(pareceEscaneado('P001')).toBe(false);
    expect(pareceEscaneado('1234')).toBe(false);
  });
});

describe('Lecturas sobre una lista de productos', () => {
  let clave = 100;
  const nueva = (d: Partial<LineaConCantidad>): LineaConCantidad => ({ clave: clave++, codigo: '', cantidad: '', ...d });
  it('ocupa la línea vacía, luego suma 1 y luego agrega líneas nuevas', () => {
    let ls: LineaConCantidad[] = [nueva({})];
    ls = sumarLectura(ls, 'p001', nueva).lineas;
    expect(ls.map((l) => [l.codigo, l.cantidad])).toEqual([['P001', '1']]);
    const r = sumarLectura(ls, 'P001', nueva);
    expect(r.mensaje).toBe('P001: 2');
    ls = sumarLectura(r.lineas, 'P002', nueva).lineas;
    expect(ls.map((l) => [l.codigo, l.cantidad])).toEqual([['P001', '2'], ['P002', '1']]);
  });
  it('respeta la cantidad que ya estaba escrita y el máximo de líneas', () => {
    expect(sumarLectura([nueva({ codigo: 'P1', cantidad: '2.5' })], 'P1', nueva).lineas[0].cantidad).toBe('3.5');
    const llenas = [nueva({ codigo: 'A', cantidad: '1' }), nueva({ codigo: 'B', cantidad: '1' })];
    expect(sumarLectura(llenas, 'C', nueva, 2)).toMatchObject({ lineas: llenas, mensaje: 'No caben más productos (máximo 2).' });
  });
});

describe('Etiquetas y conteos', () => {
  it('reparte 24 etiquetas por hoja A4 y una por página en la térmica', () => {
    const e = Array.from({ length: 50 }, (_, i) => i);
    expect(repartirEnHojas(e, 'a4').map((h) => h.length)).toEqual([24, 24, 2]);
    expect(repartirEnHojas(e.slice(0, 3), 'termica')).toEqual([[0], [1], [2]]);
    expect(repartirEnHojas([], 'a4')).toEqual([]);
  });
  it('muestra las diferencias del conteo con su signo', () => {
    expect(textoDiferencia(null)).toBe('');
    expect(textoDiferencia(0)).toBe('Coincide');
    expect(textoDiferencia(2)).toBe('+2');
    expect(textoDiferencia(-3.5)).toBe('−3,5');
  });
});
