// Recepción de mercancía. Dos casos:
//   - contra una orden ENVIADA o PARCIAL: se recibe todo o parte de lo pendiente, nunca más;
//     la orden pasa a PARCIAL o, si ya llegó todo, a RECIBIDA;
//   - compra directa (sin orden): se indica proveedor, bodega, cantidades y costos.
// Cada producto recibido genera un movimiento INGRESO con su costo, enlazado a la recepción.
// Las recepciones no se modifican ni se anulan: un error se corrige con un ajuste.
//
// Concurrencia: se bloquea la orden (FOR UPDATE), la bodega (FOR SHARE) y los productos en orden de
// código (FOR UPDATE). Así dos personas que reciben la misma orden a la vez no pueden pasarse de lo pedido.
import { z } from 'zod';
import { AUD } from '../auditoria.js';
import { consultar, consultarUno, ejecutar, enTransaccion, type Conexion, type Ejecutor } from '../bd.js';
import type { Dependencias } from '../dependencias.js';
import { errores } from '../errores.js';
import type { RegistroRutas } from '../http.js';
import { esFechaValida, fechaVista } from '../tiempo.js';
import { condicionTexto } from '../busqueda/listas.js';
import { bodegaParaRegistrar, bodegaPorCodigo, exigirPermisoBodega, normalizarCodigoBodega, type Bodega } from './bodegas_comun.js';
import { MAX_DOCUMENTO, MAX_LINEAS_COMPRA, leerCosto, leerNumero, numeroAsignado, numeroOrden, numeroRecepcion } from './compras_comun.js';
import { bloquearOrden, leerNumeroOrden, lineasOrden } from './compras.js';
import { CANTIDAD_MAXIMA, MAX_OBSERVACIONES, aNumero, productoPorCodigo, redondear, stockProducto } from './inventario_comun.js';
import { normalizarCodigo } from './productos.js';
import { leerIdProveedor, proveedorPorId, type Proveedor } from './proveedores.js';

const TODOS = ['ADMIN', 'BODEGA', 'CONSULTA'] as const;
const numeroOTexto = z.union([z.number(), z.string().max(50)]);

interface FilaRecepcion {
  id_recepcion: number; numero: number; fecha: string; documento_proveedor: string | null; observaciones: string | null; registrado_en: string;
  orden: number | null; proveedor: string; id_proveedor: number; bodega_codigo: string; bodega_nombre: string; usuario: string;
  productos: number; unidades: number; valor: number;
}
const SQL_RECEPCIONES =
  'SELECT r.id_recepcion, r.numero, r.fecha, r.documento_proveedor, r.observaciones, r.registrado_en, o.numero AS orden, ' +
  'pr.nombre AS proveedor, r.id_proveedor, b.codigo AS bodega_codigo, b.nombre AS bodega_nombre, u.usuario, ' +
  'COUNT(rd.id_detalle_recepcion) AS productos, COALESCE(SUM(rd.cantidad), 0) AS unidades, COALESCE(SUM(rd.cantidad * rd.costo_unitario), 0) AS valor ' +
  'FROM recepciones r JOIN proveedores pr ON pr.id_proveedor = r.id_proveedor JOIN bodegas b ON b.id_bodega = r.id_bodega ' +
  'JOIN usuarios u ON u.id_usuario = r.id_usuario LEFT JOIN ordenes_compra o ON o.id_orden = r.id_orden ' +
  'LEFT JOIN recepciones_detalle rd ON rd.id_empresa = r.id_empresa AND rd.id_recepcion = r.id_recepcion ' +
  'WHERE r.id_empresa = ?';
const AGRUPAR = ' GROUP BY r.id_recepcion, o.numero, pr.nombre, b.codigo, b.nombre, u.usuario';

