// @vitest-environment node
// pruebas de la herramienta de textos (conteo de sílabas, índice de Szigriszt-Pazos y extracción) y de la
// calidad de los textos de la aplicación según la guía.
import { describe, expect, it } from 'vitest';
import { contarSilabas, escalaInflesz, frases, indiceSzigrisztPazos, palabras, PALABRAS_MINIMAS } from './legibilidad.mjs';
import { extraerTextos, textosDe, MARCA, CATEGORIAS_PROSA } from './extraer.mjs';
import { palabrasEncontradas } from './palabras.mjs';

describe('conteo de sílabas en español', () => {
  // Separación silábica comprobada con las reglas de la ortografía de la RAE
  const casos = {
    inventario: 4, proveedor: 4, producto: 3, auditoría: 5, ahorro: 3, guerra: 2, pingüino: 3, que: 1, aguacate: 4,
    huevo: 2, hay: 1, y: 1, muy: 1, reír: 2, oír: 2, río: 2, uruguay: 3, transacción: 3, país: 2, leer: 2, caer: 2,
    ahí: 2, prohíbe: 3, construir: 2, stock: 1, bodega: 3, traslado: 3, aéreo: 4, ciudad: 2, guion: 1, mercancía: 4,
    reactivarlo: 5, CSV: 1, regístrelo: 4
  };
  for (const [palabra, n] of Object.entries(casos)) {
    it(`${palabra} = ${n}`, () => expect(contarSilabas(palabra)).toBe(n));
  }
});

describe('palabras y frases', () => {
  it('no cuenta números ni signos como palabras', () => {
    expect(palabras('Hay 12 productos (P001, P002).')).toEqual(['Hay', 'productos', 'P', 'P']);
  });
  it('separa frases por puntos, signos y saltos de línea', () => {
    expect(frases('Uno. ¿Dos? ¡Tres! Cuatro; cinco: seis\nsiete')).toHaveLength(7);
    expect(frases('...')).toHaveLength(0);
  });
});

describe('índice de Szigriszt-Pazos', () => {
  it('coincide con el cálculo a mano', () => {
    // El(1) pro-duc-to(3) no(1) e-xis-te(3) · Re-gís-tre-lo(4) pri-me-ro(3) → 15 sílabas, 6 palabras, 2 frases
    // P = 206,835 − 62,3 × 15/6 − 6/2 = 48,085
    const r = indiceSzigrisztPazos('El producto no existe. Regístrelo primero.');
    expect(r).toMatchObject({ palabras: 6, silabas: 15, frases: 2, indice: 48.1, escala: 'algo difícil' });
  });
  it('trata varios textos como un solo documento', () => {
    const r = indiceSzigrisztPazos(['El producto no existe.', 'Regístrelo primero.']);
    expect(r.indice).toBe(48.1);
  });
  it('sin texto no hay índice', () => {
    expect(indiceSzigrisztPazos(['', '123']).indice).toBeNull();
  });
  it('escala INFLESZ', () => {
    expect([30, 40, 54.9, 55, 64.9, 65, 80, 80.1].map(escalaInflesz)).toEqual([
      'muy difícil', 'algo difícil', 'algo difícil', 'normal', 'normal', 'bastante fácil', 'bastante fácil', 'muy fácil'
    ]);
  });
  it('las frases cortas y las palabras cortas son más fáciles', () => {
    const facil = indiceSzigrisztPazos('Escriba la cantidad. Debe ser mayor que cero.').indice;
    const dificil = indiceSzigrisztPazos('La cantidad especificada debe ser estrictamente superior a cero para registrar movimientos.').indice;
    expect(facil).toBeGreaterThan(dificil);
  });
});

describe('palabras a evitar', () => {
  it('las encuentra sin importar tildes ni mayúsculas, solo como palabras completas', () => {
    expect(palabrasEncontradas('Formato de fecha INVÁLIDO.').map((p) => p.palabra)).toEqual(['invalido', 'formato']);
    expect(palabrasEncontradas('La fecha es válida.')).toEqual([]);
    expect(palabrasEncontradas('Traslados en tránsito').map((p) => p.palabra)).toEqual(['en transito']);
    expect(palabrasEncontradas('Identificación del producto')).toEqual([]);
  });
  it('respeta las excepciones de las pantallas técnicas', () => {
    expect(palabrasEncontradas('huella hash', 'frontend/src/paginas/Respaldos.tsx')).toEqual([]);
    expect(palabrasEncontradas('huella hash', 'frontend/src/paginas/Panel.tsx')).toHaveLength(1);
  });
});

