import { z } from 'zod';
import { AUD } from '../auditoria.js';
import { consultar, ejecutar, enTransaccion, type Conexion, type Ejecutor } from '../bd.js';
import type { Dependencias } from '../dependencias.js';
import { siDuplicado } from '../dependencias.js';
import { errores } from '../errores.js';
import type { RegistroRutas } from '../http.js';
import { validarClaveNueva } from '../seguridad/claves.js';
import { ID_ROL, ROLES_EMPRESA, type RolEmpresa as Rol } from '../seguridad/sesiones.js';
import { fechaVista } from '../tiempo.js';
import { asegurarAsignacion, bodegaPorCodigo, normalizarCodigoBodega } from './bodegas_comun.js';

export const MIN_ADMINISTRADORES = 2;
const PATRON_USUARIO = /^[a-z0-9._-]{3,30}$/;

interface FilaUsuario {
  id_usuario: number;
  usuario: string;
  nombre: string;
  rol: Rol;
  activo: number;
  totp_activo: number;
  creado_en: string;
  ultimo_acceso: string | null;
}

const SQL_USUARIOS =
  'SELECT u.id_usuario, u.usuario, u.nombre, r.nombre AS rol, u.activo, u.totp_activo, u.creado_en, u.ultimo_acceso ' +
  'FROM usuarios u JOIN roles r ON r.id_rol = u.id_rol WHERE u.id_empresa = ?';

const datosUsuario = z.object({
  nombre: z.string().max(500).optional(),
  rol: z.string().max(20).optional(),
  activo: z.boolean().optional(),
  clave: z.string().max(1000).optional(),
  /** Solo para el rol BODEGA: códigos de las bodegas donde puede registrar. Si falta, se conserva (o se asigna la predeterminada). */
  bodegas: z.array(z.string().max(100)).max(100).optional()
});

function validarDatos(d: z.infer<typeof datosUsuario>) {
  const nombre = (d.nombre ?? '').trim();
  const rol = (d.rol ?? '').toUpperCase() as Rol;
  const clave = d.clave ?? '';
  if (nombre.length < 2 || nombre.length > 100) throw errores.solicitud('Escriba el nombre completo de la persona (de 2 a 100 caracteres).');
  // Un ADMIN solo crea usuarios de su empresa: el rol PLATAFORMA no está entre los permitidos
  if (!ROLES_EMPRESA.includes(rol)) throw errores.solicitud('Elija el rol: Administrador, Bodega o Consulta.');
  if (clave) validarClaveNueva(clave);
  return { nombre, rol, clave, activo: d.activo ?? true };
}

export function normalizarUsuario(u: string | undefined): string {
  const usuario = (u ?? '').trim().toLowerCase();
  if (!PATRON_USUARIO.test(usuario)) throw errores.solicitud('Escriba un usuario de 3 a 30 letras minúsculas, números, puntos o guiones, por ejemplo juan.perez.');
  return usuario;
}

/** Códigos de las bodegas asignadas a cada usuario de la empresa. */
async function asignacionesDe(ej: Ejecutor, idEmpresa: number): Promise<Map<number, string[]>> {
  const filas = await consultar<{ id_usuario: number; codigo: string }>(ej,
    'SELECT ub.id_usuario, b.codigo FROM usuarios_bodegas ub JOIN bodegas b ON b.id_bodega = ub.id_bodega WHERE ub.id_empresa = ? ORDER BY b.codigo', [idEmpresa]);
  const mapa = new Map<number, string[]>();
  for (const f of filas) mapa.set(f.id_usuario, [...(mapa.get(f.id_usuario) ?? []), f.codigo]);
  return mapa;
}

/**
 * Ajusta las bodegas asignadas de un usuario según su rol y devuelve el cambio para la auditoría.
 * BODEGA: las indicadas (al menos una; las nuevas deben estar activas) o, si no se indican, se conservan
 * o se asigna la predeterminada. Otros roles trabajan con todas, así que no guardan asignaciones.
 */
