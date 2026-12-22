import type { Request, Response } from 'express';
import QRCode from 'qrcode';
import { z } from 'zod';
import { AUD, type Actor } from '../auditoria.js';
import { consultarUno, ejecutar } from '../bd.js';
import type { Dependencias } from '../dependencias.js';
import { errores } from '../errores.js';
import { COOKIE_SESION, dosPasosObligatoria, type Contexto, type RegistroRutas } from '../http.js';
import { MAX_CLAVE, validarClaveNueva } from '../seguridad/claves.js';
import { SQL_EMPRESA_ACTIVA, type Rol } from '../seguridad/sesiones.js';
import { cifrar, descifrar, enlaceOtpauth, generarSecreto, verificarCodigo } from '../seguridad/totp.js';
import { bodegasParaRegistrar } from './bodegas_comun.js';

const texto = (max: number) => z.string().max(max);

/** Espera hasta el instante indicado (en ms de Date.now()). Si ya pasó, sigue de inmediato. */
const esperarHasta = (instante: number) =>
  new Promise<void>((listo) => setTimeout(listo, Math.max(0, instante - Date.now())));

interface FilaLogin {
  id_usuario: number;
  id_empresa: number | null;
  empresa: string | null;
  usuario: string;
  nombre: string;
  rol: Rol;
  hash_clave: string | null;
  activo: number;
  totp_activo: number;
  debe_cambiar_clave: number;
  empresa_activa: number;
}

