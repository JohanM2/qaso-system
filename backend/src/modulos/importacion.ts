// Importar productos y su stock inicial desde Excel (.xlsx) o CSV.
//
// Dos pasos, los dos con el mismo archivo:
//   1. «Revisar» (POST /productos/importacion/revision): lee el archivo y revisa cada fila con las mismas reglas de
//      «Nuevo producto». No guarda nada. Devuelve cada fila con sus errores y avisos y un resumen.
//   2. «Importar» (POST /productos/importacion): revisa de nuevo y, solo si ninguna fila tiene errores, crea todo en
//      UNA transacción (todo o nada: si algo falla no queda nada a medias, y subir dos veces el mismo archivo no
//      duplica nada, porque la segunda vez los códigos ya existen).
// Reglas:
//   - solo crea productos nuevos; un código que ya existe es un error de esa fila (no se modifica el producto);
//   - la unidad y el grupo que no existen se crean (como en «Nuevo producto»), sin distinguir mayúsculas ni tildes;
//   - la cantidad inicial se registra como una ENTRADA con su costo, fechada hoy, con la observación
//     «Inventario inicial (importación)», en la bodega de la fila (o la predeterminada). Así alimenta el costo
//     promedio del kardex y del Panel;
//   - el costo es opcional: sin costo, el producto no tiene valor en pesos hasta su primera compra (aviso, no error).
// Seguridad: solo ADMIN (crea stock con costo, como un ajuste); archivo de máximo 1 MB (el mismo límite de Nginx) y
// 2.000 productos; el lector de .xlsx limita lo que descomprime, el tamaño de cada fila y las columnas que lee.
import { z } from 'zod';
import { AUD } from '../auditoria.js';
import { ErrorCsv, leerCsv } from '../archivos/csv.js';
import { abrirXlsx, ErrorArchivo, type Valor } from '../archivos/xlsx.js';
import { crearXlsx, type CeldaEscrita } from '../archivos/xlsx_escritor.js';
import { consultar, ejecutar, enTransaccion, type Ejecutor } from '../bd.js';
import type { Dependencias } from '../dependencias.js';
import { siDuplicado } from '../dependencias.js';
import { ErrorApp, errores } from '../errores.js';
import type { RegistroRutas } from '../http.js';
import { bodegaPorCodigo, bodegasDeEmpresa, normalizarCodigoBodega } from './bodegas_comun.js';
import { leerCodigoBarras } from './codigos_barras.js';
import { CANTIDAD_MAXIMA, MAX_CODIGO, idCatalogo, redondear } from './inventario_comun.js';
import { normalizarCodigo, validarDatosProducto } from './productos.js';

export const MAX_FILAS_IMPORTACION = 2000;
/** El mismo límite que pone Nginx a cualquier solicitud (client_max_body_size 1m). Una plantilla con 2.000 productos pesa unos 100 KB. */
export const MAX_BYTES_IMPORTACION = 1024 * 1024;
export const OBSERVACION_INICIAL = 'Inventario inicial (importación)';
/** Lo que cabe en DECIMAL(14,2). */
const COSTO_MAXIMO = 999_999_999_999.99;
/** Lo máximo que se descomprime de un .xlsx subido (una plantilla con 2.000 productos son unos 600 KB de XML). */
const LIMITE_DESCOMPRIMIDO = 20 * 1024 * 1024;
const LIMITE_ELEMENTO = 64 * 1024;
const MAX_COLUMNAS = 50;
const POR_LOTE = 200;

type Campo = 'codigo' | 'nombre' | 'unidad' | 'grupo' | 'stockMinimo' | 'codigoBarras' | 'cantidad' | 'costo' | 'bodega';

interface DefColumna {
  campo: Campo;
  /** Título en la plantilla. */
  titulo: string;
  /** Títulos aceptados, ya normalizados (minúsculas, sin tildes, sin espacios ni signos; sin lo que va entre paréntesis). */
  nombres: string[];
  obligatoria?: boolean;
  /** Formato de texto en la plantilla (códigos: conservan los ceros a la izquierda). */
  texto?: boolean;
  ancho: number;
  ayuda: string;
  ejemplo: string;
}

