// Definición de rutas, autenticación, control de rol y manejo de errores.
// Cada ruta declara su acceso y sus esquemas de validación (Zod); con esa misma definición se
// genera la documentación OpenAPI, así la documentación nunca se aparta de lo que se valida.
import crypto from 'node:crypto';
import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import type { Actor, Auditor } from './auditoria.js';
import { AUD } from './auditoria.js';
import { ErrorApp, MENSAJE_GENERICO, errores } from './errores.js';
import type { Registro } from './registro.js';
import type { GestorSesiones, Rol, Sesion } from './seguridad/sesiones.js';

z.config(z.locales.es());

export const COOKIE_SESION = 'qaso_sesion';

/**
 * La interfaz dice en cada solicitud a nombre de qué usuario la hace. La cookie es una sola para todas las
 * pestañas del navegador: si en una pestaña se cambió de usuario, las demás siguen mostrando al anterior y sus
 * solicitudes llegarían con la sesión del nuevo. Con este encabezado esas solicitudes no se atienden (409
 * SESION_CAMBIADA) y la pestaña se actualiza. Es opcional: quien no lo envía (Swagger, scripts, pruebas) no cambia.
 */
export const ENCABEZADO_USUARIO = 'x-qaso-usuario';

/**
 * - publico: sin sesión;
 * - sesion: cualquier usuario de una empresa (ADMIN, BODEGA o CONSULTA), nunca PLATAFORMA;
 * - cuenta: cualquier usuario con sesión, incluido PLATAFORMA (sesión, contraseña y dos pasos propios);
 * - una lista de roles: solo esos roles.
 * Así, una ruta nueva de negocio nunca queda abierta al rol PLATAFORMA por descuido.
 */
export type Acceso = 'publico' | 'sesion' | 'cuenta' | readonly Rol[];

export interface Contexto {
  sesion: Sesion;
  usuario: Sesion['usuario'];
  ip: string;
  actor: Actor;
}

type Esquema = z.ZodType | undefined;
type Inferir<E> = E extends z.ZodType ? z.infer<E> : undefined;

export interface ArgsManejador<C extends Esquema, Q extends Esquema, P extends Esquema> {
  req: Request;
  res: Response;
  cuerpo: Inferir<C>;
  consulta: Inferir<Q>;
  parametros: Inferir<P>;
  /** Presente en todas las rutas que no son públicas. */
  ctx: Contexto;
  ip: string;
}

export interface DefRuta<C extends Esquema = Esquema, Q extends Esquema = Esquema, P extends Esquema = Esquema> {
  metodo: 'get' | 'post' | 'put' | 'patch' | 'delete';
  /** Ruta al estilo Express, relativa a /api (por ejemplo /productos/:codigo). */
  ruta: string;
  etiqueta: string;
  resumen: string;
  descripcion?: string;
  acceso: Acceso;
  /** Permite usar la ruta con una sesión que todavía no verificó el código de dos pasos. */
  sinSegundoFactor?: boolean;
  cuerpo?: C;
  consulta?: Q;
  parametros?: P;
  estadoExito?: number;
  /** 'json' (por defecto) o 'archivo' cuando la ruta envía un archivo. */
  tipoRespuesta?: 'json' | 'archivo';
  /** Intermedios propios de la ruta, antes de la autenticación (por ejemplo, un límite de intentos). */
  intermedios?: ((req: Request, res: Response, next: NextFunction) => void)[];
  /**
   * La ruta recibe un archivo como cuerpo (application/octet-stream), con este tamaño máximo en bytes. Se lee
   * DESPUÉS de revisar la sesión y el rol: quien no tiene permiso no alcanza a subir nada. Llega como Buffer en req.body.
   */
  archivo?: { limiteBytes: number };
  manejador: (a: ArgsManejador<C, Q, P>) => Promise<unknown>;
}

export class RegistroRutas {
  readonly rutas: DefRuta[] = [];
  agregar<C extends Esquema = undefined, Q extends Esquema = undefined, P extends Esquema = undefined>(d: DefRuta<C, Q, P>): void {
    this.rutas.push(d as unknown as DefRuta);
  }
}

export const ipDe = (req: Request) => (req.ip || req.socket.remoteAddress || 'desconocida').replace(/^::ffff:/, '');

function validar<E extends Esquema>(esquema: E, valor: unknown, lugar: string): Inferir<E> {
  if (!esquema) return undefined as Inferir<E>;
  const r = esquema.safeParse(valor ?? {});
  if (!r.success) {
    const i = r.error.issues[0];
    const campo = i.path.length ? `«${i.path.join('.')}»` : lugar;
    throw errores.solicitud(`Revise ${campo}: ${i.message.replace(/\.?$/, '.')}`);
  }
  return r.data as Inferir<E>;
}

export interface DependenciasHttp {
  sesiones: GestorSesiones;
  auditor: Auditor;
  registro: Registro;
  /** Límite de solicitudes por sesión. */
  limiteSesion: (req: Request, res: Response, next: NextFunction) => void;
}

