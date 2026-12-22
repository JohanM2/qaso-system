// Órdenes de compra. Flujo:
//   BORRADOR (se edita) -> ENVIADA -> PARCIAL -> RECIBIDA
//   BORRADOR o ENVIADA sin recepciones -> ANULADA (ADMIN, con motivo)
//   PARCIAL -> CERRADA (ADMIN, con motivo, cuando el proveedor no entregará el resto)
// Las recepciones (módulo recepciones.ts) son las que mueven la orden a PARCIAL o RECIBIDA.
//
// Solo ADMIN crea, edita, envía, anula y cierra órdenes. Todos los roles las consultan.
// Cada cambio bloquea la orden (FOR UPDATE), así dos personas no pueden, por ejemplo, anularla
// mientras otra registra una recepción. La base de datos repite las reglas de estado (migración 007).
import { z } from 'zod';
import { AUD } from '../auditoria.js';
import { consultar, consultarUno, ejecutar, enTransaccion, type Conexion, type Ejecutor } from '../bd.js';
import type { Dependencias } from '../dependencias.js';
import { errores } from '../errores.js';
import type { Contexto, RegistroRutas } from '../http.js';
import { esFechaValida, fechaVista } from '../tiempo.js';
import { condicionTexto } from '../busqueda/listas.js';
import { bodegaPorCodigo, idsAsignadas, normalizarCodigoBodega } from './bodegas_comun.js';
import {
  ESTADOS_ORDEN, MAX_LINEAS_COMPRA, MIN_MOTIVO, leerCosto, leerNumero, numeroAsignado, numeroOrden, numeroRecepcion, type EstadoOrden
} from './compras_comun.js';
import { CANTIDAD_MAXIMA, MAX_OBSERVACIONES, aNumero, productoPorCodigo, redondear } from './inventario_comun.js';
import { normalizarCodigo } from './productos.js';
import { leerIdProveedor, proveedorPorId } from './proveedores.js';

const TODOS = ['ADMIN', 'BODEGA', 'CONSULTA'] as const;
const numeroOTexto = z.union([z.number(), z.string().max(50)]);
const parametroNumero = z.object({ numero: z.string().max(30) });
const cuerpoMotivo = z.object({ motivo: z.string().max(5000).optional() });

const datosOrden = z.object({
  proveedor: numeroOTexto.optional(),
  bodega: z.string().max(100).optional(),
  fecha: z.string().max(50).optional(),
  fechaEsperada: z.string().max(50).optional(),
  observaciones: z.string().max(5000).optional(),
  lineas: z.array(z.object({
    codigo: z.string().max(1000).optional(),
    cantidad: numeroOTexto.optional(),
    costo: numeroOTexto.optional()
  })).max(MAX_LINEAS_COMPRA).optional()
});

export const leerNumeroOrden = (t: string | number) => leerNumero(String(t), 'OC', 'La orden de compra no existe.');

interface FilaOrden {
  id_orden: number; numero: number; fecha: string; fecha_esperada: string | null; estado: EstadoOrden; observaciones: string | null;
  creado_en: string; enviado_en: string | null; cerrado_en: string | null; motivo_cierre: string | null;
  anulado_en: string | null; motivo_anulacion: string | null;
  id_proveedor: number; proveedor: string; proveedor_nit: string | null; proveedor_activo: number;
  id_bodega: number; bodega_codigo: string; bodega_nombre: string; bodega_activa: number;
  creado_por: string; enviado_por: string | null; cerrado_por: string | null; anulado_por: string | null;
  lineas: number; valor: number; pedida: number; recibida: number; recepciones: number; origen: OrigenOrden;
}

