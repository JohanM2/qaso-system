import { z } from 'zod';
import { AUD } from '../auditoria.js';
import { consultar, ejecutar, enTransaccion, patronLike, type Conexion } from '../bd.js';
import type { Dependencias } from '../dependencias.js';
import { errores } from '../errores.js';
import type { Contexto, RegistroRutas } from '../http.js';
import { esFechaValida, fechaVista } from '../tiempo.js';
import { JOIN_NUMEROS, alcanceLectura, bodegaParaRegistrar, filtroAlcance, numeroTraslado } from './bodegas_comun.js';
import { numeroRecepcion } from './compras_comun.js';
import { normalizarCodigo } from './productos.js';
import {
  CANTIDAD_MAXIMA, MAX_OBSERVACIONES, MOTIVOS_AJUSTE, MOTIVO_OTRO, TIPOS_MOVIMIENTO, TIPOS_REGISTRABLES, aNumero, delta,
  productoPorCodigo, redondear, stockProducto
} from './inventario_comun.js';

const numeroOTexto = z.union([z.number(), z.string().max(50)]);

export interface DatosMovimiento {
  codigo?: string;
  fecha?: string;
  tipo?: string;
  cantidad?: number | string;
  motivo?: string;
  observaciones?: string;
  /** Código de la bodega; si falta, la predeterminada (PRINCIPAL). */
  bodega?: string;
  /** Solo para uso interno: el conteo físico que origina el ajuste. Nunca viene de la solicitud. */
  idConteo?: number;
}

/** Saldo antes y después; lo usa el ajuste por conteo para su mensaje. */
interface Resultado { antes: number; despues: number }

