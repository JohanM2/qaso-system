// Traslados de mercancía entre bodegas. Flujo de dos pasos:
//   1. enviar:  sale del origen (TRASLADO_SALIDA) y queda EN_TRANSITO;
//   2. recibir: entra al destino (TRASLADO_ENTRADA) y queda RECIBIDO; se recibe todo lo enviado.
//   Mientras está en tránsito, un ADMIN puede anularlo con motivo: la mercancía vuelve al origen.
//
// Concurrencia: cada paso bloquea el traslado (FOR UPDATE), las bodegas (FOR SHARE, para que nadie las
// inactive a mitad del registro) y los productos en orden de código (FOR UPDATE, igual que un movimiento).
// Así dos personas no pueden recibir el mismo traslado, ni sacar más de lo que hay.
import { z } from 'zod';
import { AUD } from '../auditoria.js';
import { consultar, consultarUno, ejecutar, enTransaccion, type Conexion } from '../bd.js';
import type { Dependencias } from '../dependencias.js';
import { errores } from '../errores.js';
import type { Contexto, RegistroRutas } from '../http.js';
import { esFechaValida, fechaVista } from '../tiempo.js';
import { condicionTexto } from '../busqueda/listas.js';
import { bodegaPorCodigo, exigirPermisoBodega, idsAsignadas, normalizarCodigoBodega, numeroTraslado } from './bodegas_comun.js';
import { CANTIDAD_MAXIMA, MAX_OBSERVACIONES, aNumero, productoPorCodigo, redondear, stockProducto } from './inventario_comun.js';
import { numeroAsignado } from './compras_comun.js';
import { normalizarCodigo } from './productos.js';

const TODOS = ['ADMIN', 'BODEGA', 'CONSULTA'] as const;
export const MAX_LINEAS_TRASLADO = 100;
const ESTADOS = ['EN_TRANSITO', 'RECIBIDO', 'ANULADO'] as const;
const numeroOTexto = z.union([z.number(), z.string().max(50)]);
const parametroId = z.object({ id: z.string().max(30) });

/** Número del traslado en la empresa: acepta "12" o "T-000012". */
function leerNumero(texto: string): number {
  const m = /^(?:T-)?(\d{1,12})$/i.exec(texto.trim());
  const n = m ? Number(m[1]) : NaN;
  if (!Number.isSafeInteger(n) || n <= 0) throw errores.noEncontrado('Ese traslado no existe. Búsquelo en la lista.');
  return n;
}

interface FilaTraslado {
  id_traslado: number;
  numero: number;
  fecha: string;
  estado: (typeof ESTADOS)[number];
  observaciones: string | null;
  registrado_en: string;
  recibido_en: string | null;
  anulado_en: string | null;
  motivo_anulacion: string | null;
  id_bodega_origen: number;
  id_bodega_destino: number;
  origen_codigo: string;
  origen_nombre: string;
  destino_codigo: string;
  destino_nombre: string;
  destino_activo: number;
  enviado_por: string;
  recibido_por: string | null;
  anulado_por: string | null;
  productos: number;
  unidades: number;
}

const SQL_TRASLADOS =
  'SELECT t.id_traslado, t.numero, t.fecha, t.estado, t.observaciones, t.registrado_en, t.recibido_en, t.anulado_en, t.motivo_anulacion, ' +
  't.id_bodega_origen, t.id_bodega_destino, bo.codigo AS origen_codigo, bo.nombre AS origen_nombre, ' +
  'bd.codigo AS destino_codigo, bd.nombre AS destino_nombre, bd.activo AS destino_activo, ' +
  'ue.usuario AS enviado_por, ur.usuario AS recibido_por, ua.usuario AS anulado_por, ' +
  'COUNT(DISTINCT m.id_producto) AS productos, COALESCE(SUM(m.cantidad), 0) AS unidades ' +
  'FROM traslados t ' +
  'JOIN bodegas bo ON bo.id_bodega = t.id_bodega_origen JOIN bodegas bd ON bd.id_bodega = t.id_bodega_destino ' +
  'JOIN usuarios ue ON ue.id_usuario = t.id_usuario ' +
  'LEFT JOIN usuarios ur ON ur.id_usuario = t.id_usuario_recibe LEFT JOIN usuarios ua ON ua.id_usuario = t.id_usuario_anula ' +
  "LEFT JOIN movimientos m ON m.id_empresa = t.id_empresa AND m.id_traslado = t.id_traslado AND m.tipo = 'TRASLADO_SALIDA' " +
  'WHERE t.id_empresa = ?';
