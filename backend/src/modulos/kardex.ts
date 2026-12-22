// Kardex valorizado de un producto: entradas, salidas y saldo en unidades y en pesos,
// con el costo promedio ponderado permanente (ver costo_promedio.ts).
//
// - Es de toda la empresa: los traslados no aparecen, porque solo cambian la mercancía de bodega. Por eso el
//   saldo incluye lo que va en camino entre bodegas.
// - El orden es el del historial de la ficha: por fecha y, en la misma fecha, por orden de registro.
// - Los valores en pesos solo los recibe el ADMIN; los demás roles ven el kardex en unidades.
import { z } from 'zod';
import { AUD } from '../auditoria.js';
import { consultar } from '../bd.js';
import { CostoPromedio, SQL_TIPOS_VALORADOS } from '../costo_promedio.js';
import type { Dependencias } from '../dependencias.js';
import { errores } from '../errores.js';
import type { RegistroRutas } from '../http.js';
import { esFechaValida, fechaVista } from '../tiempo.js';
import { numeroOrden, numeroRecepcion } from './compras_comun.js';
import { numeroConteo } from './conteos.js';
import { celdaCsv } from './inventario.js';
import { mapaTransito, productoPorCodigo, redondear } from './inventario_comun.js';
import { DIAS_MAXIMOS, diasDe } from './panel.js';
import { normalizarCodigo } from './productos.js';

const TODOS = ['ADMIN', 'BODEGA', 'CONSULTA'] as const;
export const METODO_KARDEX = 'Promedio ponderado permanente';

export const NOMBRE_TIPO: Record<string, string> = {
  INGRESO: 'Entrada', SALIDA: 'Salida', AJUSTE_POSITIVO: 'Ajuste positivo', AJUSTE_NEGATIVO: 'Ajuste negativo'
};

/** Sin fechas: del 1 del mes en curso a hoy. Máximo 366 días; la fecha final no puede ser futura. */
export function periodoKardex(desde: string | undefined, hasta: string | undefined, hoy: string): { desde: string; hasta: string } {
  const h = (hasta ?? '').trim() || hoy;
  if (!esFechaValida(h)) throw errores.solicitud('Una de las fechas del período no existe. Elíjalas en el calendario.');
  const d = (desde ?? '').trim() || h.slice(0, 8) + '01';
  if (!esFechaValida(d)) throw errores.solicitud('Una de las fechas del período no existe. Elíjalas en el calendario.');
  if (d > h) throw errores.solicitud('La fecha «desde» debe ser antes de la fecha «hasta».');
  if (h > hoy) throw errores.solicitud('La fecha final no puede ser de un día que no ha llegado. Use hoy o una fecha anterior.');
  if (diasDe(d, h) > DIAS_MAXIMOS) throw errores.solicitud(`El período es muy largo: elija como máximo ${DIAS_MAXIMOS} días.`);
  return { desde: d, hasta: h };
}

/** Un movimiento del producto, tal como sale de la base de datos. */
export interface MovimientoKardex {
  fecha: string;
  tipo: string;
  cantidad: number;
  costo: number | null;
  motivo: string | null;
  observaciones: string | null;
  bodega: string;
  recepcion: number | null;
  orden: number | null;
  proveedor: string | null;
  conteo: number | null;
}

export interface FilaKardex {
  fecha: string;
  tipo: string;
  /** Número del documento que originó el movimiento: R-000012 · OC-000034, CF-000003 o vacío. */
  documento: string;
  /** Proveedor de la compra, motivo del ajuste u observaciones. */
  detalle: string;
  bodega: string;
  entrada: number | null;
  salida: number | null;
  costoUnitario: number | null;
  valor: number | null;
  /** true si la entrada trajo su propio costo (las demás se valoran al costo promedio del momento). */
  costoPropio: boolean;
  /** true si con esta entrada el saldo que no tenía costo tomó su costo. */
  saldoValorado: boolean;
  saldo: number;
  costoPromedio: number | null;
  valorSaldo: number | null;
}

export interface Saldo { cantidad: number; costoPromedio: number | null; valor: number | null }