export async function registrarMovimiento(d: Dependencias, ctx: Contexto, mov: DatosMovimiento, c?: Conexion): Promise<Resultado> {
  if (!mov.codigo || !mov.fecha || !mov.tipo || mov.cantidad === undefined || mov.cantidad === '' || mov.cantidad === 0) {
    throw errores.solicitud('Faltan datos: escriba el código, la fecha, el tipo y la cantidad.');
  }
  const codigo = normalizarCodigo(mov.codigo);
  const cantidad = redondear(aNumero(mov.cantidad));
  let tipo = mov.tipo.toUpperCase();
  const observaciones = (mov.observaciones ?? '').trim().slice(0, MAX_OBSERVACIONES);

  if (!Number.isFinite(cantidad) || !(cantidad > 0)) throw errores.solicitud('Escriba una cantidad mayor que 0.');
  if (cantidad > CANTIDAD_MAXIMA) throw errores.solicitud('La cantidad es demasiado grande. Revise que esté bien escrita.');
  if (tipo === 'AJUSTE') tipo = 'AJUSTE_POSITIVO';
  if (!(TIPOS_REGISTRABLES as readonly string[]).includes(tipo)) throw errores.solicitud('Elija si es una entrada, una salida o un ajuste.');

  const esAjuste = tipo === 'AJUSTE_POSITIVO' || tipo === 'AJUSTE_NEGATIVO';
  let motivo: string | null = null;
  if (esAjuste) {
    if (ctx.usuario.rol !== 'ADMIN') throw errores.solicitud('Los ajustes los hace solo un administrador. Pídale que lo registre.');
    motivo = (mov.motivo ?? '').trim();
    if (!(MOTIVOS_AJUSTE as readonly string[]).includes(motivo)) throw errores.solicitud('Elija el motivo del ajuste.');
    if (motivo === MOTIVO_OTRO && observaciones.length < 5) throw errores.solicitud('Si el motivo es «Otro», explique el ajuste en las observaciones.');
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(mov.fecha)) throw errores.solicitud('La fecha está mal escrita. Elíjala en el calendario.');
  if (!esFechaValida(mov.fecha)) throw errores.solicitud('Esa fecha no existe. Elíjala en el calendario.');
  const fecha = mov.fecha;

  const e = ctx.usuario.idEmpresa;
  const trabajo = async (cx: Conexion): Promise<Resultado> => {
    const bodega = await bodegaParaRegistrar(d, ctx, mov.bodega, cx);
    const idBodega = bodega.id;
    // Bloquea la fila del producto: dos registros simultáneos del mismo producto esperan su turno
    const p = await productoPorCodigo(cx, e, codigo, true);
    if (!p) throw errores.noEncontrado('No hay ningún producto con ese código. Revise el código o créelo en «Nuevo producto».');
    if (!p.activo) throw errores.solicitud('El producto está inactivo y no se puede usar. Pida a un administrador que lo active de nuevo.');

    const actual = Math.max(0, await stockProducto(cx, e, idBodega, p.id));
    if ((tipo === 'SALIDA' || tipo === 'AJUSTE_NEGATIVO') && actual < cantidad) {
      throw errores.solicitud(`No alcanza el stock: hay ${actual} y quiere sacar ${cantidad}. Escriba una cantidad menor o registre primero la entrada.`);
    }
    const resultante = Math.max(0, redondear(actual + delta(tipo, cantidad)));
    await ejecutar(cx,
      'INSERT INTO movimientos (id_empresa, id_bodega, id_producto, fecha, tipo, cantidad, motivo, observaciones, stock_resultante, id_conteo, id_usuario, registrado_en) ' +
      'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [e, idBodega, p.id, fecha, tipo, cantidad, motivo, observaciones || null, resultante, mov.idConteo ?? null, ctx.usuario.id, d.reloj.ahora()]);

    if (esAjuste) {
      await d.auditor.registrar(ctx.actor, AUD.AJUSTE, codigo,
        (delta(tipo, cantidad) > 0 ? 'Aumento de ' : 'Disminución de ') + cantidad + ' · Motivo: ' + motivo +
        ' · Bodega ' + bodega.codigo + ' · Stock ' + actual + ' → ' + resultante + (observaciones ? ' · ' + observaciones : ''), cx);
    }
    return { antes: actual, despues: resultante };
  };
  return c ? trabajo(c) : enTransaccion(d.pool, trabajo);
}

export function rutasMovimientos(r: RegistroRutas, d: Dependencias): void {
  const { pool, auditor, reloj } = d;

  r.agregar({
    metodo: 'post', ruta: '/movimientos', etiqueta: 'Movimientos', acceso: ['ADMIN', 'BODEGA'], estadoExito: 201,
    resumen: 'Registrar una entrada, salida o ajuste',
    descripcion: 'Los ajustes (AJUSTE_POSITIVO y AJUSTE_NEGATIVO) solo los registra un ADMIN y siempre con motivo. Una salida mayor al stock de la bodega se rechaza. ' +
      'Sin «bodega» se usa la predeterminada; un usuario BODEGA solo registra en sus bodegas asignadas.',
    cuerpo: z.object({
      codigo: z.string().max(1000).optional(),
      fecha: z.string().max(50).optional(),
      tipo: z.string().max(50).optional(),
      cantidad: numeroOTexto.optional(),
      motivo: z.string().max(200).optional(),
      observaciones: z.string().max(5000).optional(),
      bodega: z.string().max(50).optional()
    }),
    async manejador({ cuerpo, ctx }) {
      await registrarMovimiento(d, ctx, cuerpo);
      return { ok: true, mensaje: 'Listo: movimiento guardado.' };
    }
  });

  r.agregar({
    metodo: 'post', ruta: '/ajustes/conteo', etiqueta: 'Movimientos', acceso: ['ADMIN'],
    resumen: 'Ajuste por conteo físico',
    descripcion: 'El administrador indica cuánto contó y el sistema registra la diferencia como ajuste positivo o negativo. Si coincide, no crea movimiento pero queda en la auditoría.',
    cuerpo: z.object({
      codigo: z.string().max(1000).optional(),
      stockContado: numeroOTexto.optional(),
      motivo: z.string().max(200).optional(),
      observaciones: z.string().max(5000).optional(),
      bodega: z.string().max(50).optional()
    }),
    async manejador({ cuerpo, ctx }) {
      const codigo = normalizarCodigo(cuerpo.codigo);
      const contado = redondear(aNumero(cuerpo.stockContado));
      const motivo = (cuerpo.motivo ?? '').trim();
      if (!codigo) throw errores.solicitud('Escriba el código del producto.');
      if (!Number.isFinite(contado) || contado < 0 || contado > CANTIDAD_MAXIMA) throw errores.solicitud('Escriba cuánto contó (0 o más).');
      if (!(MOTIVOS_AJUSTE as readonly string[]).includes(motivo)) throw errores.solicitud('Elija el motivo del ajuste.');
      const e = ctx.usuario.idEmpresa;

      return enTransaccion(pool, async (c) => {
        const bodega = await bodegaParaRegistrar(d, ctx, cuerpo.bodega, c);
        const p = await productoPorCodigo(c, e, codigo, true);
        if (!p) throw errores.noEncontrado('Ese producto no existe. Revise el código.');
        if (!p.activo) throw errores.solicitud('El producto está inactivo, así que no se puede usar. Actívelo de nuevo primero.');
        const enSistema = Math.max(0, await stockProducto(c, e, bodega.id, p.id));
        const diferencia = redondear(contado - enSistema);
        if (diferencia === 0) {
          await auditor.registrar(ctx.actor, AUD.CONTEO_OK, codigo, 'El conteo coincide con el sistema: ' + enSistema + ' · Bodega ' + bodega.codigo, c);
          return { ok: true, sinCambio: true, mensaje: `El conteo coincide con el sistema (${enSistema}). No hizo falta ajustar.` };
        }
        await registrarMovimiento(d, ctx, {
          codigo, fecha: reloj.hoy(), tipo: diferencia > 0 ? 'AJUSTE_POSITIVO' : 'AJUSTE_NEGATIVO',
          cantidad: Math.abs(diferencia), motivo, observaciones: cuerpo.observaciones, bodega: bodega.codigo
        }, c);
        return { ok: true, sinCambio: false, mensaje: `Ajuste registrado: el stock pasó de ${enSistema} a ${contado}.` };
      });
    }
  });

  r.agregar({
    metodo: 'get', ruta: '/movimientos', etiqueta: 'Movimientos', acceso: ['ADMIN', 'BODEGA', 'CONSULTA'],
    resumen: 'Historial de movimientos por período (más recientes primero, máximo 5000)',
    descripcion: '«bodega» es un código, TODAS o nada (la predeterminada).',
    consulta: z.object({
      desde: z.string().max(20).optional(),
      hasta: z.string().max(20).optional(),
      tipo: z.string().max(30).optional(),
      texto: z.string().max(500).optional(),
      bodega: z.string().max(50).optional()
    }),
    async manejador({ consulta, ctx }) {
      const { desde, hasta } = consulta;
      if (!esFechaValida(desde) || !esFechaValida(hasta) || desde > hasta) {
        throw errores.solicitud('Elija la fecha de inicio y la de fin; la de inicio debe ser antes.');
      }
      const e = ctx.usuario.idEmpresa;
      const alcance = await alcanceLectura(d, e, consulta.bodega);
      const fa = filtroAlcance(alcance);
      const donde = ['m.id_empresa = ?' + fa.sql, 'm.fecha BETWEEN ? AND ?'];
      const params: (string | number)[] = [e, ...fa.params, desde, hasta];
      const tipo = (consulta.tipo ?? '').toUpperCase();
      if (tipo) {
        if (!(TIPOS_MOVIMIENTO as readonly string[]).includes(tipo)) throw errores.solicitud('Ese tipo de movimiento no existe. Elija uno de la lista.');
        donde.push('m.tipo = ?');
        params.push(tipo);
      }
      const texto = (consulta.texto ?? '').trim().toLowerCase().slice(0, 100);
      if (texto) {
        donde.push('(LOWER(p.codigo) LIKE ? OR LOWER(p.nombre) LIKE ?)');
        params.push(patronLike(texto), patronLike(texto));
      }
      const filas = await consultar<{ codigo: string; nombre: string; fecha: string; tipo: string; cantidad: number; observaciones: string | null; motivo: string | null; usuario: string; bodega: string; traslado: number | null; recepcion: number | null }>(pool,
        'SELECT p.codigo, p.nombre, m.fecha, m.tipo, m.cantidad, m.observaciones, m.motivo, u.usuario, b.codigo AS bodega, t.numero AS traslado, r.numero AS recepcion ' +
        'FROM movimientos m JOIN productos p ON p.id_producto = m.id_producto JOIN usuarios u ON u.id_usuario = m.id_usuario ' +
        'JOIN bodegas b ON b.id_bodega = m.id_bodega ' + JOIN_NUMEROS +
        'WHERE ' + donde.join(' AND ') + ' ORDER BY m.fecha DESC, m.id_movimiento DESC LIMIT 5000', params);
      return {
        ok: true,
        movimientos: filas.map((f) => ({
          codigo: f.codigo, producto: f.nombre, fecha: fechaVista(f.fecha), tipo: f.tipo, cantidad: Number(f.cantidad),
          observaciones: f.observaciones ?? '', motivo: f.motivo ?? '', usuario: f.usuario || 'N/A',
          bodega: f.bodega, traslado: f.traslado ? numeroTraslado(f.traslado) : '',
          recepcion: f.recepcion ? numeroRecepcion(f.recepcion) : ''
        }))
      };
    }
  });
}