const AGRUPAR = ' GROUP BY t.id_traslado, bo.codigo, bo.nombre, bd.codigo, bd.nombre, bd.activo, ue.usuario, ur.usuario, ua.usuario';

/** Lo que el usuario de la sesión puede hacer con el traslado (lo usa la interfaz para mostrar los botones). */
function permisos(f: FilaTraslado, ctx: Contexto, asignadas: number[]) {
  const enTransito = f.estado === 'EN_TRANSITO';
  const rol = ctx.usuario.rol;
  return {
    puedeRecibir: enTransito && f.destino_activo === 1 && (rol === 'ADMIN' || (rol === 'BODEGA' && asignadas.includes(f.id_bodega_destino))),
    puedeAnular: enTransito && rol === 'ADMIN'
  };
}

function aTraslado(f: FilaTraslado, ctx: Contexto, asignadas: number[]) {
  return {
    // «id» es el número del traslado en la empresa (el id interno de la tabla no se muestra)
    id: f.numero, numero: numeroTraslado(f.numero), fecha: fechaVista(f.fecha), fechaIso: f.fecha, estado: f.estado,
    origen: { codigo: f.origen_codigo, nombre: f.origen_nombre },
    destino: { codigo: f.destino_codigo, nombre: f.destino_nombre },
    productos: Number(f.productos), unidades: redondear(Number(f.unidades)),
    observaciones: f.observaciones ?? '',
    enviadoPor: f.enviado_por, registrado: fechaVista(f.registrado_en, true),
    recibidoPor: f.recibido_por ?? '', recibido: fechaVista(f.recibido_en, true),
    anuladoPor: f.anulado_por ?? '', anulado: fechaVista(f.anulado_en, true), motivoAnulacion: f.motivo_anulacion ?? '',
    ...permisos(f, ctx, asignadas)
  };
}

/** Lee y bloquea un traslado de la empresa (por su número); debe seguir EN_TRANSITO. */
async function trasladoEnTransito(c: Conexion, idEmpresa: number, numero: number): Promise<FilaTraslado> {
  const bloqueo = await consultarUno<{ id_traslado: number; estado: string }>(c,
    'SELECT id_traslado, estado FROM traslados WHERE id_empresa = ? AND numero = ? FOR UPDATE', [idEmpresa, numero]);
  if (!bloqueo) throw errores.noEncontrado('Ese traslado no existe. Búsquelo en la lista.');
  if (bloqueo.estado === 'RECIBIDO') throw errores.conflicto(`El traslado ${numeroTraslado(numero)} ya se recibió. No hay que hacer nada más.`);
  if (bloqueo.estado === 'ANULADO') throw errores.conflicto(`El traslado ${numeroTraslado(numero)} está anulado: la mercancía volvió a su bodega de origen.`);
  return (await consultarUno<FilaTraslado>(c, SQL_TRASLADOS + ' AND t.id_traslado = ?' + AGRUPAR, [idEmpresa, bloqueo.id_traslado]))!;
}

interface LineaTraslado { id_producto: number; codigo: string; nombre: string; unidad: string; cantidad: number }

/** Productos y cantidades que salieron en el traslado, en orden de código. */
function lineasDe(c: Conexion | Dependencias['pool'], idEmpresa: number, id: number): Promise<LineaTraslado[]> {
  return consultar<LineaTraslado>(c,
    'SELECT p.id_producto, p.codigo, p.nombre, un.nombre AS unidad, SUM(m.cantidad) AS cantidad FROM movimientos m ' +
    'JOIN productos p ON p.id_producto = m.id_producto JOIN unidades un ON un.id_unidad = p.id_unidad ' +
    "WHERE m.id_empresa = ? AND m.id_traslado = ? AND m.tipo = 'TRASLADO_SALIDA' " +
    'GROUP BY p.id_producto, p.codigo, p.nombre, un.nombre ORDER BY p.codigo', [idEmpresa, id]);
}

