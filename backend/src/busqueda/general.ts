// El buscador general «Buscar en QASO».
// Con lo que la persona escribe busca, agrupado y con máximo 5 de cada tipo:
// - productos (por nombre, código, grupo o código de barras, como en la parte A);
// - documentos por su número: órdenes de compra, recepciones, traslados y conteos. Sirve «OC-000012», «oc 12»,
//   «orden 12» o solo «12» (en ese caso, el 12 de cada tipo). Las recepciones también se encuentran por el número de
//   la factura o remisión del proveedor, escrito completo;
// - proveedores (por nombre, NIT o contacto);
// - usuarios (solo para ADMIN, por usuario o nombre);
// - empresas (solo para PLATAFORMA, por nombre o NIT).
// Las pantallas y la ayuda se buscan en el navegador, sin ir al servidor. Todo es de la empresa del usuario.
import { consultar, patronLike, type Ejecutor } from '../bd.js';
import { fechaVista } from '../tiempo.js';
import { normalizar, palabrasDe } from './texto.js';

/** Máximo de resultados de cada tipo. */
export const MAX_POR_TIPO = 5;
const MAX_DOCUMENTO_PROVEEDOR = 40;

export type TipoDocumento = 'ORDEN' | 'RECEPCION' | 'TRASLADO' | 'CONTEO';
export const TIPOS_DOCUMENTO: readonly TipoDocumento[] = ['ORDEN', 'RECEPCION', 'TRASLADO', 'CONTEO'];

/** Palabras con las que la gente nombra cada documento (en minúsculas y sin tildes). */
const NOMBRES_DOCUMENTO: Record<string, TipoDocumento> = {
  oc: 'ORDEN', orden: 'ORDEN', ordenes: 'ORDEN', 'orden de compra': 'ORDEN', 'ordenes de compra': 'ORDEN', compra: 'ORDEN', compras: 'ORDEN',
  pedido: 'ORDEN', pedidos: 'ORDEN',
  r: 'RECEPCION', rec: 'RECEPCION', recepcion: 'RECEPCION', recepciones: 'RECEPCION',
  t: 'TRASLADO', tr: 'TRASLADO', traslado: 'TRASLADO', traslados: 'TRASLADO',
  cf: 'CONTEO', conteo: 'CONTEO', conteos: 'CONTEO'
};
/** Palabras que pueden ir antes del número sin decir de qué documento es: «no. 12», «número 12». */
const SOLO_NUMERO = new Set(['n', 'no', 'nro', 'numero', 'num']);

export interface Referencia {
  /** Tipos de documento en los que se busca ese número (todos, si no se dijo cuál). */
  tipos: TipoDocumento[];
  numero: number;
}

/**
 * Lee una referencia a un documento: «OC-000012», «oc 12», «OC12», «orden de compra 12», «pedido no. 12», «r 3»,
 * «T-5», «conteo 1» o solo «12» (todos los tipos). null si el texto no es una referencia.
 */