export const COLUMNAS: DefColumna[] = [
  { campo: 'codigo', titulo: 'Código (obligatorio)', nombres: ['codigo', 'codigodelproducto', 'referencia'], obligatoria: true, texto: true, ancho: 16,
    ayuda: 'El código con el que usted identifica el producto. No se puede repetir y no se cambia después.', ejemplo: 'ASE-001' },
  { campo: 'nombre', titulo: 'Nombre (obligatorio)', nombres: ['nombre', 'nombredelproducto', 'producto', 'descripcion'], obligatoria: true, ancho: 34,
    ayuda: 'El nombre del producto, como lo reconocen en la bodega.', ejemplo: 'Jabón líquido 1 litro' },
  { campo: 'unidad', titulo: 'Unidad', nombres: ['unidad', 'unidaddemedida', 'medida'], ancho: 14,
    ayuda: 'En qué se cuenta: Unidades, Cajas, Kilogramos… Si la deja vacía, queda «Unidades». Si no existe, se crea.', ejemplo: 'Unidades' },
  { campo: 'grupo', titulo: 'Grupo', nombres: ['grupo', 'categoria', 'linea'], ancho: 16,
    ayuda: 'Para agrupar productos parecidos. Si lo deja vacío, queda «General». Si no existe, se crea.', ejemplo: 'Aseo' },
  { campo: 'stockMinimo', titulo: 'Stock mínimo', nombres: ['stockminimo', 'minimo', 'cantidadminima'], ancho: 13,
    ayuda: 'La cantidad con la que el sistema avisa que hay que pedir más. Vacío = 0 (sin aviso).', ejemplo: '10' },
  { campo: 'codigoBarras', titulo: 'Código de barras', nombres: ['codigodebarras', 'codigobarras', 'barras', 'ean'], texto: true, ancho: 18,
    ayuda: 'El que trae el empaque (EAN o UPC), si lo tiene. Puede dejarlo vacío.', ejemplo: '7702001234561' },
  { campo: 'cantidad', titulo: 'Cantidad inicial', nombres: ['cantidadinicial', 'stockinicial', 'inventarioinicial', 'cantidad', 'existencias', 'stock', 'stockactual'], ancho: 15,
    ayuda: 'Cuánto hay hoy. Entra como una entrada con la fecha de hoy. Vacío o 0 = el producto empieza sin existencias.', ejemplo: '24' },
  { campo: 'costo', titulo: 'Costo por unidad', nombres: ['costoporunidad', 'costounitario', 'costo', 'costounidad', 'preciodecompra'], ancho: 16,
    ayuda: 'Lo que le costó cada unidad, en pesos y sin IVA. Con él, el inventario empieza con su valor en el kardex y en el Panel.', ejemplo: '8500' },
  { campo: 'bodega', titulo: 'Bodega', nombres: ['bodega', 'codigodebodega', 'almacen'], texto: true, ancho: 13,
    ayuda: 'El código de la bodega donde está la cantidad inicial. Vacío = la bodega principal.', ejemplo: 'PRINCIPAL' }
];

const sinTildes = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');
export const normalizarTitulo = (t: string) => sinTildes(t.replace(/\(.*?\)/g, '')).toLowerCase().replace(/[^a-z0-9]/g, '');
/** Clave para comparar como lo hace MySQL (utf8mb4_0900_ai_ci): sin distinguir mayúsculas ni tildes. */
const clave = (s: string) => sinTildes(s).toUpperCase().trim();
const miles = (n: number) => n.toLocaleString('es-CO');

/**
 * Número escrito por una persona: acepta «2500», «2500,5», «2.500,5», «2,500.5», «$ 2.500» y «12.500.000».
 * Si solo hay comas, la coma es el decimal (así se escribe en Colombia); si solo hay puntos y van de tres en tres
 * («1.500», «12.500.000»), son de miles. Vacío → null; lo que no es un número → NaN.
 */
