import { consultar, consultarUno, ejecutar, type Ejecutor } from '../bd.js';
import type { Dependencias } from '../dependencias.js';
import { errores } from '../errores.js';
import type { Contexto } from '../http.js';

export const TODAS = 'TODAS';
export const PATRON_CODIGO_BODEGA = /^[A-Z0-9_-]{1,20}$/;
export const MAX_NOMBRE_BODEGA = 100;
export const MAX_DIRECCION_BODEGA = 200;

export interface Bodega {
  id: number;
  codigo: string;
  nombre: string;
  direccion: string;
  activo: boolean;
}

interface FilaBodega { id_bodega: number; codigo: string; nombre: string; direccion: string | null; activo: number }
const aBodega = (f: FilaBodega): Bodega => ({ id: f.id_bodega, codigo: f.codigo, nombre: f.nombre, direccion: f.direccion ?? '', activo: f.activo === 1 });
const SQL_BODEGAS = 'SELECT b.id_bodega, b.codigo, b.nombre, b.direccion, b.activo FROM bodegas b WHERE b.id_empresa = ?';

export const normalizarCodigoBodega = (c: string | undefined) => (c ?? '').trim().toUpperCase();

export async function bodegasDeEmpresa(ej: Ejecutor, idEmpresa: number): Promise<Bodega[]> {
  return (await consultar<FilaBodega>(ej, SQL_BODEGAS + ' ORDER BY b.codigo', [idEmpresa])).map(aBodega);
}

/** "bloqueo": FOR SHARE impide que otra transacción inactive la bodega mientras se registra; FOR UPDATE, para cambiarla. */
export async function bodegaPorCodigo(ej: Ejecutor, idEmpresa: number, codigo: string, bloqueo?: 'compartido' | 'exclusivo'): Promise<Bodega | null> {
  const sufijo = bloqueo === 'compartido' ? ' FOR SHARE' : bloqueo === 'exclusivo' ? ' FOR UPDATE' : '';
  const f = await consultarUno<FilaBodega>(ej, SQL_BODEGAS + ' AND b.codigo = ?' + sufijo, [idEmpresa, codigo]);
  return f ? aBodega(f) : null;
}

/** Ids de las bodegas asignadas a un usuario. */
export async function idsAsignadas(ej: Ejecutor, idUsuario: number): Promise<number[]> {
  return (await consultar<{ id_bodega: number }>(ej, 'SELECT id_bodega FROM usuarios_bodegas WHERE id_usuario = ? ORDER BY id_bodega', [idUsuario]))
    .map((f) => f.id_bodega);
}

/** Bodegas activas donde el usuario puede registrar: todas para ADMIN, las asignadas para BODEGA, ninguna para CONSULTA. */
export async function bodegasParaRegistrar(ej: Ejecutor, ctx: Pick<Contexto, 'usuario'>): Promise<Bodega[]> {
  const { rol, idEmpresa, id } = ctx.usuario;
  if (rol === 'CONSULTA') return [];
  const activas = (await bodegasDeEmpresa(ej, idEmpresa)).filter((b) => b.activo);
  if (rol === 'ADMIN') return activas;
  const asignadas = new Set(await idsAsignadas(ej, id));
  return activas.filter((b) => asignadas.has(b.id));
}

/** Alcance de una consulta: una bodega o todas las de la empresa. */
export type Alcance = { todas: true; bodega: null } | { todas: false; bodega: Bodega };

/** Resuelve la bodega de una consulta (lectura). Acepta un código, "TODAS" o nada (predeterminada). */
export async function alcanceLectura(d: Dependencias, idEmpresa: number, codigo: string | undefined, ej?: Ejecutor): Promise<Alcance> {
  const c = normalizarCodigoBodega(codigo);
  if (c === TODAS) return { todas: true, bodega: null };
  const b = await bodegaPorCodigo(ej ?? d.pool, idEmpresa, c || d.cfg.bodegaPredeterminada);
  if (!b) throw errores.noEncontrado('Esa bodega no existe. Elija una de la lista.');
  return { todas: false, bodega: b };
}

/** Fragmento SQL que limita una consulta de movimientos al alcance ("m" es el alias de movimientos). */
export function filtroAlcance(a: Alcance, alias = 'm'): { sql: string; params: number[] } {
  return a.todas ? { sql: '', params: [] } : { sql: ` AND ${alias}.id_bodega = ?`, params: [a.bodega.id] };
}

/**
 * Resuelve la bodega donde se va a registrar, dentro de la transacción "ej".
 * La bloquea en modo compartido hasta que termine la transacción.
 */
export async function bodegaParaRegistrar(d: Dependencias, ctx: Pick<Contexto, 'usuario'>, codigo: string | undefined, ej: Ejecutor,
  accion = 'registrar movimientos'): Promise<Bodega> {
  const c = normalizarCodigoBodega(codigo) || d.cfg.bodegaPredeterminada;
  if (c === TODAS) throw errores.solicitud('Elija una sola bodega, no «Todas».');
  const b = await bodegaPorCodigo(ej, ctx.usuario.idEmpresa, c, 'compartido');
  if (!b) throw errores.noEncontrado('Esa bodega no existe. Elija una de la lista.');
  await exigirPermisoBodega(ctx, b, ej, accion);
  return b;
}

/** La bodega debe estar activa y, para un usuario BODEGA, asignada a él. */
export async function exigirPermisoBodega(ctx: Pick<Contexto, 'usuario'>, b: Bodega, ej: Ejecutor, accion: string): Promise<void> {
  if (!b.activo) throw errores.solicitud(`La bodega ${b.codigo} está inactiva. Elija otra o pida a un administrador que la reactive.`);
  if (ctx.usuario.rol === 'CONSULTA') throw errores.prohibido();
  if (ctx.usuario.rol === 'BODEGA' && !(await idsAsignadas(ej, ctx.usuario.id)).includes(b.id)) {
    throw errores.solicitud(`No tiene asignada la bodega ${b.codigo} para ${accion}. Pida a un administrador que se la asigne en Usuarios.`);
  }
}

/** Si un usuario BODEGA no tiene ninguna bodega asignada, le asigna la predeterminada. Devuelve true si la asignó. */
export async function asegurarAsignacion(d: Dependencias, ej: Ejecutor, idEmpresa: number, idUsuario: number): Promise<boolean> {
  if ((await idsAsignadas(ej, idUsuario)).length) return false;
  const b = await bodegaPorCodigo(ej, idEmpresa, d.cfg.bodegaPredeterminada);
  if (!b) return false;
  await ejecutar(ej, 'INSERT INTO usuarios_bodegas (id_empresa, id_usuario, id_bodega, asignado_en) VALUES (?, ?, ?, ?)',
    [idEmpresa, idUsuario, b.id, d.reloj.ahora()]);
  return true;
}

/** Número visible de un traslado: T-000012 (consecutivo por empresa). */
export const numeroTraslado = (n: number) => 'T-' + String(n).padStart(6, '0');

/**
 * Une un movimiento ("m") con el número de su traslado ("t") y de su recepción ("r"), para mostrarlos.
 * Va después de los JOIN de la consulta y antes del WHERE.
 */
export const JOIN_NUMEROS =
  'LEFT JOIN traslados t ON t.id_traslado = m.id_traslado LEFT JOIN recepciones r ON r.id_recepcion = m.id_recepcion ';