const SQL_ORDENES =
  'SELECT o.id_orden, o.numero, o.fecha, o.fecha_esperada, o.estado, o.observaciones, o.creado_en, o.enviado_en, o.cerrado_en, o.motivo_cierre, ' +
  'o.anulado_en, o.motivo_anulacion, o.origen, o.id_proveedor, pr.nombre AS proveedor, pr.nit AS proveedor_nit, pr.activo AS proveedor_activo, ' +
  'o.id_bodega, b.codigo AS bodega_codigo, b.nombre AS bodega_nombre, b.activo AS bodega_activa, ' +
  'uc.usuario AS creado_por, ue.usuario AS enviado_por, ux.usuario AS cerrado_por, ua.usuario AS anulado_por, ' +
  '(SELECT COUNT(*) FROM ordenes_compra_detalle d WHERE d.id_empresa = o.id_empresa AND d.id_orden = o.id_orden) AS lineas, ' +
  '(SELECT COALESCE(SUM(d.cantidad * d.costo_unitario), 0) FROM ordenes_compra_detalle d WHERE d.id_empresa = o.id_empresa AND d.id_orden = o.id_orden) AS valor, ' +
  '(SELECT COALESCE(SUM(d.cantidad), 0) FROM ordenes_compra_detalle d WHERE d.id_empresa = o.id_empresa AND d.id_orden = o.id_orden) AS pedida, ' +
  '(SELECT COALESCE(SUM(rd.cantidad), 0) FROM recepciones r JOIN recepciones_detalle rd ON rd.id_empresa = r.id_empresa AND rd.id_recepcion = r.id_recepcion ' +
  ' WHERE r.id_empresa = o.id_empresa AND r.id_orden = o.id_orden) AS recibida, ' +
  '(SELECT COUNT(*) FROM recepciones r WHERE r.id_empresa = o.id_empresa AND r.id_orden = o.id_orden) AS recepciones ' +
  'FROM ordenes_compra o JOIN proveedores pr ON pr.id_proveedor = o.id_proveedor JOIN bodegas b ON b.id_bodega = o.id_bodega ' +
  'JOIN usuarios uc ON uc.id_usuario = o.id_usuario LEFT JOIN usuarios ue ON ue.id_usuario = o.id_usuario_envia ' +
  'LEFT JOIN usuarios ux ON ux.id_usuario = o.id_usuario_cierra LEFT JOIN usuarios ua ON ua.id_usuario = o.id_usuario_anula ' +
  'WHERE o.id_empresa = ?';

/** Lo que el usuario de la sesión puede hacer con la orden (la interfaz lo usa para mostrar los botones). */
function permisos(f: FilaOrden, ctx: Contexto, asignadas: number[]) {
  const admin = ctx.usuario.rol === 'ADMIN';
  const abierta = f.estado === 'ENVIADA' || f.estado === 'PARCIAL';
  return {
    puedeEditar: admin && f.estado === 'BORRADOR',
    puedeEnviar: admin && f.estado === 'BORRADOR',
    puedeAnular: admin && (f.estado === 'BORRADOR' || f.estado === 'ENVIADA'),
    puedeCerrar: admin && f.estado === 'PARCIAL',
    puedeRecibir: abierta && f.bodega_activa === 1 && (admin || (ctx.usuario.rol === 'BODEGA' && asignadas.includes(f.id_bodega)))
  };
}

function aOrden(f: FilaOrden, ctx: Contexto, asignadas: number[]) {
  const pedida = Number(f.pedida), recibida = Number(f.recibida);
  return {
    numero: numeroOrden(f.numero), fecha: fechaVista(f.fecha), fechaIso: f.fecha,
    fechaEsperada: fechaVista(f.fecha_esperada), fechaEsperadaIso: f.fecha_esperada ?? '',
    estado: f.estado,
    // MANUAL o PEDIDO_SUGERIDO
    origen: f.origen,
    proveedor: { id: f.id_proveedor, nombre: f.proveedor, nit: f.proveedor_nit ?? '', activo: f.proveedor_activo === 1 },
    bodega: { codigo: f.bodega_codigo, nombre: f.bodega_nombre },
    productos: Number(f.lineas), valor: redondear(Number(f.valor)),
    unidadesPedidas: redondear(pedida), unidadesRecibidas: redondear(recibida),
    // Avance en unidades (0 a 100), solo informativo
    avance: pedida > 0 ? Math.min(100, Math.round((recibida / pedida) * 100)) : 0,
    recepciones: Number(f.recepciones),
    observaciones: f.observaciones ?? '',
    creadoPor: f.creado_por, creado: fechaVista(f.creado_en, true),
    enviadoPor: f.enviado_por ?? '', enviado: fechaVista(f.enviado_en, true),
    cerradoPor: f.cerrado_por ?? '', cerrado: fechaVista(f.cerrado_en, true), motivoCierre: f.motivo_cierre ?? '',
    anuladoPor: f.anulado_por ?? '', anulado: fechaVista(f.anulado_en, true), motivoAnulacion: f.motivo_anulacion ?? '',
    ...permisos(f, ctx, asignadas)
  };
}

