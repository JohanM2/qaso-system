// Varias empresas en la misma aplicación.
//
// - El operador de la plataforma (rol PLATAFORMA) crea las empresas con sus dos primeros administradores,
//   edita sus datos y las inactiva o reactiva. Ve conteos (usuarios, sesiones), nunca datos de negocio.
// - Los usuarios de cada empresa ven los datos de su empresa; su ADMIN los edita ("Mi empresa") y
//   exporta todos los datos de su empresa (reemplaza, para él, al respaldo completo).
// - Una empresa nunca se borra: se inactiva con motivo, y sus usuarios dejan de poder entrar.
import { z } from 'zod';
import { AUD, type Actor } from '../auditoria.js';
import { consultar, consultarUno, ejecutar, enTransaccion, type Conexion, type Ejecutor } from '../bd.js';
import type { Dependencias } from '../dependencias.js';
import { siDuplicado } from '../dependencias.js';
import { errores } from '../errores.js';
import type { RegistroRutas } from '../http.js';
import { LIMITES_REPOSICION } from '../prediccion/reposicion.js';
import { exportarEmpresa } from '../respaldo.js';
import { validarClaveNueva } from '../seguridad/claves.js';
import { ID_ROL } from '../seguridad/sesiones.js';
import { fechaVista } from '../tiempo.js';
import { baseNit, normalizarNit } from './compras_comun.js';
import { GRUPOS_PREDETERMINADOS, UNIDADES_PREDETERMINADAS } from './inventario_comun.js';
import { PATRON_CORREO, PATRON_TELEFONO } from './proveedores.js';
import { MIN_ADMINISTRADORES, normalizarUsuario } from './usuarios.js';

export const LIMITES_EMPRESA = { nombre: 100, direccion: 200, telefono: 30, correo: 254, motivo: 250 } as const;
const MIN_MOTIVO = 5;
const ESPERA_EXPORTACION_MS = 60_000;

const texto = z.string().max(1000).optional();
const datosEmpresa = z.object({ nombre: texto, nit: texto, direccion: texto, telefono: texto, correo: texto });
const parametroId = z.object({ id: z.string().max(30) });

interface FilaEmpresa {
  id_empresa: number; nombre: string; nit: string | null; direccion: string | null; telefono: string | null; correo: string | null;
  activo: number; creado_en: string; actualizado_en: string | null; inactivada_en: string | null; motivo_inactivacion: string | null;
}
const SQL_EMPRESA = 'SELECT e.id_empresa, e.nombre, e.nit, e.direccion, e.telefono, e.correo, e.activo, e.creado_en, e.actualizado_en, ' +
  'e.inactivada_en, e.motivo_inactivacion FROM empresas e';

const aEmpresa = (f: FilaEmpresa) => ({
  id: f.id_empresa, nombre: f.nombre, nit: f.nit ?? '', direccion: f.direccion ?? '', telefono: f.telefono ?? '', correo: f.correo ?? '',
  activo: f.activo === 1, creada: fechaVista(f.creado_en, true), actualizada: fechaVista(f.actualizado_en, true),
  inactivada: fechaVista(f.inactivada_en, true), motivoInactivacion: f.motivo_inactivacion ?? ''
});

type DatosEmpresa = ReturnType<typeof validarEmpresa>;

function validarEmpresa(c: z.infer<typeof datosEmpresa>) {
  const v = {
    nombre: (c.nombre ?? '').trim().replace(/\s+/g, ' '),
    nit: normalizarNit(c.nit),
    direccion: (c.direccion ?? '').trim(),
    telefono: (c.telefono ?? '').trim(),
    correo: (c.correo ?? '').trim().toLowerCase()
  };
  if (v.nombre.length < 2 || v.nombre.length > LIMITES_EMPRESA.nombre) {
    throw errores.solicitud(`Escriba el nombre de la empresa con 2 a ${LIMITES_EMPRESA.nombre} caracteres.`);
  }
  if (v.direccion.length > LIMITES_EMPRESA.direccion) throw errores.solicitud(`La dirección es muy larga: use máximo ${LIMITES_EMPRESA.direccion} caracteres.`);
  if (v.telefono.length > LIMITES_EMPRESA.telefono || !PATRON_TELEFONO.test(v.telefono)) {
    throw errores.solicitud(`Escriba el teléfono solo con números, espacios y los signos + - ( ), como 601 555 1234 ext. 12 (máximo ${LIMITES_EMPRESA.telefono}).`);
  }
  if (v.correo && (v.correo.length > LIMITES_EMPRESA.correo || !PATRON_CORREO.test(v.correo))) throw errores.solicitud('Revise el correo de la empresa: debe ser como nombre@empresa.com.');
  return v;
}

