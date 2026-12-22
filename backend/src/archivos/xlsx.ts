import fs from 'node:fs';
import { StringDecoder } from 'node:string_decoder';
import zlib from 'node:zlib';

export type Valor = string | number | boolean | null;

/** Error de un archivo que no se puede leer (dañado, demasiado grande o que no es un .xlsx). */
export class ErrorArchivo extends Error {}

export interface OpcionesXlsx {
  /** Máximo de bytes descomprimidos entre todas las partes leídas (por defecto, sin límite: archivos de confianza). */
  limiteDescomprimido?: number;
  /** Máximo de caracteres de un elemento XML (una fila, una cadena compartida). */
  limiteElemento?: number;
  /** Las celdas de columnas más allá de esta se ignoran (por defecto, todas). */
  maxColumnas?: number;
}

interface Parte {
  nombre: string;
  metodo: number;
  inicio: number;
  comprimido: number;
}

const MAX_PARTES = 10_000;

// ---------- Zip ----------

function leerDirectorio(buf: Buffer): Map<string, Parte> {
  if (buf.length < 22) throw new ErrorArchivo('El archivo no es un zip válido: no tiene directorio central.');
  // Registro de fin del directorio central (firma 0x06054b50): está en los últimos 22 bytes + 64 KB de comentario
  let fin = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { fin = i; break; }
  }
  if (fin < 0) throw new ErrorArchivo('El archivo no es un zip válido: no tiene directorio central.');
  const total = buf.readUInt16LE(fin + 10);
  let p = buf.readUInt32LE(fin + 16);
  if (total === 0xffff || p === 0xffffffff) throw new ErrorArchivo('El archivo usa Zip64, que este lector no soporta.');
  if (total > MAX_PARTES) throw new ErrorArchivo('El archivo tiene demasiadas partes para ser un libro de Excel.');
  const dentro = (desde: number, largo: number) => desde >= 0 && desde + largo <= buf.length;
  const partes = new Map<string, Parte>();
  for (let k = 0; k < total; k++) {
    if (!dentro(p, 46) || buf.readUInt32LE(p) !== 0x02014b50) throw new ErrorArchivo('El directorio central del zip está dañado.');
    const metodo = buf.readUInt16LE(p + 10);
    const comprimido = buf.readUInt32LE(p + 20);
    const largoNombre = buf.readUInt16LE(p + 28);
    const largoExtra = buf.readUInt16LE(p + 30);
    const largoComentario = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    if (!dentro(p + 46, largoNombre)) throw new ErrorArchivo('El directorio central del zip está dañado.');
    const nombre = buf.toString('utf8', p + 46, p + 46 + largoNombre);
    if (!dentro(local, 30) || buf.readUInt32LE(local) !== 0x04034b50) throw new ErrorArchivo('El encabezado de ' + nombre + ' en el zip está dañado.');
    // Los datos empiezan después del encabezado local (30 bytes), su nombre y su campo extra
    const inicio = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    if (!dentro(inicio, comprimido)) throw new ErrorArchivo('La parte ' + nombre + ' del zip está cortada.');
    partes.set(nombre, { nombre, metodo, inicio, comprimido });
    p += 46 + largoNombre + largoExtra + largoComentario;
  }
  return partes;
}

/** Cuenta lo descomprimido entre todas las partes de un mismo libro. */
class Presupuesto {
  usado = 0;
  constructor(readonly limite: number) {}
  gastar(n: number) {
    this.usado += n;
    if (this.usado > this.limite) throw new ErrorArchivo('El archivo descomprimido es demasiado grande.');
  }
}