async function ajustarBodegas(d: Dependencias, c: Conexion, idEmpresa: number, idUsuario: number, rol: Rol, pedidas: string[] | undefined): Promise<string | null> {
  const antes = (await asignacionesDe(c, idEmpresa)).get(idUsuario) ?? [];
  if (rol !== 'BODEGA') {
    if (antes.length) await ejecutar(c, 'DELETE FROM usuarios_bodegas WHERE id_usuario = ?', [idUsuario]);
  } else if (pedidas === undefined) {
    await asegurarAsignacion(d, c, idEmpresa, idUsuario);
  } else {
    const codigos = [...new Set(pedidas.map(normalizarCodigoBodega).filter(Boolean))].sort();
    if (codigos.length === 0) throw errores.solicitud('Un usuario de bodega necesita al menos una bodega. Márquela en «Bodegas donde registra».');
    const ids: number[] = [];
    for (const codigo of codigos) {
      const b = await bodegaPorCodigo(c, idEmpresa, codigo, 'compartido');
      if (!b) throw errores.noEncontrado(`La bodega ${codigo} no existe. Elija una de la lista.`);
      if (!b.activo && !antes.includes(codigo)) throw errores.solicitud(`La bodega ${codigo} está inactiva. Elija otra, o actívela de nuevo en Bodegas.`);
      ids.push(b.id);
    }
    await ejecutar(c, 'DELETE FROM usuarios_bodegas WHERE id_usuario = ?', [idUsuario]);
    for (const id of ids) {
      await ejecutar(c, 'INSERT INTO usuarios_bodegas (id_empresa, id_usuario, id_bodega, asignado_en) VALUES (?, ?, ?, ?)', [idEmpresa, idUsuario, id, d.reloj.ahora()]);
    }
  }
  const despues = (await asignacionesDe(c, idEmpresa)).get(idUsuario) ?? [];
  return antes.join(', ') === despues.join(', ') ? null : 'bodegas: ' + (antes.join(', ') || '(ninguna)') + ' → ' + (despues.join(', ') || '(todas)');
}