/** El nombre y el NIT (sin importar el DV) no se repiten entre empresas. La base también lo exige (uq_emp_nombre, uq_emp_nit). */
async function exigirUnica(ej: Ejecutor, v: DatosEmpresa, excepto = 0) {
  if (v.nit) {
    const otra = await consultarUno<{ nombre: string }>(ej,
      "SELECT nombre FROM empresas WHERE SUBSTRING_INDEX(nit, '-', 1) = ? AND id_empresa <> ?", [baseNit(v.nit), excepto]);
    if (otra) throw errores.conflicto(`Ya hay una empresa con el NIT ${v.nit}: ${otra.nombre}. Revise el número.`);
  }
  const misma = await consultarUno(ej, 'SELECT id_empresa FROM empresas WHERE LOWER(nombre) = LOWER(?) AND id_empresa <> ?', [v.nombre, excepto]);
  if (misma) throw errores.conflicto('Ya hay una empresa con ese nombre. Use otro.');
}

/** Guarda los datos de una empresa y devuelve los cambios para la auditoría (vacío si no cambió nada). */
async function guardarDatos(c: Conexion, d: Dependencias, id: number, v: DatosEmpresa): Promise<string[]> {
  const actual = await consultarUno<FilaEmpresa>(c, SQL_EMPRESA + ' WHERE e.id_empresa = ? FOR UPDATE', [id]);
  if (!actual) throw errores.noEncontrado('Esa empresa no existe. Búsquela en la lista.');
  await exigirUnica(c, v, id);
  const etiquetas = { nombre: 'nombre', nit: 'NIT', direccion: 'dirección', telefono: 'teléfono', correo: 'correo' } as const;
  const cambios = (Object.keys(etiquetas) as (keyof typeof etiquetas)[])
    .filter((k) => (actual[k] ?? '') !== (v[k] ?? ''))
    .map((k) => k === 'nombre' ? `nombre: ${actual.nombre} → ${v.nombre}` : etiquetas[k]);
  if (cambios.length === 0) return [];
  try {
    await ejecutar(c, 'UPDATE empresas SET nombre = ?, nit = ?, direccion = ?, telefono = ?, correo = ?, actualizado_en = ? WHERE id_empresa = ?',
      [v.nombre, v.nit, v.direccion || null, v.telefono || null, v.correo || null, d.reloj.ahora(), id]);
  } catch (e) {
    siDuplicado(e, 'Ya hay una empresa con ese nombre o ese NIT. Revíselos.');
  }
  return cambios;
}

// ---------- Parámetros del pedido sugerido ----------

export interface ParametrosReposicion { nivelServicio: number; diasRevision: number }

export async function parametrosReposicion(ej: Ejecutor, idEmpresa: number, bloquear = false): Promise<ParametrosReposicion> {
  const f = await consultarUno<{ nivel_servicio: number; dias_revision: number }>(ej,
    'SELECT nivel_servicio, dias_revision FROM empresas WHERE id_empresa = ?' + (bloquear ? ' FOR UPDATE' : ''), [idEmpresa]);
  return { nivelServicio: Number(f!.nivel_servicio), diasRevision: Number(f!.dias_revision) };
}

/** Valida el nivel de servicio (50 a 99,9, un decimal) y los días de revisión (1 a 90, enteros). */
export function leerParametrosReposicion(nivel: unknown, dias: unknown): ParametrosReposicion {
  const n = typeof nivel === 'number' ? nivel : Number(String(nivel ?? '').trim().replace(',', '.'));
  if (!Number.isFinite(n) || n < LIMITES_REPOSICION.nivelMinimo || n > LIMITES_REPOSICION.nivelMaximo || Math.abs(Math.round(n * 10) - n * 10) > 1e-9) {
    throw errores.solicitud(`Escriba un nivel de servicio de ${LIMITES_REPOSICION.nivelMinimo} a ${String(LIMITES_REPOSICION.nivelMaximo).replace('.', ',')} %, con un decimal como máximo. Por ejemplo: 95.`);
  }
  const d = typeof dias === 'number' ? dias : Number(String(dias ?? '').trim());
  if (!Number.isInteger(d) || d < LIMITES_REPOSICION.revisionMinima || d > LIMITES_REPOSICION.revisionMaxima) {
    throw errores.solicitud(`Escriba cada cuántos días revisa el inventario: un número entero de ${LIMITES_REPOSICION.revisionMinima} a ${LIMITES_REPOSICION.revisionMaxima}.`);
  }
  return { nivelServicio: Math.round(n * 10) / 10, diasRevision: d };
}

