// Índice de legibilidad de Szigriszt-Pazos (perspicuidad) para textos en español, con la escala INFLESZ
// (Barrio-Cantalejo y otros, 2008), la que se usa en español para medir qué tan fácil es leer un texto.
//
//   P = 206,835 − 62,3 × (sílabas ÷ palabras) − (palabras ÷ frases)
//
// Escala INFLESZ: menos de 40, muy difícil; 40 a 55, algo difícil; 55 a 65, normal; 65 a 80, bastante fácil;
// más de 80, muy fácil.
//
// El conteo de sílabas sigue las reglas de la ortografía del español: cada grupo de vocales que forma diptongo o
// triptongo es una sola sílaba; dos vocales fuertes (a, e, o) seguidas, o una débil con tilde (í, ú) junto a otra
// vocal, son hiato (dos sílabas); la u de «que», «qui», «gue», «gui» no suena; la h no separa vocales; la y final
// («hay», «muy») suena como i. Las siglas y palabras sin vocales cuentan como una sílaba. Los números no cuentan
// como palabras.

const VOCALES = 'aeiouáéíóúü';
// Fuertes para el hiato: a, e, o (con o sin tilde) y las débiles con tilde (í, ú), que rompen el diptongo.
const FUERTES = 'aeoáéóíú';

/** Número de sílabas de una palabra en español (aproximación ortográfica, sin excepciones léxicas). */
export function contarSilabas(palabra) {
  let p = palabra.toLowerCase().replace(/[^a-zñáéíóúü]/g, '');
  if (!p) return 0;
  p = p.replace(/qu(?=[eiéí])/g, 'q').replace(/gu(?=[eiéí])/g, 'g'); // u muda
  p = p.replace(/h/g, '');                                            // la h no suena ni separa
  p = p.replace(/y$/, 'i');                                           // hay, muy, rey
  if (p === 'y') return 1;
  let silabas = 0;
  let anterior = '';
  for (const c of p) {
    if (VOCALES.includes(c)) {
      const hiato = anterior !== '' && FUERTES.includes(anterior) && FUERTES.includes(c);
      if (anterior === '' || hiato) silabas++;
      anterior = c;
    } else {
      anterior = '';
    }
  }
  return Math.max(1, silabas);
}

/** Palabras de un texto: secuencias de letras (los números y signos no cuentan). */
export function palabras(texto) {
  return texto.match(/[A-Za-zÑñÁÉÍÓÚÜáéíóúü]+/g) ?? [];
}

/** Frases de un texto: se separan con punto, signos de cierre, punto y coma, dos puntos o salto de línea. */
export function frases(texto) {
  return texto.split(/[.!?;:…\n]+/).filter((f) => palabras(f).length > 0);
}

/**
 * Palabras mínimas para juzgar un texto suelto. El índice se pensó para textos largos: en uno de 2 o 3 palabras basta
 * una palabra larga para que salga «muy difícil». Los textos más cortos sí cuentan en el índice de su categoría.
 */
export const PALABRAS_MINIMAS = 6;

export function escalaInflesz(indice) {
  if (indice < 40) return 'muy difícil';
  if (indice < 55) return 'algo difícil';
  if (indice < 65) return 'normal';
  if (indice <= 80) return 'bastante fácil';
  return 'muy fácil';
}

/**
 * Índice de Szigriszt-Pazos de un conjunto de textos (por ejemplo, todos los mensajes de error), tratados como un
 * solo documento: cada texto aporta sus frases. Devuelve también los conteos, para poder revisarlos.
 */
export function indiceSzigrisztPazos(textos) {
  const lista = Array.isArray(textos) ? textos : [textos];
  let nPalabras = 0, nSilabas = 0, nFrases = 0;
  for (const t of lista) {
    const fs = frases(t);
    nFrases += fs.length;
    for (const f of fs) for (const p of palabras(f)) { nPalabras++; nSilabas += contarSilabas(p); }
  }
  if (nPalabras === 0 || nFrases === 0) return { indice: null, escala: 'sin texto', palabras: 0, silabas: 0, frases: 0 };
  const indice = 206.835 - 62.3 * (nSilabas / nPalabras) - nPalabras / nFrases;
  return {
    indice: Math.round(indice * 10) / 10,
    escala: escalaInflesz(indice),
    palabras: nPalabras,
    silabas: nSilabas,
    frases: nFrases,
    silabasPorPalabra: Math.round((nSilabas / nPalabras) * 100) / 100,
    palabrasPorFrase: Math.round((nPalabras / nFrases) * 10) / 10
  };
}
