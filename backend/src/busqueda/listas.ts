// La caja «Buscar…» de cada lista (órdenes de compra, recepciones, traslados,
// conteos y auditoría). Busca como el resto de la aplicación: cada palabra, en cualquier orden y sin importar
// mayúsculas ni tildes (la intercalación de MySQL), debe estar en alguna de las columnas de la lista o en uno de sus
// productos. Si lo escrito es el número de un documento de la lista, también lo encuentra por su número:
// - «OC-000012», «oc 12» u «orden 12» (con el nombre del documento): solo ese número;
// - «12» (solo el número): ese número o el texto «12» en las columnas.
// Los comodines de LIKE (% y _) se buscan como texto. El servidor usa como máximo 100 letras y 8 palabras.
import { patronLike } from '../bd.js';
import { leerReferencia, type TipoDocumento } from './general.js';
import { palabrasDe } from './texto.js';

export interface Condicion { sql: string; params: (string | number)[] }

export interface BusquedaLista {
  /** Columnas donde se busca cada palabra. */
  columnas: string[];
  /** Subconsulta «EXISTS (…)» con sus «?»: todos reciben el patrón de la palabra (sirve para los productos). */
  subconsulta?: string;
  /** El número de los documentos de esta lista. */
  numero?: { tipo: TipoDocumento; columna: string };
  /** Números de otros documentos relacionados, solo si se escriben con su nombre («oc 12» en las recepciones). */
  otros?: { tipo: TipoDocumento; columna: string }[];
}

const cuantosSignos = (sql: string) => (sql.match(/\?/g) ?? []).length;

/** Condición SQL para lo escrito en «Buscar…» (null si no hay nada escrito). */
export function condicionTexto(texto: string | undefined, b: BusquedaLista): Condicion | null {
  const t = (texto ?? '').trim();
  const palabras = palabrasDe(t);
  if (palabras.length === 0) return null;

  const ref = leerReferencia(t);
  if (ref && ref.tipos.length === 1) {
    // Con el nombre del documento: solo ese número (si es de esta lista o de uno relacionado)
    const columna = [b.numero, ...(b.otros ?? [])].find((x) => x && x.tipo === ref.tipos[0]);
    if (columna) return { sql: `${columna.columna} = ?`, params: [ref.numero] };
  }

  const partes: string[] = [];
  const params: (string | number)[] = [];
  for (const p of palabras) {
    const patron = patronLike(p);
    const opciones = b.columnas.map((c) => `${c} LIKE ?`);
    params.push(...b.columnas.map(() => patron));
    if (b.subconsulta) {
      opciones.push(b.subconsulta);
      params.push(...Array.from({ length: cuantosSignos(b.subconsulta) }, () => patron));
    }
    partes.push('(' + opciones.join(' OR ') + ')');
  }
  let sql = partes.join(' AND ');
  // Solo un número («12»): también el documento de la lista con ese número
  if (ref && b.numero && ref.tipos.includes(b.numero.tipo)) {
    sql = `(${b.numero.columna} = ? OR (${sql}))`;
    params.unshift(ref.numero);
  } else {
    sql = `(${sql})`;
  }
  return { sql, params };
}
