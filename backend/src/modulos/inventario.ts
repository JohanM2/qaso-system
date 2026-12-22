// Consultas del inventario. Equivale a obtenerStock, obtenerResumen, obtenerAnalisis y exportarStockCSV.
// Cada consulta recibe «bodega» (un código, TODAS o nada = la predeterminada).
// El estado (sin stock, stock bajo) se calcula con el TOTAL de la empresa, porque el stock mínimo es
// del producto y no de cada bodega.
import { z } from 'zod';
import { AUD } from '../auditoria.js';
import { consultar, consultarUno } from '../bd.js';
import type { Dependencias } from '../dependencias.js';
import { errores } from '../errores.js';
import type { RegistroRutas } from '../http.js';
import { esFechaValida } from '../tiempo.js';
import { alcanceLectura, filtroAlcance, type Alcance } from './bodegas_comun.js';
import { mapaPorRecibir } from './compras_comun.js';
import { estadoDe, mapaStockAlcance, mapaTotal, mapaTransito, productos, redondear, stockDe } from './inventario_comun.js';

const TODOS = ['ADMIN', 'BODEGA', 'CONSULTA'] as const;
const consultaBodega = z.object({ bodega: z.string().max(50).optional() });
const DESCRIPCION_BODEGA = '«bodega» es un código de bodega, TODAS (toda la empresa) o nada (la predeterminada).';

