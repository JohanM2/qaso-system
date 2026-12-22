// Reglas de texto de la interfaz. Las mismas del servidor (backend/src/busqueda/texto.ts):
// sin importar mayúsculas ni tildes y con las palabras en cualquier orden.

/** Minúsculas, sin tildes ni diéresis (la ñ queda como n) y con un solo espacio entre palabras. */
export function normalizar(texto: string): string {
  return texto.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Una letra sin tilde y en minúscula; si al quitarle la tilde cambia de largo, se deja como está. */
function letraSimple(c: string): string {
  const s = c.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  return s.length === c.length ? s : c.toLowerCase().slice(0, c.length).padEnd(c.length, ' ');
}

export interface Parte { texto: string; resaltado: boolean }

/**
 * Divide «texto» en partes y marca las que coinciden con alguna palabra de «buscado», sin importar mayúsculas ni
 * tildes («jabon» resalta «Jabón»). Sirve para resaltar en la lista lo que coincide con lo escrito.
 */
export function partesResaltadas(texto: string, buscado: string): Parte[] {
  const palabras = [...new Set(normalizar(buscado).split(' ').filter(Boolean))].sort((a, b) => b.length - a.length);
  if (!texto || palabras.length === 0) return texto ? [{ texto, resaltado: false }] : [];
  // Cada letra se compara sin su tilde, sin cambiar las posiciones (para cortar el texto original en el mismo lugar)
  const simple = Array.from(texto, letraSimple).join('');
  const marcas = new Array<boolean>(simple.length).fill(false);
  for (const p of palabras) {
    for (let i = simple.indexOf(p); i >= 0; i = simple.indexOf(p, i + 1)) marcas.fill(true, i, i + p.length);
  }
  const partes: Parte[] = [];
  for (let i = 0; i < texto.length;) {
    let j = i;
    while (j < texto.length && marcas[j] === marcas[i]) j++;
    partes.push({ texto: texto.slice(i, j), resaltado: marcas[i] });
    i = j;
  }
  return partes;
}