export interface LineaOrden {
  id_detalle: number; id_producto: number; codigo: string; nombre: string; unidad: string; activo: number;
  cantidad: number; costo_unitario: number; recibida: number;
}

/** Líneas de la orden con lo ya recibido de cada una, en orden de código. */
export function lineasOrden(ej: Ejecutor, idEmpresa: number, idOrden: number): Promise<LineaOrden[]> {
  return consultar<LineaOrden>(ej,
    'SELECT d.id_detalle, p.id_producto, p.codigo, p.nombre, un.nombre AS unidad, p.activo, d.cantidad, d.costo_unitario, ' +
    '(SELECT COALESCE(SUM(rd.cantidad), 0) FROM recepciones_detalle rd WHERE rd.id_empresa = d.id_empresa AND rd.id_detalle_orden = d.id_detalle) AS recibida ' +
    'FROM ordenes_compra_detalle d JOIN productos p ON p.id_producto = d.id_producto JOIN unidades un ON un.id_unidad = p.id_unidad ' +
    'WHERE d.id_empresa = ? AND d.id_orden = ? ORDER BY p.codigo', [idEmpresa, idOrden]);
}

/** Mensaje cuando la orden no está en el estado que la acción necesita. */
function estadoNoPermite(numero: string, estado: EstadoOrden, accion: string): never {
  const como: Record<EstadoOrden, string> = {
    BORRADOR: 'todavía está en borrador', ENVIADA: 'ya fue enviada al proveedor', PARCIAL: 'ya tiene mercancía recibida',
    RECIBIDA: 'ya fue recibida completa', CERRADA: 'está cerrada', ANULADA: 'está anulada'
  };
  throw errores.conflicto(`No se puede ${accion} la orden ${numero}: ${como[estado]}.`);
}

/** Lee y bloquea una orden de la empresa por su número visible. */
export async function bloquearOrden(c: Conexion, idEmpresa: number, numero: number): Promise<{ id: number; estado: EstadoOrden }> {
  const f = await consultarUno<{ id_orden: number; estado: EstadoOrden }>(c,
    'SELECT id_orden, estado FROM ordenes_compra WHERE id_empresa = ? AND numero = ? FOR UPDATE', [idEmpresa, numero]);
  if (!f) throw errores.noEncontrado('Esa orden de compra no existe. Búsquela en la lista de órdenes.');
  return { id: f.id_orden, estado: f.estado };
}

const resumenLineas = (lineas: { codigo: string; cantidad: number }[]) =>
  lineas.map((l) => l.codigo + ' × ' + redondear(Number(l.cantidad))).join(', ');

export type DatosOrden = z.infer<typeof datosOrden>;
export type OrdenValidada = ReturnType<typeof validarOrden>;
export type OrdenResuelta = Awaited<ReturnType<typeof resolverOrden>>;