/** Celda de CSV segura: escapa comillas y neutraliza fórmulas al abrir en Excel. */
export function celdaCsv(valor: unknown): string {
  let t = valor === null || valor === undefined ? '' : String(valor);
  if (/^[=+\-@\t\r]/.test(t)) t = "'" + t;
  return '"' + t.replace(/"/g, '""') + '"';
}

const etiquetaAlcance = (a: Alcance) => (a.todas ? 'TODAS' : a.bodega.codigo);

export function rutasInventario(r: RegistroRutas, d: Dependencias): void {
  const { pool, auditor, reloj } = d;

  async function stockCompleto(idEmpresa: number, alcance: Alcance) {
    const [mapa, total, transito, porRecibir] = await Promise.all([
      mapaStockAlcance(pool, idEmpresa, alcance),
      mapaTotal(pool, idEmpresa),
      // En una bodega: lo que viene en camino hacia ella. En TODAS: todo lo que está en camino.
      mapaTransito(pool, idEmpresa, alcance.todas ? undefined : alcance.bodega.id),
      // Lo pedido a proveedores que aún no llega (a esa bodega, o a todas)
      mapaPorRecibir(pool, idEmpresa, alcance.todas ? undefined : alcance.bodega.id)
    ]);
    return (await productos(pool, idEmpresa, ' ORDER BY p.nombre')).map((p) => {
      const cantidad = stockDe(mapa, p.id);
      const totalEmpresa = stockDe(total, p.id);
      return {
        codigo: p.codigo, codigoBarras: p.codigoBarras ?? '', nombre: p.nombre, unidad: p.unidad, grupo: p.grupo, stockMin: p.stockMin, cantidad, activo: p.activo,
        total: totalEmpresa, enTransito: transito.get(p.id) ?? 0, porRecibir: porRecibir.get(p.id) ?? 0,
        estado: estadoDe({ activo: p.activo, cantidad: totalEmpresa, stockMin: p.stockMin })
      };
    });
  }

  r.agregar({
    metodo: 'get', ruta: '/stock', etiqueta: 'Inventario', acceso: TODOS,
    resumen: 'Stock de todos los productos (activos e inactivos), ordenado por nombre',
    descripcion: DESCRIPCION_BODEGA + ' «cantidad» es el stock del alcance pedido, «total» el de toda la empresa, «enTransito» lo que viene en camino por traslados y «porRecibir» lo pedido a proveedores que aún no llega.',
    consulta: consultaBodega,
    async manejador({ consulta, ctx }) {
      const e = ctx.usuario.idEmpresa;
      const alcance = await alcanceLectura(d, e, consulta.bodega);
      return { ok: true, bodega: etiquetaAlcance(alcance), productos: await stockCompleto(e, alcance) };
    }
  });

  r.agregar({
    metodo: 'get', ruta: '/resumen', etiqueta: 'Inventario', acceso: TODOS,
    resumen: 'Indicadores del panel: productos, sin stock, stock bajo, inactivos, movimientos y traslados en tránsito',
    descripcion: DESCRIPCION_BODEGA + ' Las alertas (sin stock y stock bajo) siempre usan el total de la empresa.',
    consulta: consultaBodega,
    async manejador({ consulta, ctx }) {
      const e = ctx.usuario.idEmpresa;
      const alcance = await alcanceLectura(d, e, consulta.bodega);
      const fa = filtroAlcance(alcance, 'movimientos');
      const [mapa, total] = await Promise.all([mapaStockAlcance(pool, e, alcance), mapaTotal(pool, e)]);
      let totalProductos = 0, inactivos = 0, sinStock = 0, stockBajo = 0, unidadesTotales = 0;
      for (const p of await productos(pool, e)) {
        if (!p.activo) { inactivos++; continue; }
        totalProductos++;
        const t = stockDe(total, p.id);
        if (t <= 0) sinStock++;
        else if (t <= p.stockMin && p.stockMin > 0) stockBajo++;
        unidadesTotales += stockDe(mapa, p.id);
      }
      const conteos = await consultarUno<{ total: number; mes: number | null }>(pool,
        'SELECT COUNT(*) AS total, SUM(fecha >= DATE_SUB(?, INTERVAL 1 MONTH)) AS mes FROM movimientos WHERE id_empresa = ?' + fa.sql,
        [reloj.hoy(), e, ...fa.params]);
      const transito = await consultarUno<{ n: number }>(pool,
        "SELECT COUNT(*) AS n FROM traslados WHERE id_empresa = ? AND estado = 'EN_TRANSITO'" +
        (alcance.todas ? '' : ' AND (id_bodega_origen = ? OR id_bodega_destino = ?)'),
        alcance.todas ? [e] : [e, alcance.bodega.id, alcance.bodega.id]);
      const compras = await consultarUno<{ n: number }>(pool,
        "SELECT COUNT(*) AS n FROM ordenes_compra WHERE id_empresa = ? AND estado IN ('ENVIADA','PARCIAL')" + (alcance.todas ? '' : ' AND id_bodega = ?'),
        alcance.todas ? [e] : [e, alcance.bodega.id]);
      return {
        ok: true, bodega: etiquetaAlcance(alcance), totalProductos, sinStock, stockBajo, inactivos,
        unidadesTotales: redondear(unidadesTotales),
        totalMovimientos: Number(conteos?.total ?? 0),
        movimientosUltimoMes: Number(conteos?.mes ?? 0),
        trasladosEnTransito: Number(transito?.n ?? 0),
        ordenesPorRecibir: Number(compras?.n ?? 0)
      };
    }
  });

  r.agregar({
    metodo: 'get', ruta: '/analisis', etiqueta: 'Inventario', acceso: TODOS,
    resumen: 'Análisis del período: los 10 productos con más movimiento y el estado por grupo',
    descripcion: DESCRIPCION_BODEGA + ' Con TODAS no se cuentan los traslados, porque solo cambian la mercancía de lugar.',
    consulta: consultaBodega.extend({ desde: z.string().max(20).optional(), hasta: z.string().max(20).optional() }),
    async manejador({ consulta, ctx }) {
      const { desde, hasta } = consulta;
      if (!esFechaValida(desde) || !esFechaValida(hasta)) throw errores.solicitud('Elija la fecha de inicio y la de fin.');
      if (desde > hasta) throw errores.solicitud('La fecha de inicio debe ser antes de la fecha de fin.');
      const e = ctx.usuario.idEmpresa;
      const alcance = await alcanceLectura(d, e, consulta.bodega);
      const fa = filtroAlcance(alcance);
      const sinTraslados = alcance.todas ? " AND m.tipo NOT IN ('TRASLADO_ENTRADA','TRASLADO_SALIDA')" : '';

      const conMovimiento = await consultar<{ codigo: string; nombre: string; unidad: string; activo: number; movimientos: number; entradas: number; salidas: number }>(pool,
        'SELECT p.codigo, p.nombre, un.nombre AS unidad, p.activo, COUNT(*) AS movimientos, ' +
        "SUM(CASE WHEN m.tipo IN ('INGRESO','AJUSTE_POSITIVO','TRASLADO_ENTRADA') THEN m.cantidad ELSE 0 END) AS entradas, " +
        "SUM(CASE WHEN m.tipo IN ('SALIDA','AJUSTE_NEGATIVO','TRASLADO_SALIDA') THEN m.cantidad ELSE 0 END) AS salidas " +
        'FROM movimientos m JOIN productos p ON p.id_producto = m.id_producto JOIN unidades un ON un.id_unidad = p.id_unidad ' +
        'WHERE m.id_empresa = ?' + fa.sql + sinTraslados + ' AND m.fecha BETWEEN ? AND ? ' +
        'GROUP BY p.id_producto, p.codigo, p.nombre, un.nombre, p.activo ORDER BY movimientos DESC, salidas DESC, p.nombre',
        [e, ...fa.params, desde, hasta]);

      const total = await mapaTotal(pool, e);
      const grupos = new Map<string, { grupo: string; productos: number; sinStock: number; stockBajo: number; normales: number }>();
      for (const p of await productos(pool, e, ' AND p.activo = 1')) {
        const g = grupos.get(p.grupo) ?? { grupo: p.grupo, productos: 0, sinStock: 0, stockBajo: 0, normales: 0 };
        grupos.set(p.grupo, g);
        const stock = stockDe(total, p.id);
        g.productos++;
        if (stock <= 0) g.sinStock++;
        else if (stock <= p.stockMin && p.stockMin > 0) g.stockBajo++;
        else g.normales++;
      }
      return {
        ok: true,
        bodega: etiquetaAlcance(alcance),
        productosConMovimiento: conMovimiento.length,
        top: conMovimiento.slice(0, 10).map((f) => ({
          codigo: f.codigo, nombre: f.nombre, unidad: f.unidad, activo: f.activo === 1, movimientos: Number(f.movimientos),
          entradas: redondear(Number(f.entradas)), salidas: redondear(Number(f.salidas))
        })),
        grupos: [...grupos.values()].sort((a, b) => a.grupo.localeCompare(b.grupo, 'es'))
      };
    }
  });

  r.agregar({
    metodo: 'get', ruta: '/stock/exportacion', etiqueta: 'Inventario', acceso: ['ADMIN', 'BODEGA'], tipoRespuesta: 'archivo',
    resumen: 'Descargar el stock en CSV (compatible con Excel)',
    descripcion: 'Archivo UTF-8 con BOM. Los textos que empiezan por =, +, -, @ se neutralizan para que Excel no los ejecute como fórmulas. ' + DESCRIPCION_BODEGA,
    consulta: consultaBodega,
    async manejador({ consulta, ctx, res }) {
      const e = ctx.usuario.idEmpresa;
      const alcance = await alcanceLectura(d, e, consulta.bodega);
      const stock = await stockCompleto(e, alcance);
      if (stock.length === 0) throw errores.noEncontrado('Todavía no hay productos, así que no hay nada que descargar.');
      const bodega = etiquetaAlcance(alcance);
      let csv = '﻿' + 'Código,Nombre,Unidad,Grupo,Stock Mínimo,Stock Actual,Estado,Diferencia,Activo,Bodega,Stock Total Empresa,En Tránsito,Por Recibir\n';
      for (const p of stock) {
        const estado = p.total <= 0 ? 'Sin Stock' : p.total <= p.stockMin && p.stockMin > 0 ? 'Stock Bajo' : 'Normal';
        csv += [celdaCsv(p.codigo), celdaCsv(p.nombre), celdaCsv(p.unidad), celdaCsv(p.grupo), p.stockMin, p.cantidad,
          celdaCsv(estado), redondear(p.total - p.stockMin), celdaCsv(p.activo ? 'SI' : 'NO'), celdaCsv(bodega), p.total, p.enTransito, p.porRecibir].join(',') + '\n';
      }
      const nombre = 'Inventario_' + bodega + '_' + reloj.ahora().replace(' ', '_').replace(/:/g, '-') + '.csv';
      await auditor.registrar(ctx.actor, AUD.EXPORTACION, nombre, stock.length + ' productos · Bodega ' + bodega);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
      res.send(csv);
      return undefined;
    }
  });
}