const aRecepcion = (f: FilaRecepcion) => ({
  // «id» es el número de la recepción en la empresa (el id interno de la tabla no se muestra)
  id: f.numero, numero: numeroRecepcion(f.numero), fecha: fechaVista(f.fecha), fechaIso: f.fecha,
  orden: f.orden ? numeroOrden(f.orden) : '', directa: !f.orden,
  proveedor: { id: f.id_proveedor, nombre: f.proveedor }, bodega: { codigo: f.bodega_codigo, nombre: f.bodega_nombre },
  documento: f.documento_proveedor ?? '', observaciones: f.observaciones ?? '',
  productos: Number(f.productos), unidades: redondear(Number(f.unidades)), valor: redondear(Number(f.valor)),
  registradoPor: f.usuario, registrado: fechaVista(f.registrado_en, true)
});

const leerNumeroRecepcion = (t: string) => leerNumero(t, 'R', 'La recepción no existe.');

interface LineaPedida { codigo: string; cantidad: number; costoTexto: unknown }
interface LineaLista { codigo: string; cantidad: number; costo: number; idProducto: number; idDetalle: number | null }

const resumenLineas = (lineas: { codigo: string; cantidad: number }[]) => lineas.map((l) => l.codigo + ' × ' + l.cantidad).join(', ');

