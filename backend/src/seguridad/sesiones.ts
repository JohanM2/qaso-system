// Sesiones guardadas en la base de datos. El token viaja en una cookie HttpOnly y en la base
// solo se guarda su huella SHA-256. Cada sesión tiene dos límites:
//   - inactividad: se cierra si pasa cierto tiempo sin uso;
//   - expiración absoluta: se cierra a las N horas aunque se siga usando.
import crypto from 'node:crypto';
import { consultarUno, ejecutar, type Ejecutor, type Pool } from '../bd.js';
import { errores } from '../errores.js';
import type { Reloj } from '../tiempo.js';

/** Roles de los usuarios de una empresa. */
export type RolEmpresa = 'ADMIN' | 'BODEGA' | 'CONSULTA';
/** PLATAFORMA es el operador del sistema: no pertenece a ninguna empresa ni ve sus datos de negocio. */
export type Rol = RolEmpresa | 'PLATAFORMA';
export const ROLES_EMPRESA: readonly RolEmpresa[] = ['ADMIN', 'BODEGA', 'CONSULTA'];
export const ID_ROL: Record<Rol, number> = { ADMIN: 1, BODEGA: 2, CONSULTA: 3, PLATAFORMA: 4 };

/**
 * Para un usuario PLATAFORMA, idEmpresa es 0: ninguna fila de la base tiene ese id_empresa,
 * así que una consulta de negocio que se le escapara al control de acceso no devolvería nada.
 */
export const SIN_EMPRESA = 0;

export interface UsuarioSesion {
  id: number;
  idEmpresa: number;
  /** Nombre de la empresa del usuario ('' para PLATAFORMA). */
  empresa: string;
  usuario: string;
  nombre: string;
  rol: Rol;
  totpActivo: boolean;
  /** Tiene una contraseña temporal (por ejemplo, el administrador de una empresa nueva) y debe cambiarla. */
  debeCambiarClave: boolean;
}

export interface Sesion {
  id: number;
  segundoFactorOk: boolean;
  usuario: UsuarioSesion;
}

export interface GestorSesiones {
  crear(idUsuario: number, segundoFactorOk: boolean, ip: string, agente: string, ej?: Ejecutor): Promise<{ token: string; maxEdadMs: number }>;
  validar(token: string | undefined): Promise<Sesion>;
  marcarSegundoFactor(idSesion: number): Promise<void>;
  cerrar(idSesion: number, motivo: string): Promise<void>;
  /** Cierra todas las sesiones abiertas de un usuario, salvo (opcionalmente) una. */
  cerrarDeUsuario(idUsuario: number, motivo: string, exceptoIdSesion?: number, ej?: Ejecutor): Promise<number>;
}

const FORMATO_TOKEN = /^[A-Za-z0-9_-]{43}$/;   // 32 bytes en base64url

/** La empresa del usuario está activa (los usuarios PLATAFORMA no tienen empresa: "e" es NULL y cuenta como activa). */
export const SQL_EMPRESA_ACTIVA = '(u.id_empresa IS NULL OR e.activo = TRUE)';
const huella = (token: string) => crypto.createHash('sha256').update(token).digest();
/** Milisegundos de una fecha 'AAAA-MM-DD HH:mm:ss' leída como hora del negocio (solo para comparar). */
const aMs = (s: string) => Date.parse(s.replace(' ', 'T') + 'Z');

interface FilaSesion {
  id_sesion: number;
  segundo_factor_ok: number;
  expira_en: string;
  ultima_actividad: string;
  id_usuario: number;
  id_empresa: number | null;
  empresa: string | null;
  usuario: string;
  nombre: string;
  rol: Rol;
  activo: number;
  totp_activo: number;
  debe_cambiar_clave: number;
  empresa_activa: number;
}