/** Registra las entradas de un traslado en una bodega (destino al recibir, origen al anular). */
async function registrarEntradas(d: Dependencias, c: Conexion, ctx: Contexto, idTraslado: number, idBodega: number, observaciones: string | null) {
  const e = ctx.usuario.idEmpresa;
  const lineas = await lineasDe(c, e, idTraslado);
  for (const l of lineas) {
    await consultar(c, 'SELECT id_producto FROM productos WHERE id_producto = ? FOR UPDATE', [l.id_producto]);
    const cantidad = redondear(Number(l.cantidad));
    const resultante = redondear(Math.max(0, await stockProducto(c, e, idBodega, l.id_producto)) + cantidad);
    await ejecutar(c,
      'INSERT INTO movimientos (id_empresa, id_bodega, id_producto, fecha, tipo, cantidad, observaciones, stock_resultante, id_traslado, id_usuario, registrado_en) ' +
      "VALUES (?, ?, ?, ?, 'TRASLADO_ENTRADA', ?, ?, ?, ?, ?, ?)",
      [e, idBodega, l.id_producto, d.reloj.hoy(), cantidad, observaciones, resultante, idTraslado, ctx.usuario.id, d.reloj.ahora()]);
  }
  return lineas;
}

const resumenLineas = (lineas: { codigo: string; cantidad: number }[]) =>
  lineas.map((l) => l.codigo + ' × ' + redondear(Number(l.cantidad))).join(', ');