/** Texto de una parte del zip, en trozos, a medida que se descomprime. */
async function* trozos(buf: Buffer, parte: Parte, presupuesto: Presupuesto): AsyncGenerator<string> {
  const datos = buf.subarray(parte.inicio, parte.inicio + parte.comprimido);
  const dec = new StringDecoder('utf8');
  if (parte.metodo === 0) {
    presupuesto.gastar(datos.length);
    yield dec.write(datos) + dec.end();
    return;
  }
  if (parte.metodo !== 8) throw new ErrorArchivo(`La parte ${parte.nombre} usa un método de compresión no soportado (${parte.metodo}).`);
  const inflador = zlib.createInflateRaw();
  inflador.end(datos);
  try {
    for await (const trozo of inflador) {
      presupuesto.gastar((trozo as Buffer).length);
      yield dec.write(trozo as Buffer);
    }
  } catch (err) {
    inflador.destroy();
    if (err instanceof ErrorArchivo) throw err;
    throw new ErrorArchivo(`La parte ${parte.nombre} del zip está dañada.`);
  }
  const resto = dec.end();
  if (resto) yield resto;
}

async function textoCompleto(fuente: AsyncIterable<string>): Promise<string> {
  let t = '';
  for await (const x of fuente) t += x;
  return t;
}

// ---------- XML ----------

/**
 * Cada elemento <etiqueta ...>...</etiqueta> (o <etiqueta .../>) del texto, completo, aunque llegue partido
 * entre dos trozos. No sirve para elementos anidados con la misma etiqueta (en estas partes no los hay).
 * Con «limite», un elemento más largo que eso detiene la lectura.
 */
export async function* elementos(fuente: AsyncIterable<string>, etiqueta: string, limite = Infinity): AsyncGenerator<string> {
  const abre = '<' + etiqueta;
  const cierra = '</' + etiqueta + '>';
  let texto = '';
  for await (const t of fuente) {
    texto += t;
    let pos = 0;
    for (;;) {
      let i = texto.indexOf(abre, pos);
      // Descarta coincidencias de otra etiqueta que empieza igual (por ejemplo <rowBreaks> al buscar <row>)
      while (i >= 0 && i + abre.length < texto.length && !/[\s>/]/.test(texto[i + abre.length])) i = texto.indexOf(abre, i + 1);
      if (i < 0) { pos = Math.max(pos, texto.length - abre.length); break; }
      if (i + abre.length >= texto.length) { pos = i; break; }
      const finApertura = texto.indexOf('>', i);
      if (finApertura < 0) { pos = i; break; }
      if (texto[finApertura - 1] === '/') {
        yield texto.slice(i, finApertura + 1);
        pos = finApertura + 1;
        continue;
      }
      const j = texto.indexOf(cierra, finApertura);
      if (j < 0) { pos = i; break; }
      if (j + cierra.length - i > limite) throw new ErrorArchivo('El archivo tiene una fila o un texto demasiado largo.');
      yield texto.slice(i, j + cierra.length);
      pos = j + cierra.length;
    }
    texto = texto.slice(pos);
    if (texto.length > limite) throw new ErrorArchivo('El archivo tiene una fila o un texto demasiado largo.');
  }
}