/** Valida los datos de una orden (al crearla o editarla) antes de abrir la transacción. «hoy» es la fecha del negocio. */
export function validarOrden(c: DatosOrden, hoy: string) {
  const idProveedor = c.proveedor === undefined || c.proveedor === '' ? 0 : leerIdProveedor(c.proveedor);
  if (!idProveedor) throw errores.solicitud('Elija el proveedor.');
  const bodega = normalizarCodigoBodega(c.bodega);
  if (!bodega) throw errores.solicitud('Elija la bodega donde va a llegar la mercancía.');
  const fecha = c.fecha || hoy;
  if (!esFechaValida(fecha)) throw errores.solicitud('La fecha de la orden no existe. Elíjala en el calendario.');
  if (fecha > hoy) throw errores.solicitud('La fecha de la orden no puede ser de un día que no ha llegado. Use la de hoy o una anterior.');
  const fechaEsperada = (c.fechaEsperada ?? '').trim() || null;
  if (fechaEsperada !== null) {
    if (!esFechaValida(fechaEsperada)) throw errores.solicitud('La fecha de entrega no existe. Elíjala en el calendario.');
    if (fechaEsperada < fecha) throw errores.solicitud('La fecha de entrega no puede ser antes de la fecha de la orden.');
  }
  const observaciones = (c.observaciones ?? '').trim();
  if (observaciones.length > MAX_OBSERVACIONES) throw errores.solicitud(`Las observaciones son muy largas: use máximo ${MAX_OBSERVACIONES} caracteres.`);
  const lineas = (c.lineas ?? []).map((l) => ({ codigo: normalizarCodigo(l.codigo), cantidad: redondear(aNumero(l.cantidad)), costoTexto: l.costo }));
  if (lineas.length === 0) throw errores.solicitud('Agregue al menos un producto a la orden.');
  const vistos = new Set<string>();
  const validas = lineas.map((l) => {
    if (!l.codigo) throw errores.solicitud('A un producto le falta el código. Escríbalo o quite esa línea.');
    if (vistos.has(l.codigo)) throw errores.solicitud(`El producto ${l.codigo} está dos veces en la orden. Déjelo una sola vez con la cantidad total.`);
    vistos.add(l.codigo);
    if (!Number.isFinite(l.cantidad) || !(l.cantidad > 0)) throw errores.solicitud(`Escriba una cantidad mayor que 0 para ${l.codigo}.`);
    if (l.cantidad > CANTIDAD_MAXIMA) throw errores.solicitud(`La cantidad de ${l.codigo} es demasiado grande. Revise que esté bien escrita.`);
    return { codigo: l.codigo, cantidad: l.cantidad, costo: leerCosto(l.costoTexto, l.codigo) };
  }).sort((a, b) => (a.codigo < b.codigo ? -1 : 1));
  return { idProveedor, bodega, fecha, fechaEsperada, observaciones, lineas: validas };
}

/** Comprueba proveedor, bodega y productos dentro de la transacción y devuelve los ids. */
export async function resolverOrden(c: Conexion, e: number, v: OrdenValidada) {
  const proveedor = await proveedorPorId(c, e, v.idProveedor, 'compartido');
  if (!proveedor) throw errores.noEncontrado('Ese proveedor no existe. Elija uno de la lista.');
  if (!proveedor.activo) throw errores.solicitud(`El proveedor ${proveedor.nombre} está inactivo. Elija otro, o actívelo de nuevo en Proveedores.`);
  const bodega = await bodegaPorCodigo(c, e, v.bodega, 'compartido');
  if (!bodega) throw errores.noEncontrado('Esa bodega no existe. Elija una de la lista.');
  if (!bodega.activo) throw errores.solicitud(`La bodega ${bodega.codigo} está inactiva. Elija otra, o actívela de nuevo en Bodegas.`);
  const lineas = [];
  for (const l of v.lineas) {
    const p = await productoPorCodigo(c, e, l.codigo);
    if (!p) throw errores.noEncontrado(`No hay ningún producto con el código ${l.codigo}. Revise el código o créelo primero.`);
    if (!p.activo) throw errores.solicitud(`El producto ${l.codigo} está inactivo, así que no se puede usar. Actívelo de nuevo primero.`);
    lineas.push({ ...l, idProducto: p.id });
  }
  return { proveedor, bodega, lineas };
}

async function insertarLineas(c: Conexion, e: number, idOrden: number, lineas: { idProducto: number; cantidad: number; costo: number }[]) {
  for (const l of lineas) {
    await ejecutar(c, 'INSERT INTO ordenes_compra_detalle (id_empresa, id_orden, id_producto, cantidad, costo_unitario) VALUES (?, ?, ?, ?, ?)',
      [e, idOrden, l.idProducto, l.cantidad, l.costo]);
  }
}

const valorDe = (lineas: { cantidad: number; costo: number }[]) => redondear(lineas.reduce((s, l) => s + l.cantidad * l.costo, 0));
const detalleAuditoria = (r2: OrdenResuelta, valor: number) =>
  r2.proveedor.nombre + ' · ' + r2.bodega.codigo + ' · ' + resumenLineas(r2.lineas) + ' · Valor ' + valor;

export type OrigenOrden = 'MANUAL' | 'PEDIDO_SUGERIDO';

/**
 * Crea una orden en BORRADOR dentro de la transacción «c» y la anota en la auditoría. Devuelve su número visible.
 * La usan la ruta de órdenes de compra y el pedido sugerido, que la marca con su origen.
 */