export function rutasTraslados(r: RegistroRutas, d: Dependencias): void {
  const { pool, auditor, reloj } = d;

  r.agregar({
    metodo: 'post', ruta: '/traslados', etiqueta: 'Traslados', acceso: ['ADMIN', 'BODEGA'], estadoExito: 201,
    resumen: 'Enviar un traslado: la mercancía sale de la bodega de origen y queda en tránsito',
    descripcion: `Hasta ${MAX_LINEAS_TRASLADO} productos distintos. La fecha no puede ser futura. Un usuario BODEGA solo envía desde sus bodegas asignadas.`,
    cuerpo: z.object({
      origen: z.string().max(100).optional(),
      destino: z.string().max(100).optional(),
      fecha: z.string().max(50).optional(),
      observaciones: z.string().max(5000).optional(),
      lineas: z.array(z.object({ codigo: z.string().max(1000).optional(), cantidad: numeroOTexto.optional() })).max(MAX_LINEAS_TRASLADO).optional()
    }),
    async manejador({ cuerpo, ctx }) {
      const codOrigen = normalizarCodigoBodega(cuerpo.origen);
      const codDestino = normalizarCodigoBodega(cuerpo.destino);
      if (!codOrigen || !codDestino) throw errores.solicitud('Elija de qué bodega sale la mercancía y a cuál llega.');
      if (codOrigen === codDestino) throw errores.solicitud('La mercancía debe ir a otra bodega: elija una bodega de destino distinta.');
      const fecha = cuerpo.fecha ?? '';
      if (!esFechaValida(fecha)) throw errores.solicitud('La fecha del traslado no existe. Elíjala en el calendario.');
      if (fecha > reloj.hoy()) throw errores.solicitud('La fecha del traslado no puede ser de un día que no ha llegado. Use la de hoy o una anterior.');
      const observaciones = (cuerpo.observaciones ?? '').trim().slice(0, MAX_OBSERVACIONES);

      const lineas = (cuerpo.lineas ?? []).map((l) => ({ codigo: normalizarCodigo(l.codigo), cantidad: redondear(aNumero(l.cantidad)) }));
      if (lineas.length === 0) throw errores.solicitud('Agregue al menos un producto al traslado.');
      const vistos = new Set<string>();
      for (const l of lineas) {
        if (!l.codigo) throw errores.solicitud('A un producto le falta el código. Escríbalo o quite esa línea.');
        if (vistos.has(l.codigo)) throw errores.solicitud(`El producto ${l.codigo} está dos veces en el traslado. Déjelo una sola vez con la cantidad total.`);
        vistos.add(l.codigo);
        if (!Number.isFinite(l.cantidad) || !(l.cantidad > 0)) throw errores.solicitud(`Escriba una cantidad mayor que 0 para ${l.codigo}.`);
        if (l.cantidad > CANTIDAD_MAXIMA) throw errores.solicitud(`La cantidad de ${l.codigo} es demasiado grande. Revise que esté bien escrita.`);
      }
      // Orden fijo de bloqueo (por código) para que dos traslados simultáneos no se bloqueen entre sí
      lineas.sort((a, b) => (a.codigo < b.codigo ? -1 : 1));
      const e = ctx.usuario.idEmpresa;

      const r2 = await enTransaccion(pool, async (c) => {
        const origen = await bodegaPorCodigo(c, e, codOrigen, 'compartido');
        const destino = await bodegaPorCodigo(c, e, codDestino, 'compartido');
        if (!origen || !destino) throw errores.noEncontrado('Esa bodega no existe. Elija una de la lista.');
        await exigirPermisoBodega(ctx, origen, c, 'enviar traslados');
        if (!destino.activo) throw errores.solicitud(`La bodega ${destino.codigo} está inactiva. Elija otra, o actívela de nuevo en Bodegas.`);

        const salidas: { id: number; cantidad: number; resultante: number }[] = [];
        for (const l of lineas) {
          const p = await productoPorCodigo(c, e, l.codigo, true);
          if (!p) throw errores.noEncontrado(`No hay ningún producto con el código ${l.codigo}. Revise el código o créelo primero.`);
          if (!p.activo) throw errores.solicitud(`El producto ${l.codigo} está inactivo, así que no se puede usar. Actívelo de nuevo primero.`);
          const actual = Math.max(0, await stockProducto(c, e, origen.id, p.id));
          if (actual < l.cantidad) throw errores.solicitud(`No alcanza el stock de ${l.codigo} en ${origen.codigo}: hay ${actual} y quiere enviar ${l.cantidad}. Escriba una cantidad menor.`);
          salidas.push({ id: p.id, cantidad: l.cantidad, resultante: redondear(actual - l.cantidad) });
        }

        // El número consecutivo de la empresa lo asigna la base de datos (migración 008)
        const t = await ejecutar(c,
          'INSERT INTO traslados (id_empresa, numero, id_bodega_origen, id_bodega_destino, fecha, estado, observaciones, id_usuario, registrado_en) ' +
          "VALUES (?, 0, ?, ?, ?, 'EN_TRANSITO', ?, ?, ?)", [e, origen.id, destino.id, fecha, observaciones || null, ctx.usuario.id, reloj.ahora()]);
        const n = await numeroAsignado(c, 'traslados', 'id_traslado', t.insertId);
        const numero = numeroTraslado(n);
        for (const s of salidas) {
          await ejecutar(c,
            'INSERT INTO movimientos (id_empresa, id_bodega, id_producto, fecha, tipo, cantidad, observaciones, stock_resultante, id_traslado, id_usuario, registrado_en) ' +
            "VALUES (?, ?, ?, ?, 'TRASLADO_SALIDA', ?, ?, ?, ?, ?, ?)",
            [e, origen.id, s.id, fecha, s.cantidad, 'Traslado ' + numero + ' hacia ' + destino.codigo, s.resultante, t.insertId, ctx.usuario.id, reloj.ahora()]);
        }
        await auditor.registrar(ctx.actor, AUD.TRASLADO_ENVIADO, numero,
          origen.codigo + ' → ' + destino.codigo + ' · ' + resumenLineas(lineas) + (observaciones ? ' · ' + observaciones : ''), c);
        return { id: n, numero, destino: destino.codigo };
      });
      return { ok: true, id: r2.id, numero: r2.numero, mensaje: `Traslado ${r2.numero} enviado. Queda en camino hasta que ${r2.destino} lo reciba.` };
    }
  });

  r.agregar({
    metodo: 'post', ruta: '/traslados/:id/recepcion', etiqueta: 'Traslados', acceso: ['ADMIN', 'BODEGA'],
    resumen: 'Recibir un traslado en tránsito: toda la mercancía entra a la bodega de destino',
    descripcion: 'Si llegó menos de lo enviado, después se registra un ajuste en el destino. Un usuario BODEGA solo recibe en sus bodegas asignadas.',
    parametros: parametroId,
    async manejador({ parametros, ctx }) {
      const n = leerNumero(parametros.id);
      const e = ctx.usuario.idEmpresa;
      const numero = numeroTraslado(n);
      await enTransaccion(pool, async (c) => {
        const t = await trasladoEnTransito(c, e, n);
        const destino = await bodegaPorCodigo(c, e, t.destino_codigo, 'compartido');
        await exigirPermisoBodega(ctx, destino!, c, 'recibir traslados');
        const lineas = await registrarEntradas(d, c, ctx, t.id_traslado, t.id_bodega_destino, 'Recepción del traslado ' + numero + ' desde ' + t.origen_codigo);
        await ejecutar(c, "UPDATE traslados SET estado = 'RECIBIDO', id_usuario_recibe = ?, recibido_en = ? WHERE id_traslado = ?",
          [ctx.usuario.id, reloj.ahora(), t.id_traslado]);
        await auditor.registrar(ctx.actor, AUD.TRASLADO_RECIBIDO, numero, t.origen_codigo + ' → ' + t.destino_codigo + ' · ' + resumenLineas(lineas), c);
      });
      return { ok: true, mensaje: `Traslado ${numero} recibido. La mercancía ya está en el destino.` };
    }
  });

  r.agregar({
    metodo: 'post', ruta: '/traslados/:id/anulacion', etiqueta: 'Traslados', acceso: ['ADMIN'],
    resumen: 'Anular un traslado en tránsito: la mercancía vuelve a la bodega de origen',
    parametros: parametroId,
    cuerpo: z.object({ motivo: z.string().max(5000).optional() }),
    async manejador({ parametros, cuerpo, ctx }) {
      const n = leerNumero(parametros.id);
      const motivo = (cuerpo.motivo ?? '').trim();
      if (motivo.length < 5) throw errores.solicitud('Explique por qué anula el traslado (al menos 5 letras).');
      if (motivo.length > MAX_OBSERVACIONES) throw errores.solicitud(`El motivo es muy largo: use máximo ${MAX_OBSERVACIONES} caracteres.`);
      const e = ctx.usuario.idEmpresa;
      const numero = numeroTraslado(n);
      await enTransaccion(pool, async (c) => {
        const t = await trasladoEnTransito(c, e, n);
        const origen = await bodegaPorCodigo(c, e, t.origen_codigo, 'compartido');
        await exigirPermisoBodega(ctx, origen!, c, 'anular traslados');
        // Primero se anula: la base de datos solo deja volver la mercancía al origen si el traslado está ANULADO
        await ejecutar(c, "UPDATE traslados SET estado = 'ANULADO', id_usuario_anula = ?, anulado_en = ?, motivo_anulacion = ? WHERE id_traslado = ?",
          [ctx.usuario.id, reloj.ahora(), motivo, t.id_traslado]);
        const lineas = await registrarEntradas(d, c, ctx, t.id_traslado, t.id_bodega_origen, ('Anulación del traslado ' + numero + ': ' + motivo).slice(0, MAX_OBSERVACIONES));
        await auditor.registrar(ctx.actor, AUD.TRASLADO_ANULADO, numero,
          t.origen_codigo + ' → ' + t.destino_codigo + ' · Motivo: ' + motivo + ' · Devuelto a ' + t.origen_codigo + ': ' + resumenLineas(lineas), c);
      });
      return { ok: true, mensaje: `Traslado ${numero} anulado. La mercancía volvió a la bodega de origen.` };
    }
  });

  r.agregar({
    metodo: 'get', ruta: '/traslados', etiqueta: 'Traslados', acceso: TODOS,
    resumen: 'Listar traslados (más recientes primero, máximo 500)',
    descripcion: '«bodega» filtra los traslados que salen de esa bodega o llegan a ella. Las fechas filtran por la fecha del envío. ' +
      '«texto» (búsqueda fácil): cada palabra en las bodegas, las observaciones o uno de sus productos (nombre o código); «T-000005» o ' +
      '«t 5» buscan ese traslado.',
    consulta: z.object({
      texto: z.string().max(500).optional(),
      estado: z.string().max(30).optional(),
      bodega: z.string().max(100).optional(),
      desde: z.string().max(20).optional(),
      hasta: z.string().max(20).optional()
    }),
    async manejador({ consulta, ctx }) {
      const e = ctx.usuario.idEmpresa;
      const donde: string[] = [];
      const params: (string | number)[] = [e];
      const estado = (consulta.estado ?? '').trim().toUpperCase();
      if (estado) {
        if (!(ESTADOS as readonly string[]).includes(estado)) throw errores.solicitud('Ese estado de traslado no existe. Elija uno de la lista.');
        donde.push('t.estado = ?');
        params.push(estado);
      }
      const bodega = normalizarCodigoBodega(consulta.bodega);
      if (bodega && bodega !== 'TODAS') {
        const b = await bodegaPorCodigo(pool, e, bodega);
        if (!b) throw errores.noEncontrado('Esa bodega no existe. Elija una de la lista.');
        donde.push('(t.id_bodega_origen = ? OR t.id_bodega_destino = ?)');
        params.push(b.id, b.id);
      }
      for (const [campo, op] of [['desde', '>='], ['hasta', '<=']] as const) {
        const v = consulta[campo];
        if (v === undefined || v === '') continue;
        if (!esFechaValida(v)) throw errores.solicitud('Una de las fechas no existe. Elíjalas en el calendario.');
        donde.push(`t.fecha ${op} ?`);
        params.push(v);
      }
      if (consulta.desde && consulta.hasta && consulta.desde > consulta.hasta) throw errores.solicitud('La fecha «desde» debe ser antes de la fecha «hasta».');
      const texto = condicionTexto(consulta.texto, {
        columnas: ['bo.nombre', 'bo.codigo', 'bd.nombre', 'bd.codigo', 't.observaciones'],
        subconsulta: "EXISTS (SELECT 1 FROM movimientos sm JOIN productos sp ON sp.id_producto = sm.id_producto WHERE sm.id_empresa = t.id_empresa " +
          "AND sm.id_traslado = t.id_traslado AND sm.tipo = 'TRASLADO_SALIDA' AND (sp.nombre LIKE ? OR sp.codigo LIKE ?))",
        numero: { tipo: 'TRASLADO', columna: 't.numero' }
      });
      if (texto) { donde.push(texto.sql); params.push(...texto.params); }
      const filas = await consultar<FilaTraslado>(pool,
        SQL_TRASLADOS + donde.map((x) => ' AND ' + x).join('') + AGRUPAR + ' ORDER BY t.numero DESC LIMIT 500', params);
      const asignadas = ctx.usuario.rol === 'BODEGA' ? await idsAsignadas(pool, ctx.usuario.id) : [];
      return { ok: true, traslados: filas.map((f) => aTraslado(f, ctx, asignadas)) };
    }
  });

  r.agregar({
    metodo: 'get', ruta: '/traslados/:id', etiqueta: 'Traslados', acceso: TODOS,
    resumen: 'Detalle de un traslado con sus productos',
    parametros: parametroId,
    async manejador({ parametros, ctx }) {
      const n = leerNumero(parametros.id);
      const e = ctx.usuario.idEmpresa;
      const f = await consultarUno<FilaTraslado>(pool, SQL_TRASLADOS + ' AND t.numero = ?' + AGRUPAR, [e, n]);
      if (!f) throw errores.noEncontrado('Ese traslado no existe. Búsquelo en la lista.');
      const asignadas = ctx.usuario.rol === 'BODEGA' ? await idsAsignadas(pool, ctx.usuario.id) : [];
      return {
        ok: true,
        traslado: {
          ...aTraslado(f, ctx, asignadas),
          lineas: (await lineasDe(pool, e, f.id_traslado)).map((l) => ({ codigo: l.codigo, nombre: l.nombre, unidad: l.unidad, cantidad: redondear(Number(l.cantidad)) }))
        }
      };
    }
  });
}
