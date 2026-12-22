// Panel con indicadores (KPI) y los datos de sus gráficas, en una sola consulta.
import { z } from 'zod';
import { consultar, enLecturaConsistente, type Conexion } from '../bd.js';
import type { Dependencias } from '../dependencias.js';
import { errores } from '../errores.js';
import type { RegistroRutas } from '../http.js';
import { esFechaValida } from '../tiempo.js';
import { CostoPromedio, SQL_TIPOS_VALORADOS } from '../costo_promedio.js';
import { alcanceLectura, bodegasDeEmpresa } from './bodegas_comun.js';
import { productos, redondear, SQL_DELTA, stockDe } from './inventario_comun.js';

const TODOS = ['ADMIN', 'BODEGA', 'CONSULTA'] as const;

export const DIAS_PREDETERMINADOS = 30;
export const DIAS_MAXIMOS = 366;
/** Un producto con stock y sin salidas en estos días es mercancía quieta. */
export const DIAS_SIN_SALIDAS = 90;
/** Un producto «se agota pronto» si al ritmo de salidas del período le alcanza para menos de estos días. */
export const DIAS_COBERTURA_CRITICA = 7;
/** Clasificación ABC: A hasta el 80 % del valor de las salidas, B hasta el 95 % y C el resto. */
export const LIMITE_A = 80;
export const LIMITE_B = 95;
/** Motivos de ajuste negativo que son pérdidas de mercancía. */
export const MOTIVOS_MERMA = ['Daño', 'Vencimiento', 'Pérdida o robo'] as const;

// ---------- Fechas y período ----------

const DIA_MS = 86_400_000;
const aMs = (iso: string) => { const [a, m, d] = iso.split('-').map(Number); return Date.UTC(a, m - 1, d); };
export const sumarDias = (iso: string, n: number) => new Date(aMs(iso) + n * DIA_MS).toISOString().slice(0, 10);
/** Días del período, contando el primero y el último. */
export const diasDe = (desde: string, hasta: string) => Math.round((aMs(hasta) - aMs(desde)) / DIA_MS) + 1;

export type Agrupacion = 'dia' | 'semana' | 'mes';
export interface Periodo {
  desde: string;
  hasta: string;
  dias: number;
  anteriorDesde: string;
  anteriorHasta: string;
  /** Tamaño de cada barra de la gráfica en el tiempo: hasta 31 días, por día; hasta 120, por semana; si no, por mes. */
  agrupacion: Agrupacion;
}

/**
 * Sin fechas: los últimos «dias» días (30 si no se indica) hasta hoy. El período anterior termina el día
 * antes de «desde» y dura lo mismo. Con «dias», la interfaz no necesita saber la fecha del servidor.
 */
export function resolverPeriodo(desde: string | undefined, hasta: string | undefined, hoy: string, ultimosDias = DIAS_PREDETERMINADOS): Periodo {
  if (!Number.isInteger(ultimosDias) || ultimosDias < 1 || ultimosDias > DIAS_MAXIMOS) {
    throw errores.solicitud(`Elija un período de 1 a ${DIAS_MAXIMOS} días.`);
  }
  const h = (hasta ?? '').trim() || hoy;
  if (!esFechaValida(h)) throw errores.solicitud('Una de las fechas del período no existe. Elíjalas en el calendario.');
  const d = (desde ?? '').trim() || sumarDias(h, -(ultimosDias - 1));
  if (!esFechaValida(d)) throw errores.solicitud('Una de las fechas del período no existe. Elíjalas en el calendario.');
  if (d > h) throw errores.solicitud('La fecha «desde» debe ser antes de la fecha «hasta».');
  if (h > hoy) throw errores.solicitud('La fecha final no puede ser de un día que no ha llegado. Use hoy o una fecha anterior.');
  const dias = diasDe(d, h);
  if (dias > DIAS_MAXIMOS) throw errores.solicitud(`El período es muy largo: elija como máximo ${DIAS_MAXIMOS} días.`);
  const anteriorHasta = sumarDias(d, -1);
  return {
    desde: d, hasta: h, dias, anteriorDesde: sumarDias(anteriorHasta, -(dias - 1)), anteriorHasta,
    agrupacion: dias <= 31 ? 'dia' : dias <= 120 ? 'semana' : 'mes'
  };
}