export function rutasSesion(r: RegistroRutas, d: Dependencias, limiteLogin: (req: Request, res: Response, next: () => void) => void): void {
  const { pool, auditor, claves, sesiones, intentos, reloj, cfg } = d;
  const mensajeBloqueo = `Hubo muchos intentos fallidos. Por seguridad, espere ${cfg.intentos.bloqueoMin} minutos y vuelva a intentar.`;

  const ponerCookie = (res: Response, token: string, maxEdadMs: number) =>
    res.cookie(COOKIE_SESION, token, { httpOnly: true, sameSite: 'strict', secure: cfg.cookieSegura, path: '/api', maxAge: maxEdadMs });

  const datosSesion = (ctx: Contexto) => ({
    ok: true, usuario: ctx.usuario.usuario, nombre: ctx.usuario.nombre, rol: ctx.usuario.rol, empresa: ctx.usuario.empresa,
    dosPasosActiva: ctx.usuario.totpActivo, dosPasosObligatoria: dosPasosObligatoria(ctx.usuario.rol),
    verificacionPendiente: !ctx.sesion.segundoFactorOk, debeCambiarClave: ctx.usuario.debeCambiarClave
  });

  async function secretoDe(idUsuario: number): Promise<{ secreto: string | null; activo: boolean }> {
    const f = await consultarUno<{ totp_secreto_cifrado: Buffer | null; totp_activo: number }>(pool,
      'SELECT totp_secreto_cifrado, totp_activo FROM usuarios WHERE id_usuario = ?', [idUsuario]);
    return { secreto: f?.totp_secreto_cifrado ? descifrar(f.totp_secreto_cifrado, cfg.totpLlave) : null, activo: f?.totp_activo === 1 };
  }

  /** Revisa un código de dos pasos; cuenta los fallos igual que el inicio de sesión. */
  async function revisarCodigo(ctx: Contexto, secreto: string, codigo: string): Promise<boolean> {
    const paso = verificarCodigo(secreto, codigo, reloj.ahoraMs());
    const usado = d.pasosTotpUsados.get(ctx.usuario.id) ?? -1;
    if (paso !== null && paso > usado) {
      d.pasosTotpUsados.set(ctx.usuario.id, paso);
      return true;
    }
    const n = intentos.fallo(ctx.usuario.usuario, ctx.ip);
    await auditor.registrar(ctx.actor, AUD.DOS_PASOS_FALLIDA, '', paso !== null ? 'Código ya utilizado' : `Intento ${n} de ${cfg.intentos.maximo}`);
    return false;
  }

  // ---------- Inicio de sesión ----------
  r.agregar({
    metodo: 'post', ruta: '/sesion', etiqueta: 'Sesión', acceso: 'publico',
    resumen: 'Iniciar sesión',
    descripcion: 'Verifica usuario y contraseña y entrega la cookie de sesión. Si el usuario tiene la verificación en dos pasos activa, la sesión queda pendiente hasta enviar el código.',
    intermedios: [limiteLogin],
    cuerpo: z.object({ usuario: texto(200).optional(), clave: texto(1000).optional() }),
    async manejador({ cuerpo, res, req, ip }) {
      const inicio = Date.now();
      const usuario = (cuerpo.usuario ?? '').trim().toLowerCase().slice(0, 60);
      const clave = cuerpo.clave ?? '';
      if (!usuario || !clave) throw errores.solicitud('Escriba su usuario y su contraseña.');
      if (intentos.bloqueado(usuario, ip)) throw errores.demasiados(mensajeBloqueo);

      const u = await consultarUno<FilaLogin>(pool,
        'SELECT u.id_usuario, u.id_empresa, e.nombre AS empresa, u.usuario, u.nombre, r.nombre AS rol, u.hash_clave, u.activo, u.totp_activo, ' +
        'u.debe_cambiar_clave, ' + SQL_EMPRESA_ACTIVA + ' AS empresa_activa ' +
        'FROM usuarios u JOIN roles r ON r.id_rol = u.id_rol LEFT JOIN empresas e ON e.id_empresa = u.id_empresa WHERE u.usuario = ?', [usuario]);
      // Una contraseña gigante no se procesa; igual se gasta el mismo tiempo
      const claveCorrecta = clave.length <= MAX_CLAVE ? await claves.verificar(u?.hash_clave ?? null, clave) : await claves.verificar(null, 'x');
      const valido = !!u && claveCorrecta && u.activo === 1 && u.empresa_activa === 1;

      if (!valido) {
        const n = intentos.fallo(usuario, ip);
        if (u) {
          const actor: Actor = { idEmpresa: u.id_empresa, idUsuario: u.id_usuario, usuario: u.usuario, rol: u.rol, ip };
          await ejecutar(pool, 'UPDATE usuarios SET intentos_fallidos = LEAST(intentos_fallidos + 1, 255) WHERE id_usuario = ?', [u.id_usuario]);
          await auditor.registrar(actor, AUD.LOGIN_FALLIDO, '', `Intento ${n} de ${cfg.intentos.maximo}`);
          if (n >= cfg.intentos.maximo) {
            await auditor.registrar(actor, AUD.BLOQUEO, '', `Bloqueado ${cfg.intentos.bloqueoMin} minutos por intentos fallidos desde ${ip}`);
          }
        } else {
          // No se guarda lo que escribieron: a veces la gente teclea la contraseña en el campo de usuario
          await auditor.registrarLimitado('login_desconocido', 20, { usuario: '(desconocido)', ip }, AUD.LOGIN_FALLIDO, '', 'Usuario inexistente');
        }
        await esperarHasta(inicio + cfg.intentos.esperaMinimaFalloMs);
        throw errores.credenciales();
      }

      intentos.limpiar(usuario, ip);
      const conDosPasos = u.totp_activo === 1;
      const { token, maxEdadMs } = await sesiones.crear(u.id_usuario, !conDosPasos, ip, String(req.headers['user-agent'] ?? ''));
      const nuevoHash = claves.necesitaRecalcular(u.hash_clave!) ? await claves.hash(clave) : null;
      await ejecutar(pool,
        'UPDATE usuarios SET ultimo_acceso = ?, intentos_fallidos = 0, hash_clave = COALESCE(?, hash_clave) WHERE id_usuario = ?',
        [reloj.ahora(), nuevoHash, u.id_usuario]);
      if (!conDosPasos) {
        await auditor.registrar({ idEmpresa: u.id_empresa, idUsuario: u.id_usuario, usuario: u.usuario, rol: u.rol, ip }, AUD.LOGIN_OK);
      }
      ponerCookie(res, token, maxEdadMs);
      return {
        ok: true, usuario: u.usuario, nombre: u.nombre, rol: u.rol, empresa: u.empresa ?? '',
        dosPasosActiva: conDosPasos, dosPasosObligatoria: dosPasosObligatoria(u.rol), verificacionPendiente: conDosPasos,
        debeCambiarClave: u.debe_cambiar_clave === 1
      };
    }
  });

  r.agregar({
    metodo: 'post', ruta: '/sesion/verificacion', etiqueta: 'Sesión', acceso: 'cuenta', sinSegundoFactor: true,
    resumen: 'Completar el inicio de sesión con el código de dos pasos',
    intermedios: [limiteLogin],
    cuerpo: z.object({ codigo: z.string().trim().max(20) }),
    async manejador({ cuerpo, ctx }) {
      if (ctx.sesion.segundoFactorOk) return datosSesion(ctx);
      if (intentos.bloqueado(ctx.usuario.usuario, ctx.ip)) {
        await sesiones.cerrar(ctx.sesion.id, 'bloqueo dos pasos');
        throw errores.demasiados(mensajeBloqueo);
      }
      const { secreto } = await secretoDe(ctx.usuario.id);
      if (!secreto || !(await revisarCodigo(ctx, secreto, cuerpo.codigo))) {
        if (intentos.bloqueado(ctx.usuario.usuario, ctx.ip)) {
          await sesiones.cerrar(ctx.sesion.id, 'bloqueo dos pasos');
          await auditor.registrar(ctx.actor, AUD.BLOQUEO, '', `Bloqueado ${cfg.intentos.bloqueoMin} minutos por códigos de verificación fallidos`);
          throw errores.demasiados(mensajeBloqueo);
        }
        throw errores.solicitud('El código no es correcto. Escriba el que muestra ahora la aplicación de su celular.');
      }
      intentos.limpiar(ctx.usuario.usuario, ctx.ip);
      await sesiones.marcarSegundoFactor(ctx.sesion.id);
      await auditor.registrar(ctx.actor, AUD.LOGIN_OK, '', 'Con verificación en dos pasos');
      return { ...datosSesion(ctx), verificacionPendiente: false };
    }
  });

  r.agregar({
    metodo: 'get', ruta: '/sesion', etiqueta: 'Sesión', acceso: 'cuenta', sinSegundoFactor: true,
    resumen: 'Datos de la sesión actual',
    descripcion: '«bodegas» son las bodegas activas donde el usuario puede registrar (vacía para CONSULTA). Un usuario PLATAFORMA no tiene empresa ni bodegas.',
    async manejador({ ctx }) {
      const base = datosSesion(ctx);
      if (base.verificacionPendiente || ctx.usuario.rol === 'PLATAFORMA') return base;
      const bodegas = await bodegasParaRegistrar(pool, ctx);
      return { ...base, bodegaPredeterminada: cfg.bodegaPredeterminada, bodegas: bodegas.map((b) => ({ codigo: b.codigo, nombre: b.nombre })) };
    }
  });

  r.agregar({
    metodo: 'delete', ruta: '/sesion', etiqueta: 'Sesión', acceso: 'cuenta', sinSegundoFactor: true,
    resumen: 'Cerrar sesión',
    async manejador({ ctx, res }) {
      await sesiones.cerrar(ctx.sesion.id, 'cierre de sesion');
      await auditor.registrar(ctx.actor, AUD.LOGOUT);
      res.clearCookie(COOKIE_SESION, { path: '/api' });
      return { ok: true, mensaje: 'Sesión cerrada.' };
    }
  });

  // ---------- Contraseña ----------
  r.agregar({
    metodo: 'put', ruta: '/cuenta/clave', etiqueta: 'Mi cuenta', acceso: 'cuenta',
    resumen: 'Cambiar la contraseña propia',
    descripcion: 'Exige la contraseña actual. Cierra las demás sesiones abiertas del usuario y conserva la actual.',
    cuerpo: z.object({ claveActual: texto(1000).optional(), claveNueva: texto(1000).optional() }),
    async manejador({ cuerpo, ctx }) {
      const actual = cuerpo.claveActual ?? '';
      const nueva = cuerpo.claveNueva ?? '';
      validarClaveNueva(nueva, 'La nueva contraseña');
      if (intentos.bloqueado(ctx.usuario.usuario, ctx.ip)) throw errores.demasiados(mensajeBloqueo);
      const f = await consultarUno<{ hash_clave: string | null }>(pool, 'SELECT hash_clave FROM usuarios WHERE id_usuario = ?', [ctx.usuario.id]);
      const correcta = actual.length <= MAX_CLAVE && (await claves.verificar(f?.hash_clave ?? null, actual));
      if (!correcta) {
        intentos.fallo(ctx.usuario.usuario, ctx.ip);
        await auditor.registrar(ctx.actor, AUD.CAMBIO_CLAVE_FALLIDO, '', 'Contraseña actual incorrecta');
        throw errores.solicitud('La contraseña actual no es correcta. Revísela y vuelva a intentar.');
      }
      if (nueva === actual) throw errores.solicitud('La nueva contraseña debe ser distinta de la actual.');

      await ejecutar(pool, 'UPDATE usuarios SET hash_clave = ?, clave_cambiada_en = ?, debe_cambiar_clave = FALSE WHERE id_usuario = ?',
        [await claves.hash(nueva), reloj.ahora(), ctx.usuario.id]);
      // Las demás sesiones abiertas de este usuario quedan cerradas; esta se conserva
      await sesiones.cerrarDeUsuario(ctx.usuario.id, 'cambio de clave', ctx.sesion.id);
      await auditor.registrar(ctx.actor, AUD.CAMBIO_CLAVE);
      return { ok: true, mensaje: 'Listo: su contraseña cambió.' };
    }
  });

  // ---------- Verificación en dos pasos (opcional) ----------
  r.agregar({
    metodo: 'post', ruta: '/cuenta/dos-pasos', etiqueta: 'Mi cuenta', acceso: 'cuenta',
    resumen: 'Empezar a configurar la verificación en dos pasos',
    descripcion: 'Genera un secreto nuevo y devuelve el código QR para registrarlo en la aplicación autenticadora. Queda pendiente hasta confirmarlo con un código.',
    async manejador({ ctx }) {
      const { activo } = await secretoDe(ctx.usuario.id);
      if (activo) throw errores.conflicto('La verificación en dos pasos ya está activa. No tiene que hacer nada más.');
      const secreto = generarSecreto();
      await ejecutar(pool, 'UPDATE usuarios SET totp_secreto_cifrado = ?, totp_activo = FALSE WHERE id_usuario = ?',
        [cifrar(secreto, cfg.totpLlave), ctx.usuario.id]);
      const enlace = enlaceOtpauth('QASO SYSTEM', ctx.usuario.usuario, secreto);
      return { ok: true, secreto, enlace, qr: await QRCode.toDataURL(enlace) };
    }
  });

  r.agregar({
    metodo: 'post', ruta: '/cuenta/dos-pasos/activacion', etiqueta: 'Mi cuenta', acceso: 'cuenta',
    resumen: 'Confirmar y activar la verificación en dos pasos',
    cuerpo: z.object({ codigo: z.string().trim().max(20) }),
    async manejador({ cuerpo, ctx }) {
      const { secreto, activo } = await secretoDe(ctx.usuario.id);
      if (activo) throw errores.conflicto('La verificación en dos pasos ya está activa. No tiene que hacer nada más.');
      if (!secreto) throw errores.solicitud('Primero toque «Activar verificación en dos pasos» y escanee el código QR.');
      if (intentos.bloqueado(ctx.usuario.usuario, ctx.ip)) throw errores.demasiados(mensajeBloqueo);
      if (!(await revisarCodigo(ctx, secreto, cuerpo.codigo))) throw errores.solicitud('El código no es correcto. Escriba el que muestra ahora la aplicación de su celular.');
      await ejecutar(pool, 'UPDATE usuarios SET totp_activo = TRUE WHERE id_usuario = ?', [ctx.usuario.id]);
      await auditor.registrar(ctx.actor, AUD.DOS_PASOS_ACTIVADA);
      return { ok: true, mensaje: 'Listo: verificación en dos pasos activada. Desde ahora, al entrar se le pedirá el código del celular.' };
    }
  });

  r.agregar({
    metodo: 'delete', ruta: '/cuenta/dos-pasos', etiqueta: 'Mi cuenta', acceso: 'cuenta',
    resumen: 'Desactivar la verificación en dos pasos propia',
    descripcion: 'Exige la contraseña actual. El operador de la plataforma no puede desactivarla: para cambiar de celular, ' +
      'se restablece desde la consola del servidor (plataforma:crear --recuperar --quitar-dos-pasos).',
    cuerpo: z.object({ clave: texto(1000).optional() }),
    async manejador({ cuerpo, ctx }) {
      if (dosPasosObligatoria(ctx.usuario.rol)) {
        throw errores.conflicto('Para su rol la verificación en dos pasos es obligatoria y no se puede desactivar. ' +
          'Si cambió de celular, pida al soporte técnico que la restablezca.');
      }
      if (intentos.bloqueado(ctx.usuario.usuario, ctx.ip)) throw errores.demasiados(mensajeBloqueo);
      const f = await consultarUno<{ hash_clave: string | null }>(pool, 'SELECT hash_clave FROM usuarios WHERE id_usuario = ?', [ctx.usuario.id]);
      const clave = cuerpo.clave ?? '';
      if (clave.length > MAX_CLAVE || !(await claves.verificar(f?.hash_clave ?? null, clave))) {
        intentos.fallo(ctx.usuario.usuario, ctx.ip);
        throw errores.solicitud('La contraseña actual no es correcta. Revísela y vuelva a intentar.');
      }
      await ejecutar(pool, 'UPDATE usuarios SET totp_activo = FALSE, totp_secreto_cifrado = NULL WHERE id_usuario = ?', [ctx.usuario.id]);
      await auditor.registrar(ctx.actor, AUD.DOS_PASOS_DESACTIVADA);
      return { ok: true, mensaje: 'Listo: verificación en dos pasos desactivada. Ya no se le pedirá el código al entrar.' };
    }
  });
}
