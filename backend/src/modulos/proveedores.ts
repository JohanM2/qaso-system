// Proveedores de la empresa: listar, crear, editar, inactivar y reactivar.
// Como los productos y las bodegas, un proveedor nunca se borra: se inactiva y su historial se conserva.
import { z } from 'zod';
import { AUD } from '../auditoria.js';
import { consultar, consultarUno, ejecutar, enTransaccion, patronLike, type Conexion, type Ejecutor } from '../bd.js';
import type { Dependencias } from '../dependencias.js';
import { errores } from '../errores.js';
import type { RegistroRutas } from '../http.js';
import { fechaVista } from '../tiempo.js';
import { baseNit, normalizarNit } from './compras_comun.js';

const TODOS = ['ADMIN', 'BODEGA', 'CONSULTA'] as const;
export const LIMITES_PROVEEDOR = { nombre: 100, contacto: 100, telefono: 30, correo: 254, direccion: 200 } as const;
export const PATRON_CORREO = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const PATRON_TELEFONO = /^[0-9+()\-.\s]*(?:ext\.?\s*\d+)?$/i;

const parametroId = z.object({ id: z.string().max(30) });
const datosProveedor = z.object({
  nit: z.string().max(1000).optional(),
  nombre: z.string().max(1000).optional(),
  contacto: z.string().max(1000).optional(),
  telefono: z.string().max(1000).optional(),
  correo: z.string().max(1000).optional(),
  direccion: z.string().max(1000).optional(),
  // Días de entrega acordados (vacío = no se sabe)
  diasEntrega: z.union([z.number(), z.string().max(20)]).nullable().optional()
});

export interface Proveedor {
  id: number;
  nit: string;
  nombre: string;
  contacto: string;
  telefono: string;
  correo: string;
  direccion: string;
  /** Días de entrega acordados con el proveedor; null si no se sabe. */
  diasEntrega: number | null;
  activo: boolean;
}

interface FilaProveedor {
  id_proveedor: number; nit: string | null; nombre: string; contacto: string | null; telefono: string | null;
  correo: string | null; direccion: string | null; dias_entrega: number | null; activo: number; creado_en: string;
}
const SQL_PROVEEDORES = 'SELECT id_proveedor, nit, nombre, contacto, telefono, correo, direccion, dias_entrega, activo, creado_en FROM proveedores WHERE id_empresa = ?';
const aProveedor = (f: FilaProveedor): Proveedor => ({
  id: f.id_proveedor, nit: f.nit ?? '', nombre: f.nombre, contacto: f.contacto ?? '', telefono: f.telefono ?? '',
  correo: f.correo ?? '', direccion: f.direccion ?? '', diasEntrega: f.dias_entrega === null ? null : Number(f.dias_entrega), activo: f.activo === 1
});

export function leerIdProveedor(texto: string | number | undefined): number {
  const n = typeof texto === 'number' ? texto : /^\d{1,10}$/.test(String(texto ?? '').trim()) ? Number(String(texto).trim()) : NaN;
  if (!Number.isSafeInteger(n) || n <= 0) throw errores.noEncontrado('Ese proveedor no existe. Elija uno de la lista.');
  return n;
}

/** "bloquear": FOR SHARE (para que nadie lo inactive mientras se usa) o FOR UPDATE (para cambiarlo). */
export async function proveedorPorId(ej: Ejecutor, idEmpresa: number, id: number, bloquear?: 'compartido' | 'exclusivo'): Promise<Proveedor | null> {
  const sufijo = bloquear === 'compartido' ? ' FOR SHARE' : bloquear === 'exclusivo' ? ' FOR UPDATE' : '';
  const f = await consultarUno<FilaProveedor>(ej, SQL_PROVEEDORES + ' AND id_proveedor = ?' + sufijo, [idEmpresa, id]);
  return f ? aProveedor(f) : null;
}