/** Primer día de la barra a la que pertenece una fecha (el día, el lunes de su semana o el 1 del mes), nunca antes de «desde». */
export function inicioCubeta(fecha: string, p: Pick<Periodo, 'desde' | 'agrupacion'>): string {
  let inicio = fecha;
  if (p.agrupacion === 'semana') inicio = sumarDias(fecha, -((new Date(aMs(fecha)).getUTCDay() + 6) % 7));
  else if (p.agrupacion === 'mes') inicio = fecha.slice(0, 8) + '01';
  return inicio < p.desde ? p.desde : inicio;
}

/** Inicio de cada barra del período, en orden (también las que no tienen movimientos). */
export function cubetas(p: Pick<Periodo, 'desde' | 'hasta' | 'agrupacion'>): string[] {
  const r: string[] = [];
  for (let f = p.desde; f <= p.hasta; f = sumarDias(f, 1)) {
    const c = inicioCubeta(f, p);
    if (r[r.length - 1] !== c) r.push(c);
  }
  return r;
}

// ---------- Cálculos ----------

const r1 = (n: number) => Math.round(n * 10) / 10;
/** Porcentaje con un decimal; null si no hay base para calcularlo. */
export const porcentaje = (parte: number, total: number) => (total > 0 ? r1((parte / total) * 100) : null);

export type Clase = 'A' | 'B' | 'C';
/**
 * Clasificación ABC (principio de Pareto): de mayor a menor valor, un producto es A si lo acumulado
 * ANTES de él es menor que el 80 % del total, B si es menor que el 95 % y C en otro caso. Así el
 * producto que cruza el 80 % todavía es A, y siempre hay al menos un A.
 */
export function clasificarAbc<T extends { codigo: string; valor: number }>(items: T[]): (T & { porcentaje: number; acumulado: number; clase: Clase })[] {
  const orden = items.filter((i) => i.valor > 0).sort((a, b) => b.valor - a.valor || a.codigo.localeCompare(b.codigo, 'es'));
  const total = orden.reduce((s, i) => s + i.valor, 0);
  let previo = 0;
  return orden.map((i) => {
    const clase: Clase = previo * 100 < LIMITE_A * total ? 'A' : previo * 100 < LIMITE_B * total ? 'B' : 'C';
    previo += i.valor;
    return { ...i, porcentaje: r1((i.valor / total) * 100), acumulado: r1((previo / total) * 100), clase };
  });
}

/** Rotación del inventario = costo de las salidas ÷ valor promedio del inventario ((inicial + final) ÷ 2). Sin redondear. */
export function rotacion(costoSalidas: number, valorInicial: number, valorFinal: number): number | null {
  const promedio = (valorInicial + valorFinal) / 2;
  return promedio > 0 ? costoSalidas / promedio : null;
}
/** Días de inventario = días del período ÷ rotación (cuántos días duraría el inventario promedio al ritmo de salidas). */
export const diasInventario = (dias: number, rot: number | null) => (rot ? r1(dias / rot) : null);

interface Acumulado {
  entradas: number; salidas: number; valorEntradas: number; valorSalidas: number; mermas: number; valorMermas: number;
  salidasProducto: Map<number, number>;
  /** Valor de las salidas de cada producto, cada una al costo promedio de su momento. */
  valorSalidasProducto: Map<number, number>;
  /** Productos con al menos una salida que tenía costo (las de antes de su primera compra con costo no tienen valor). */
  salidasConCosto: Set<number>;
  motivos: Map<string, { unidades: number; valor: number }>;
}
const acumuladoVacio = (): Acumulado => ({
  entradas: 0, salidas: 0, valorEntradas: 0, valorSalidas: 0, mermas: 0, valorMermas: 0,
  salidasProducto: new Map(), valorSalidasProducto: new Map(), salidasConCosto: new Set(),
  motivos: new Map(MOTIVOS_MERMA.map((m) => [m, { unidades: 0, valor: 0 }]))
});
const sumar = (mapa: Map<number, number>, id: number, n: number) => mapa.set(id, (mapa.get(id) ?? 0) + n);