export function leerIdEmpresa(t: string): number {
  const n = /^\d{1,10}$/.test(t.trim()) ? Number(t.trim()) : NaN;
  if (!Number.isSafeInteger(n) || n <= 0) throw errores.noEncontrado('Esa empresa no existe. Búsquela en la lista.');
  return n;
}

export function rutasEmpresas(r: RegistroRutas, d: Dependencias): void {
  const { pool, auditor, reloj, cfg, claves } = d;
  const ultimaExportacion = new Map<number, number>();
  /** Los eventos del operador sobre una empresa quedan en la auditoría de esa empresa (su ADMIN los ve). */
  const actorEn = (actor: Actor, idEmpresa: number): Actor => ({ ...actor, idEmpresa });

  // ---------- Plataforma ----------
  r.agregar({
    metodo: 'get', ruta: '/plataforma/empresas', etiqueta: 'Plataforma', acceso: ['PLATAFORMA'],
    resumen: 'Empresas de la plataforma, con el resumen para las tarjetas del panel',
    descripcion: 'Por empresa: sus datos, usuarios activos, administradores activos y último acceso. ' +
      '«resumen»: empresas activas e inactivas, usuarios activos, sesiones abiertas e inicios de sesión fallidos de las últimas 24 horas. ' +
      'No incluye datos de negocio (productos, movimientos, compras).',
    async manejador() {
      const ahora = reloj.ahoraMs();
      const filas = await consultar<FilaEmpresa & { usuarios: number; admins: number; ultimo_acceso: string | null }>(pool,
        SQL_EMPRESA.replace(' FROM empresas e', ', ') +
        'COUNT(u.id_usuario) AS usuarios, COALESCE(SUM(u.id_rol = 1), 0) AS admins, MAX(u.ultimo_acceso) AS ultimo_acceso ' +
        'FROM empresas e LEFT JOIN usuarios u ON u.id_empresa = e.id_empresa AND u.activo = TRUE AND u.hash_clave IS NOT NULL ' +
        'GROUP BY e.id_empresa ORDER BY e.nombre');
      const [sesiones, fallidos] = await Promise.all([
        consultarUno<{ n: number }>(pool,
          'SELECT COUNT(*) AS n FROM sesiones WHERE cerrada_en IS NULL AND expira_en > ? AND ultima_actividad > ?',
          [reloj.formatear(ahora), reloj.formatear(ahora - cfg.sesion.inactividadMin * 60_000)]),
        consultarUno<{ n: number }>(pool, 'SELECT COUNT(*) AS n FROM auditoria WHERE accion = ? AND fecha >= ?',
          [AUD.LOGIN_FALLIDO, reloj.formatear(ahora - 24 * 3_600_000)])
      ]);
      const empresas = filas.map((f) => ({
        ...aEmpresa(f), usuariosActivos: Number(f.usuarios), administradores: Number(f.admins), ultimoAcceso: fechaVista(f.ultimo_acceso, true)
      }));
      return {
        ok: true,
        resumen: {
          empresas: empresas.length,
          activas: empresas.filter((e) => e.activo).length,
          inactivas: empresas.filter((e) => !e.activo).length,
          usuariosActivos: empresas.filter((e) => e.activo).reduce((s, e) => s + e.usuariosActivos, 0),
          sesionesAbiertas: Number(sesiones?.n ?? 0),
          ingresosFallidos24h: Number(fallidos?.n ?? 0)
        },
        empresas
      };
    }
  });

  r.agregar({
    metodo: 'post', ruta: '/plataforma/empresas', etiqueta: 'Plataforma', acceso: ['PLATAFORMA'], estadoExito: 201,
    resumen: 'Crear una empresa con sus dos primeros administradores',
    descripcion: `La empresa nace con la bodega ${cfg.bodegaPredeterminada} y las unidades y grupos predeterminados. ` +
      `Se indican exactamente ${MIN_ADMINISTRADORES} administradores (usuario, nombre y contraseña temporal): deberán cambiar la contraseña al entrar. ` +
      'El nombre de usuario es único en todo el sistema.',
    cuerpo: datosEmpresa.extend({
      administradores: z.array(z.object({ usuario: texto, nombre: texto, clave: texto })).max(10).optional()
    }),
    async manejador({ cuerpo, ctx }) {
      const v = validarEmpresa(cuerpo);
      const admins = (cuerpo.administradores ?? []).map((a, i) => {
        const nombre = (a.nombre ?? '').trim();
        const usuario = normalizarUsuario(a.usuario);
        if (nombre.length < 2 || nombre.length > 100) throw errores.solicitud(`Escriba el nombre del administrador ${i + 1} con 2 a 100 caracteres.`);
        validarClaveNueva(a.clave ?? '', `La contraseña del administrador ${i + 1}`);
        return { usuario, nombre, clave: a.clave! };
      });
      if (admins.length !== MIN_ADMINISTRADORES) throw errores.solicitud(`Escriba los datos de los ${MIN_ADMINISTRADORES} administradores de la empresa.`);
      if (admins[0].usuario === admins[1].usuario) throw errores.solicitud('Los dos administradores no pueden tener el mismo usuario. Cambie uno.');
      const hashes = await Promise.all(admins.map((a) => claves.hash(a.clave)));

      const id = await enTransaccion(pool, async (c) => {
        await exigirUnica(c, v);
        const existentes = await consultar<{ usuario: string }>(c, 'SELECT usuario FROM usuarios WHERE usuario IN (?, ?)', admins.map((a) => a.usuario));
        if (existentes.length) throw errores.conflicto(`El usuario «${existentes[0].usuario}» ya existe en QASO SYSTEM. Elija otro, por ejemplo con el nombre de la empresa.`);

        let idEmpresa = 0;
        try {
          const ins = await ejecutar(c, 'INSERT INTO empresas (nombre, nit, direccion, telefono, correo, creado_en) VALUES (?, ?, ?, ?, ?, ?)',
            [v.nombre, v.nit, v.direccion || null, v.telefono || null, v.correo || null, reloj.ahora()]);
          idEmpresa = ins.insertId;
          for (let i = 0; i < admins.length; i++) {
            await ejecutar(c,
              'INSERT INTO usuarios (id_empresa, usuario, nombre, id_rol, hash_clave, debe_cambiar_clave, activo, clave_cambiada_en) VALUES (?, ?, ?, ?, ?, TRUE, TRUE, ?)',
              [idEmpresa, admins[i].usuario, admins[i].nombre, ID_ROL.ADMIN, hashes[i], reloj.ahora()]);
          }
        } catch (e) {
          siDuplicado(e, 'Ya hay una empresa con ese nombre o ese NIT, o uno de los usuarios ya existe. Revíselos.');
        }
        await ejecutar(c, 'INSERT INTO bodegas (id_empresa, codigo, nombre) VALUES (?, ?, ?)', [idEmpresa, cfg.bodegaPredeterminada, 'Bodega principal']);
        for (const nombre of UNIDADES_PREDETERMINADAS) await ejecutar(c, 'INSERT INTO unidades (id_empresa, nombre) VALUES (?, ?)', [idEmpresa, nombre]);
        for (const nombre of GRUPOS_PREDETERMINADOS) await ejecutar(c, 'INSERT INTO grupos (id_empresa, nombre) VALUES (?, ?)', [idEmpresa, nombre]);

        const actor = actorEn(ctx.actor, idEmpresa);
        await auditor.registrar(actor, AUD.EMPRESA_CREADA, v.nombre,
          [v.nit ? 'NIT ' + v.nit : 'Sin NIT', 'Administradores: ' + admins.map((a) => a.usuario).join(', ')].join(' · '), c);
        for (const a of admins) await auditor.registrar(actor, AUD.USUARIO_CREADO, a.usuario, 'Rol: ADMIN · contraseña temporal · creado con la empresa', c);
        return idEmpresa;
      });
      return { ok: true, id, mensaje: `Listo: empresa «${v.nombre}» creada. Al entrar por primera vez, cada administrador debe poner su propia contraseña.` };
    }
  });

  r.agregar({
    metodo: 'put', ruta: '/plataforma/empresas/:id', etiqueta: 'Plataforma', acceso: ['PLATAFORMA'],
    resumen: 'Editar los datos de una empresa',
    parametros: parametroId,
    cuerpo: datosEmpresa,
    async manejador({ parametros, cuerpo, ctx }) {
      const id = leerIdEmpresa(parametros.id);
      const v = validarEmpresa(cuerpo);
      const cambios = await enTransaccion(pool, (c) => guardarDatos(c, d, id, v));
      if (cambios.length) await auditor.registrar(actorEn(ctx.actor, id), AUD.EMPRESA_EDITADA, v.nombre, 'Por la plataforma: ' + cambios.join('; '));
      return { ok: true, mensaje: cambios.length ? 'Datos de la empresa actualizados.' : 'No hubo cambios.' };
    }
  });

  r.agregar({
    metodo: 'patch', ruta: '/plataforma/empresas/:id/estado', etiqueta: 'Plataforma', acceso: ['PLATAFORMA'],
    resumen: 'Inactivar (con motivo) o reactivar una empresa',
    descripcion: 'Al inactivarla se cierran las sesiones abiertas de todos sus usuarios y ya no pueden entrar. Sus datos se conservan.',
    parametros: parametroId,
    cuerpo: z.object({ activo: z.boolean(), motivo: z.string().max(5000).optional() }),
    async manejador({ parametros, cuerpo, ctx }) {
      const id = leerIdEmpresa(parametros.id);
      const motivo = (cuerpo.motivo ?? '').trim();
      if (!cuerpo.activo && motivo.length < MIN_MOTIVO) throw errores.solicitud(`Explique por qué desactiva la empresa (al menos ${MIN_MOTIVO} letras).`);
      if (motivo.length > LIMITES_EMPRESA.motivo) throw errores.solicitud(`El motivo es muy largo: use máximo ${LIMITES_EMPRESA.motivo} caracteres.`);

      const r2 = await enTransaccion(pool, async (c) => {
        const f = await consultarUno<FilaEmpresa>(c, SQL_EMPRESA + ' WHERE e.id_empresa = ? FOR UPDATE', [id]);
        if (!f) throw errores.noEncontrado('Esa empresa no existe. Búsquela en la lista.');
        if ((f.activo === 1) === cuerpo.activo) throw errores.conflicto(`La empresa ya está ${cuerpo.activo ? 'activa' : 'inactiva'}.`);
        let sesiones = 0;
        if (cuerpo.activo) {
          await ejecutar(c, 'UPDATE empresas SET activo = TRUE, inactivada_en = NULL, motivo_inactivacion = NULL WHERE id_empresa = ?', [id]);
        } else {
          await ejecutar(c, 'UPDATE empresas SET activo = FALSE, inactivada_en = ?, motivo_inactivacion = ? WHERE id_empresa = ?', [reloj.ahora(), motivo, id]);
          const s = await ejecutar(c,
            "UPDATE sesiones s JOIN usuarios u ON u.id_usuario = s.id_usuario SET s.cerrada_en = ?, s.motivo_cierre = 'empresa inactivada' " +
            'WHERE u.id_empresa = ? AND s.cerrada_en IS NULL', [reloj.ahora(), id]);
          sesiones = s.affectedRows;
        }
        await auditor.registrar(actorEn(ctx.actor, id), cuerpo.activo ? AUD.EMPRESA_REACTIVADA : AUD.EMPRESA_INACTIVADA, f.nombre,
          cuerpo.activo ? (motivo ? 'Motivo: ' + motivo : null) : `Motivo: ${motivo} · ${sesiones} sesión(es) cerrada(s)`, c);
        return { nombre: f.nombre, sesiones };
      });
      return {
        ok: true,
        mensaje: cuerpo.activo
          ? `Empresa «${r2.nombre}» reactivada. Sus usuarios ya pueden entrar.`
          : `Empresa «${r2.nombre}» desactivada. ${r2.sesiones === 1 ? 'Se cerró 1 sesión abierta.' : `Se cerraron ${r2.sesiones} sesiones abiertas.`}`
      };
    }
  });

  // ---------- La empresa propia ----------
  r.agregar({
    metodo: 'get', ruta: '/empresa', etiqueta: 'Mi empresa', acceso: 'sesion',
    resumen: 'Datos de la empresa del usuario (para el encabezado y los documentos impresos)',
    async manejador({ ctx }) {
      const f = await consultarUno<FilaEmpresa>(pool, SQL_EMPRESA + ' WHERE e.id_empresa = ?', [ctx.usuario.idEmpresa]);
      const { id: _id, activo: _a, inactivada: _i, motivoInactivacion: _m, ...datos } = aEmpresa(f!);
      return { ok: true, empresa: { ...datos, reposicion: await parametrosReposicion(pool, ctx.usuario.idEmpresa) } };
    }
  });

  r.agregar({
    metodo: 'put', ruta: '/empresa/reposicion', etiqueta: 'Mi empresa', acceso: ['ADMIN'],
    resumen: 'Cambiar los parámetros del pedido sugerido',
    descripcion: `«nivelServicio»: porcentaje de la demanda que se quiere atender con stock (${LIMITES_REPOSICION.nivelMinimo} a ` +
      `${LIMITES_REPOSICION.nivelMaximo}; sube el stock de seguridad). «diasRevision»: cada cuántos días se revisa el inventario para pedir ` +
      `(${LIMITES_REPOSICION.revisionMinima} a ${LIMITES_REPOSICION.revisionMaxima}).`,
    cuerpo: z.object({ nivelServicio: z.union([z.number(), z.string().max(20)]), diasRevision: z.union([z.number(), z.string().max(20)]) }),
    async manejador({ cuerpo, ctx }) {
      const nuevo = leerParametrosReposicion(cuerpo.nivelServicio, cuerpo.diasRevision);
      const e = ctx.usuario.idEmpresa;
      const cambios = await enTransaccion(pool, async (c) => {
        const actual = await parametrosReposicion(c, e, true);
        const lista: string[] = [];
        if (actual.nivelServicio !== nuevo.nivelServicio) lista.push(`nivel de servicio: ${actual.nivelServicio} % → ${nuevo.nivelServicio} %`);
        if (actual.diasRevision !== nuevo.diasRevision) lista.push(`revisión: cada ${actual.diasRevision} → cada ${nuevo.diasRevision} días`);
        if (lista.length) {
          await ejecutar(c, 'UPDATE empresas SET nivel_servicio = ?, dias_revision = ? WHERE id_empresa = ?', [nuevo.nivelServicio, nuevo.diasRevision, e]);
          await auditor.registrar(ctx.actor, AUD.REPOSICION_EDITADA, null, lista.join('; '), c);
        }
        return lista;
      });
      return { ok: true, mensaje: cambios.length ? 'Listo: se guardaron los datos del pedido sugerido.' : 'No hubo cambios.' };
    }
  });

  r.agregar({
    metodo: 'put', ruta: '/empresa', etiqueta: 'Mi empresa', acceso: ['ADMIN'],
    resumen: 'Editar los datos de la empresa propia',
    descripcion: 'Nombre (único entre las empresas), NIT con dígito de verificación (opcional y único), dirección, teléfono y correo.',
    cuerpo: datosEmpresa,
    async manejador({ cuerpo, ctx }) {
      const v = validarEmpresa(cuerpo);
      const cambios = await enTransaccion(pool, (c) => guardarDatos(c, d, ctx.usuario.idEmpresa, v));
      if (cambios.length) await auditor.registrar(ctx.actor, AUD.EMPRESA_EDITADA, v.nombre, cambios.join('; '));
      return { ok: true, mensaje: cambios.length ? 'Datos de la empresa actualizados.' : 'No hubo cambios.' };
    }
  });

  r.agregar({
    metodo: 'get', ruta: '/empresa/exportacion', etiqueta: 'Mi empresa', acceso: ['ADMIN'], tipoRespuesta: 'archivo',
    resumen: 'Descargar todos los datos de la empresa (archivo JSON comprimido)',
    descripcion: 'Las mismas tablas del respaldo, solo con las filas de la empresa y sin contraseñas ni secretos de dos pasos. ' +
      'La huella SHA-256 del archivo va en la cabecera X-Huella-SHA256 y en la auditoría. Como máximo una por minuto.',
    async manejador({ ctx, res }) {
      const e = ctx.usuario.idEmpresa;
      const ahora = reloj.ahoraMs();
      if ((ultimaExportacion.get(e) ?? 0) + ESPERA_EXPORTACION_MS > ahora) throw errores.demasiados('Ya descargó los datos hace menos de un minuto. Espere un momento y vuelva a intentar.');
      ultimaExportacion.set(e, ahora);
      const x = await exportarEmpresa(pool, e, reloj);
      await auditor.registrar(ctx.actor, AUD.DATOS_EXPORTADOS, x.archivo, `${x.filas} filas · ${x.datos.length} bytes · SHA-256 ${x.huella.slice(0, 16)}…`);
      res.setHeader('Content-Type', 'application/gzip');
      res.setHeader('Content-Disposition', `attachment; filename="${x.archivo}"`);
      res.setHeader('X-Huella-SHA256', x.huella);
      res.send(x.datos);
      return undefined;
    }
  });
}