export function leerNumero(v: Valor | undefined): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
  if (typeof v === 'boolean') return NaN;
  let t = v.replace(/[\s $]/g, '');
  if (t === '') return null;
  const coma = t.lastIndexOf(','), punto = t.lastIndexOf('.');
  if (coma >= 0 && punto >= 0) {
    t = coma > punto ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  } else if (coma >= 0) {
    if (t.indexOf(',') !== coma) return NaN;
    t = t.replace(',', '.');
  } else if (/^-?\d{1,3}(\.\d{3})+$/.test(t)) {
    t = t.replace(/\./g, '');
  }
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
}

/** Texto de una celda: los números de Excel (un código como 1001) se vuelven texto sin decimales de más. */
function textoDe(v: Valor | undefined): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isInteger(v) ? v.toFixed(0) : String(v);
  return String(v).trim();
}

// ---------- Lectura del archivo ----------

interface Tabla {
  tipo: 'xlsx' | 'csv';
  hoja: string | null;
  filas: { numero: number; valores: Valor[] }[];
  excede: boolean;
}

const NO_SE_PUDO_LEER = 'No se pudo leer el archivo. Ábralo en Excel, guárdelo como «Libro de Excel (.xlsx)» y vuelva a intentarlo.';

async function leerTabla(buf: Buffer): Promise<Tabla> {
  const vacia = (valores: Valor[]) => valores.every((v) => v === null || (typeof v === 'string' && v.trim() === ''));
  try {
    if (buf.length >= 4 && buf.readUInt32LE(0) === 0x04034b50) {
      const libro = await abrirXlsx(buf, { limiteDescomprimido: LIMITE_DESCOMPRIMIDO, limiteElemento: LIMITE_ELEMENTO, maxColumnas: MAX_COLUMNAS });
      if (!libro.hojas.length) throw new ErrorArchivo('Sin hojas');
      // La hoja «Productos» de la plantilla o, si no está, la primera
      const hoja = libro.hojas.find((h) => clave(h) === 'PRODUCTOS') ?? libro.hojas[0];
      const filas: Tabla['filas'] = [];
      let excede = false;
      for await (const f of libro.filas(hoja)) {
        if (vacia(f.valores)) continue;
        if (filas.length > MAX_FILAS_IMPORTACION) { excede = true; break; }
        filas.push(f);
      }
      return { tipo: 'xlsx', hoja, filas, excede };
    }
    if (buf.length >= 8 && buf.readUInt32BE(0) === 0xd0cf11e0 && buf.readUInt32BE(4) === 0xa1b11ae1) {
      throw errores.solicitud('Ese archivo es de una versión antigua de Excel (.xls). Ábralo en Excel, guárdelo como «Libro de Excel (.xlsx)» y vuelva a intentarlo.');
    }
    const csv = leerCsv(buf, MAX_FILAS_IMPORTACION, MAX_COLUMNAS);
    return { tipo: 'csv', hoja: null, filas: csv.filas, excede: csv.excede };
  } catch (err) {
    if (err instanceof ErrorApp) throw err;
    if (err instanceof ErrorArchivo && /demasiado grande|demasiado largo/.test(err.message)) {
      throw errores.solicitud('El archivo es muy grande. Pártalo en varios, de 2.000 productos o menos.');
    }
    if (err instanceof ErrorArchivo || err instanceof ErrorCsv || err instanceof RangeError) throw errores.solicitud(NO_SE_PUDO_LEER);
    throw err;
  }
}

// ---------- Revisión ----------

export interface FilaRevisada {
  fila: number;
  codigo: string;
  nombre: string;
  unidad: string;
  grupo: string;
  stockMinimo: number;
  codigoBarras: string;
  cantidad: number;
  costo: number | null;
  bodega: string;
  errores: string[];
  avisos: string[];
}

export interface Revision {
  archivo: { tipo: 'xlsx' | 'csv'; hoja: string | null };
  columnas: { reconocidas: string[]; ignoradas: string[] };
  filas: FilaRevisada[];
  resumen: {
    productos: number; conErrores: number; conAvisos: number; conCantidad: number; sinCosto: number;
    unidadesIniciales: number; valorInicial: number; unidadesNuevas: string[]; gruposNuevos: string[]; puedeImportar: boolean;
  };
}