interface FilaOrden { id_orden: number; estado: string; fecha_esperada: string | null; enviada: string | null; cerrada: string | null; primera: string | null; ultima: string | null }

async function calcularPanel(d: Dependencias, c: Conexion, e: number, codigoBodega: string | undefined, p: Periodo, verValores: boolean) {
  const alcance = await alcanceLectura(d, e, codigoBodega, c);
  const idBodega = alcance.todas ? null : alcance.bodega.id;
  const fb = idBodega ? ' AND m.id_bodega = ?' : '';
  const pb = idBodega ? [idBodega] : [];
  // Tres fechas de corte: fin del período (0), fin del período anterior (1) y el día antes del período anterior (2)
  const cortes = [p.hasta, p.anteriorHasta, sumarDias(p.anteriorDesde, -1)] as const;
  const lista = await productos(c, e);
  const porId = new Map(lista.map((x) => [x.id, x]));

  // 1. Costo promedio ponderado permanente de cada producto, recorriendo sus movimientos en orden (como el kardex):
  //    da el costo en cada fecha de corte y el valor de cada movimiento al costo de su momento. En la misma pasada
  //    se suman las entradas, salidas y mermas de los dos períodos y las barras de la gráfica.
  const filasValor = await consultar<{ id_producto: number; id_bodega: number; fecha: string; tipo: string; cantidad: number; costo_unitario: number | null; motivo: string | null }>(c,
    'SELECT m.id_producto, m.id_bodega, m.fecha, m.tipo, m.cantidad, m.costo_unitario, m.motivo FROM movimientos m ' +
    `WHERE m.id_empresa = ? AND m.fecha <= ? AND m.tipo IN ${SQL_TIPOS_VALORADOS} ORDER BY m.id_producto, m.fecha, m.id_movimiento`,
    [e, p.hasta]);
  const costo = [new Map<number, number>(), new Map<number, number>(), new Map<number, number>()];
  const acum = [acumuladoVacio(), acumuladoVacio()];
  const serie = new Map(cubetas(p).map((inicio) => [inicio, { inicio, entradas: 0, salidas: 0, valorEntradas: 0, valorSalidas: 0 }]));
  let cp = new CostoPromedio();
  let productoActual = -1;
  for (const f of filasValor) {
    if (f.id_producto !== productoActual) { cp = new CostoPromedio(); productoActual = f.id_producto; }
    const q = Number(f.cantidad);
    const v = cp.aplicar({ tipo: f.tipo, cantidad: q, costo: f.costo_unitario === null ? null : Number(f.costo_unitario) });
    if (v.promedio !== null) for (let k = 0; k < 3; k++) if (f.fecha <= cortes[k]) costo[k].set(f.id_producto, v.promedio);
    // Entradas, salidas y mermas: solo los dos períodos y, si se eligió una bodega, solo los de esa bodega
    if (f.fecha < p.anteriorDesde || (idBodega && f.id_bodega !== idBodega)) continue;
    const valor = v.valor ?? 0;
    const k = f.fecha >= p.desde ? 0 : 1;
    const a = acum[k];
    if (f.tipo === 'INGRESO') { a.entradas += q; a.valorEntradas += valor; }
    else if (f.tipo === 'SALIDA') {
      a.salidas += q; a.valorSalidas += valor;
      sumar(a.salidasProducto, f.id_producto, q);
      sumar(a.valorSalidasProducto, f.id_producto, valor);
      if (v.valor !== null) a.salidasConCosto.add(f.id_producto);
    } else if (f.tipo === 'AJUSTE_NEGATIVO') {
      const m = a.motivos.get(f.motivo ?? '');
      if (m) { m.unidades += q; m.valor += valor; a.mermas += q; a.valorMermas += valor; }
    }
    if (k === 0 && (f.tipo === 'INGRESO' || f.tipo === 'SALIDA')) {
      const b = serie.get(inicioCubeta(f.fecha, p))!;
      if (f.tipo === 'INGRESO') { b.entradas += q; b.valorEntradas += valor; } else { b.salidas += q; b.valorSalidas += valor; }
    }
  }

  // 2. Stock de cada bodega y producto en cada fecha de corte (nunca negativo), el stock de hoy
  //    y el primer movimiento. Una sola lectura de los movimientos; el stock de hoy no usa la vista v_stock_producto,
  //    porque la prueba de carga mostró que, con las estadísticas de MySQL desactualizadas, esa vista tardaba 3 s.
  const filasStock = await consultar<{ id_bodega: number; id_producto: number; hoy: number; s0: number; s1: number; s2: number; primera: string }>(c,
    `SELECT m.id_bodega, m.id_producto, SUM(${SQL_DELTA}) AS hoy, ` +
    [0, 1, 2].map((i) => `SUM(CASE WHEN m.fecha <= ? THEN ${SQL_DELTA} ELSE 0 END) AS s${i}`).join(', ') +
    ', MIN(m.fecha) AS primera FROM movimientos m WHERE m.id_empresa = ? GROUP BY m.id_bodega, m.id_producto',
    [cortes[0], cortes[1], cortes[2], e]);
  const stock = [new Map<number, number>(), new Map<number, number>(), new Map<number, number>()];
  const primera = new Map<number, string>();
  const valorBodega = new Map<number, number>();
  /** Stock de hoy de toda la empresa (para el estado por grupo, igual que las alertas). */
  const totalHoy = new Map<number, number>();
  for (const f of filasStock) {
    totalHoy.set(f.id_producto, (totalHoy.get(f.id_producto) ?? 0) + Number(f.hoy));
    const s = [f.s0, f.s1, f.s2].map((v) => Math.max(0, redondear(Number(v))));
    valorBodega.set(f.id_bodega, (valorBodega.get(f.id_bodega) ?? 0) + s[0] * (costo[0].get(f.id_producto) ?? 0));
    if (idBodega && f.id_bodega !== idBodega) continue;
    s.forEach((v, i) => stock[i].set(f.id_producto, (stock[i].get(f.id_producto) ?? 0) + v));
    const pr = primera.get(f.id_producto);
    if (!pr || f.primera < pr) primera.set(f.id_producto, f.primera);
  }
  const valorEn = (k: 0 | 1 | 2) => { let v = 0; for (const [id, s] of stock[k]) v += s * (costo[k].get(id) ?? 0); return v; };
  const valores = [valorEn(0), valorEn(1), valorEn(2)];

  // 3. Última salida de cada producto hasta el fin de cada período (mercancía quieta)
  const filasUltima = await consultar<{ id_producto: number; u0: string; u1: string | null }>(c,
    'SELECT m.id_producto, MAX(m.fecha) AS u0, MAX(CASE WHEN m.fecha <= ? THEN m.fecha END) AS u1 FROM movimientos m ' +
    "WHERE m.id_empresa = ?" + fb + " AND m.tipo = 'SALIDA' AND m.fecha <= ? GROUP BY m.id_producto",
    [p.anteriorHasta, e, ...pb, p.hasta]);
  const ultima = [new Map(filasUltima.map((f) => [f.id_producto, f.u0])), new Map(filasUltima.filter((f) => f.u1).map((f) => [f.id_producto, f.u1!]))];
  /** Activos con stock, que ya estaban en el inventario hace 90 días y no tuvieron salidas en esos 90 días. */
  function quietos(k: 0 | 1) {
    const inicioVentana = sumarDias(cortes[k], -(DIAS_SIN_SALIDAS - 1));
    let productosQuietos = 0, valor = 0;
    for (const [id, s] of stock[k]) {
      const x = porId.get(id);
      if (!x?.activo || s <= 0 || (primera.get(id) ?? '9999') >= inicioVentana) continue;
      const u = ultima[k].get(id);
      if (u && u >= inicioVentana) continue;
      productosQuietos++;
      valor += s * (costo[k].get(id) ?? 0);
    }
    return { productos: productosQuietos, valor };
  }
  /** Activos con stock y salidas en el período a los que, a ese ritmo, les alcanza para menos de 7 días. */
  function porAgotarse(k: 0 | 1): number {
    let n = 0;
    for (const [id, q] of acum[k].salidasProducto) {
      const s = stock[k].get(id) ?? 0;
      if (porId.get(id)?.activo && s > 0 && s / (q / p.dias) < DIAS_COBERTURA_CRITICA) n++;
    }
    return n;
  }

  // 4. Exactitud del inventario: líneas de los conteos aplicados en cada período cuyo conteo coincidió con el sistema
  const filasConteo = await consultar<{ actual: number; conteos: number; lineas: number; exactas: number }>(c,
    'SELECT (k.aplicado_en >= ?) AS actual, COUNT(DISTINCT k.id_conteo) AS conteos, COUNT(*) AS lineas, SUM(d.cantidad = d.stock_sistema) AS exactas ' +
    'FROM conteos k JOIN conteos_detalle d ON d.id_conteo = k.id_conteo WHERE k.id_empresa = ?' + (idBodega ? ' AND k.id_bodega = ?' : '') +
    " AND k.estado = 'APLICADO' AND k.aplicado_en >= ? AND k.aplicado_en < ? GROUP BY actual",
    [p.desde + ' 00:00:00', e, ...pb, p.anteriorDesde + ' 00:00:00', sumarDias(p.hasta, 1) + ' 00:00:00']);
  const conteo = [0, 1].map((k) => filasConteo.find((f) => (Number(f.actual) === 1 ? 0 : 1) === k) ?? { conteos: 0, lineas: 0, exactas: 0 });

  // 5. Cumplimiento de proveedores: órdenes que terminaron en cada período (recibidas completas o cerradas con faltantes)
  const fo = idBodega ? ' AND o.id_bodega = ?' : '';
  const filasOrden = await consultar<FilaOrden>(c,
    'SELECT o.id_orden, o.estado, o.fecha_esperada, DATE(o.enviado_en) AS enviada, DATE(o.cerrado_en) AS cerrada, MIN(r.fecha) AS primera, MAX(r.fecha) AS ultima ' +
    "FROM ordenes_compra o LEFT JOIN recepciones r ON r.id_orden = o.id_orden WHERE o.id_empresa = ?" + fo +
    " AND o.estado IN ('RECIBIDA','CERRADA') GROUP BY o.id_orden", [e, ...pb]);
  const filasLinea = await consultar<{ id_orden: number; pedido: number; recibido: number }>(c,
    'SELECT d.id_orden, d.cantidad AS pedido, COALESCE(SUM(rd.cantidad), 0) AS recibido FROM ordenes_compra_detalle d ' +
    'JOIN ordenes_compra o ON o.id_orden = d.id_orden LEFT JOIN recepciones_detalle rd ON rd.id_detalle_orden = d.id_detalle ' +
    "WHERE d.id_empresa = ?" + fo + " AND o.estado IN ('RECIBIDA','CERRADA') GROUP BY d.id_detalle", [e, ...pb]);
  function proveedores(k: 0 | 1) {
    const [ini, fin] = k === 0 ? [p.desde, p.hasta] : [p.anteriorDesde, p.anteriorHasta];
    const ordenes = filasOrden.filter((o) => { const f = o.estado === 'RECIBIDA' ? o.ultima : o.cerrada; return !!f && f >= ini && f <= fin; });
    const ids = new Set(ordenes.map((o) => o.id_orden));
    const lineas = filasLinea.filter((l) => ids.has(l.id_orden));
    const conFecha = ordenes.filter((o) => o.fecha_esperada);
    const otif = conFecha.filter((o) => o.estado === 'RECIBIDA' && o.ultima! <= o.fecha_esperada!).length;
    const entregas = ordenes.filter((o) => o.primera && o.enviada).map((o) => diasDe(o.enviada!, o.primera!) - 1);
    return {
      ordenes: ordenes.length,
      otif: porcentaje(otif, conFecha.length),
      lineasCompletas: porcentaje(lineas.filter((l) => redondear(Number(l.recibido)) >= redondear(Number(l.pedido))).length, lineas.length),
      diasEntrega: entregas.length ? r1(entregas.reduce((s, x) => s + x, 0) / entregas.length) : null
    };
  }
  const prov = [proveedores(0), proveedores(1)];

  // 6. Estado actual por grupo (productos activos, con el total de la empresa)
  const grupos = new Map<string, { grupo: string; normales: number; stockBajo: number; sinStock: number }>();
  for (const x of lista) {
    if (!x.activo) continue;
    const g = grupos.get(x.grupo) ?? { grupo: x.grupo, normales: 0, stockBajo: 0, sinStock: 0 };
    grupos.set(x.grupo, g);
    const s = stockDe(totalHoy, x.id);
    if (s <= 0) g.sinStock++;
    else if (s <= x.stockMin && x.stockMin > 0) g.stockBajo++;
    else g.normales++;
  }

  // ---------- Respuesta ----------
  const par = <T>(a: T, b: T) => ({ actual: a, anterior: b });
  const q = [quietos(0), quietos(1)];
  const topSalidas = [...acum[0].salidasProducto]
    .map(([id, cantidad]) => ({ x: porId.get(id)!, cantidad }))
    .sort((a, b) => b.cantidad - a.cantidad || a.x.codigo.localeCompare(b.x.codigo, 'es'))
    .slice(0, 10)
    .map(({ x, cantidad }) => {
      const s = stock[0].get(x.id) ?? 0;
      return {
        codigo: x.codigo, nombre: x.nombre, unidad: x.unidad, activo: x.activo, cantidad: redondear(cantidad), stock: redondear(s),
        cobertura: r1(s / (cantidad / p.dias)),
        ...(verValores ? { valor: redondear(acum[0].valorSalidasProducto.get(x.id) ?? 0) } : {})
      };
    });

  const respuesta = {
    ok: true as const,
    bodega: alcance.todas ? 'TODAS' : alcance.bodega.codigo,
    periodo: p,
    verValores,
    indicadores: {
      entradas: par(redondear(acum[0].entradas), redondear(acum[1].entradas)),
      salidas: par(redondear(acum[0].salidas), redondear(acum[1].salidas)),
      porAgotarse: par(porAgotarse(0), porAgotarse(1)),
      sinSalidas: par(q[0].productos, q[1].productos),
      mermas: par(redondear(acum[0].mermas), redondear(acum[1].mermas)),
      exactitud: par(porcentaje(Number(conteo[0].exactas), Number(conteo[0].lineas)), porcentaje(Number(conteo[1].exactas), Number(conteo[1].lineas))),
      conteosAplicados: par(Number(conteo[0].conteos), Number(conteo[1].conteos)),
      productosContados: par(Number(conteo[0].lineas), Number(conteo[1].lineas)),
      ordenesTerminadas: par(prov[0].ordenes, prov[1].ordenes),
      otif: par(prov[0].otif, prov[1].otif),
      lineasCompletas: par(prov[0].lineasCompletas, prov[1].lineasCompletas),
      diasEntrega: par(prov[0].diasEntrega, prov[1].diasEntrega)
    },
    mermasPorMotivo: [...acum[0].motivos].map(([motivo, m]) => ({ motivo, unidades: redondear(m.unidades), ...(verValores ? { valor: redondear(m.valor) } : {}) })),
    serie: [...serie.values()].map((b) => ({
      inicio: b.inicio, entradas: redondear(b.entradas), salidas: redondear(b.salidas),
      ...(verValores ? { valorEntradas: redondear(b.valorEntradas), valorSalidas: redondear(b.valorSalidas) } : {})
    })),
    topSalidas,
    grupos: [...grupos.values()].sort((a, b) => a.grupo.localeCompare(b.grupo, 'es'))
  };
  if (!verValores) return respuesta;

  // Solo ADMIN: valores en pesos
  const rot = [rotacion(acum[0].valorSalidas, valores[1], valores[0]), rotacion(acum[1].valorSalidas, valores[2], valores[1])];
  const sinCosto = [...stock[0]].filter(([id, s]) => s > 0 && !costo[0].has(id)).length;
  // Se clasifica con las salidas que tenían costo; un producto cuyas salidas del período no tenían costo todavía
  // (antes de su primera compra con costo) no se clasifica y se cuenta en «sinCosto»
  const candidatos = [...acum[0].salidasProducto].map(([id, cantidad]) => ({ x: porId.get(id)!, cantidad, conCosto: acum[0].salidasConCosto.has(id) }));
  const abc = clasificarAbc(candidatos.filter((k) => k.conCosto).map(({ x, cantidad }) => ({
    codigo: x.codigo, nombre: x.nombre, unidad: x.unidad, cantidad: redondear(cantidad), valor: redondear(acum[0].valorSalidasProducto.get(x.id) ?? 0)
  })));
  const resumenAbc = (['A', 'B', 'C'] as const).map((clase) => {
    const de = abc.filter((i) => i.clase === clase);
    const valor = de.reduce((s, i) => s + i.valor, 0);
    return { clase, productos: de.length, valor: redondear(valor), porcentaje: porcentaje(valor, abc.reduce((s, i) => s + i.valor, 0)) ?? 0 };
  });
  const valorGrupo = new Map<string, number>();
  for (const [id, s] of stock[0]) {
    const g = porId.get(id)!.grupo;
    valorGrupo.set(g, (valorGrupo.get(g) ?? 0) + s * (costo[0].get(id) ?? 0));
  }
  const bodegas = await bodegasDeEmpresa(c, e);

  return {
    ...respuesta,
    valores: {
      inventario: par(redondear(valores[0]), redondear(valores[1])),
      productosSinCosto: sinCosto,
      entradas: par(redondear(acum[0].valorEntradas), redondear(acum[1].valorEntradas)),
      costoSalidas: par(redondear(acum[0].valorSalidas), redondear(acum[1].valorSalidas)),
      rotacion: par(rot[0] === null ? null : redondear(rot[0]), rot[1] === null ? null : redondear(rot[1])),
      diasInventario: par(diasInventario(p.dias, rot[0]), diasInventario(p.dias, rot[1])),
      mermas: par(redondear(acum[0].valorMermas), redondear(acum[1].valorMermas)),
      sinSalidas: par(redondear(q[0].valor), redondear(q[1].valor))
    },
    // «sinCosto»: productos con salidas en el período que no se pueden clasificar porque nunca entraron con costo
    abc: { productos: abc, resumen: resumenAbc, sinCosto: candidatos.filter((k) => !k.conCosto).length },
    valorPorBodega: bodegas
      .filter((b) => b.activo || (valorBodega.get(b.id) ?? 0) > 0)
      .map((b) => ({ codigo: b.codigo, nombre: b.nombre, valor: redondear(valorBodega.get(b.id) ?? 0) })),
    valorPorGrupo: [...valorGrupo].filter(([, v]) => v > 0).map(([grupo, v]) => ({ grupo, valor: redondear(v) }))
      .sort((a, b) => b.valor - a.valor || a.grupo.localeCompare(b.grupo, 'es'))
  };
}