export function leerReferencia(texto: string): Referencia | null {
  const t = normalizar(texto.slice(0, 60)).replace(/[#:º°]/g, ' ').replace(/\s+/g, ' ').trim();
  const m = /^(?:([a-z]+(?: de compra)?)[\s.-]*)?(?:(?:no|nro|numero|num|n)\.?\s*)?(\d{1,9})$/.exec(t);
  if (!m) return null;
  const numero = Number(m[2]);
  if (!Number.isSafeInteger(numero) || numero <= 0) return null;
  const palabra = m[1];
  if (palabra === undefined || SOLO_NUMERO.has(palabra)) return { tipos: [...TIPOS_DOCUMENTO], numero };
  const tipo = NOMBRES_DOCUMENTO[palabra];
  return tipo ? { tipos: [tipo], numero } : null;
}

const conCeros = (prefijo: string, n: number) => prefijo + '-' + String(n).padStart(6, '0');

export interface DocumentoEncontrado {
  tipo: TipoDocumento;
  /** Número visible: OC-000012, R-000003, T-000005 o CF-000001. */
  numero: string;
  estado: string;
  fecha: string;
  /** Lo que ayuda a reconocerlo: proveedor y bodega, bodegas del traslado o bodega del conteo. */
  detalle: string;
  /** Recepciones: la factura o remisión del proveedor, si la tiene. */
  documentoProveedor?: string;
}

/**
 * Documentos de la empresa con ese número (uno por tipo, como mucho) y recepciones cuya factura o remisión del
 * proveedor es exactamente lo escrito. Cada búsqueda por número usa su índice único (id_empresa, numero).
 */
export async function buscarDocumentos(ej: Ejecutor, idEmpresa: number, texto: string): Promise<DocumentoEncontrado[]> {
  const ref = leerReferencia(texto);
  const documento = texto.trim().slice(0, MAX_DOCUMENTO_PROVEEDOR + 1);
  const conDocumento = documento.length >= 2 && documento.length <= MAX_DOCUMENTO_PROVEEDOR;
  const quiere = (t: TipoDocumento) => !!ref && ref.tipos.includes(t);
  const n = ref?.numero ?? 0;
  const [ordenes, recepciones, traslados, conteos] = await Promise.all([
    quiere('ORDEN') ? consultar<{ numero: number; estado: string; fecha: string; proveedor: string; bodega: string }>(ej,
      'SELECT o.numero, o.estado, o.fecha, pr.nombre AS proveedor, b.nombre AS bodega FROM ordenes_compra o ' +
      'JOIN proveedores pr ON pr.id_proveedor = o.id_proveedor JOIN bodegas b ON b.id_bodega = o.id_bodega WHERE o.id_empresa = ? AND o.numero = ?',
      [idEmpresa, n]) : [],
    quiere('RECEPCION') || conDocumento ? consultar<{ numero: number; fecha: string; documento: string | null; proveedor: string; bodega: string; orden: number | null }>(ej,
      'SELECT r.numero, r.fecha, r.documento_proveedor AS documento, pr.nombre AS proveedor, b.nombre AS bodega, o.numero AS orden FROM recepciones r ' +
      'JOIN proveedores pr ON pr.id_proveedor = r.id_proveedor JOIN bodegas b ON b.id_bodega = r.id_bodega ' +
      'LEFT JOIN ordenes_compra o ON o.id_orden = r.id_orden WHERE r.id_empresa = ? AND (' +
      [quiere('RECEPCION') ? 'r.numero = ?' : '', conDocumento ? 'r.documento_proveedor = ?' : ''].filter(Boolean).join(' OR ') +
      `) ORDER BY r.numero = ? DESC, r.fecha DESC, r.numero DESC LIMIT ${MAX_POR_TIPO}`,
      [idEmpresa, ...(quiere('RECEPCION') ? [n] : []), ...(conDocumento ? [documento] : []), quiere('RECEPCION') ? n : 0]) : [],
    quiere('TRASLADO') ? consultar<{ numero: number; estado: string; fecha: string; origen: string; destino: string }>(ej,
      'SELECT t.numero, t.estado, t.fecha, bo.nombre AS origen, bd.nombre AS destino FROM traslados t ' +
      'JOIN bodegas bo ON bo.id_bodega = t.id_bodega_origen JOIN bodegas bd ON bd.id_bodega = t.id_bodega_destino WHERE t.id_empresa = ? AND t.numero = ?',
      [idEmpresa, n]) : [],
    quiere('CONTEO') ? consultar<{ numero: number; estado: string; abierto_en: string; bodega: string }>(ej,
      'SELECT c.numero, c.estado, c.abierto_en, b.nombre AS bodega FROM conteos c JOIN bodegas b ON b.id_bodega = c.id_bodega WHERE c.id_empresa = ? AND c.numero = ?',
      [idEmpresa, n]) : []
  ]);
  return [
    ...ordenes.map((f): DocumentoEncontrado => ({
      tipo: 'ORDEN', numero: conCeros('OC', f.numero), estado: f.estado, fecha: fechaVista(f.fecha), detalle: `${f.proveedor} · ${f.bodega}`
    })),
    ...recepciones.map((f): DocumentoEncontrado => ({
      tipo: 'RECEPCION', numero: conCeros('R', f.numero), estado: 'RECIBIDA', fecha: fechaVista(f.fecha),
      detalle: `${f.proveedor} · ${f.bodega}` + (f.orden ? ` · orden ${conCeros('OC', f.orden)}` : ' · compra directa'),
      ...(f.documento ? { documentoProveedor: f.documento } : {})
    })),
    ...traslados.map((f): DocumentoEncontrado => ({
      tipo: 'TRASLADO', numero: conCeros('T', f.numero), estado: f.estado, fecha: fechaVista(f.fecha), detalle: `${f.origen} → ${f.destino}`
    })),
    ...conteos.map((f): DocumentoEncontrado => ({
      tipo: 'CONTEO', numero: conCeros('CF', f.numero), estado: f.estado, fecha: fechaVista(f.abierto_en), detalle: f.bodega
    }))
  ];
}

/**
 * Condición «cada palabra está en alguna de estas columnas» (en cualquier orden y sin importar mayúsculas ni tildes,
 * por la intercalación de MySQL). Para las columnas de NIT la palabra va sin puntos ni espacios.
 */
function cadaPalabraEn(palabras: string[], columnas: string[], columnasNit: string[] = []): { sql: string; params: string[] } {
  let sql = '';
  const params: string[] = [];
  for (const p of palabras) {
    sql += ' AND (' + [...columnas, ...columnasNit].map((c) => c + ' LIKE ?').join(' OR ') + ')';
    params.push(...columnas.map(() => patronLike(p)), ...columnasNit.map(() => patronLike(p.replace(/[.\s]/g, ''))));
  }
  return { sql, params };
}

export interface ProveedorEncontrado { id: number; nombre: string; nit: string; contacto: string; activo: boolean }

/** Proveedores por nombre, NIT o contacto. Primero los activos y los que empiezan por lo escrito. */
export async function buscarProveedores(ej: Ejecutor, idEmpresa: number, texto: string): Promise<{ lista: ProveedorEncontrado[]; hayMas: boolean }> {
  const palabras = palabrasDe(texto);
  if (palabras.length === 0) return { lista: [], hayMas: false };
  const c = cadaPalabraEn(palabras, ['nombre', 'contacto'], ['nit']);
  const filas = await consultar<{ id_proveedor: number; nombre: string; nit: string | null; contacto: string | null; activo: number }>(ej,
    'SELECT id_proveedor, nombre, nit, contacto, activo FROM proveedores WHERE id_empresa = ?' + c.sql +
    ` ORDER BY activo DESC, nombre LIKE ? DESC, nombre LIMIT ${MAX_POR_TIPO + 1}`,
    [idEmpresa, ...c.params, patronLike(palabras.join(' '), 'empieza')]);
  return {
    lista: filas.slice(0, MAX_POR_TIPO).map((f) => ({ id: f.id_proveedor, nombre: f.nombre, nit: f.nit ?? '', contacto: f.contacto ?? '', activo: f.activo === 1 })),
    hayMas: filas.length > MAX_POR_TIPO
  };
}

export interface UsuarioEncontrado { usuario: string; nombre: string; rol: string; activo: boolean }

/** Usuarios de la empresa por usuario o nombre (solo se llama para ADMIN). */
export async function buscarUsuarios(ej: Ejecutor, idEmpresa: number, texto: string): Promise<{ lista: UsuarioEncontrado[]; hayMas: boolean }> {
  const palabras = palabrasDe(texto);
  if (palabras.length === 0) return { lista: [], hayMas: false };
  const c = cadaPalabraEn(palabras, ['u.usuario', 'u.nombre']);
  const filas = await consultar<{ usuario: string; nombre: string; rol: string; activo: number }>(ej,
    'SELECT u.usuario, u.nombre, r.nombre AS rol, u.activo FROM usuarios u JOIN roles r ON r.id_rol = u.id_rol WHERE u.id_empresa = ?' + c.sql +
    ` ORDER BY u.activo DESC, u.usuario LIKE ? DESC, u.usuario LIMIT ${MAX_POR_TIPO + 1}`,
    [idEmpresa, ...c.params, patronLike(palabras.join(' '), 'empieza')]);
  return {
    lista: filas.slice(0, MAX_POR_TIPO).map((f) => ({ usuario: f.usuario, nombre: f.nombre, rol: f.rol, activo: f.activo === 1 })),
    hayMas: filas.length > MAX_POR_TIPO
  };
}

export interface EmpresaEncontrada { id: number; nombre: string; nit: string; activo: boolean }

/** Empresas de la plataforma por nombre o NIT (solo se llama para PLATAFORMA). */
export async function buscarEmpresas(ej: Ejecutor, texto: string): Promise<{ lista: EmpresaEncontrada[]; hayMas: boolean }> {
  const palabras = palabrasDe(texto);
  if (palabras.length === 0) return { lista: [], hayMas: false };
  const c = cadaPalabraEn(palabras, ['nombre'], ['nit']);
  const filas = await consultar<{ id_empresa: number; nombre: string; nit: string | null; activo: number }>(ej,
    'SELECT id_empresa, nombre, nit, activo FROM empresas WHERE 1 = 1' + c.sql +
    ` ORDER BY activo DESC, nombre LIKE ? DESC, nombre LIMIT ${MAX_POR_TIPO + 1}`,
    [...c.params, patronLike(palabras.join(' '), 'empieza')]);
  return {
    lista: filas.slice(0, MAX_POR_TIPO).map((f) => ({ id: f.id_empresa, nombre: f.nombre, nit: f.nit ?? '', activo: f.activo === 1 })),
    hayMas: filas.length > MAX_POR_TIPO
  };
}

/** Si el texto es una referencia a un documento («oc 12», «12»), no tiene sentido corregirlo como producto. */
export const esReferencia = (texto: string): boolean => leerReferencia(texto) !== null;
