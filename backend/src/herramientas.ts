// Herramientas que se ejecutan desde la consola del servidor (no desde la API).
// Permiten crear el primer administrador y recuperar el acceso si se pierde: así un bloqueo o un
// olvido nunca deja el sistema sin administración.
import { AUD } from './auditoria.js';
import { consultarUno, ejecutar } from './bd.js';
import type { Dependencias } from './dependencias.js';
import { asegurarAsignacion } from './modulos/bodegas_comun.js';
import { validarClaveNueva } from './seguridad/claves.js';
import { ID_ROL, type Rol } from './seguridad/sesiones.js';

const ACTOR_CONSOLA = { usuario: '(consola del servidor)', rol: '', ip: 'local' };

export interface DatosUsuarioConsola {
  usuario: string;
  nombre: string;
  clave: string;
  /** ADMIN por defecto. PLATAFORMA crea al operador del sistema, que no tiene empresa. */
  rol?: Rol;
  /** Empresa del usuario (1 por defecto); se ignora para PLATAFORMA. */
  idEmpresa?: number;
  /** Si el usuario ya existe: restablece contraseña, rol y estado activo. */
  recuperar?: boolean;
  /** Al recuperar, desactiva también la verificación en dos pasos. */
  quitarDosPasos?: boolean;
}

/** Crea un usuario o, con "recuperar", restablece uno existente. Devuelve lo que hizo. */
export async function crearOActualizarUsuario(d: Dependencias, datos: DatosUsuarioConsola): Promise<'creado' | 'recuperado'> {
  const usuario = datos.usuario.trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,30}$/.test(usuario)) throw new Error('El usuario debe tener entre 3 y 30 caracteres (letras, números, punto, guion).');
  const nombre = datos.nombre.trim();
  if (nombre.length < 2 || nombre.length > 100) throw new Error('El nombre debe tener entre 2 y 100 caracteres.');
  validarClaveNueva(datos.clave);
  const rol = datos.rol ?? 'ADMIN';
  const idEmpresa = rol === 'PLATAFORMA' ? null : (datos.idEmpresa ?? 1);
  if (idEmpresa !== null) {
    const e = await consultarUno<{ activo: number }>(d.pool, 'SELECT activo FROM empresas WHERE id_empresa = ?', [idEmpresa]);
    if (!e) throw new Error(`No existe la empresa ${idEmpresa}.`);
  }
  const hash = await d.claves.hash(datos.clave);
  const ahora = d.reloj.ahora();

  const existente = await consultarUno<{ id_usuario: number; id_empresa: number | null }>(d.pool,
    'SELECT id_usuario, id_empresa FROM usuarios WHERE usuario = ?', [usuario]);
  const actor = { ...ACTOR_CONSOLA, idEmpresa };

  if (!existente) {
    const ins = await ejecutar(d.pool,
      'INSERT INTO usuarios (id_empresa, usuario, nombre, id_rol, hash_clave, activo, clave_cambiada_en) VALUES (?, ?, ?, ?, ?, TRUE, ?)',
      [idEmpresa, usuario, nombre, ID_ROL[rol], hash, ahora]);
    // Un usuario BODEGA nuevo trabaja en la bodega predeterminada hasta que un ADMIN le asigne otras
    if (rol === 'BODEGA') await asegurarAsignacion(d, d.pool, idEmpresa!, ins.insertId);
    await d.auditor.registrar(actor, AUD.USUARIO_CREADO, usuario, 'Rol: ' + rol + ' · creado desde la consola');
    return 'creado';
  }
  if (!datos.recuperar) throw new Error(`El usuario "${usuario}" ya existe. Use la opción de recuperar para restablecerlo.`);
  if (existente.id_empresa !== idEmpresa) {
    throw new Error(existente.id_empresa === null || idEmpresa === null
      ? `El usuario "${usuario}" no se puede recuperar con ese rol: los usuarios PLATAFORMA y los de una empresa no se intercambian.`
      : `El usuario "${usuario}" pertenece a otra empresa.`);
  }

  await ejecutar(d.pool,
    'UPDATE usuarios SET nombre = ?, id_rol = ?, activo = TRUE, hash_clave = ?, clave_cambiada_en = ?, intentos_fallidos = 0, debe_cambiar_clave = FALSE' +
    (datos.quitarDosPasos ? ', totp_activo = FALSE, totp_secreto_cifrado = NULL' : '') + ' WHERE id_usuario = ?',
    [nombre, ID_ROL[rol], hash, ahora, existente.id_usuario]);
  if (rol === 'BODEGA') await asegurarAsignacion(d, d.pool, idEmpresa!, existente.id_usuario);
  await d.sesiones.cerrarDeUsuario(existente.id_usuario, 'recuperado por consola');
  d.intentos.limpiarUsuario(usuario);
  await d.auditor.registrar(actor, AUD.USUARIO_MODIFICADO, usuario,
    'Recuperado desde la consola: rol ' + rol + ', activo, contraseña restablecida' + (datos.quitarDosPasos ? ', dos pasos desactivada' : ''));
  return 'recuperado';
}