async function revisar(d: Dependencias, ej: Ejecutor, idEmpresa: number, buf: Buffer): Promise<Revision> {
  const tabla = await leerTabla(buf);
  if (!tabla.filas.length) throw errores.solicitud('El archivo está vacío. Use la plantilla: en la primera fila van los títulos y desde la segunda, un producto por fila.');

  // Títulos: la primera fila con datos
  const indice = new Map<Campo, number>();
  const reconocidas: string[] = [], ignoradas: string[] = [];
  tabla.filas[0].valores.forEach((v, i) => {
    const t = textoDe(v);
    if (!t) return;
    const col = COLUMNAS.find((c) => c.nombres.includes(normalizarTitulo(t)));
    if (!col || indice.has(col.campo)) { ignoradas.push(t.slice(0, 60)); return; }
    indice.set(col.campo, i);
    reconocidas.push(col.titulo.replace(/\s*\(.*\)$/, ''));
  });
  const faltan = COLUMNAS.filter((c) => c.obligatoria && !indice.has(c.campo)).map((c) => '«' + c.titulo.replace(/\s*\(.*\)$/, '') + '»');
  if (faltan.length) {
    throw errores.solicitud(`No se encontró la columna ${faltan.join(' ni la columna ')}. La primera fila debe tener los títulos de la plantilla; descárguela y copie ahí sus productos.`);
  }
  if (tabla.excede) throw errores.solicitud(`El archivo tiene más de ${miles(MAX_FILAS_IMPORTACION)} productos. Divídalo en archivos de máximo ${miles(MAX_FILAS_IMPORTACION)} y súbalos uno por uno.`);
  const datos = tabla.filas.slice(1);
  if (!datos.length) throw errores.solicitud('El archivo solo tiene los títulos. Escriba un producto por fila, desde la segunda fila.');

  // Lo que ya existe en la empresa
  const existentes = await consultar<{ codigo: string; codigo_barras: string | null }>(ej, 'SELECT codigo, codigo_barras FROM productos WHERE id_empresa = ?', [idEmpresa]);
  const codigosEmpresa = new Map(existentes.map((p) => [clave(p.codigo), p.codigo]));
  const barrasEmpresa = new Map(existentes.filter((p) => p.codigo_barras).map((p) => [clave(p.codigo_barras!), p.codigo]));
  const catalogo = async (tabla: 'unidades' | 'grupos') =>
    new Map((await consultar<{ nombre: string }>(ej, `SELECT nombre FROM ${tabla} WHERE id_empresa = ?`, [idEmpresa])).map((x) => [clave(x.nombre), x.nombre]));
  const [unidades, grupos, bodegas] = await Promise.all([catalogo('unidades'), catalogo('grupos'), bodegasDeEmpresa(ej, idEmpresa)]);
  const unidadesNuevas = new Map<string, string>(), gruposNuevos = new Map<string, string>();
  const predeterminada = d.cfg.bodegaPredeterminada;

  const valor = (f: { valores: Valor[] }, campo: Campo) => { const i = indice.get(campo); return i === undefined ? undefined : f.valores[i]; };
  const codigosArchivo = new Map<string, number>();
  const barrasArchivo = new Map<string, number>();
  const filas: FilaRevisada[] = datos.map((f) => {
    const errs: string[] = [], avisos: string[] = [];
    const numero = (campo: Campo, nombre: string, ejemplo: string, femenino = false) => {
      const n = leerNumero(valor(f, campo));
      if (n === null) return null;
      if (Number.isNaN(n)) { errs.push(`${nombre} no es un número. Escríbal${femenino ? 'a' : 'o'} solo con números, por ejemplo ${ejemplo}.`); return null; }
      if (n < 0) { errs.push(`${nombre} no puede ser negativ${femenino ? 'a' : 'o'}.`); return null; }
      return n;
    };

    const codigo = normalizarCodigo(textoDe(valor(f, 'codigo')));
    if (!codigo) errs.push('Falta el código del producto.');
    else if (codigo.length > MAX_CODIGO) errs.push(`El código es muy largo: use máximo ${MAX_CODIGO} caracteres.`);
    else {
      const k = clave(codigo);
      if (codigosArchivo.has(k)) errs.push(`El código ${codigo} ya está en la fila ${codigosArchivo.get(k)}. Deje una sola fila por producto.`);
      else codigosArchivo.set(k, f.numero);
      if (codigosEmpresa.has(k)) errs.push(`Ya hay un producto con el código ${codigo}. Quítelo del archivo o cámbiele el código.`);
      else if (barrasEmpresa.has(k)) errs.push(`El código ${codigo} ya es el código de barras del producto ${barrasEmpresa.get(k)}. Use otro.`);
    }

    const nombre = textoDe(valor(f, 'nombre'));
    let unidad = textoDe(valor(f, 'unidad')) || 'Unidades';
    let grupo = textoDe(valor(f, 'grupo')) || 'General';
    if (!nombre) errs.push('Falta el nombre del producto.');
    else {
      try { validarDatosProducto(nombre, unidad, grupo); } catch (err) { if (err instanceof ErrorApp) errs.push(err.message); else throw err; }
    }
    // Unidad y grupo: el nombre que ya existe (aunque cambien las mayúsculas o las tildes) o uno nuevo
    const ku = clave(unidad), kg = clave(grupo);
    if (unidades.has(ku)) unidad = unidades.get(ku)!;
    else if (unidadesNuevas.has(ku)) unidad = unidadesNuevas.get(ku)!;
    else if (unidad.length <= 40) unidadesNuevas.set(ku, unidad);
    if (grupos.has(kg)) grupo = grupos.get(kg)!;
    else if (gruposNuevos.has(kg)) grupo = gruposNuevos.get(kg)!;
    else if (grupo.length <= 60) gruposNuevos.set(kg, grupo);

    let stockMinimo = numero('stockMinimo', 'El stock mínimo', '10 o 2,5') ?? 0;
    if (stockMinimo > CANTIDAD_MAXIMA) { errs.push('El stock mínimo es demasiado grande. Revise que esté bien escrito.'); stockMinimo = 0; }

    let codigoBarras = '';
    try {
      codigoBarras = leerCodigoBarras(textoDe(valor(f, 'codigoBarras'))) ?? '';
    } catch (err) { if (err instanceof ErrorApp) errs.push(err.message); else throw err; }
    if (codigoBarras) {
      const k = clave(codigoBarras);
      if (barrasArchivo.has(k)) errs.push(`El código de barras ${codigoBarras} ya está en la fila ${barrasArchivo.get(k)}. Revise que sea el producto correcto.`);
      else barrasArchivo.set(k, f.numero);
      if (barrasEmpresa.has(k)) errs.push(`Ese código de barras ya lo tiene el producto ${barrasEmpresa.get(k)}. Revise que sea el producto correcto.`);
      else if (codigosEmpresa.has(k)) errs.push(`Ese código de barras es el código del producto ${codigosEmpresa.get(k)}. Use otro.`);
    }

    let cantidad = numero('cantidad', 'La cantidad inicial', '24 o 2,5', true) ?? 0;
    if (cantidad > CANTIDAD_MAXIMA) { errs.push('La cantidad inicial es demasiado grande. Revise que esté bien escrita.'); cantidad = 0; }
    cantidad = redondear(cantidad);
    let costo = numero('costo', 'El costo', '8500 o 8500,50');
    if (costo !== null && costo > COSTO_MAXIMO) { errs.push('El costo es demasiado grande. Revise que esté bien escrito.'); costo = null; }
    if (costo !== null) costo = redondear(costo);

    const codigoBodega = normalizarCodigoBodega(textoDe(valor(f, 'bodega')));
    const bodega = codigoBodega || predeterminada;
    if (codigoBodega) {
      const b = bodegas.find((x) => x.codigo === codigoBodega);
      if (!b) errs.push(`La bodega ${codigoBodega.slice(0, 20)} no existe. Escriba el código de una de sus bodegas, por ejemplo ${predeterminada}.`);
      else if (!b.activo) errs.push(`La bodega ${codigoBodega} está inactiva. Use otra o pida a un administrador que la reactive.`);
    }

    if (cantidad > 0 && costo === null) avisos.push('Sin costo: este producto no tendrá valor en pesos hasta su primera compra.');
    if (cantidad === 0 && costo !== null) avisos.push('El costo solo se usa con una cantidad inicial: este producto empieza sin existencias.');

    return {
      fila: f.numero, codigo: codigo.slice(0, 60), nombre: nombre.slice(0, 120), unidad: unidad.slice(0, 60), grupo: grupo.slice(0, 80),
      stockMinimo: redondear(stockMinimo), codigoBarras, cantidad, costo, bodega, errores: errs, avisos
    };
  });

  // Un código de barras no puede ser el código de OTRO producto del archivo (ni al revés)
  for (const fr of filas) {
    if (!fr.codigoBarras) continue;
    const otra = codigosArchivo.get(clave(fr.codigoBarras));
    if (otra !== undefined && otra !== fr.fila) fr.errores.push(`Ese código de barras es el código del producto de la fila ${otra}. Use otro.`);
  }

  const buenas = filas.filter((x) => !x.errores.length);
  const conCantidad = buenas.filter((x) => x.cantidad > 0);
  // Solo se crean las unidades y grupos que usa alguna fila sin errores
  const usadas = (campo: 'unidad' | 'grupo', nuevas: Map<string, string>) =>
    [...nuevas.values()].filter((n) => buenas.some((x) => x[campo] === n)).sort((a, b) => a.localeCompare(b, 'es'));
  return {
    archivo: { tipo: tabla.tipo, hoja: tabla.hoja },
    columnas: { reconocidas, ignoradas },
    filas,
    resumen: {
      productos: filas.length,
      conErrores: filas.length - buenas.length,
      conAvisos: filas.filter((x) => x.avisos.length).length,
      conCantidad: conCantidad.length,
      sinCosto: conCantidad.filter((x) => x.costo === null).length,
      unidadesIniciales: redondear(conCantidad.reduce((s, x) => s + x.cantidad, 0)),
      valorInicial: redondear(conCantidad.reduce((s, x) => s + x.cantidad * (x.costo ?? 0), 0)),
      unidadesNuevas: usadas('unidad', unidadesNuevas),
      gruposNuevos: usadas('grupo', gruposNuevos),
      puedeImportar: buenas.length === filas.length
    }
  };
}