export function rutasRecepciones(r: RegistroRutas, d: Dependencias): void {
  const { pool, auditor, reloj } = d;

  /** Inserta la recepción, sus líneas y los ingresos; devuelve su número en la empresa. */
  async function registrar(c: Conexion, datos: {
    e: number; idUsuario: number; idOrden: number | null; numeroOrden: string; proveedor: Proveedor; bodega: Bodega;
    fecha: string; documento: string; observaciones: string; lineas: LineaLista[];
  }): Promise<number> {
    const { e } = datos;
    // El número consecutivo de la empresa lo asigna la base de datos (migración 008)
    const rec = await ejecutar(c,
      'INSERT INTO recepciones (id_empresa, numero, id_orden, id_proveedor, id_bodega, fecha, documento_proveedor, observaciones, id_usuario, registrado_en) ' +
      'VALUES (?, 0, ?, ?, ?, ?, ?, ?, ?, ?)',
      [e, datos.idOrden, datos.proveedor.id, datos.bodega.id, datos.fecha, datos.documento || null, datos.observaciones || null, datos.idUsuario, reloj.ahora()]);
    const id = rec.insertId;
    const n = await numeroAsignado(c, 'recepciones', 'id_recepcion', id);
    const texto = ['Recepción ' + numeroRecepcion(n), datos.numeroOrden || 'Compra directa', datos.proveedor.nombre,
      datos.documento ? 'Doc. ' + datos.documento : ''].filter(Boolean).join(' · ').slice(0, MAX_OBSERVACIONES);
    for (const l of datos.lineas) {
      await ejecutar(c,
        'INSERT INTO recepciones_detalle (id_empresa, id_recepcion, id_producto, id_detalle_orden, cantidad, costo_unitario) VALUES (?, ?, ?, ?, ?, ?)',
        [e, id, l.idProducto, l.idDetalle, l.cantidad, l.costo]);
      const resultante = redondear(Math.max(0, await stockProducto(c, e, datos.bodega.id, l.idProducto)) + l.cantidad);
      await ejecutar(c,
        'INSERT INTO movimientos (id_empresa, id_bodega, id_producto, fecha, tipo, cantidad, costo_unitario, observaciones, stock_resultante, id_recepcion, id_usuario, registrado_en) ' +
        "VALUES (?, ?, ?, ?, 'INGRESO', ?, ?, ?, ?, ?, ?, ?)",
        [e, datos.bodega.id, l.idProducto, datos.fecha, l.cantidad, l.costo, texto, resultante, id, datos.idUsuario, reloj.ahora()]);
    }
    return n;
  }

  /** Bloquea los productos en orden de código y comprueba que estén activos. */
  async function bloquearProductos(c: Conexion, e: number, lineas: LineaPedida[]) {
    const ids = new Map<string, number>();
    for (const l of lineas) {
      const p = await productoPorCodigo(c, e, l.codigo, true);
      if (!p) throw errores.noEncontrado(`No hay ningún producto con el código ${l.codigo}. Revise el código o créelo primero.`);
      if (!p.activo) throw errores.solicitud(`El producto ${l.codigo} está inactivo, así que no se puede usar. Actívelo de nuevo primero.`);
      ids.set(l.codigo, p.id);
    }
    return ids;
  }

  r.agregar({
    metodo: 'post', ruta: '/recepciones', etiqueta: 'Compras', acceso: ['ADMIN', 'BODEGA'], estadoExito: 201,
    resumen: 'Registrar la llegada de mercancía: contra una orden de compra o como compra directa',
    descripcion: 'Con «orden»: solo productos de la orden y como máximo lo pendiente; el costo, si no se indica, es el de la orden; la bodega es la de la orden. ' +
      'Sin «orden» (compra directa): «proveedor», «bodega» y el costo de cada producto son obligatorios. ' +
      `Hasta ${MAX_LINEAS_COMPRA} productos. La fecha no puede ser futura. Un usuario BODEGA solo recibe en sus bodegas asignadas.`,
    cuerpo: z.object({
      orden: numeroOTexto.optional(),
      proveedor: numeroOTexto.optional(),
      bodega: z.string().max(100).optional(),
      fecha: z.string().max(50).optional(),
      documento: z.string().max(1000).optional(),
      observaciones: z.string().max(5000).optional(),
      lineas: z.array(z.object({
        codigo: z.string().max(1000).optional(),
        cantidad: numeroOTexto.optional(),
        costo: numeroOTexto.optional()
      })).max(MAX_LINEAS_COMPRA).optional()
    }),
    async manejador({ cuerpo, ctx }) {
      const fecha = cuerpo.fecha || reloj.hoy();
      if (!esFechaValida(fecha)) throw errores.solicitud('La fecha de llegada no existe. Elíjala en el calendario.');
      if (fecha > reloj.hoy()) throw errores.solicitud('La fecha de llegada no puede ser de un día que no ha llegado. Use la de hoy o una anterior.');
      const documento = (cuerpo.documento ?? '').trim();
      if (documento.length > MAX_DOCUMENTO) throw errores.solicitud(`El número de factura o remisión es muy largo: use máximo ${MAX_DOCUMENTO} caracteres.`);
      const observaciones = (cuerpo.observaciones ?? '').trim();
      if (observaciones.length > MAX_OBSERVACIONES) throw errores.solicitud(`Las observaciones son muy largas: use máximo ${MAX_OBSERVACIONES} caracteres.`);

      const pedidas: LineaPedida[] = (cuerpo.lineas ?? []).map((l) => ({ codigo: normalizarCodigo(l.codigo), cantidad: redondear(aNumero(l.cantidad)), costoTexto: l.costo }));
      if (pedidas.length === 0) throw errores.solicitud('Agregue al menos un producto que haya llegado.');
      const vistos = new Set<string>();
      for (const l of pedidas) {
        if (!l.codigo) throw errores.solicitud('A un producto le falta el código. Escríbalo o quite esa línea.');
        if (vistos.has(l.codigo)) throw errores.solicitud(`El producto ${l.codigo} está dos veces. Déjelo una sola vez con la cantidad total.`);
        vistos.add(l.codigo);
        if (!Number.isFinite(l.cantidad) || !(l.cantidad > 0)) throw errores.solicitud(`Escriba una cantidad mayor que 0 para ${l.codigo}.`);
        if (l.cantidad > CANTIDAD_MAXIMA) throw errores.solicitud(`La cantidad de ${l.codigo} es demasiado grande. Revise que esté bien escrita.`);
      }
      // Orden fijo de bloqueo (por código), igual que en los traslados
      pedidas.sort((a, b) => (a.codigo < b.codigo ? -1 : 1));
      const e = ctx.usuario.idEmpresa;
      const conOrden = cuerpo.orden !== undefined && cuerpo.orden !== '';

      if (conOrden) {
        const n = leerNumeroOrden(cuerpo.orden!);
        const numero = numeroOrden(n);
        const r2 = await enTransaccion(pool, async (c) => {
          const o = await bloquearOrden(c, e, n);
          if (o.estado === 'BORRADOR') throw errores.conflicto(`La orden ${numero} todavía está en borrador. Envíela al proveedor antes de recibir.`);
          if (o.estado === 'RECIBIDA') throw errores.conflicto(`La orden ${numero} ya llegó completa: no hay nada más que recibir.`);
          if (o.estado === 'CERRADA') throw errores.conflicto(`La orden ${numero} está cerrada: ya no se espera su mercancía. Si llegó algo, regístrelo como compra directa.`);
          if (o.estado === 'ANULADA') throw errores.conflicto(`La orden ${numero} está anulada. Si llegó algo, regístrelo como compra directa.`);
          const f = (await consultarUno<{ id_proveedor: number; bodega: string; fecha: string }>(c,
            'SELECT o.id_proveedor, b.codigo AS bodega, o.fecha FROM ordenes_compra o JOIN bodegas b ON b.id_bodega = o.id_bodega WHERE o.id_orden = ?', [o.id]))!;
          const bodegaPedida = normalizarCodigoBodega(cuerpo.bodega);
          if (bodegaPedida && bodegaPedida !== f.bodega) throw errores.solicitud(`La mercancía de la orden ${numero} se recibe en la bodega ${f.bodega}. Elija esa bodega.`);
          if (fecha < f.fecha) throw errores.solicitud(`La fecha de llegada no puede ser antes de la fecha de la orden (${fechaVista(f.fecha)}).`);
          const bodega = (await bodegaPorCodigo(c, e, f.bodega, 'compartido'))!;
          await exigirPermisoBodega(ctx, bodega, c, 'recibir compras');
          const proveedor = (await proveedorPorId(c, e, f.id_proveedor, 'compartido'))!;

          const ids = await bloquearProductos(c, e, pedidas);
          // Lo pendiente se lee después de bloquear la orden: incluye lo que otra recepción acaba de confirmar
          const lineasDeOrden = await lineasOrden(c, e, o.id);
          const lineas: LineaLista[] = pedidas.map((l) => {
            const lo = lineasDeOrden.find((x) => x.codigo === l.codigo);
            if (!lo) throw errores.solicitud(`El producto ${l.codigo} no está en la orden ${numero}. Si llegó de más, regístrelo como compra directa.`);
            const pendiente = redondear(Number(lo.cantidad) - Number(lo.recibida));
            if (pendiente <= 0) throw errores.solicitud(`Del producto ${l.codigo} ya llegó todo lo pedido en la orden ${numero}.`);
            if (l.cantidad > pendiente) throw errores.solicitud(`De ${l.codigo} solo faltan ${pendiente}. No puede recibir ${l.cantidad}: corrija la cantidad.`);
            const costo = l.costoTexto === undefined || l.costoTexto === '' ? Number(lo.costo_unitario) : leerCosto(l.costoTexto, l.codigo);
            return { codigo: l.codigo, cantidad: l.cantidad, costo, idProducto: ids.get(l.codigo)!, idDetalle: lo.id_detalle };
          });

          const id = await registrar(c, { e, idUsuario: ctx.usuario.id, idOrden: o.id, numeroOrden: numero, proveedor, bodega, fecha, documento, observaciones, lineas });
          // Nuevo estado de la orden: RECIBIDA si ya no falta nada, PARCIAL si falta algo
          const faltan = lineasDeOrden.filter((lo) => {
            const ahora = lineas.find((l) => l.idDetalle === lo.id_detalle)?.cantidad ?? 0;
            return redondear(Number(lo.cantidad) - Number(lo.recibida) - ahora) > 0;
          }).length;
          const estado = faltan === 0 ? 'RECIBIDA' : 'PARCIAL';
          if (estado !== o.estado) await ejecutar(c, 'UPDATE ordenes_compra SET estado = ? WHERE id_orden = ?', [estado, o.id]);
          await auditor.registrar(ctx.actor, AUD.MERCANCIA_RECIBIDA, numeroRecepcion(id),
            [numero, proveedor.nombre, bodega.codigo, resumenLineas(lineas), documento ? 'Doc. ' + documento : '', estado === 'RECIBIDA' ? 'Orden recibida completa' : 'Orden parcial']
              .filter(Boolean).join(' · '), c);
          return { id, estado, faltan };
        });
        const rec = numeroRecepcion(r2.id);
        return {
          ok: true, id: r2.id, numero: rec, orden: numero, estadoOrden: r2.estado,
          mensaje: r2.estado === 'RECIBIDA'
            ? `Recepción ${rec} guardada. La orden ${numero} ya llegó completa.`
            : `Recepción ${rec} guardada. A la orden ${numero} le ${Number(r2.faltan) === 1 ? 'falta 1 producto' : `faltan ${r2.faltan} productos`} por llegar.`
        };
      }

      // Compra directa
      if (cuerpo.proveedor === undefined || cuerpo.proveedor === '') throw errores.solicitud('Elija el proveedor de la compra.');
      const idProveedor = leerIdProveedor(cuerpo.proveedor);
      const costos = pedidas.map((l) => {
        if (l.costoTexto === undefined || l.costoTexto === '') throw errores.solicitud(`Escriba el costo de cada unidad de ${l.codigo}.`);
        return leerCosto(l.costoTexto, l.codigo);
      });
      const r2 = await enTransaccion(pool, async (c) => {
        const bodega = await bodegaParaRegistrar(d, ctx, cuerpo.bodega, c, 'recibir compras');
        const proveedor = await proveedorPorId(c, e, idProveedor, 'compartido');
        if (!proveedor) throw errores.noEncontrado('Ese proveedor no existe. Elija uno de la lista.');
        if (!proveedor.activo) throw errores.solicitud(`El proveedor ${proveedor.nombre} está inactivo. Elija otro, o actívelo de nuevo en Proveedores.`);
        const ids = await bloquearProductos(c, e, pedidas);
        const lineas: LineaLista[] = pedidas.map((l, i) => ({ codigo: l.codigo, cantidad: l.cantidad, costo: costos[i], idProducto: ids.get(l.codigo)!, idDetalle: null }));
        const id = await registrar(c, { e, idUsuario: ctx.usuario.id, idOrden: null, numeroOrden: '', proveedor, bodega, fecha, documento, observaciones, lineas });
        await auditor.registrar(ctx.actor, AUD.MERCANCIA_RECIBIDA, numeroRecepcion(id),
          ['Compra directa', proveedor.nombre, bodega.codigo, resumenLineas(lineas), documento ? 'Doc. ' + documento : ''].filter(Boolean).join(' · '), c);
        return { id, bodega: bodega.codigo };
      });
      const rec = numeroRecepcion(r2.id);
      return { ok: true, id: r2.id, numero: rec, orden: '', estadoOrden: null, mensaje: `Compra directa ${rec} registrada en ${r2.bodega}.` };
    }
  });

  r.agregar({
    metodo: 'get', ruta: '/recepciones', etiqueta: 'Compras', acceso: TODOS,
    resumen: 'Listar recepciones de mercancía (más recientes primero, máximo 500)',
    descripcion: '«orden» filtra por una orden de compra; «tipo» puede ser DIRECTAS u ORDEN. «texto» (búsqueda fácil): cada palabra en ' +
      'el proveedor, la factura o remisión del proveedor o uno de sus productos (nombre o código); «R-000003» o «r 3» buscan esa recepción ' +
      'y «oc 12», las recepciones de esa orden.',
    consulta: z.object({
      texto: z.string().max(500).optional(),
      desde: z.string().max(20).optional(),
      hasta: z.string().max(20).optional(),
      proveedor: z.string().max(30).optional(),
      bodega: z.string().max(100).optional(),
      orden: z.string().max(30).optional(),
      tipo: z.string().max(20).optional()
    }),
    async manejador({ consulta, ctx }) {
      const e = ctx.usuario.idEmpresa;
      const donde: string[] = [];
      const params: (string | number)[] = [e];
      for (const [campo, op] of [['desde', '>='], ['hasta', '<=']] as const) {
        const v = consulta[campo];
        if (v === undefined || v === '') continue;
        if (!esFechaValida(v)) throw errores.solicitud('Una de las fechas no existe. Elíjalas en el calendario.');
        donde.push(`r.fecha ${op} ?`);
        params.push(v);
      }
      if (consulta.desde && consulta.hasta && consulta.desde > consulta.hasta) throw errores.solicitud('La fecha «desde» debe ser antes de la fecha «hasta».');
      if (consulta.proveedor) {
        donde.push('r.id_proveedor = ?');
        params.push(leerIdProveedor(consulta.proveedor));
      }
      const bodega = normalizarCodigoBodega(consulta.bodega);
      if (bodega && bodega !== 'TODAS') {
        const b = await bodegaPorCodigo(pool, e, bodega);
        if (!b) throw errores.noEncontrado('Esa bodega no existe. Elija una de la lista.');
        donde.push('r.id_bodega = ?');
        params.push(b.id);
      }
      if (consulta.orden) {
        donde.push('o.numero = ?');
        params.push(leerNumeroOrden(consulta.orden));
      }
      const tipo = (consulta.tipo ?? '').trim().toUpperCase();
      if (tipo === 'DIRECTAS') donde.push('r.id_orden IS NULL');
      else if (tipo === 'ORDEN') donde.push('r.id_orden IS NOT NULL');
      else if (tipo) throw errores.solicitud('Elija si quiere ver las recepciones de órdenes o las compras directas.');
      const texto = condicionTexto(consulta.texto, {
        columnas: ['pr.nombre', 'r.documento_proveedor'],
        subconsulta: 'EXISTS (SELECT 1 FROM recepciones_detalle sd JOIN productos sp ON sp.id_producto = sd.id_producto ' +
          'WHERE sd.id_empresa = r.id_empresa AND sd.id_recepcion = r.id_recepcion AND (sp.nombre LIKE ? OR sp.codigo LIKE ?))',
        numero: { tipo: 'RECEPCION', columna: 'r.numero' },
        otros: [{ tipo: 'ORDEN', columna: 'o.numero' }]
      });
      if (texto) { donde.push(texto.sql); params.push(...texto.params); }
      const filas = await consultar<FilaRecepcion>(pool,
        SQL_RECEPCIONES + donde.map((x) => ' AND ' + x).join('') + AGRUPAR + ' ORDER BY r.numero DESC LIMIT 500', params);
      return { ok: true, recepciones: filas.map(aRecepcion) };
    }
  });

  r.agregar({
    metodo: 'get', ruta: '/recepciones/:numero', etiqueta: 'Compras', acceso: TODOS,
    resumen: 'Detalle de una recepción con sus productos y costos',
    parametros: z.object({ numero: z.string().max(30) }),
    async manejador({ parametros, ctx }) {
      const n = leerNumeroRecepcion(parametros.numero);
      const e = ctx.usuario.idEmpresa;
      const f = await consultarUno<FilaRecepcion>(pool, SQL_RECEPCIONES + ' AND r.numero = ?' + AGRUPAR, [e, n]);
      if (!f) throw errores.noEncontrado('Esa recepción no existe. Búsquela en la lista.');
      return { ok: true, recepcion: { ...aRecepcion(f), lineas: await lineasRecepcion(pool, e, f.id_recepcion) } };
    }
  });
}

async function lineasRecepcion(ej: Ejecutor, idEmpresa: number, id: number) {
  const filas = await consultar<{ codigo: string; nombre: string; unidad: string; cantidad: number; costo_unitario: number }>(ej,
    'SELECT p.codigo, p.nombre, un.nombre AS unidad, rd.cantidad, rd.costo_unitario FROM recepciones_detalle rd ' +
    'JOIN productos p ON p.id_producto = rd.id_producto JOIN unidades un ON un.id_unidad = p.id_unidad ' +
    'WHERE rd.id_empresa = ? AND rd.id_recepcion = ? ORDER BY p.codigo', [idEmpresa, id]);
  return filas.map((l) => ({
    codigo: l.codigo, nombre: l.nombre, unidad: l.unidad, cantidad: Number(l.cantidad), costo: Number(l.costo_unitario),
    subtotal: redondear(Number(l.cantidad) * Number(l.costo_unitario))
  }));
}
