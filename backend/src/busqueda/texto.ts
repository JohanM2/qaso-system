// Reglas de texto compartidas por las búsquedas.
// - Se busca «como se habla»: sin importar mayúsculas ni tildes y con las palabras en cualquier orden.
//   MySQL ya compara así (intercalación utf8mb4_0900_ai_ci); aquí se prepara el texto y se corrigen errores.
// - «¿Quiso decir…?»: si nada coincide, cada palabra que no aparece se cambia por la palabra conocida que
//   difiere en una sola operación (distancia de Damerau-Levenshtein en su versión de alineamiento óptimo de
//   cadenas, OSA: insertar, borrar, cambiar o intercambiar dos letras vecinas).

/** Largo máximo del texto que se busca (lo demás se ignora). */
export const MAX_TEXTO_BUSQUEDA = 100;
/** Máximo de palabras que se tienen en cuenta. */
export const MAX_PALABRAS = 8;
/** Las palabras más cortas no se corrigen: con 3 letras, un cambio da demasiadas posibilidades. */
export const MIN_LETRAS_CORREGIR = 4;
const MAX_LARGO_PALABRA = 40;

/** Minúsculas, sin tildes ni diéresis (la ñ queda como n, igual que en MySQL) y con un solo espacio entre palabras. */
export function normalizar(texto: string): string {
  return texto.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Palabras del texto, sin repetir, máximo 8 y de máximo 40 letras: «normales» (para comparar) y «escritas»
 * (como las escribió la persona, en minúsculas y con sus tildes, para mostrarlas en «¿Quiso decir…?»).
 */
export function separarPalabras(texto: string): { normales: string[]; escritas: string[] } {
  const normales: string[] = [], escritas: string[] = [];
  for (const escrita of texto.slice(0, MAX_TEXTO_BUSQUEDA).normalize('NFC').toLowerCase().split(/\s+/)) {
    const normal = normalizar(escrita).slice(0, MAX_LARGO_PALABRA);
    if (!normal || normales.includes(normal)) continue;
    normales.push(normal);
    escritas.push(escrita.slice(0, MAX_LARGO_PALABRA));
    if (normales.length === MAX_PALABRAS) break;
  }
  return { normales, escritas };
}

/** Palabras normalizadas del texto (ver separarPalabras). */
export const palabrasDe = (texto: string): string[] => separarPalabras(texto).normales;

/**
 * Distancia de Damerau-Levenshtein (alineamiento óptimo de cadenas). Para no gastar tiempo, si ya se sabe que
 * pasa de «tope» devuelve tope + 1 sin terminar la cuenta.
 */
export function distanciaEdicion(a: string, b: string, tope = Infinity): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > tope) return tope + 1;
  const n = a.length, m = b.length;
  if (n === 0) return m;
  if (m === 0) return n;
  let dosAtras = new Array<number>(m + 1).fill(0);
  let anterior = Array.from({ length: m + 1 }, (_, j) => j);
  let actual = new Array<number>(m + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    actual[0] = i;
    let minimoFila = i;
    for (let j = 1; j <= m; j++) {
      const costo = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(anterior[j] + 1, actual[j - 1] + 1, anterior[j - 1] + costo);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, dosAtras[j - 2] + 1);
      actual[j] = v;
      if (v < minimoFila) minimoFila = v;
    }
    if (minimoFila > tope) return tope + 1;
    [dosAtras, anterior, actual] = [anterior, actual, dosAtras];
  }
  return anterior[m];
}

export interface PalabraConocida {
  /** Cómo aparece en los nombres (en minúsculas, con sus tildes). */
  forma: string;
  /** En cuántos nombres aparece. */
  veces: number;
}

/** Vocabulario: cada palabra normalizada con su forma escrita y en cuántos nombres aparece. */
export function vocabulario(nombres: Iterable<string>): Map<string, PalabraConocida> {
  const v = new Map<string, PalabraConocida>();
  for (const nombre of nombres) {
    const escritas = nombre.toLowerCase().match(/[\p{L}\p{N}\p{M}]{3,}/gu) ?? [];
    const vistas = new Set<string>();
    for (const escrita of escritas) {
      const clave = normalizar(escrita);
      if (clave.length < 3 || clave.length > MAX_LARGO_PALABRA || vistas.has(clave)) continue;
      vistas.add(clave);
      const e = v.get(clave);
      if (e) e.veces++;
      else v.set(clave, { forma: escrita.normalize('NFC'), veces: 1 });
    }
  }
  return v;
}

/**
 * La palabra conocida más parecida a «palabra»: a una operación de distancia de la palabra completa o de su
 * comienzo (así «tornio» lleva a «tornillo» aunque la persona no haya terminado de escribir). Gana la que coincide
 * completa, después la que está en más nombres y, si empatan, la primera en orden alfabético. null si no hay.
 */
export function palabraMasParecida(palabra: string, voc: Map<string, PalabraConocida>): string | null {
  if (palabra.length < MIN_LETRAS_CORREGIR) return null;
  const exacta = voc.get(palabra);
  if (exacta) return exacta.forma;
  let mejor: { clave: string; completa: boolean; veces: number } | null = null;
  for (const [clave, info] of voc) {
    // Una palabra conocida con dos letras menos o más corta no puede estar a una operación
    if (clave.length < palabra.length - 1) continue;
    const completa = distanciaEdicion(palabra, clave, 1) <= 1;
    // Si no, el comienzo de la palabra conocida: del mismo largo, con una letra de más o con una de menos
    const comienzo = !completa && clave.length > palabra.length &&
      [palabra.length, palabra.length + 1, palabra.length - 1].some((largo) => distanciaEdicion(palabra, clave.slice(0, largo), 1) <= 1);
    if (!completa && !comienzo) continue;
    const gana = !mejor
      || (completa && !mejor.completa)
      || (completa === mejor.completa && (info.veces > mejor.veces || (info.veces === mejor.veces && clave < mejor.clave)));
    if (gana) mejor = { clave, completa, veces: info.veces };
  }
  return mejor ? voc.get(mejor.clave)!.forma : null;
}

export function corregirTexto(palabras: string[], voc: Map<string, PalabraConocida>, codigos: Iterable<string> = [], escritas: string[] = palabras): string | null {
  if (palabras.length === 0) return null;
  const claves = [...voc.keys()];
  const codigosNorm = [...codigos].map(normalizar);
  let cambio = false;
  const corregidas: string[] = [];
  for (const [i, p] of palabras.entries()) {
    if (claves.some((c) => c.includes(p)) || codigosNorm.some((c) => c.includes(p))) { corregidas.push(escritas[i] ?? p); continue; }
    const parecida = palabraMasParecida(p, voc);
    if (!parecida) return null;
    corregidas.push(parecida);
    cambio = true;
  }
  return cambio ? corregidas.join(' ') : null;
}