// ---------- Plantilla ----------

export function plantillaXlsx(bodegaPredeterminada: string): Buffer {
  const titulos: CeldaEscrita[] = COLUMNAS.map((c) => c.titulo);
  const instrucciones: CeldaEscrita[][] = [
    ['Cómo llenar la plantilla'],
    ['1. En la hoja «Productos», escriba un producto por fila desde la fila 2. No cambie los títulos de la fila 1.'],
    ['2. Solo el código y el nombre son obligatorios. Las demás columnas puede dejarlas vacías.'],
    ['3. Si el producto ya tiene existencias, escriba la cantidad inicial y el costo por unidad. Así el inventario empieza con su valor.'],
    ['4. Escriba los números sin el signo $; los decimales, con coma (2,5).'],
    ['5. En QASO SYSTEM, abra «Importar productos», elija este archivo y pulse «Revisar». Nada se guarda hasta que pulse «Importar».'],
    [],
    ['Columna', 'Qué escribir', 'Ejemplo'],
    ...COLUMNAS.map((c) => [c.titulo, c.ayuda, c.campo === 'bodega' ? bodegaPredeterminada : c.ejemplo])
  ];
  return crearXlsx([
    { nombre: 'Productos', filas: [titulos], titulos: true, columnas: COLUMNAS.map((c) => ({ ancho: c.ancho, texto: c.texto })) },
    { nombre: 'Instrucciones', filas: instrucciones, ajustarTexto: true, columnas: [{ ancho: 24 }, { ancho: 80 }, { ancho: 22 }] }
  ]);
}