export interface Kardex {
  inicial: Saldo;
  filas: FilaKardex[];
  totales: { entradas: number; salidas: number; valorEntradas: number; valorSalidas: number };
  final: Saldo;
  /** true si algún movimiento del período o algún saldo no tiene costo. */
  sinCosto: boolean;
}

const r2 = (n: number | null) => (n === null ? null : redondear(n));

function documentoDe(m: MovimientoKardex): string {
  if (m.recepcion) return numeroRecepcion(m.recepcion) + (m.orden ? ' · ' + numeroOrden(m.orden) : '');
  if (m.conteo) return numeroConteo(m.conteo);
  return '';
}

function detalleDe(m: MovimientoKardex): string {
  // Las entradas de una recepción traen una observación automática con el número y el proveedor: basta el proveedor
  if (m.recepcion) return m.proveedor ? 'Compra a ' + m.proveedor : '';
  const partes: string[] = [];
  if (m.motivo) partes.push(m.motivo);
  if (m.observaciones) partes.push(m.observaciones);
  return partes.join(' · ');
}

/**
 * Kardex del período a partir de TODOS los movimientos valorables del producto hasta «hasta», ya ordenados por
 * fecha y registro. Los anteriores a «desde» solo forman el saldo inicial (con su costo promedio).
 */
export function calcularKardex(movs: MovimientoKardex[], desde: string): Kardex {
  const cp = new CostoPromedio();
  let inicial: Saldo | null = null;
  const filas: FilaKardex[] = [];
  let entradas = 0, salidas = 0, valorEntradas = 0, valorSalidas = 0;
  let sinCosto = false;
  const saldoActual = (): Saldo => ({ cantidad: redondear(cp.saldo), costoPromedio: r2(cp.promedio), valor: r2(cp.valorSaldo) });

  for (const m of movs) {
    if (m.fecha >= desde && inicial === null) inicial = saldoActual();
    const v = cp.aplicar({ tipo: m.tipo, cantidad: m.cantidad, costo: m.costo });
    if (m.fecha < desde) continue;
    if (v.entra) { entradas += m.cantidad; valorEntradas += v.valor ?? 0; } else { salidas += m.cantidad; valorSalidas += v.valor ?? 0; }
    if (v.valor === null) sinCosto = true;
    filas.push({
      fecha: m.fecha, tipo: m.tipo, documento: documentoDe(m), detalle: detalleDe(m), bodega: m.bodega,
      entrada: v.entra ? redondear(m.cantidad) : null, salida: v.entra ? null : redondear(m.cantidad),
      costoUnitario: r2(v.costoUnitario), valor: r2(v.valor), costoPropio: v.costoPropio, saldoValorado: v.saldoSinCostoValorado,
      saldo: redondear(v.saldo), costoPromedio: r2(v.promedio), valorSaldo: r2(v.valorSaldo)
    });
  }
  inicial ??= saldoActual();
  const final = saldoActual();
  if ((inicial.cantidad !== 0 && inicial.valor === null) || (final.cantidad !== 0 && final.valor === null)) sinCosto = true;
  return {
    inicial, filas, final, sinCosto,
    totales: { entradas: redondear(entradas), salidas: redondear(salidas), valorEntradas: redondear(valorEntradas), valorSalidas: redondear(valorSalidas) }
  };
}

/** Para BODEGA y CONSULTA: el mismo kardex sin ningún valor en pesos (la API no los envía). */
function soloCantidades(k: Kardex) {
  return {
    inicial: { cantidad: k.inicial.cantidad },
    filas: k.filas.map((f) => ({ fecha: f.fecha, tipo: f.tipo, documento: f.documento, detalle: f.detalle, bodega: f.bodega, entrada: f.entrada, salida: f.salida, saldo: f.saldo })),
    totales: { entradas: k.totales.entradas, salidas: k.totales.salidas },
    final: { cantidad: k.final.cantidad }
  };
}