/** Días de entrega acordados: vacío (no se sabe) o un entero de 0 a 365. */
export function leerDiasEntrega(v: unknown): number | null {
  if (v === undefined || v === null || (typeof v === 'string' && v.trim() === '')) return null;
  const n = typeof v === 'number' ? v : Number(String(v).trim());
  if (!Number.isInteger(n) || n < 0 || n > 365) throw errores.solicitud('Escriba los días de entrega como un número entero de 0 a 365, o déjelos vacíos.');
  return n;
}

function validarDatos(c: z.infer<typeof datosProveedor>) {
  const v = {
    nit: normalizarNit(c.nit),
    nombre: (c.nombre ?? '').trim().replace(/\s+/g, ' '),
    contacto: (c.contacto ?? '').trim(),
    telefono: (c.telefono ?? '').trim(),
    correo: (c.correo ?? '').trim().toLowerCase(),
    direccion: (c.direccion ?? '').trim(),
    diasEntrega: leerDiasEntrega(c.diasEntrega)
  };
  if (v.nombre.length < 2 || v.nombre.length > LIMITES_PROVEEDOR.nombre) {
    throw errores.solicitud(`Escriba el nombre del proveedor con 2 a ${LIMITES_PROVEEDOR.nombre} caracteres.`);
  }
  if (v.contacto.length > LIMITES_PROVEEDOR.contacto) throw errores.solicitud(`El contacto es muy largo: use máximo ${LIMITES_PROVEEDOR.contacto} caracteres.`);
  if (v.telefono.length > LIMITES_PROVEEDOR.telefono || !PATRON_TELEFONO.test(v.telefono)) {
    throw errores.solicitud(`Escriba el teléfono solo con números, espacios y los signos + - ( ), como 601 555 1234 ext. 12 (máximo ${LIMITES_PROVEEDOR.telefono}).`);
  }
  if (v.correo && (v.correo.length > LIMITES_PROVEEDOR.correo || !PATRON_CORREO.test(v.correo))) throw errores.solicitud('Revise el correo del proveedor: debe ser como nombre@empresa.com.');
  if (v.direccion.length > LIMITES_PROVEEDOR.direccion) throw errores.solicitud(`La dirección es muy larga: use máximo ${LIMITES_PROVEEDOR.direccion} caracteres.`);
  return v;
}

/** El NIT (sin importar el DV) y el nombre no se repiten en la empresa. Bloquea la empresa para que dos altas simultáneas esperen su turno. */
async function exigirUnico(c: Conexion, idEmpresa: number, v: ReturnType<typeof validarDatos>, excepto = 0) {
  await consultar(c, 'SELECT id_empresa FROM empresas WHERE id_empresa = ? FOR UPDATE', [idEmpresa]);
  if (v.nit) {
    const otro = await consultarUno<{ nombre: string }>(c,
      "SELECT nombre FROM proveedores WHERE id_empresa = ? AND SUBSTRING_INDEX(nit, '-', 1) = ? AND id_proveedor <> ?", [idEmpresa, baseNit(v.nit), excepto]);
    if (otro) throw errores.conflicto(`Ya hay un proveedor con el NIT ${v.nit}: ${otro.nombre}. Búsquelo en la lista.`);
  }
  const mismo = await consultarUno(c, 'SELECT id_proveedor FROM proveedores WHERE id_empresa = ? AND LOWER(nombre) = LOWER(?) AND id_proveedor <> ?',
    [idEmpresa, v.nombre, excepto]);
  if (mismo) throw errores.conflicto('Ya hay un proveedor con ese nombre. Búsquelo en la lista.');
}