// ---------- Rutas ----------

export function rutasImportacion(r: RegistroRutas, d: Dependencias): void {
  const { pool, auditor, reloj } = d;
  const consulta = z.object({ nombre: z.string().max(300).optional() });
  const archivoDe = (cuerpo: unknown): Buffer => {
    if (!Buffer.isBuffer(cuerpo) || cuerpo.length === 0) throw errores.solicitud('Elija el archivo de Excel con los productos.');
    return cuerpo;
  };
  const nombreArchivo = (n: string | undefined) => (n ?? '').replace(/[^\p{L}\p{N} ._()-]/gu, '').trim().slice(0, 60) || 'archivo sin nombre';
  const descripcion = `Cuerpo: el archivo tal cual (application/octet-stream), .xlsx o .csv, de máximo ${MAX_BYTES_IMPORTACION / 1024} KB y ` +
    `${miles(MAX_FILAS_IMPORTACION)} productos. «nombre» es el nombre del archivo (para la auditoría). `;

  r.agregar({
    metodo: 'get', ruta: '/productos/importacion/plantilla', etiqueta: 'Productos', acceso: ['ADMIN'], tipoRespuesta: 'archivo',
    resumen: 'Descargar la plantilla de Excel para importar productos',
    descripcion: 'Libro .xlsx con la hoja «Productos» (solo los títulos) y la hoja «Instrucciones» (qué va en cada columna, con ejemplos).',
    async manejador({ res }) {
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', 'attachment; filename="Plantilla_productos_QASO.xlsx"');
      res.send(plantillaXlsx(d.cfg.bodegaPredeterminada));
      return undefined;
    }
  });

  r.agregar({
    metodo: 'post', ruta: '/productos/importacion/revision', etiqueta: 'Productos', acceso: ['ADMIN'], archivo: { limiteBytes: MAX_BYTES_IMPORTACION },
    resumen: 'Revisar un archivo de productos antes de importarlo (no guarda nada)',
    descripcion: descripcion + 'Devuelve cada fila con sus errores y avisos, y un resumen; «puedeImportar» es true si ninguna fila tiene errores.',
    consulta,
    async manejador({ req, ctx }) {
      const rev = await revisar(d, pool, ctx.usuario.idEmpresa, archivoDe(req.body));
      return { ok: true, ...rev };
    }
  });

  r.agregar({
    metodo: 'post', ruta: '/productos/importacion', etiqueta: 'Productos', acceso: ['ADMIN'], archivo: { limiteBytes: MAX_BYTES_IMPORTACION }, estadoExito: 201,
    resumen: 'Importar los productos de un archivo (todo o nada)',
    descripcion: descripcion + 'Revisa el archivo otra vez y, si ninguna fila tiene errores, crea los productos, las unidades y grupos nuevos y las ' +
      `entradas de la cantidad inicial (fecha de hoy, observación «${OBSERVACION_INICIAL}») en una sola transacción.`,
    consulta,
    async manejador({ req, ctx, consulta: co }) {
      const buf = archivoDe(req.body);
      const e = ctx.usuario.idEmpresa;
      const hoy = reloj.hoy(), ahora = reloj.ahora();
      let rev: Revision;
      try {
        rev = await enTransaccion(pool, async (c) => {
          const x = await revisar(d, c, e, buf);
          if (!x.resumen.puedeImportar) {
            throw errores.solicitud(`No se importó nada: ${x.resumen.conErrores === 1 ? 'una fila tiene' : miles(x.resumen.conErrores) + ' filas tienen'} errores. ` +
              'Pulse «Revisar» para verlos, corríjalos en el archivo y vuelva a subirlo.');
          }
          // Las bodegas de la cantidad inicial: activas y bloqueadas en modo compartido hasta terminar
          const idBodega = new Map<string, number>();
          for (const cod of new Set(x.filas.filter((f) => f.cantidad > 0).map((f) => f.bodega))) {
            const b = await bodegaPorCodigo(c, e, cod, 'compartido');
            if (!b || !b.activo) throw errores.solicitud(`La bodega ${cod} no está disponible. Revise el archivo y vuelva a intentarlo.`);
            idBodega.set(cod, b.id);
          }
          const ids = { unidades: new Map<string, number>(), grupos: new Map<string, number>() };
          for (const f of x.filas) {
            if (!ids.unidades.has(f.unidad)) ids.unidades.set(f.unidad, await idCatalogo(c, 'unidades', e, f.unidad));
            if (!ids.grupos.has(f.grupo)) ids.grupos.set(f.grupo, await idCatalogo(c, 'grupos', e, f.grupo));
          }
          for (let i = 0; i < x.filas.length; i += POR_LOTE) {
            const lote = x.filas.slice(i, i + POR_LOTE);
            await ejecutar(c,
              'INSERT INTO productos (id_empresa, codigo, codigo_barras, nombre, id_unidad, id_grupo, stock_minimo, activo, creado_por, creado_en) VALUES ' +
              lote.map(() => '(?, ?, ?, ?, ?, ?, ?, TRUE, ?, ?)').join(', '),
              lote.flatMap((f) => [e, f.codigo, f.codigoBarras || null, f.nombre, ids.unidades.get(f.unidad)!, ids.grupos.get(f.grupo)!, f.stockMinimo, ctx.usuario.id, ahora]));
          }
          const conCantidad = x.filas.filter((f) => f.cantidad > 0);
          for (let i = 0; i < conCantidad.length; i += POR_LOTE) {
            const lote = conCantidad.slice(i, i + POR_LOTE);
            const idProducto = new Map((await consultar<{ id_producto: number; codigo: string }>(c,
              `SELECT id_producto, codigo FROM productos WHERE id_empresa = ? AND codigo IN (${lote.map(() => '?').join(', ')})`,
              [e, ...lote.map((f) => f.codigo)])).map((p) => [p.codigo, p.id_producto]));
            await ejecutar(c,
              'INSERT INTO movimientos (id_empresa, id_bodega, id_producto, fecha, tipo, cantidad, costo_unitario, observaciones, stock_resultante, id_usuario, registrado_en) VALUES ' +
              lote.map(() => "(?, ?, ?, ?, 'INGRESO', ?, ?, ?, ?, ?, ?)").join(', '),
              lote.flatMap((f) => [e, idBodega.get(f.bodega)!, idProducto.get(f.codigo)!, hoy, f.cantidad, f.costo, OBSERVACION_INICIAL, f.cantidad, ctx.usuario.id, ahora]));
          }
          return x;
        });
      } catch (err) {
        siDuplicado(err, 'Otra persona creó uno de estos productos mientras se importaba. Pulse «Revisar» de nuevo para ver cuál.');
      }
      const s = rev.resumen;
      await auditor.registrar(ctx.actor, AUD.PRODUCTOS_IMPORTADOS, nombreArchivo(co.nombre),
        `${s.productos} productos · ${s.conCantidad} con cantidad inicial (${miles(s.unidadesIniciales)} unidades, valor $${miles(s.valorInicial)})` +
        (s.unidadesNuevas.length ? ' · Unidades nuevas: ' + s.unidadesNuevas.join(', ') : '') +
        (s.gruposNuevos.length ? ' · Grupos nuevos: ' + s.gruposNuevos.join(', ') : '') +
        ' · Códigos: ' + rev.filas.map((f) => f.codigo).join(', '));
      return {
        ok: true,
        mensaje: (s.productos === 1 ? 'Listo: se creó un producto' : `Listo: se crearon ${miles(s.productos)} productos`) +
          (s.conCantidad === 0 ? '.' : s.conCantidad === s.productos ? ', con su cantidad inicial.' : `; ${miles(s.conCantidad)} con cantidad inicial.`),
        resumen: s
      };
    }
  });
}