export function rutasPanel(r: RegistroRutas, d: Dependencias): void {
  r.agregar({
    metodo: 'get', ruta: '/panel', etiqueta: 'Panel', acceso: TODOS,
    resumen: 'Indicadores del panel y datos de sus gráficas, comparados con el período anterior de la misma duración',
    descripcion: 'Sin fechas: los últimos «dias» días hasta hoy (30 si no se indica; máximo 366 días; la fecha final no puede ser futura). ' +
      '«bodega» es un código, TODAS o nada (la predeterminada). Entradas = ingresos; salidas = salidas; los traslados no cuentan. ' +
      'Costo de un producto = promedio ponderado permanente (el mismo del kardex); cada movimiento se valora al costo de su momento. ' +
      'Los valores en pesos («valores», «abc», «valorPorBodega», «valorPorGrupo» y los campos «valor…») solo se envían al rol ADMIN.',
    consulta: z.object({
      bodega: z.string().max(50).optional(), desde: z.string().max(20).optional(), hasta: z.string().max(20).optional(),
      dias: z.string().regex(/^\d{1,3}$/, 'Debe ser un número de días.').optional()
    }),
    async manejador({ consulta, ctx }) {
      const p = resolverPeriodo(consulta.desde, consulta.hasta, d.reloj.hoy(), consulta.dias === undefined ? undefined : Number(consulta.dias));
      return enLecturaConsistente(d.pool, (c) => calcularPanel(d, c, ctx.usuario.idEmpresa, consulta.bodega, p, ctx.usuario.rol === 'ADMIN'));
    }
  });
}
