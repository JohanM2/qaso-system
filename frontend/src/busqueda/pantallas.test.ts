// «Pantallas y ayuda» del buscador general, que se busca en el navegador.
// Frases de todos los días, roles, errores de escritura y glosario.
import { describe, expect, it } from 'vitest';
import type { Rol } from '../api/tipos';
import { GUIAS } from '../ayuda/guias';
import { buscarPantallas, buscarTerminos, coincide, DESTINOS, DESTINOS_PLATAFORMA, distancia, MAX_PANTALLAS, palabrasClave } from './pantallas';

const primera = (texto: string, rol: Rol) => {
  const r = buscarPantallas(texto, rol)[0];
  return r ? `${r.destino.titulo} ${r.destino.ruta}` : null;
};
const rutas = (texto: string, rol: Rol) => buscarPantallas(texto, rol).map((r) => r.destino.ruta);

describe('palabras y comparación', () => {
  it('quita tildes, signos y palabras vacías', () => {
    expect(palabrasClave('¿Dónde puedo registrar una VENTA?')).toEqual(['registrar', 'venta']);
    expect(palabrasClave('Quiero cambiar mi contraseña')).toEqual(['cambiar', 'contrasena']);
    expect(palabrasClave('   ')).toEqual([]);
    expect(palabrasClave('de la el')).toEqual([]);
    expect(palabrasClave('a b c d e f g h i j k l')).toHaveLength(8);
  });

  it('distancia de Damerau-Levenshtein con tope', () => {
    expect(distancia('venta', 'venta')).toBe(0);
    expect(distancia('vneta', 'venta')).toBe(1); // dos letras cambiadas de lugar
    expect(distancia('despaho', 'despacho')).toBe(1); // falta una letra
    expect(distancia('contrasena', 'contrasenia')).toBe(1);
    expect(distancia('guantes', 'gatos')).toBe(2); // más allá del tope: tope + 1
    expect(distancia('ab', 'abcd')).toBe(2);
    expect(distancia('abc', 'xyz', 3)).toBe(3);
  });

  it('una palabra corresponde a otra por su comienzo, su raíz o una letra de diferencia', () => {
    expect(coincide('contr', 'contrasena')).toBe(true); // empieza por lo escrito
    expect(coincide('registro', 'registrar')).toBe(true); // misma raíz
    expect(coincide('contar', 'conteo')).toBe(true);
    expect(coincide('contrasena', 'contar')).toBe(false); // comparten «cont», pero es poco para palabras tan distintas
    expect(coincide('vneta', 'venta')).toBe(true); // una letra de diferencia
    expect(coincide('v', 'venta')).toBe(false); // una sola letra no basta
    expect(coincide('vender', 'venta')).toBe(false);
    expect(coincide('robo', 'rol')).toBe(false);
    expect(coincide('casa', 'cosa')).toBe(false); // palabras cortas: solo exactas o por el comienzo
  });
});