/** Monta las rutas registradas en el enrutador, con autenticación, rol y validación. */
export function montarRutas(router: Router, registro: RegistroRutas, deps: DependenciasHttp): void {
  for (const d of registro.rutas) {
    const pasos: ((req: Request, res: Response, next: NextFunction) => void)[] = [...(d.intermedios ?? [])];

    if (d.acceso !== 'publico') {
      pasos.push((req, res, next) => {
        autenticar(req, res, d, deps).then(() => next(), next);
      });
      pasos.push(deps.limiteSesion);
    }
    if (d.archivo) pasos.push(express.raw({ type: 'application/octet-stream', limit: d.archivo.limiteBytes }));

    router[d.metodo](d.ruta, ...pasos, async (req: Request, res: Response) => {
      const ip = ipDe(req);
      const cuerpo = validar(d.cuerpo, req.body, 'el cuerpo de la solicitud');
      const consulta = validar(d.consulta, req.query, 'la consulta');
      const parametros = validar(d.parametros, req.params, 'la ruta');
      const ctx = res.locals.ctx as Contexto;
      const r = await d.manejador({ req, res, cuerpo, consulta, parametros, ctx, ip });
      if (res.headersSent) return;
      // El manejador puede fijar otro código (por ejemplo 503); si no, se usa el de éxito de la ruta
      if (res.statusCode === 200 && d.estadoExito) res.status(d.estadoExito);
      res.json(r ?? { ok: true });
    });
  }
}

async function autenticar(req: Request, res: Response, d: DefRuta, deps: DependenciasHttp): Promise<void> {
  const token = req.cookies?.[COOKIE_SESION] as string | undefined;
  if (!token) throw errores.noAutenticado();
  let sesion: Sesion;
  try {
    sesion = await deps.sesiones.validar(token);
  } catch (e) {
    res.clearCookie(COOKIE_SESION, { path: '/api' });
    throw e;
  }
  // Antes que el rol: una pestaña desactualizada no es un intento de acceso indebido (no va a la auditoría)
  const esperado = req.headers[ENCABEZADO_USUARIO];
  if (typeof esperado === 'string' && esperado.trim() !== '' && esperado.trim().toLowerCase() !== sesion.usuario.usuario) {
    throw errores.sesionCambiada();
  }
  if (!sesion.segundoFactorOk && !d.sinSegundoFactor) throw errores.segundoFactor();

  const ip = ipDe(req);
  const u = sesion.usuario;
  // Los eventos de un usuario PLATAFORMA no pertenecen a ninguna empresa
  const actor: Actor = { idEmpresa: u.rol === 'PLATAFORMA' ? null : u.idEmpresa, idUsuario: u.id, usuario: u.usuario, rol: u.rol, ip };
  res.locals.ctx = { sesion, usuario: u, ip, actor } satisfies Contexto;

  const permitida = Array.isArray(d.acceso) ? d.acceso.includes(u.rol) : d.acceso === 'cuenta' || u.rol !== 'PLATAFORMA';
  if (!permitida) {
    const para = Array.isArray(d.acceso) ? d.acceso.join(', ') : 'los usuarios de una empresa';
    await deps.auditor.registrarLimitado('denegado_' + u.usuario, 10, actor, AUD.ACCESO_DENEGADO, d.metodo.toUpperCase() + ' ' + d.ruta,
      'Intentó una acción reservada para: ' + para);
    // El mensaje no revela el rol del usuario ni los roles permitidos
    throw errores.prohibido();
  }
  // Con una contraseña temporal solo se puede usar la cuenta propia (para cambiarla)
  if (u.debeCambiarClave && d.acceso !== 'cuenta') throw errores.cambioClave();
  // El operador de la plataforma (tiene acceso a todas las empresas) debe tener activos los dos pasos;
  // mientras no los active, solo puede usar su cuenta (para activarlos)
  if (dosPasosObligatoria(u.rol) && !u.totpActivo && d.acceso !== 'cuenta') throw errores.dosPasosRequerido();
}

/** Roles que deben tener activa la verificación en dos pasos. Para los demás es opcional. */
export const dosPasosObligatoria = (rol: Rol): boolean => rol === 'PLATAFORMA';

/** Respuesta 404 en formato JSON para rutas que no existen. */
export function rutaNoEncontrada(_req: Request, _res: Response, next: NextFunction): void {
  next(errores.noEncontrado('Esa dirección no existe en QASO SYSTEM.'));
}

/**
 * Manejador final de errores. Los errores controlados (ErrorApp) se responden con su mensaje;
 * cualquier otro error se registra con detalle en el servidor y el usuario solo ve un mensaje
 * genérico con un número de referencia para soporte.
 */
export function manejarErrores(registro: Registro) {
  return (err: unknown, req: Request, res: Response, _next: NextFunction): void => {
    if (err instanceof ErrorApp) {
      res.status(err.estado).json({ ok: false, codigo: err.codigo, mensaje: err.message, ...(err.extra ?? {}) });
      return;
    }
    const e = err as { type?: string; status?: number };
    if (e?.type === 'entity.parse.failed') {
      res.status(400).json({ ok: false, codigo: 'SOLICITUD_INVALIDA', mensaje: 'No se pudo leer lo que se envió. Recargue la página y vuelva a intentar.' });
      return;
    }
    if (e?.type === 'entity.too.large') {
      res.status(413).json({ ok: false, codigo: 'SOLICITUD_MUY_GRANDE', mensaje: 'Lo que se envió es demasiado grande. Envíe menos datos a la vez.' });
      return;
    }
    const referencia = crypto.randomBytes(4).toString('hex').toUpperCase();
    registro.error({ err, referencia, metodo: req.method, ruta: req.originalUrl }, 'Error no controlado');
    res.status(500).json({ ok: false, codigo: 'ERROR_INTERNO', mensaje: MENSAJE_GENERICO, referencia });
  };
}