export function rutasUsuarios(r: RegistroRutas, d: Dependencias): void {
  const { pool, auditor, claves, sesiones, intentos, reloj } = d;

  r.agregar({
    metodo: 'get', ruta: '/usuarios', etiqueta: 'Usuarios', acceso: ['ADMIN'],
    resumen: 'Listar los usuarios de la empresa',
    async manejador({ ctx }) {
      const filas = await consultar<FilaUsuario>(pool, SQL_USUARIOS + ' ORDER BY u.usuario', [ctx.usuario.idEmpresa]);
      const asignadas = await asignacionesDe(pool, ctx.usuario.idEmpresa);
      return {
        ok: true,
        usuarios: filas.map((f) => ({
          usuario: f.usuario, nombre: f.nombre, rol: f.rol, activo: f.activo === 1, dosPasosActiva: f.totp_activo === 1,
          creado: fechaVista(f.creado_en, true), ultimoAcceso: fechaVista(f.ultimo_acceso, true),
          // ADMIN y CONSULTA ven todas las bodegas; BODEGA registra solo en las suyas
          bodegas: f.rol === 'BODEGA' ? (asignadas.get(f.id_usuario) ?? []) : []
        }))
      };
    }
  });

  r.agregar({
    metodo: 'post', ruta: '/usuarios', etiqueta: 'Usuarios', acceso: ['ADMIN'], estadoExito: 201,
    resumen: 'Crear un usuario',
    cuerpo: datosUsuario.extend({ usuario: z.string().max(200).optional() }),
    async manejador({ cuerpo, ctx }) {
      const usuario = normalizarUsuario(cuerpo.usuario);
      const v = validarDatos(cuerpo);
      if (!v.clave) throw errores.solicitud('Falta la contraseña: escriba una para el usuario nuevo.');
      const hash = await claves.hash(v.clave);
      const empresa = ctx.usuario.idEmpresa;
      let bodegas: string | null = null;
      try {
        bodegas = await enTransaccion(pool, async (c) => {
          const ins = await ejecutar(c, 'INSERT INTO usuarios (id_empresa, usuario, nombre, id_rol, hash_clave, activo, clave_cambiada_en) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [empresa, usuario, v.nombre, ID_ROL[v.rol], hash, v.activo, reloj.ahora()]);
          return ajustarBodegas(d, c, empresa, ins.insertId, v.rol, cuerpo.bodegas);
        });
      } catch (e) {
        siDuplicado(e, 'Ese usuario ya existe en QASO SYSTEM. Elija otro, por ejemplo con el apellido.');
      }
      await auditor.registrar(ctx.actor, AUD.USUARIO_CREADO, usuario, 'Rol: ' + v.rol + (bodegas ? ' · ' + bodegas : ''));
      return { ok: true, mensaje: 'Listo: usuario creado. Dele a la persona su usuario y su contraseña en privado.' };
    }
  });

  r.agregar({
    metodo: 'put', ruta: '/usuarios/:usuario', etiqueta: 'Usuarios', acceso: ['ADMIN'],
    resumen: 'Modificar un usuario (nombre, rol, estado, contraseña o bodegas asignadas)',
    descripcion: 'Si se desactiva el usuario o se le restablece la contraseña, se cierran sus sesiones abiertas.',
    parametros: z.object({ usuario: z.string().max(200) }),
    cuerpo: datosUsuario,
    async manejador({ parametros, cuerpo, ctx }) {
      const usuario = normalizarUsuario(parametros.usuario);
      const v = validarDatos(cuerpo);
      const empresa = ctx.usuario.idEmpresa;

      const resultado = await enTransaccion(pool, async (c) => {
        // Se bloquean las filas de la empresa para que dos administradores no se crucen
        const todos = await consultar<FilaUsuario>(c, SQL_USUARIOS + ' FOR UPDATE', [empresa]);
        const existente = todos.find((u) => u.usuario === usuario);
        if (!existente) throw errores.noEncontrado('Ese usuario no existe. Búsquelo en la lista.');

        const adminsActivos = todos.filter((u) => u.rol === 'ADMIN' && u.activo === 1).length;
        const dejaDeSerAdmin = existente.rol === 'ADMIN' && existente.activo === 1 && (v.rol !== 'ADMIN' || !v.activo);
        if (dejaDeSerAdmin && adminsActivos - 1 < MIN_ADMINISTRADORES) {
          throw errores.solicitud(`Siempre deben quedar al menos ${MIN_ADMINISTRADORES} administradores activos. Cree o active otro administrador antes de hacer este cambio.`);
        }
        if (existente.usuario === ctx.usuario.usuario && (v.rol !== 'ADMIN' || !v.activo)) {
          throw errores.solicitud('No puede quitarse su propio rol de administrador ni desactivar su propia cuenta. Pídaselo a otro administrador.');
        }

        const cambios: string[] = [];
        if (existente.nombre !== v.nombre) cambios.push('nombre');
        if (existente.rol !== v.rol) cambios.push('rol ' + existente.rol + ' → ' + v.rol);
        if ((existente.activo === 1) !== v.activo) cambios.push(v.activo ? 'reactivado' : 'desactivado');
        if (v.clave) cambios.push('contraseña restablecida');
        const cambioBodegas = await ajustarBodegas(d, c, empresa, existente.id_usuario, v.rol, cuerpo.bodegas);
        if (cambioBodegas) cambios.push(cambioBodegas);

        await ejecutar(c, 'UPDATE usuarios SET nombre = ?, id_rol = ?, activo = ? WHERE id_usuario = ?',
          [v.nombre, ID_ROL[v.rol], v.activo, existente.id_usuario]);
        if (v.clave) {
          await ejecutar(c, 'UPDATE usuarios SET hash_clave = ?, clave_cambiada_en = ?, intentos_fallidos = 0 WHERE id_usuario = ?',
            [await claves.hash(v.clave), reloj.ahora(), existente.id_usuario]);
        }
        // Al desactivar o restablecer la contraseña, las sesiones de ese usuario dejan de servir
        if (!v.activo || v.clave) {
          await sesiones.cerrarDeUsuario(existente.id_usuario, v.clave ? 'clave restablecida' : 'usuario desactivado',
            existente.id_usuario === ctx.usuario.id ? ctx.sesion.id : undefined, c);
        }
        return { cambios, conClave: !!v.clave };
      });

      if (resultado.conClave) intentos.limpiarUsuario(usuario);
      if (resultado.cambios.length) await auditor.registrar(ctx.actor, AUD.USUARIO_MODIFICADO, usuario, resultado.cambios.join('; '));
      return { ok: true, mensaje: 'Listo: se guardaron los cambios del usuario.' };
    }
  });

  r.agregar({
    metodo: 'delete', ruta: '/usuarios/:usuario/dos-pasos', etiqueta: 'Usuarios', acceso: ['ADMIN'],
    resumen: 'Restablecer la verificación en dos pasos de un usuario',
    descripcion: 'Para cuando la persona pierde el celular. La desactiva; el usuario podrá configurarla de nuevo.',
    parametros: z.object({ usuario: z.string().max(200) }),
    async manejador({ parametros, ctx }) {
      const usuario = normalizarUsuario(parametros.usuario);
      const res = await ejecutar(pool,
        'UPDATE usuarios SET totp_activo = FALSE, totp_secreto_cifrado = NULL WHERE id_empresa = ? AND usuario = ?',
        [ctx.usuario.idEmpresa, usuario]);
      if (res.affectedRows === 0) throw errores.noEncontrado('Ese usuario no existe. Búsquelo en la lista.');
      await auditor.registrar(ctx.actor, AUD.DOS_PASOS_RESTABLECIDA, usuario, 'Restablecida por un administrador');
      return { ok: true, mensaje: 'Listo: se quitó la verificación en dos pasos de esa cuenta. La persona puede activarla de nuevo en Mi cuenta.' };
    }
  });
}