export function rutasProveedores(r: RegistroRutas, d: Dependencias): void {
  const { pool, auditor, reloj } = d;

  r.agregar({
    metodo: 'get', ruta: '/proveedores', etiqueta: 'Proveedores', acceso: TODOS,
    resumen: 'Proveedores de la empresa, con sus órdenes abiertas y su última compra',
    descripcion: '«texto» busca por nombre, NIT o contacto. «activos=true» deja solo los activos (para los formularios).',
    consulta: z.object({ texto: z.string().max(500).optional(), activos: z.enum(['true', 'false']).optional() }),
    async manejador({ consulta, ctx }) {
      const e = ctx.usuario.idEmpresa;
      const donde: string[] = [];
      const params: (string | number)[] = [e];
      const texto = (consulta.texto ?? '').trim().toLowerCase().slice(0, 100);
      if (texto) {
        donde.push('(LOWER(nombre) LIKE ? OR nit LIKE ? OR LOWER(contacto) LIKE ?)');
        params.push(patronLike(texto), patronLike(texto.replace(/[.\s]/g, '')), patronLike(texto));
      }
      if (consulta.activos === 'true') donde.push('activo = TRUE');
      const [filas, abiertas, ultimas] = await Promise.all([
        consultar<FilaProveedor>(pool, SQL_PROVEEDORES + donde.map((x) => ' AND ' + x).join('') + ' ORDER BY activo DESC, nombre', params),
        consultar<{ id_proveedor: number; n: number }>(pool,
          "SELECT id_proveedor, COUNT(*) AS n FROM ordenes_compra WHERE id_empresa = ? AND estado IN ('BORRADOR','ENVIADA','PARCIAL') GROUP BY id_proveedor", [e]),
        consultar<{ id_proveedor: number; fecha: string }>(pool,
          'SELECT id_proveedor, MAX(fecha) AS fecha FROM recepciones WHERE id_empresa = ? GROUP BY id_proveedor', [e])
      ]);
      return {
        ok: true,
        proveedores: filas.map((f) => ({
          ...aProveedor(f),
          creado: fechaVista(f.creado_en),
          ordenesAbiertas: Number(abiertas.find((a) => a.id_proveedor === f.id_proveedor)?.n ?? 0),
          ultimaCompra: fechaVista(ultimas.find((u) => u.id_proveedor === f.id_proveedor)?.fecha)
        }))
      };
    }
  });

  r.agregar({
    metodo: 'post', ruta: '/proveedores', etiqueta: 'Proveedores', acceso: ['ADMIN'], estadoExito: 201,
    resumen: 'Crear un proveedor',
    descripcion: 'El NIT es opcional; si se escribe, se valida su dígito de verificación (o se calcula si falta) y no se puede repetir en la empresa.',
    cuerpo: datosProveedor,
    async manejador({ cuerpo, ctx }) {
      const v = validarDatos(cuerpo);
      const e = ctx.usuario.idEmpresa;
      const id = await enTransaccion(pool, async (c) => {
        await exigirUnico(c, e, v);
        const r2 = await ejecutar(c,
          'INSERT INTO proveedores (id_empresa, nit, nombre, contacto, telefono, correo, direccion, dias_entrega, activo, creado_en) VALUES (?, ?, ?, ?, ?, ?, ?, ?, TRUE, ?)',
          [e, v.nit, v.nombre, v.contacto || null, v.telefono || null, v.correo || null, v.direccion || null, v.diasEntrega, reloj.ahora()]);
        await auditor.registrar(ctx.actor, AUD.PROVEEDOR_CREADO, v.nombre, (v.nit ? 'NIT ' + v.nit : 'Sin NIT') + (v.contacto ? ' · ' + v.contacto : ''), c);
        return r2.insertId;
      });
      return { ok: true, id, mensaje: 'Listo: proveedor creado.' };
    }
  });

  r.agregar({
    metodo: 'put', ruta: '/proveedores/:id', etiqueta: 'Proveedores', acceso: ['ADMIN'],
    resumen: 'Editar los datos de un proveedor',
    parametros: parametroId,
    cuerpo: datosProveedor,
    async manejador({ parametros, cuerpo, ctx }) {
      const id = leerIdProveedor(parametros.id);
      const v = validarDatos(cuerpo);
      const e = ctx.usuario.idEmpresa;
      await enTransaccion(pool, async (c) => {
        const p = await proveedorPorId(c, e, id, 'exclusivo');
        if (!p) throw errores.noEncontrado('Ese proveedor no existe. Elija uno de la lista.');
        await exigirUnico(c, e, v, id);
        const cambios: string[] = [];
        const etiquetas = { nit: 'NIT', nombre: 'nombre', contacto: 'contacto', telefono: 'teléfono', correo: 'correo', direccion: 'dirección', diasEntrega: 'días de entrega' } as const;
        for (const k of Object.keys(etiquetas) as (keyof typeof etiquetas)[]) {
          const antes = String(p[k] ?? ''), despues = String(v[k] ?? '');
          if (antes !== despues) cambios.push(`${etiquetas[k]}: ${antes || '(vacío)'} → ${despues || '(vacío)'}`);
        }
        await ejecutar(c, 'UPDATE proveedores SET nit = ?, nombre = ?, contacto = ?, telefono = ?, correo = ?, direccion = ?, dias_entrega = ? WHERE id_proveedor = ?',
          [v.nit, v.nombre, v.contacto || null, v.telefono || null, v.correo || null, v.direccion || null, v.diasEntrega, id]);
        if (cambios.length) await auditor.registrar(ctx.actor, AUD.PROVEEDOR_EDITADO, v.nombre, cambios.join('; '), c);
      });
      return { ok: true, mensaje: 'Listo: se guardaron los cambios del proveedor.' };
    }
  });

  r.agregar({
    metodo: 'patch', ruta: '/proveedores/:id/estado', etiqueta: 'Proveedores', acceso: ['ADMIN'],
    resumen: 'Inactivar o reactivar un proveedor',
    descripcion: 'No se puede inactivar un proveedor con órdenes de compra en borrador, enviadas o parciales. Un proveedor inactivo no recibe órdenes nuevas.',
    parametros: parametroId,
    cuerpo: z.object({ activo: z.boolean() }),
    async manejador({ parametros, cuerpo, ctx }) {
      const id = leerIdProveedor(parametros.id);
      const e = ctx.usuario.idEmpresa;
      const antes = await enTransaccion(pool, async (c) => {
        // FOR UPDATE espera a que terminen las órdenes y recepciones en curso (que lo bloquean en modo compartido)
        const p = await proveedorPorId(c, e, id, 'exclusivo');
        if (!p) throw errores.noEncontrado('Ese proveedor no existe. Elija uno de la lista.');
        if (!cuerpo.activo && p.activo) {
          const abiertas = await consultarUno<{ n: number }>(c,
            "SELECT COUNT(*) AS n FROM ordenes_compra WHERE id_empresa = ? AND id_proveedor = ? AND estado IN ('BORRADOR','ENVIADA','PARCIAL')", [e, id]);
          if (Number(abiertas?.n) > 0) {
            throw errores.solicitud(`El proveedor aún tiene ${Number(abiertas?.n) === 1 ? '1 orden de compra' : abiertas?.n + ' órdenes de compra'} sin terminar. Primero hay que recibirlas, cerrarlas o anularlas.`);
          }
        }
        await ejecutar(c, 'UPDATE proveedores SET activo = ? WHERE id_proveedor = ?', [cuerpo.activo, id]);
        if (p.activo !== cuerpo.activo) {
          await auditor.registrar(ctx.actor, cuerpo.activo ? AUD.PROVEEDOR_REACTIVADO : AUD.PROVEEDOR_INACTIVADO, p.nombre, p.nit ? 'NIT ' + p.nit : 'Sin NIT', c);
        }
        return p;
      });
      return { ok: true, mensaje: cuerpo.activo ? 'Listo: el proveedor está activo otra vez.' : `Listo: ${antes.nombre} quedó desactivado. Sus compras se conservan.` };
    }
  });
}