describe('extracción de textos del código', () => {
  it('lee literales, plantillas, condicionales y concatenaciones', () => {
    const lit = (value) => ({ type: 'Literal', value });
    expect(textosDe(lit('Hola'))).toEqual(['Hola']);
    expect(textosDe({ type: 'ConditionalExpression', consequent: lit('Sí'), alternate: lit('No') })).toEqual(['Sí', 'No']);
    expect(textosDe({ type: 'BinaryExpression', operator: '+', left: lit('Descarga: '), right: { type: 'Identifier', name: 'x' } }))
      .toEqual(['Descarga: ' + MARCA]);
  });

  it('encuentra los textos conocidos del backend y del frontend', () => {
    const textos = extraerTextos();
    const busca = (cat, parte) => textos.find((t) => t.categoria === cat && t.texto.includes(parte));
    expect(busca('error', 'Usuario o contraseña incorrectos.')).toMatchObject({ origen: 'backend', archivo: 'backend/src/errores.ts' });
    expect(busca('integridad', 'tiene stock menor que 0')).toBeTruthy();
    expect(busca('exito', 'Listo: movimiento guardado.')).toMatchObject({ archivo: 'backend/src/modulos/movimientos.ts' });
    expect(busca('descripcion', 'Los lugares donde se guarda la mercancía')).toMatchObject({ archivo: 'frontend/src/paginas/Bodegas.tsx' });
    // Las marcas de término no cuentan como texto: «[[bodega|bodega]]» se mide como «bodega»
    expect(textos.some((t) => t.texto.includes('[['))).toBe(false);
    expect(busca('mensaje', 'Elija el proveedor.')).toBeTruthy();
    expect(busca('mensaje', 'A una línea le falta el producto.')).toMatchObject({ archivo: 'frontend/src/compras/comun.tsx' });
    expect(busca('glosario', 'La cantidad que hay hoy de un producto.')).toBeTruthy();
    expect(busca('como-funciona', 'Escriba la cantidad y la fecha')).toBeTruthy();
    expect(busca('primeros-pasos', 'Cree su primer producto')).toBeTruthy();
    expect(busca('visible', 'Saltar al contenido')).toBeTruthy();
    // Los errores para programadores no cuentan
    expect(textos.some((t) => /useSesion debe usarse/.test(t.texto))).toBe(false);
    // Ningún texto de prueba (*.test.tsx) entra
    expect(textos.some((t) => /\.test\.tsx?$/.test(t.archivo))).toBe(false);
  });
});

// ---------- Calidad de los textos de la aplicación (guía de textos) ----------
describe('textos de la aplicación según la guía', () => {
  const textos = extraerTextos();

  it('no usan ninguna de las palabras que la guía pide evitar', () => {
    const encontradas = textos.flatMap((t) => palabrasEncontradas(t.texto, t.archivo)
      .map((p) => `${t.archivo}:${t.linea} [${p.palabra}] «${t.texto}» → ${p.regla.usar}`));
    expect(encontradas).toEqual([]);
  });

  it('no muestran plurales con «(s)» ni nombres internos en mayúsculas', () => {
    const malos = textos.filter((t) => /\w\((s|es)\)/.test(t.texto) || /\b(EN_TRANSITO|RECIBIDA|ENVIADA|PARCIAL|BORRADOR|ANULADA|BODEGA|CONSULTA)\b/.test(t.texto))
      .map((t) => `${t.archivo}:${t.linea} «${t.texto}»`);
    expect(malos).toEqual([]);
  });

  it('cada grupo de prosa queda «bastante fácil» o mejor (índice de 65 o más)', () => {
    const bajos = CATEGORIAS_PROSA.map((c) => ({ c, r: indiceSzigrisztPazos(textos.filter((t) => t.categoria === c).map((t) => t.texto)) }))
      .filter(({ r }) => r.indice !== null && r.indice < 65).map(({ c, r }) => `${c}: ${r.indice}`);
    expect(bajos).toEqual([]);
  });

  it('a lo sumo el 5 % de los textos de prosa medibles queda «algo difícil» o peor', () => {
    const medibles = textos.filter((t) => CATEGORIAS_PROSA.includes(t.categoria)).map((t) => ({ t, r: indiceSzigrisztPazos(t.texto) }))
      .filter(({ r }) => r.palabras >= PALABRAS_MINIMAS);
    const dificiles = medibles.filter(({ r }) => r.indice < 55);
    expect(dificiles.length / medibles.length, dificiles.map(({ t, r }) => `${r.indice} ${t.archivo}:${t.linea} «${t.texto}»`).join('\n'))
      .toBeLessThanOrEqual(0.05);
  });

  it('los mensajes de error del servidor terminan en punto y empiezan con mayúscula', () => {
    const malos = textos.filter((t) => t.categoria === 'error' && !/^(\p{Lu}|«|‹›|¿)/u.test(t.texto) || t.categoria === 'error' && !/([.?»]|‹›)$/.test(t.texto))
      .map((t) => `${t.archivo}:${t.linea} «${t.texto}»`);
    expect(malos).toEqual([]);
  });
});