export function crearGestorSesiones(pool: Pool, reloj: Reloj, opciones: { inactividadMin: number; maximaHoras: number }): GestorSesiones {
  const inactividadMs = opciones.inactividadMin * 60_000;
  const maximaMs = opciones.maximaHoras * 3_600_000;

  async function cerrar(idSesion: number, motivo: string) {
    await ejecutar(pool, 'UPDATE sesiones SET cerrada_en = ?, motivo_cierre = ? WHERE id_sesion = ? AND cerrada_en IS NULL',
      [reloj.ahora(), motivo.slice(0, 30), idSesion]);
  }

  return {
    async crear(idUsuario, segundoFactorOk, ip, agente, ej) {
      const token = crypto.randomBytes(32).toString('base64url');
      const ahora = reloj.ahoraMs();
      await ejecutar(ej ?? pool,
        'INSERT INTO sesiones (hash_token, id_usuario, creada_en, ultima_actividad, expira_en, segundo_factor_ok, ip, agente) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [huella(token), idUsuario, reloj.formatear(ahora), reloj.formatear(ahora), reloj.formatear(ahora + maximaMs),
          segundoFactorOk, ip.slice(0, 45), agente.slice(0, 255)]);
      return { token, maxEdadMs: maximaMs };
    },

    async validar(token) {
      if (!token || !FORMATO_TOKEN.test(token)) throw errores.sesionExpirada();
      const f = await consultarUno<FilaSesion>(pool,
        'SELECT s.id_sesion, s.segundo_factor_ok, s.expira_en, s.ultima_actividad, u.id_usuario, u.id_empresa, e.nombre AS empresa, u.usuario, u.nombre, ' +
        'r.nombre AS rol, u.activo, u.totp_activo, u.debe_cambiar_clave, ' + SQL_EMPRESA_ACTIVA + ' AS empresa_activa ' +
        'FROM sesiones s JOIN usuarios u ON u.id_usuario = s.id_usuario JOIN roles r ON r.id_rol = u.id_rol ' +
        'LEFT JOIN empresas e ON e.id_empresa = u.id_empresa WHERE s.hash_token = ? AND s.cerrada_en IS NULL',
        [huella(token)]);
      if (!f) throw errores.sesionExpirada();

      const ahoraTexto = reloj.ahora();
      const ahora = aMs(ahoraTexto);
      let motivo = '';
      if (aMs(f.expira_en) <= ahora) motivo = 'expiracion absoluta';
      else if (aMs(f.ultima_actividad) + inactividadMs <= ahora) motivo = 'inactividad';
      else if (f.activo !== 1 || f.empresa_activa !== 1) motivo = 'usuario inactivo';
      if (motivo) {
        await cerrar(f.id_sesion, motivo);
        throw errores.sesionExpirada();
      }

      // Se renueva la actividad como mucho una vez por minuto, para no escribir en cada solicitud
      if (ahora - aMs(f.ultima_actividad) >= 60_000) {
        await ejecutar(pool, 'UPDATE sesiones SET ultima_actividad = ? WHERE id_sesion = ?', [ahoraTexto, f.id_sesion]);
      }
      return {
        id: f.id_sesion,
        segundoFactorOk: f.segundo_factor_ok === 1,
        usuario: {
          id: f.id_usuario, idEmpresa: f.id_empresa ?? SIN_EMPRESA, empresa: f.empresa ?? '', usuario: f.usuario, nombre: f.nombre, rol: f.rol,
          totpActivo: f.totp_activo === 1, debeCambiarClave: f.debe_cambiar_clave === 1
        }
      };
    },

    async marcarSegundoFactor(idSesion) {
      await ejecutar(pool, 'UPDATE sesiones SET segundo_factor_ok = TRUE WHERE id_sesion = ?', [idSesion]);
    },

    cerrar,

    async cerrarDeUsuario(idUsuario, motivo, exceptoIdSesion, ej) {
      const r = await ejecutar(ej ?? pool,
        'UPDATE sesiones SET cerrada_en = ?, motivo_cierre = ? WHERE id_usuario = ? AND cerrada_en IS NULL AND id_sesion <> ?',
        [reloj.ahora(), motivo.slice(0, 30), idUsuario, exceptoIdSesion ?? 0]);
      return r.affectedRows;
    }
  };
}