describe('pantallas', () => {
  it('las frases de todos los días del plan llevan a su pantalla', () => {
    expect(primera('registrar una venta', 'BODEGA')).toBe('Movimientos /movimientos?tipo=SALIDA');
    expect(primera('vender', 'ADMIN')).toBe('Movimientos /movimientos?tipo=SALIDA');
    expect(primera('pedir mercancía', 'ADMIN')).toBe('Órdenes de compra /compras');
    expect(primera('contar el inventario', 'BODEGA')).toBe('Conteo físico /conteos');
    expect(primera('cambiar mi contraseña', 'CONSULTA')).toBe('Mi cuenta /cuenta');
  });

  it('más frases y palabras sueltas', () => {
    expect(primera('llegó mercancía', 'BODEGA')).toBe('Movimientos /movimientos?tipo=INGRESO');
    expect(primera('se dañó', 'ADMIN')).toBe('Movimientos /movimientos?tipo=AJUSTE_NEGATIVO');
    expect(primera('qué se está acabando', 'CONSULTA')).toBe('Inventario /inventario?vista=alertas');
    expect(primera('imprimir etiquetas', 'BODEGA')).toBe('Etiquetas /etiquetas');
    expect(primera('crear un usuario', 'ADMIN')).toBe('Usuarios /usuarios');
    expect(primera('mover mercancía a otra bodega', 'BODEGA')).toBe('Traslados /traslados');
    expect(primera('qué pedir', 'ADMIN')).toBe('Pedido sugerido /pedido-sugerido');
    expect(primera('glosario', 'CONSULTA')).toBe('Ayuda /ayuda');
    expect(primera('Panel', 'CONSULTA')).toBe('Panel /');
    expect(primera('kardex', 'CONSULTA')).toBe('Kardex /kardex');
  });

  it('aguanta un error de escritura', () => {
    expect(primera('despaho', 'BODEGA')).toBe('Movimientos /movimientos?tipo=SALIDA');
    expect(primera('contrasena', 'ADMIN')).toBe('Mi cuenta /cuenta');
    expect(primera('etiqeutas', 'ADMIN')).toBe('Etiquetas /etiquetas');
  });

  it('busca también en los pasos de «¿Cómo funciona?»', () => {
    // «escáner» aparece en los pasos de varias pantallas, no en sus frases
    const conteos = GUIAS.conteos.pasos.map((p) => (typeof p === 'string' ? p : p.texto)).join(' ');
    expect(conteos.toLowerCase()).toContain('escan');
    expect(rutas('escanear', 'BODEGA')).toContain('/conteos');
  });

  it('cada rol ve solo las pantallas que puede abrir', () => {
    // CONSULTA no registra: «vender» no lo lleva a Movimientos
    expect(rutas('vender', 'CONSULTA')).not.toContain('/movimientos?tipo=SALIDA');
    expect(rutas('se dañó', 'BODEGA')).not.toContain('/movimientos?tipo=AJUSTE_NEGATIVO');
    expect(rutas('crear un usuario', 'BODEGA')).not.toContain('/usuarios');
    expect(rutas('importar', 'BODEGA')).not.toContain('/productos/importar');
    for (const rol of ['BODEGA', 'CONSULTA'] as Rol[]) {
      for (const d of DESTINOS.filter((x) => x.roles && !x.roles.includes(rol))) {
        expect(rutas(d.titulo, rol), `${rol} no debe ver ${d.titulo}`).not.toContain(d.ruta);
      }
    }
  });

  it('el operador de la plataforma solo ve sus pantallas', () => {
    expect(primera('crear una empresa', 'PLATAFORMA')).toBe('Empresas /');
    expect(primera('copia de seguridad', 'PLATAFORMA')).toBe('Respaldos /respaldos');
    expect(primera('cambiar mi contraseña', 'PLATAFORMA')).toBe('Mi cuenta /cuenta');
    expect(rutas('vender', 'PLATAFORMA')).toEqual([]);
    expect(rutas('glosario', 'PLATAFORMA')).toEqual([]);
    const propias = new Set(DESTINOS_PLATAFORMA.map((d) => d.ruta));
    for (const r of rutas('auditoría respaldo empresa cuenta', 'PLATAFORMA')) expect(propias.has(r)).toBe(true);
  });

  it('nada escrito o nada parecido: ninguna pantalla', () => {
    expect(buscarPantallas('', 'ADMIN')).toEqual([]);
    expect(buscarPantallas('¿?', 'ADMIN')).toEqual([]);
    expect(buscarPantallas('xyzqw', 'ADMIN')).toEqual([]);
  });

  it('nunca más de 4 y sin repetir', () => {
    const r = buscarPantallas('inventario', 'ADMIN');
    expect(r.length).toBeLessThanOrEqual(MAX_PANTALLAS);
    expect(new Set(r.map((x) => x.destino.ruta)).size).toBe(r.length);
  });

  it('si ninguna tiene todas las palabras, muestra las que tienen la mayoría', () => {
    // «xyzqw» no está en ninguna parte, pero «venta» sí
    expect(primera('registrar venta xyzqw', 'BODEGA')).toBe('Movimientos /movimientos?tipo=SALIDA');
    // una de tres palabras no basta
    expect(buscarPantallas('venta xyzqw abcde', 'BODEGA')).toEqual([]);
  });

  it('cada destino lleva a una ruta de la aplicación y sus guías existen', () => {
    for (const d of [...DESTINOS, ...DESTINOS_PLATAFORMA]) {
      expect(d.ruta.startsWith('/')).toBe(true);
      expect(d.frases.length).toBeGreaterThan(0);
      if (d.guia) expect(GUIAS[d.guia]).toBeDefined();
    }
  });
});

describe('glosario', () => {
  const ids = (texto: string, rol: Rol = 'BODEGA') => buscarTerminos(texto, rol).map((t) => t.id);

  it('encuentra el término por su nombre o sus sinónimos', () => {
    expect(ids('venta')[0]).toBe('salida'); // después, Bodega («punto de venta»)
    expect(ids('oc')[0]).toBe('orden-compra');
    expect(ids('stock mínimo')[0]).toBe('stock-minimo');
    expect(ids('Stock')[0]).toBe('stock'); // el término exacto, primero
    expect(ids('kardex')[0]).toBe('kardex');
    expect(ids('nit')[0]).toBe('nit');
  });

  it('todas las palabras deben estar en el nombre o en los sinónimos', () => {
    expect(ids('venta robo')).toEqual([]);
    expect(ids('xyzqw')).toEqual([]);
    expect(ids('')).toEqual([]);
  });

  it('máximo 3 términos', () => {
    expect(buscarTerminos('stock', 'ADMIN').length).toBeLessThanOrEqual(3);
  });

  it('el operador de la plataforma no tiene glosario', () => {
    expect(ids('stock', 'PLATAFORMA')).toEqual([]);
  });
});