export async function insertarOrden(c: Conexion, d: Pick<Dependencias, 'auditor' | 'reloj'>, ctx: Contexto, v: OrdenValidada, origen: OrigenOrden = 'MANUAL'): Promise<string> {
  const e = ctx.usuario.idEmpresa;
  const r2 = await resolverOrden(c, e, v);
  // El número lo asigna la base de datos (tabla consecutivos, migración 008): dos órdenes
  // simultáneas toman números distintos, sin huecos, y sin bloquear la fila de la empresa
  // (antes se bloqueaba, y los movimientos de la empresa esperaban a que terminara la orden)
  const o = await ejecutar(c,
    'INSERT INTO ordenes_compra (id_empresa, numero, id_proveedor, id_bodega, fecha, fecha_esperada, estado, observaciones, id_usuario, creado_en, origen) ' +
    "VALUES (?, 0, ?, ?, ?, ?, 'BORRADOR', ?, ?, ?, ?)",
    [e, r2.proveedor.id, r2.bodega.id, v.fecha, v.fechaEsperada, v.observaciones || null, ctx.usuario.id, d.reloj.ahora(), origen]);
  const n = await numeroAsignado(c, 'ordenes_compra', 'id_orden', o.insertId);
  await insertarLineas(c, e, o.insertId, r2.lineas);
  await d.auditor.registrar(ctx.actor, AUD.ORDEN_CREADA, numeroOrden(n),
    (origen === 'PEDIDO_SUGERIDO' ? 'Desde el pedido sugerido · ' : '') + detalleAuditoria(r2, valorDe(r2.lineas)), c);
  return numeroOrden(n);
}