export function rutasKardex(r: RegistroRutas, d: Dependencias): void {
  const { pool, auditor, reloj } = d;

  async function leerKardex(idEmpresa: number, codigo: string, desde?: string, hasta?: string) {
    const periodo = periodoKardex(desde, hasta, reloj.hoy());
    const p = await productoPorCodigo(pool, idEmpresa, normalizarCodigo(codigo));
    if (!p) throw errores.noEncontrado('Ese producto no existe. Revise el código.');
    const filas = await consultar<{
      fecha: string; tipo: string; cantidad: number; costo_unitario: number | null; motivo: string | null; observaciones: string | null;
      bodega: string; recepcion: number | null; orden: number | null; proveedor: string | null; conteo: number | null;
    }>(pool,
      'SELECT m.fecha, m.tipo, m.cantidad, m.costo_unitario, m.motivo, m.observaciones, b.codigo AS bodega, r.numero AS recepcion, ' +
      'o.numero AS orden, pr.nombre AS proveedor, k.numero AS conteo FROM movimientos m JOIN bodegas b ON b.id_bodega = m.id_bodega ' +
      'LEFT JOIN recepciones r ON r.id_recepcion = m.id_recepcion LEFT JOIN ordenes_compra o ON o.id_orden = r.id_orden ' +
      'LEFT JOIN proveedores pr ON pr.id_proveedor = r.id_proveedor LEFT JOIN conteos k ON k.id_conteo = m.id_conteo ' +
      `WHERE m.id_empresa = ? AND m.id_producto = ? AND m.fecha <= ? AND m.tipo IN ${SQL_TIPOS_VALORADOS} ORDER BY m.fecha, m.id_movimiento`,
      [idEmpresa, p.id, periodo.hasta]);
    const kardex = calcularKardex(filas.map((f) => ({
      fecha: f.fecha, tipo: f.tipo, cantidad: Number(f.cantidad), costo: f.costo_unitario === null ? null : Number(f.costo_unitario),
      motivo: f.motivo, observaciones: f.observaciones, bodega: f.bodega, recepcion: f.recepcion, orden: f.orden, proveedor: f.proveedor, conteo: f.conteo
    })), periodo.desde);
    // Lo que va en camino entre bodegas solo se puede decir para hoy
    const enCamino = periodo.hasta === reloj.hoy() ? (await mapaTransito(pool, idEmpresa)).get(p.id) ?? 0 : null;
    return { p, periodo, kardex, enCamino };
  }

  const parametros = z.object({ codigo: z.string().max(200) });
  const consulta = z.object({ desde: z.string().max(20).optional(), hasta: z.string().max(20).optional() });
  const descripcion = 'Sin fechas: del 1 del mes en curso a hoy (máximo 366 días; la fecha final no puede ser futura). ' +
    'Es de toda la empresa: los traslados no aparecen y el saldo incluye lo que va en camino entre bodegas. ' +
    'Método: promedio ponderado permanente (el costo promedio se recalcula con cada entrada que trae su costo; lo demás entra o sale a ese costo). ';

  r.agregar({
    metodo: 'get', ruta: '/productos/:codigo/kardex', etiqueta: 'Productos', acceso: TODOS,
    resumen: 'Kardex valorizado del producto: saldo inicial, entradas, salidas y saldo después de cada movimiento',
    descripcion: descripcion + 'Los costos y valores en pesos solo se envían al rol ADMIN; los demás reciben el kardex en unidades.',
    parametros, consulta,
    async manejador({ parametros: pa, consulta: co, ctx }) {
      const { p, periodo, kardex, enCamino } = await leerKardex(ctx.usuario.idEmpresa, pa.codigo, co.desde, co.hasta);
      const verValores = ctx.usuario.rol === 'ADMIN';
      return {
        ok: true,
        producto: { codigo: p.codigo, nombre: p.nombre, unidad: p.unidad, grupo: p.grupo, activo: p.activo },
        periodo, verValores, metodo: METODO_KARDEX, enCamino,
        ...(verValores ? kardex : soloCantidades(kardex))
      };
    }
  });

  r.agregar({
    metodo: 'get', ruta: '/productos/:codigo/kardex/exportacion', etiqueta: 'Productos', acceso: ['ADMIN', 'BODEGA'], tipoRespuesta: 'archivo',
    resumen: 'Descargar el kardex en CSV (compatible con Excel)',
    descripcion: descripcion + 'Archivo UTF-8 con BOM; para BODEGA, sin las columnas en pesos.',
    parametros, consulta,
    async manejador({ parametros: pa, consulta: co, ctx, res }) {
      const { p, periodo, kardex: k } = await leerKardex(ctx.usuario.idEmpresa, pa.codigo, co.desde, co.hasta);
      const pesos = ctx.usuario.rol === 'ADMIN';
      const n = (v: number | null) => (v === null ? '' : v);
      const columnas = ['Fecha', 'Tipo', 'Documento', 'Detalle', 'Bodega', 'Entrada (cantidad)'];
      if (pesos) columnas.push('Entrada (costo unitario)', 'Entrada (valor)');
      columnas.push('Salida (cantidad)');
      if (pesos) columnas.push('Salida (costo unitario)', 'Salida (valor)');
      columnas.push('Saldo (cantidad)');
      if (pesos) columnas.push('Costo promedio', 'Saldo (valor)', 'Nota');
      let csv = '﻿' + celdaCsv('Kardex de ' + p.codigo + ' · ' + p.nombre + ' (' + p.unidad + ')') + '\n' +
        celdaCsv('Período: ' + fechaVista(periodo.desde) + ' a ' + fechaVista(periodo.hasta) + (pesos ? ' · Método: ' + METODO_KARDEX : '')) + '\n' +
        columnas.map(celdaCsv).join(',') + '\n';
      const fila = (valores: (string | number)[]) => { csv += valores.map((v) => (typeof v === 'number' ? String(v) : celdaCsv(v))).join(',') + '\n'; };
      const saldoInicial: (string | number)[] = [fechaVista(periodo.desde), 'Saldo inicial', '', '', '', ''];
      if (pesos) saldoInicial.push('', '');
      saldoInicial.push('');
      if (pesos) saldoInicial.push('', '');
      saldoInicial.push(k.inicial.cantidad);
      if (pesos) saldoInicial.push(n(k.inicial.costoPromedio), n(k.inicial.valor), '');
      fila(saldoInicial);
      for (const f of k.filas) {
        const v: (string | number)[] = [fechaVista(f.fecha), NOMBRE_TIPO[f.tipo] ?? f.tipo, f.documento, f.detalle, f.bodega, f.entrada === null ? '' : f.entrada];
        if (pesos) v.push(f.entrada === null ? '' : n(f.costoUnitario), f.entrada === null ? '' : n(f.valor));
        v.push(f.salida === null ? '' : f.salida);
        if (pesos) v.push(f.salida === null ? '' : n(f.costoUnitario), f.salida === null ? '' : n(f.valor));
        v.push(f.saldo);
        if (pesos) {
          const nota = f.valor === null ? 'Sin costo todavía'
            : f.saldoValorado ? 'El saldo que no tenía costo tomó este costo'
              : f.entrada !== null && !f.costoPropio ? 'Entró al costo promedio' : '';
          v.push(n(f.costoPromedio), n(f.valorSaldo), nota);
        }
        fila(v);
      }
      const totales: (string | number)[] = ['', 'Totales del período', '', '', '', k.totales.entradas];
      if (pesos) totales.push('', k.totales.valorEntradas);
      totales.push(k.totales.salidas);
      if (pesos) totales.push('', k.totales.valorSalidas);
      totales.push(k.final.cantidad);
      if (pesos) totales.push(n(k.final.costoPromedio), n(k.final.valor), '');
      fila(totales);

      const nombre = 'Kardex_' + p.codigo.replace(/[^A-Za-z0-9_-]/g, '_') + '_' + periodo.desde + '_a_' + periodo.hasta + '.csv';
      await auditor.registrar(ctx.actor, AUD.KARDEX_EXPORTADO, p.codigo, k.filas.length + ' movimientos · ' + fechaVista(periodo.desde) + ' a ' + fechaVista(periodo.hasta));
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
      res.send(csv);
      return undefined;
    }
  });
}