const ENTIDADES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** Quita las entidades XML (&amp;, &#233;...) y los caracteres escapados por Excel (_x000D_). */
export function decodificar(s: string): string {
  let r = s.indexOf('&') < 0 ? s : s.replace(/&(#x[0-9a-fA-F]{1,6}|#\d{1,7}|amp|lt|gt|quot|apos);/g, (_, e: string) => {
    if (e[0] !== '#') return ENTIDADES[e];
    const n = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return n <= 0x10ffff ? String.fromCodePoint(n) : '';
  });
  if (r.indexOf('_x') >= 0) r = r.replace(/_x([0-9A-Fa-f]{4})_/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
  return r;
}

/** Valor de un atributo dentro de la etiqueta de apertura (sin expresiones regulares). */
function atributo(etiqueta: string, nombre: string): string | null {
  const buscado = nombre + '="';
  let i = etiqueta.indexOf(buscado);
  // El atributo debe empezar después de un espacio (así «r» no coincide con «spans»)
  while (i > 0 && !/\s/.test(etiqueta[i - 1])) i = etiqueta.indexOf(buscado, i + 1);
  if (i <= 0) return null;
  const inicio = i + buscado.length;
  const fin = etiqueta.indexOf('"', inicio);
  return fin < 0 ? null : decodificar(etiqueta.slice(inicio, fin));
}

/** Contenido de cada <etiqueta>…</etiqueta> o <etiqueta …>…</etiqueta> de un fragmento, en orden. */
function contenidos(xml: string, etiqueta: string): string[] {
  const abre = '<' + etiqueta, cierra = '</' + etiqueta + '>';
  const r: string[] = [];
  let pos = 0;
  for (;;) {
    const i = xml.indexOf(abre, pos);
    if (i < 0) break;
    const sig = xml[i + abre.length];
    if (sig !== '>' && sig !== ' ' && sig !== '/' && sig !== '\t' && sig !== '\n' && sig !== '\r') { pos = i + abre.length; continue; }
    const fa = xml.indexOf('>', i);
    if (fa < 0) break;
    if (xml[fa - 1] === '/') { r.push(''); pos = fa + 1; continue; }
    const j = xml.indexOf(cierra, fa);
    if (j < 0) break;
    r.push(xml.slice(fa + 1, j));
    pos = j + cierra.length;
  }
  return r;
}

/** Texto de un elemento con texto enriquecido: une todos sus <t>, sin las guías fonéticas (<rPh>). */
function textoDe(xml: string): string {
  let limpio = xml;
  if (limpio.indexOf('<rPh') >= 0) {
    let r = '', pos = 0;
    for (;;) {
      const i = limpio.indexOf('<rPh', pos);
      if (i < 0) { r += limpio.slice(pos); break; }
      r += limpio.slice(pos, i);
      const j = limpio.indexOf('</rPh>', i);
      if (j < 0) break;
      pos = j + 6;
    }
    limpio = r;
  }
  return decodificar(contenidos(limpio, 't').join(''));
}

/** Número de columna (desde 0) de una referencia como "C12". */
export function columnaDe(ref: string): number {
  let n = 0;
  for (const ch of ref) {
    const c = ch.charCodeAt(0);
    if (c < 65 || c > 90) break;
    n = n * 26 + (c - 64);
    if (n > 1_000_000) break;
  }
  return n - 1;
}

/** Cada celda <c …>…</c> (o <c …/>) de una fila: sus atributos y su contenido. */
function* celdas(fila: string): Generator<{ attrs: string; cuerpo: string }> {
  let pos = 0;
  for (;;) {
    const i = fila.indexOf('<c', pos);
    if (i < 0) return;
    const sig = fila[i + 2];
    if (sig !== ' ' && sig !== '>' && sig !== '/' && sig !== '\t' && sig !== '\n' && sig !== '\r') { pos = i + 2; continue; }
    const fa = fila.indexOf('>', i);
    if (fa < 0) return;
    if (fila[fa - 1] === '/') { yield { attrs: fila.slice(i + 2, fa - 1), cuerpo: '' }; pos = fa + 1; continue; }
    const j = fila.indexOf('</c>', fa);
    if (j < 0) throw new ErrorArchivo('Una fila del archivo está dañada.');
    yield { attrs: fila.slice(i + 2, fa), cuerpo: fila.slice(fa + 1, j) };
    pos = j + 4;
  }
}

// ---------- Libro ----------

export interface Fila {
  /** Número de la fila en la hoja (desde 1). */
  numero: number;
  valores: Valor[];
}

export interface Libro {
  hojas: string[];
  /** true si el libro cuenta las fechas desde 1904 (Excel antiguo de Mac). */
  fecha1904: boolean;
  filas(hoja: string): AsyncGenerator<Fila>;
}

export async function abrirXlsx(origen: string | Buffer, op: OpcionesXlsx = {}): Promise<Libro> {
  const buf = typeof origen === 'string' ? await fs.promises.readFile(origen) : origen;
  const presupuesto = new Presupuesto(op.limiteDescomprimido ?? Infinity);
  const limiteElemento = op.limiteElemento ?? Infinity;
  const maxColumnas = op.maxColumnas ?? Infinity;
  const partes = leerDirectorio(buf);
  const parte = (nombre: string) => {
    const p = partes.get(nombre);
    if (!p) throw new ErrorArchivo('Al archivo le falta la parte ' + nombre + '; no parece un .xlsx.');
    return p;
  };

  const libroXml = await textoCompleto(trozos(buf, parte('xl/workbook.xml'), presupuesto));
  const relXml = await textoCompleto(trozos(buf, parte('xl/_rels/workbook.xml.rels'), presupuesto));
  const destinos = new Map<string, string>();
  for (const m of relXml.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = atributo(m[0], 'Id'), destino = atributo(m[0], 'Target');
    if (id && destino) destinos.set(id, destino.startsWith('/') ? destino.slice(1) : 'xl/' + destino.replace(/^\.\//, ''));
  }
  const hojas = new Map<string, string>();
  for (const m of libroXml.matchAll(/<sheet\b[^>]*>/g)) {
    const nombre = atributo(m[0], 'name'), id = atributo(m[0], 'r:id');
    if (nombre && id && destinos.has(id)) hojas.set(nombre, destinos.get(id)!);
  }
  const pr = libroXml.match(/<workbookPr\b[^>]*>/);
  const fecha1904 = !!pr && /\sdate1904="(1|true)"/.test(pr[0]);

  const compartidas: string[] = [];
  if (partes.has('xl/sharedStrings.xml')) {
    for await (const si of elementos(trozos(buf, parte('xl/sharedStrings.xml'), presupuesto), 'si', limiteElemento)) compartidas.push(textoDe(si));
  }

  async function* filas(hoja: string): AsyncGenerator<Fila> {
    const ruta = hojas.get(hoja);
    if (!ruta) throw new ErrorArchivo('El libro no tiene la hoja «' + hoja + '».');
    let anterior = 0;
    for await (const xml of elementos(trozos(buf, parte(ruta), presupuesto), 'row', limiteElemento)) {
      const apertura = xml.slice(0, xml.indexOf('>') + 1);
      const numero = Number(atributo(apertura, 'r') ?? anterior + 1);
      anterior = numero;
      const valores: Valor[] = [];
      let siguiente = 0;
      for (const { attrs, cuerpo } of celdas(xml.slice(apertura.length))) {
        const ref = atributo(' ' + attrs, 'r');
        const col = ref ? columnaDe(ref) : siguiente;
        siguiente = col + 1;
        if (col < 0 || col >= maxColumnas) continue;
        const tipo = atributo(' ' + attrs, 't');
        const v = cuerpo.indexOf('<v') >= 0 ? contenidos(cuerpo, 'v')[0] : undefined;
        let valor: Valor = null;
        if (tipo === 's') valor = v === undefined ? null : compartidas[Number(v)] ?? null;
        else if (tipo === 'inlineStr') valor = textoDe(cuerpo);
        else if (tipo === 'str' || tipo === 'e') valor = v === undefined ? null : decodificar(v);
        else if (tipo === 'b') valor = v === undefined ? null : v === '1';
        else if (v !== undefined && v !== '') valor = Number(v);
        while (valores.length < col) valores.push(null);
        valores[col] = valor;
      }
      yield { numero, valores };
    }
  }

  return { hojas: [...hojas.keys()], fecha1904, filas };
}

/**
 * Número de serie de una fecha de Excel → "AAAA-MM-DD HH:mm:ss" (hora del reloj, sin zona horaria).
 * El día 25569 del sistema 1900 es el 1 de enero de 1970. Vale para fechas desde el 1 de marzo de 1900
 * (Excel cuenta por error un 29 de febrero de 1900 que no existió).
 */
export function serialAFecha(serial: number, fecha1904 = false): string {
  const dias = serial - (fecha1904 ? 24_107 : 25_569);
  const ms = Math.round(dias * 86_400) * 1000;
  return new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
}