export function rutasCompras(r: RegistroRutas, d: Dependencias): void {
  const { pool, auditor, reloj } = d;

  r.agregar({
    metodo: 'post', ruta: '/ordenes-compra', etiqueta: 'Compras', acceso: ['ADMIN'], estadoExito: 201,
    resumen: 'Crear una orden de compra en BORRADOR',
    descripcion: `Hasta ${MAX_LINEAS_COMPRA} productos distintos, cada uno con su cantidad y su costo unitario. La fecha (por defecto hoy) no puede ser futura. ` +
      'El número (OC-000001, OC-000002...) es consecutivo en la empresa.',
    cuerpo: datosOrden,
    async manejador({ cuerpo, ctx }) {
      const v = validarOrden(cuerpo, reloj.hoy());
      const numero = await enTransaccion(pool, (c) => insertarOrden(c, d, ctx, v));
      return { ok: true, numero, mensaje: `Listo: la orden ${numero} quedó como borrador. Revísela y luego toque «Enviar al proveedor».` };
    }
  });

  r.agregar({
    metodo: 'put', ruta: '/ordenes-compra/:numero', etiqueta: 'Compras', acceso: ['ADMIN'],
    resumen: 'Editar una orden de compra en BORRADOR (reemplaza sus datos y sus productos)',
    parametros: parametroNumero,
    cuerpo: datosOrden,
    async manejador({ parametros, cuerpo, ctx }) {
      const n = leerNumeroOrden(parametros.numero);
      const v = validarOrden(cuerpo, reloj.hoy());
      const e = ctx.usuario.idEmpresa;
      const numero = numeroOrden(n);
      await enTransaccion(pool, async (c) => {
        const o = await bloquearOrden(c, e, n);
        if (o.estado !== 'BORRADOR') estadoNoPermite(numero, o.estado, 'editar');
        const r2 = await resolverOrden(c, e, v);
        await ejecutar(c, 'UPDATE ordenes_compra SET id_proveedor = ?, id_bodega = ?, fecha = ?, fecha_esperada = ?, observaciones = ? WHERE id_orden = ?',
          [r2.proveedor.id, r2.bodega.id, v.fecha, v.fechaEsperada, v.observaciones || null, o.id]);
        await ejecutar(c, 'DELETE FROM ordenes_compra_detalle WHERE id_empresa = ? AND id_orden = ?', [e, o.id]);
        await insertarLineas(c, e, o.id, r2.lineas);
        await auditor.registrar(ctx.actor, AUD.ORDEN_EDITADA, numero, detalleAuditoria(r2, valorDe(r2.lineas)), c);
      });
      return { ok: true, numero, mensaje: `Listo: se guardaron los cambios de la orden ${numero}.` };
    }
  });

  r.agregar({
    metodo: 'post', ruta: '/ordenes-compra/:numero/envio', etiqueta: 'Compras', acceso: ['ADMIN'],
    resumen: 'Enviar una orden en BORRADOR: queda ENVIADA y ya no se puede editar',
    descripcion: 'Marca la orden como enviada al proveedor (la aplicación no la envía: se imprime o se guarda como PDF desde su detalle). Desde ese momento la bodega puede recibir su mercancía.',
    parametros: parametroNumero,
    async manejador({ parametros, ctx }) {
      const n = leerNumeroOrden(parametros.numero);
      const e = ctx.usuario.idEmpresa;
      const numero = numeroOrden(n);
      await enTransaccion(pool, async (c) => {
        const o = await bloquearOrden(c, e, n);
        if (o.estado !== 'BORRADOR') estadoNoPermite(numero, o.estado, 'enviar');
        const f = (await consultarUno<{ id_proveedor: number; bodega: string }>(c,
          'SELECT o.id_proveedor, b.codigo AS bodega FROM ordenes_compra o JOIN bodegas b ON b.id_bodega = o.id_bodega WHERE o.id_orden = ?', [o.id]))!;
        const lineas = await lineasOrden(c, e, o.id);
        // Lo que se validó al crearla puede haber cambiado: se revisa otra vez
        const r2 = await resolverOrden(c, e, {
          idProveedor: f.id_proveedor, bodega: f.bodega, fecha: '', fechaEsperada: null, observaciones: '',
          lineas: lineas.map((l) => ({ codigo: l.codigo, cantidad: Number(l.cantidad), costo: Number(l.costo_unitario) }))
        });
        await ejecutar(c, "UPDATE ordenes_compra SET estado = 'ENVIADA', id_usuario_envia = ?, enviado_en = ? WHERE id_orden = ?", [ctx.usuario.id, reloj.ahora(), o.id]);
        await auditor.registrar(ctx.actor, AUD.ORDEN_ENVIADA, numero, detalleAuditoria(r2, valorDe(r2.lineas)), c);
      });
      return { ok: true, numero, mensaje: `Orden ${numero} enviada. Ya se puede recibir su mercancía.` };
    }
  });

  function leerMotivo(texto: string | undefined, que: string): string {
    const motivo = (texto ?? '').trim();
    if (motivo.length < MIN_MOTIVO) throw errores.solicitud(`Explique el motivo ${que} (al menos ${MIN_MOTIVO} letras).`);
    if (motivo.length > MAX_OBSERVACIONES) throw errores.solicitud(`El motivo es muy largo: use máximo ${MAX_OBSERVACIONES} caracteres.`);
    return motivo;
  }

  r.agregar({
    metodo: 'post', ruta: '/ordenes-compra/:numero/anulacion', etiqueta: 'Compras', acceso: ['ADMIN'],
    resumen: 'Anular una orden en BORRADOR o ENVIADA (sin mercancía recibida)',
    descripcion: 'Si ya llegó parte de la mercancía, la orden no se anula: se cierra.',
    parametros: parametroNumero,
    cuerpo: cuerpoMotivo,
    async manejador({ parametros, cuerpo, ctx }) {
      const n = leerNumeroOrden(parametros.numero);
      const motivo = leerMotivo(cuerpo.motivo, 'de la anulación');
      const e = ctx.usuario.idEmpresa;
      const numero = numeroOrden(n);
      await enTransaccion(pool, async (c) => {
        const o = await bloquearOrden(c, e, n);
        if (o.estado === 'PARCIAL') throw errores.conflicto(`No se puede anular la orden ${numero} porque ya llegó parte de la mercancía. Si el resto no va a llegar, ciérrela.`);
        if (o.estado !== 'BORRADOR' && o.estado !== 'ENVIADA') estadoNoPermite(numero, o.estado, 'anular');
        await ejecutar(c, "UPDATE ordenes_compra SET estado = 'ANULADA', id_usuario_anula = ?, anulado_en = ?, motivo_anulacion = ? WHERE id_orden = ?",
          [ctx.usuario.id, reloj.ahora(), motivo, o.id]);
        await auditor.registrar(ctx.actor, AUD.ORDEN_ANULADA, numero, 'Estaba ' + o.estado + ' · Motivo: ' + motivo, c);
      });
      return { ok: true, numero, mensaje: `Listo: la orden ${numero} quedó anulada.` };
    }
  });

  r.agregar({
    metodo: 'post', ruta: '/ordenes-compra/:numero/cierre', etiqueta: 'Compras', acceso: ['ADMIN'],
    resumen: 'Cerrar una orden PARCIAL: el proveedor no entregará lo que falta',
    descripcion: 'Lo que faltaba deja de contarse como «por recibir». La mercancía ya recibida se conserva.',
    parametros: parametroNumero,
    cuerpo: cuerpoMotivo,
    async manejador({ parametros, cuerpo, ctx }) {
      const n = leerNumeroOrden(parametros.numero);
      const motivo = leerMotivo(cuerpo.motivo, 'del cierre');
      const e = ctx.usuario.idEmpresa;
      const numero = numeroOrden(n);
      await enTransaccion(pool, async (c) => {
        const o = await bloquearOrden(c, e, n);
        if (o.estado !== 'PARCIAL') estadoNoPermite(numero, o.estado, 'cerrar');
        const faltante = (await lineasOrden(c, e, o.id))
          .map((l) => ({ codigo: l.codigo, cantidad: redondear(Number(l.cantidad) - Number(l.recibida)) }))
          .filter((l) => l.cantidad > 0);
        await ejecutar(c, "UPDATE ordenes_compra SET estado = 'CERRADA', id_usuario_cierra = ?, cerrado_en = ?, motivo_cierre = ? WHERE id_orden = ?",
          [ctx.usuario.id, reloj.ahora(), motivo, o.id]);
        await auditor.registrar(ctx.actor, AUD.ORDEN_CERRADA, numero, 'Motivo: ' + motivo + ' · Sin recibir: ' + resumenLineas(faltante), c);
      });
      return { ok: true, numero, mensaje: `Orden ${numero} cerrada. Lo que faltaba ya no se espera.` };
    }
  });

  r.agregar({
    metodo: 'get', ruta: '/ordenes-compra', etiqueta: 'Compras', acceso: TODOS,
    resumen: 'Listar órdenes de compra (más recientes primero, máximo 500)',
    descripcion: '«estado» puede ser uno de los estados o ABIERTAS (ENVIADA y PARCIAL). Las fechas filtran por la fecha de la orden. ' +
      '«texto» (búsqueda fácil): cada palabra en el proveedor, las observaciones o uno de sus productos (nombre o código), sin importar ' +
      'tildes ni el orden; «OC-000012» u «oc 12» buscan ese número y «12», ese número o el texto.',
    consulta: z.object({
      texto: z.string().max(500).optional(),
      estado: z.string().max(30).optional(),
      proveedor: z.string().max(30).optional(),
      bodega: z.string().max(100).optional(),
      producto: z.string().max(200).optional(),
      desde: z.string().max(20).optional(),
      hasta: z.string().max(20).optional()
    }),
    async manejador({ consulta, ctx }) {
      const e = ctx.usuario.idEmpresa;
      const donde: string[] = [];
      const params: (string | number)[] = [e];
      const estado = (consulta.estado ?? '').trim().toUpperCase();
      if (estado === 'ABIERTAS') donde.push("o.estado IN ('ENVIADA','PARCIAL')");
      else if (estado) {
        if (!(ESTADOS_ORDEN as readonly string[]).includes(estado)) throw errores.solicitud('Ese estado de orden no existe. Elija uno de la lista.');
        donde.push('o.estado = ?');
        params.push(estado);
      }
      if (consulta.proveedor) {
        donde.push('o.id_proveedor = ?');
        params.push(leerIdProveedor(consulta.proveedor));
      }
      const bodega = normalizarCodigoBodega(consulta.bodega);
      if (bodega && bodega !== 'TODAS') {
        const b = await bodegaPorCodigo(pool, e, bodega);
        if (!b) throw errores.noEncontrado('Esa bodega no existe. Elija una de la lista.');
        donde.push('o.id_bodega = ?');
        params.push(b.id);
      }
      const producto = normalizarCodigo(consulta.producto);
      if (producto) {
        donde.push('EXISTS (SELECT 1 FROM ordenes_compra_detalle d JOIN productos p ON p.id_producto = d.id_producto ' +
          'WHERE d.id_empresa = o.id_empresa AND d.id_orden = o.id_orden AND p.codigo = ?)');
        params.push(producto);
      }
      for (const [campo, op] of [['desde', '>='], ['hasta', '<=']] as const) {
        const v = consulta[campo];
        if (v === undefined || v === '') continue;
        if (!esFechaValida(v)) throw errores.solicitud('Una de las fechas no existe. Elíjalas en el calendario.');
        donde.push(`o.fecha ${op} ?`);
        params.push(v);
      }
      if (consulta.desde && consulta.hasta && consulta.desde > consulta.hasta) throw errores.solicitud('La fecha «desde» debe ser antes de la fecha «hasta».');
      const texto = condicionTexto(consulta.texto, {
        columnas: ['pr.nombre', 'o.observaciones'],
        subconsulta: 'EXISTS (SELECT 1 FROM ordenes_compra_detalle bd2 JOIN productos bp ON bp.id_producto = bd2.id_producto ' +
          'WHERE bd2.id_empresa = o.id_empresa AND bd2.id_orden = o.id_orden AND (bp.nombre LIKE ? OR bp.codigo LIKE ?))',
        numero: { tipo: 'ORDEN', columna: 'o.numero' }
      });
      if (texto) { donde.push(texto.sql); params.push(...texto.params); }
      const filas = await consultar<FilaOrden>(pool, SQL_ORDENES + donde.map((x) => ' AND ' + x).join('') + ' ORDER BY o.numero DESC LIMIT 500', params);
      const asignadas = ctx.usuario.rol === 'BODEGA' ? await idsAsignadas(pool, ctx.usuario.id) : [];
      return { ok: true, ordenes: filas.map((f) => aOrden(f, ctx, asignadas)) };
    }
  });

  r.agregar({
    metodo: 'get', ruta: '/ordenes-compra/:numero', etiqueta: 'Compras', acceso: TODOS,
    resumen: 'Detalle de una orden: productos con lo pedido, lo recibido y lo pendiente, y sus recepciones',
    parametros: parametroNumero,
    async manejador({ parametros, ctx }) {
      const n = leerNumeroOrden(parametros.numero);
      const e = ctx.usuario.idEmpresa;
      const f = await consultarUno<FilaOrden>(pool, SQL_ORDENES + ' AND o.numero = ?', [e, n]);
      if (!f) throw errores.noEncontrado('Esa orden de compra no existe. Búsquela en la lista de órdenes.');
      const [lineas, recepciones, asignadas] = await Promise.all([
        lineasOrden(pool, e, f.id_orden),
        consultar<{ numero: number; fecha: string; documento_proveedor: string | null; usuario: string; unidades: number; valor: number }>(pool,
          'SELECT r.numero, r.fecha, r.documento_proveedor, u.usuario, SUM(rd.cantidad) AS unidades, SUM(rd.cantidad * rd.costo_unitario) AS valor ' +
          'FROM recepciones r JOIN usuarios u ON u.id_usuario = r.id_usuario ' +
          'JOIN recepciones_detalle rd ON rd.id_empresa = r.id_empresa AND rd.id_recepcion = r.id_recepcion ' +
          'WHERE r.id_empresa = ? AND r.id_orden = ? GROUP BY r.id_recepcion, r.numero, r.fecha, r.documento_proveedor, u.usuario ORDER BY r.numero', [e, f.id_orden]),
        ctx.usuario.rol === 'BODEGA' ? idsAsignadas(pool, ctx.usuario.id) : Promise.resolve([])
      ]);
      return {
        ok: true,
        orden: {
          ...aOrden(f, ctx, asignadas),
          lineas: lineas.map((l) => {
            const cantidad = Number(l.cantidad), recibida = redondear(Number(l.recibida)), costo = Number(l.costo_unitario);
            // Si la orden se cerró o se anuló, ya no se espera nada
            const pendiente = f.estado === 'ENVIADA' || f.estado === 'PARCIAL' || f.estado === 'BORRADOR' ? redondear(Math.max(0, cantidad - recibida)) : 0;
            return {
              codigo: l.codigo, nombre: l.nombre, unidad: l.unidad, activo: l.activo === 1,
              cantidad, costo, subtotal: redondear(cantidad * costo), recibida, pendiente
            };
          }),
          historialRecepciones: recepciones.map((x) => ({
            numero: numeroRecepcion(x.numero), fecha: fechaVista(x.fecha), documento: x.documento_proveedor ?? '',
            registradoPor: x.usuario, unidades: redondear(Number(x.unidades)), valor: redondear(Number(x.valor))
          }))
        }
      };
    }
  });
}
