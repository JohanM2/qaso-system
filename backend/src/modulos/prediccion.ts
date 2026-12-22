// Pronóstico de demanda por producto y pedido sugerido.
//
// - La demanda de un producto es lo que salió (movimientos SALIDA) de toda la empresa, sumado por semana
//   (de lunes a domingo). Los traslados y los ajustes no cuentan, igual que en el Panel.
// - La serie empieza en la semana del primer movimiento del producto (antes no existía) y termina en la última
//   semana completa: la semana actual todavía no termina. Se usan como máximo las últimas 156 semanas.
// - El pronóstico no se guarda: se calcula al consultar, como el stock (src/prediccion/pronostico.ts).
// - Pedido sugerido: política de revisión periódica (src/prediccion/reposicion.ts) con el total de la empresa,
//   como las alertas de stock mínimo. Para el stock de seguridad se usa la mayor entre la desviación
//   de los errores dentro de la muestra y la de la validación: la evaluación con datos reales mostró que la
//   primera sola se queda corta (evaluacion/resultados/evaluacion.txt, sección 8).
// - Tiempo de entrega de cada proveedor: promedio de sus últimas 10 órdenes recibidas (del envío a la primera
//   recepción); si no hay, los días acordados; si tampoco, 7 días.
// - Los valores en pesos solo se envían al ADMIN. Solo el ADMIN crea las órdenes, en
//   BORRADOR: nunca se envían solas.
import { z } from 'zod';
import { consultar, enLecturaConsistente, enTransaccion, type Ejecutor } from '../bd.js';
import type { Dependencias } from '../dependencias.js';
import { errores } from '../errores.js';
import type { RegistroRutas } from '../http.js';
import { NOMBRE_CLASE } from '../prediccion/clasificacion.js';
import { normalInversa } from '../prediccion/estadistica.js';
import { NOMBRE_MODELO, type Parametros } from '../prediccion/modelos.js';
import { HORIZONTE, MAXIMO_SEMANAS, pronosticar, type ResultadoModelo } from '../prediccion/pronostico.js';
import { calcularReposicion, DIAS_ENTREGA_PREDETERMINADOS, horizonteNecesario } from '../prediccion/reposicion.js';
import { insertarOrden, validarOrden } from './compras.js';
import { MAX_LINEAS_COMPRA, mapaPorRecibir } from './compras_comun.js';
import { leerParametrosReposicion, parametrosReposicion, type ParametrosReposicion } from './empresas.js';
import { mapaTotal, mapaTransito, productoPorCodigo, productos, redondear, stockDe, type Producto } from './inventario_comun.js';
import { normalizarCodigo } from './productos.js';

const TODOS = ['ADMIN', 'BODEGA', 'CONSULTA'] as const;
/** Órdenes recientes de un proveedor con las que se mide su tiempo de entrega. */
export const ORDENES_TIEMPO_ENTREGA = 10;
/** Semanas de historia que se devuelven para la gráfica de la ficha. */
export const SEMANAS_GRAFICA = 52;
/** El rango probable de cada semana cubre el 80 % central (z = 1,2816). */
const Z_RANGO = normalInversa(0.9);

// ---------- Semanas ----------

const DIA_MS = 86_400_000;
const aMs = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
const aIso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const sumarDias = (iso: string, n: number) => aIso(aMs(iso) + n * DIA_MS);
/** Lunes de la semana de una fecha. */
export const lunesDe = (iso: string) => sumarDias(iso, -((new Date(aMs(iso)).getUTCDay() + 6) % 7));

/** Semana actual (incompleta, no cuenta), última semana completa y primera semana que se usa. */
export function ventanaSemanas(hoy: string) {
  const actual = lunesDe(hoy);
  return { actual, ultima: sumarDias(actual, -7), desde: sumarDias(actual, -7 * MAXIMO_SEMANAS) };
}

export interface SerieProducto {
  /** Lunes de la primera semana de la serie. */
  inicio: string;
  valores: number[];
}

/**
 * Salidas por semana de los productos de la empresa (o de uno solo), desde la semana de su primer movimiento
 * hasta la última semana completa. Un producto sin movimientos anteriores a esta semana no aparece.
 */
export async function seriesSemanales(ej: Ejecutor, idEmpresa: number, hoy: string, idProducto?: number): Promise<Map<number, SerieProducto>> {
  const { actual, ultima, desde } = ventanaSemanas(hoy);
  const filtro = idProducto ? ' AND id_producto = ?' : '';
  const extra = idProducto ? [idProducto] : [];
  const primeros = await consultar<{ id_producto: number; primera: string }>(ej,
    'SELECT id_producto, MIN(fecha) AS primera FROM movimientos WHERE id_empresa = ? AND fecha < ?' + filtro + ' GROUP BY id_producto',
    [idEmpresa, actual, ...extra]);
  // Índice ix_mov_tipo_fecha (migración 010)
  const salidas = await consultar<{ id_producto: number; semana: string; cantidad: number }>(ej,
    "SELECT id_producto, DATE_SUB(fecha, INTERVAL WEEKDAY(fecha) DAY) AS semana, SUM(cantidad) AS cantidad FROM movimientos " +
    "WHERE id_empresa = ? AND tipo = 'SALIDA' AND fecha >= ? AND fecha < ?" + filtro + ' GROUP BY id_producto, semana',
    [idEmpresa, desde, actual, ...extra]);
  const series = new Map<number, SerieProducto>();
  for (const f of primeros) {
    const inicio = lunesDe(f.primera) < desde ? desde : lunesDe(f.primera);
    const semanas = Math.round((aMs(ultima) - aMs(inicio)) / (7 * DIA_MS)) + 1;
    series.set(f.id_producto, { inicio, valores: new Array(Math.max(0, semanas)).fill(0) });
  }
  for (const f of salidas) {
    const s = series.get(f.id_producto);
    if (!s) continue;
    const i = Math.round((aMs(f.semana) - aMs(s.inicio)) / (7 * DIA_MS));
    if (i >= 0 && i < s.valores.length) s.valores[i] = redondear(s.valores[i] + Number(f.cantidad));
  }
  return series;
}

/** Desviación que se usa para el rango probable y el stock de seguridad: la mayor entre la de la muestra y la de validación. */
export const sigmaDe = (m: ResultadoModelo) => Math.max(m.sigma, m.sigmaValidacion ?? 0);

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const parametrosVisibles = (p: Parametros) => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, r3(v as number)]));

// ---------- Proveedores: habitual, tiempo de entrega y último costo ----------

interface FilaProveedor { id_proveedor: number; nombre: string; nit: string | null; activo: number; dias_entrega: number | null }
export type OrigenEntrega = 'HISTORIA' | 'ACORDADO' | 'PREDETERMINADO';

async function datosCompra(ej: Ejecutor, e: number) {
  const [proveedores, recibidos, pedidos, entregas] = [
    await consultar<FilaProveedor>(ej, 'SELECT id_proveedor, nombre, nit, activo, dias_entrega FROM proveedores WHERE id_empresa = ?', [e]),
    // Proveedor y costo de la recepción más reciente de cada producto (incluye las compras directas)
    await consultar<{ id_producto: number; id_proveedor: number; costo: number }>(ej,
      'SELECT id_producto, id_proveedor, costo FROM (SELECT rd.id_producto, r.id_proveedor, rd.costo_unitario AS costo, ' +
      'ROW_NUMBER() OVER (PARTITION BY rd.id_producto ORDER BY r.fecha DESC, r.id_recepcion DESC) AS n ' +
      'FROM recepciones_detalle rd JOIN recepciones r ON r.id_empresa = rd.id_empresa AND r.id_recepcion = rd.id_recepcion WHERE rd.id_empresa = ?) x WHERE n = 1', [e]),
    // Si nunca se ha recibido: el de la orden más reciente que no se anuló
    await consultar<{ id_producto: number; id_proveedor: number; costo: number }>(ej,
      'SELECT id_producto, id_proveedor, costo FROM (SELECT d.id_producto, o.id_proveedor, d.costo_unitario AS costo, ' +
      'ROW_NUMBER() OVER (PARTITION BY d.id_producto ORDER BY o.fecha DESC, o.id_orden DESC) AS n ' +
      "FROM ordenes_compra_detalle d JOIN ordenes_compra o ON o.id_empresa = d.id_empresa AND o.id_orden = d.id_orden WHERE d.id_empresa = ? AND o.estado <> 'ANULADA') x WHERE n = 1", [e]),
    // Días desde el envío de cada orden hasta su primera recepción
    await consultar<{ id_proveedor: number; dias: number; enviado: string }>(ej,
      'SELECT o.id_proveedor, DATEDIFF(MIN(r.fecha), DATE(o.enviado_en)) AS dias, o.enviado_en AS enviado ' +
      'FROM ordenes_compra o JOIN recepciones r ON r.id_empresa = o.id_empresa AND r.id_orden = o.id_orden ' +
      'WHERE o.id_empresa = ? AND o.enviado_en IS NOT NULL GROUP BY o.id_orden, o.id_proveedor, o.enviado_en', [e])
  ];
  // Lo que ya está en órdenes en BORRADOR (no cuenta como por recibir hasta que se envían, pero se avisa)
  const borradores = await consultar<{ id_producto: number; cantidad: number }>(ej,
    "SELECT d.id_producto, SUM(d.cantidad) AS cantidad FROM ordenes_compra_detalle d JOIN ordenes_compra o ON o.id_empresa = d.id_empresa AND o.id_orden = d.id_orden " +
    "WHERE d.id_empresa = ? AND o.estado = 'BORRADOR' GROUP BY d.id_producto", [e]);
  const enBorrador = new Map(borradores.map((f) => [f.id_producto, redondear(Number(f.cantidad))]));
  const habitual = new Map<number, { idProveedor: number; costo: number }>();
  for (const f of [...pedidos, ...recibidos]) habitual.set(f.id_producto, { idProveedor: f.id_proveedor, costo: Number(f.costo) });
  const porProveedor = new Map<number, { dias: number; enviado: string }[]>();
  for (const f of entregas) {
    const lista = porProveedor.get(f.id_proveedor) ?? [];
    lista.push({ dias: Math.max(0, Number(f.dias)), enviado: f.enviado });
    porProveedor.set(f.id_proveedor, lista);
  }
  const proveedores2 = new Map(proveedores.map((p) => {
    const recientes = (porProveedor.get(p.id_proveedor) ?? []).sort((a, b) => (a.enviado < b.enviado ? 1 : -1)).slice(0, ORDENES_TIEMPO_ENTREGA);
    const entrega = recientes.length
      ? { dias: Math.round((recientes.reduce((s, x) => s + x.dias, 0) / recientes.length) * 10) / 10, origen: 'HISTORIA' as OrigenEntrega, ordenes: recientes.length }
      : p.dias_entrega !== null
        ? { dias: Number(p.dias_entrega), origen: 'ACORDADO' as OrigenEntrega, ordenes: 0 }
        : { dias: DIAS_ENTREGA_PREDETERMINADOS, origen: 'PREDETERMINADO' as OrigenEntrega, ordenes: 0 };
    return [p.id_proveedor, { id: p.id_proveedor, nombre: p.nombre, nit: p.nit ?? '', activo: p.activo === 1, entrega }];
  }));
  return { habitual, proveedores: proveedores2, enBorrador };
}

// ---------- Pedido sugerido ----------

export interface OpcionesPedido {
  parametros: ParametrosReposicion;
  verValores: boolean;
  /** Incluir también los productos que no necesitan pedido. */
  todos: boolean;
}

export async function calcularPedido(ej: Ejecutor, e: number, hoy: string, op: OpcionesPedido) {
  const { parametros, verValores } = op;
  const [lista, series, total, transito, porRecibir, compras] = [
    await productos(ej, e, ' AND p.activo = TRUE ORDER BY p.codigo'),
    await seriesSemanales(ej, e, hoy),
    await mapaTotal(ej, e),
    await mapaTransito(ej, e),
    await mapaPorRecibir(ej, e),
    await datosCompra(ej, e)
  ];
  const sinProveedor = { dias: DIAS_ENTREGA_PREDETERMINADOS, origen: 'PREDETERMINADO' as OrigenEntrega, ordenes: 0 };
  const grupos = new Map<number, { proveedor: ReturnType<typeof compras.proveedores.get> | null; lineas: ReturnType<typeof linea>[] }>();
  let historiaCorta = 0;

  function linea(p: Producto) {
    const h = compras.habitual.get(p.id);
    const proveedor = h ? compras.proveedores.get(h.idProveedor) ?? null : null;
    const entrega = proveedor?.entrega ?? sinProveedor;
    const serie = series.get(p.id)?.valores ?? [];
    const pr = pronosticar(serie, { horizonte: horizonteNecesario(entrega.dias, parametros.diasRevision) });
    if (pr.historiaCorta) historiaCorta++;
    const sigma = sigmaDe(pr.elegido);
    const calculo = calcularReposicion({
      pronostico: pr.elegido.pronostico, sigma, diasEntrega: entrega.dias, diasRevision: parametros.diasRevision,
      nivelServicio: parametros.nivelServicio, stockMinimo: p.stockMin,
      stock: stockDe(total, p.id), enTransito: transito.get(p.id) ?? 0, porRecibir: porRecibir.get(p.id) ?? 0
    });
    const costo = h?.costo ?? 0;
    return {
      codigo: p.codigo, nombre: p.nombre, unidad: p.unidad, grupo: p.grupo,
      clase: pr.clase, nombreClase: NOMBRE_CLASE[pr.clase], modelo: pr.elegido.modelo, nombreModelo: NOMBRE_MODELO[pr.elegido.modelo],
      historiaCorta: pr.historiaCorta, semanasHistoria: pr.semanas,
      pronosticoSemanal: redondear(pr.elegido.pronostico[0] ?? 0), sigma: redondear(sigma),
      stockMinimo: p.stockMin, stock: stockDe(total, p.id), enTransito: transito.get(p.id) ?? 0, porRecibir: porRecibir.get(p.id) ?? 0,
      enBorrador: compras.enBorrador.get(p.id) ?? 0,
      ...calculo,
      ...(verValores ? { costo, valor: redondear(costo * calculo.cantidad) } : {}),
      idProveedor: proveedor?.id ?? 0
    };
  }

  for (const p of lista) {
    const l = linea(p);
    if (l.cantidad <= 0 && !op.todos) continue;
    const g = grupos.get(l.idProveedor) ?? { proveedor: l.idProveedor ? compras.proveedores.get(l.idProveedor)! : null, lineas: [] };
    g.lineas.push(l);
    grupos.set(l.idProveedor, g);
  }

  const salida = [...grupos.values()]
    .sort((a, b) => (a.proveedor ? 0 : 1) - (b.proveedor ? 0 : 1) || (a.proveedor?.nombre ?? '').localeCompare(b.proveedor?.nombre ?? '', 'es'))
    .map((g) => {
      const entrega = g.proveedor?.entrega ?? sinProveedor;
      const lineas = g.lineas.map(({ idProveedor: _i, ...resto }) => resto);
      return {
        proveedor: g.proveedor ? { id: g.proveedor.id, nombre: g.proveedor.nombre, nit: g.proveedor.nit, activo: g.proveedor.activo } : null,
        diasEntrega: entrega.dias, origenDiasEntrega: entrega.origen, ordenesMedidas: entrega.ordenes,
        fechaEsperada: sumarDias(hoy, Math.ceil(entrega.dias)),
        productosAPedir: lineas.filter((l) => l.cantidad > 0).length,
        ...(verValores ? { valor: redondear(lineas.reduce((s, l) => s + (l.valor ?? 0), 0)) } : {}),
        lineas
      };
    });
  const aPedir = salida.flatMap((g) => g.lineas).filter((l) => l.cantidad > 0);
  return {
    parametros: { ...parametros, z: Math.round(normalInversa(parametros.nivelServicio / 100) * 1000) / 1000 },
    semanaActual: ventanaSemanas(hoy).actual,
    resumen: {
      productosRevisados: lista.length, productosAPedir: aPedir.length, historiaCorta,
      ...(verValores ? { valorEstimado: redondear(aPedir.reduce((s, l) => s + (l.valor ?? 0), 0)) } : {})
    },
    grupos: salida
  };
}

// ---------- Rutas ----------

const numeroOTexto = z.union([z.number(), z.string().max(50)]);

export function rutasPrediccion(r: RegistroRutas, d: Dependencias): void {
  const { pool, reloj } = d;

  r.agregar({
    metodo: 'get', ruta: '/prediccion/productos/:codigo', etiqueta: 'Pronóstico', acceso: TODOS,
    resumen: 'Pronóstico de la demanda semanal de un producto',
    descripcion: `Historial de salidas por semana (las últimas ${SEMANAS_GRAFICA}), pronóstico de las próximas ${HORIZONTE} semanas con su rango ` +
      'probable (80 %), tipo de demanda (Syntetos y Boylan), modelo elegido y su error en las semanas de validación frente al promedio móvil. ' +
      'La semana actual no cuenta porque no ha terminado.',
    parametros: z.object({ codigo: z.string().max(200) }),
    async manejador({ parametros, ctx }) {
      const e = ctx.usuario.idEmpresa;
      const codigo = normalizarCodigo(parametros.codigo);
      const hoy = reloj.hoy();
      return enLecturaConsistente(pool, async (c) => {
        const p = await productoPorCodigo(c, e, codigo);
        if (!p) throw errores.noEncontrado('Ese producto no existe. Revise el código.');
        const serie = (await seriesSemanales(c, e, hoy, p.id)).get(p.id);
        const valores = serie?.valores ?? [];
        const pr = pronosticar(valores, { horizonte: HORIZONTE });
        const sigma = sigmaDe(pr.elegido);
        const { actual } = ventanaSemanas(hoy);
        const desde = Math.max(0, valores.length - SEMANAS_GRAFICA);
        const base = pr.promedioMovil;
        return {
          ok: true,
          producto: { codigo: p.codigo, nombre: p.nombre, unidad: p.unidad, activo: p.activo },
          semanaActual: actual,
          historial: valores.slice(desde).map((cantidad, i) => ({ semana: sumarDias(serie!.inicio, 7 * (desde + i)), cantidad })),
          pronostico: pr.elegido.pronostico.map((f, i) => ({
            semana: sumarDias(actual, 7 * i), cantidad: redondear(f),
            minimo: redondear(Math.max(0, f - Z_RANGO * sigma)), maximo: redondear(f + Z_RANGO * sigma)
          })),
          clase: pr.clase, nombreClase: NOMBRE_CLASE[pr.clase],
          adi: pr.adi === null ? null : r3(pr.adi), cv2: pr.cv2 === null ? null : r3(pr.cv2),
          semanasHistoria: pr.semanas, semanasConDemanda: pr.semanasConDemanda, historiaCorta: pr.historiaCorta,
          modelo: { codigo: pr.elegido.modelo, nombre: NOMBRE_MODELO[pr.elegido.modelo], parametros: parametrosVisibles(pr.elegido.parametros) },
          sigma: redondear(sigma),
          error: pr.historiaCorta ? null : {
            semanasValidacion: pr.semanasValidacion,
            mae: redondear(pr.elegido.maeValidacion!), mape: pr.elegido.mapeValidacion === null ? null : redondear(pr.elegido.mapeValidacion),
            maePromedioMovil: redondear(base.maeValidacion!), mapePromedioMovil: base.mapeValidacion === null ? null : redondear(base.mapeValidacion),
            ventanaPromedioMovil: base.parametros.ventana!
          },
          modelos: pr.modelos.map((m) => ({
            modelo: m.modelo, nombre: NOMBRE_MODELO[m.modelo] + (m.modelo === 'PROMEDIO_MOVIL' ? ` (${m.parametros.ventana} semanas)` : ''),
            parametros: parametrosVisibles(m.parametros), elegido: m === pr.elegido,
            mae: m.maeValidacion === null ? null : redondear(m.maeValidacion), mape: m.mapeValidacion === null ? null : redondear(m.mapeValidacion),
            proximaSemana: redondear(m.pronostico[0] ?? 0)
          }))
        };
      });
    }
  });

  r.agregar({
    metodo: 'get', ruta: '/pedido-sugerido', etiqueta: 'Pronóstico', acceso: TODOS,
    resumen: 'Pedido sugerido: qué pedir a cada proveedor y cuánto',
    descripcion: 'Para cada producto activo: demanda pronosticada durante el tiempo de entrega más el período de revisión, stock de seguridad ' +
      '(nunca menor que el stock mínimo) y cantidad a pedir = objetivo − (stock de la empresa + en tránsito + por recibir), redondeada hacia arriba. ' +
      'Agrupado por el proveedor de la última compra del producto. «nivelServicio» y «diasRevision» cambian los de la empresa solo para esta consulta. ' +
      '«todos=true» incluye los productos que no necesitan pedido. «enBorrador» es lo que ya está en órdenes sin enviar (no se descuenta: ' +
      'todavía no se ha pedido). Los costos y valores solo se envían al ADMIN.',
    consulta: z.object({ nivelServicio: z.string().max(20).optional(), diasRevision: z.string().max(20).optional(), todos: z.enum(['true', 'false']).optional() }),
    async manejador({ consulta, ctx }) {
      const e = ctx.usuario.idEmpresa;
      const hoy = reloj.hoy();
      return enLecturaConsistente(pool, async (c) => {
        const empresa = await parametrosReposicion(c, e);
        const parametros = leerParametrosReposicion(consulta.nivelServicio ?? empresa.nivelServicio, consulta.diasRevision ?? empresa.diasRevision);
        const pedido = await calcularPedido(c, e, hoy, { parametros, verValores: ctx.usuario.rol === 'ADMIN', todos: consulta.todos === 'true' });
        return { ok: true, generado: reloj.ahora(), empresa, ...pedido };
      });
    }
  });

  r.agregar({
    metodo: 'post', ruta: '/pedido-sugerido/ordenes', etiqueta: 'Pronóstico', acceso: ['ADMIN'], estadoExito: 201,
    resumen: 'Crear en BORRADOR las órdenes de compra del pedido sugerido (una por proveedor)',
    descripcion: 'Todas se crean juntas o ninguna. Cada orden queda con origen PEDIDO_SUGERIDO y se revisa y envía como cualquier otra. ' +
      'Si no se indica la fecha esperada, es hoy + los días de entrega del proveedor.',
    cuerpo: z.object({
      bodega: z.string().max(100).optional(),
      ordenes: z.array(z.object({
        proveedor: numeroOTexto,
        diasEntrega: z.number().min(0).max(365).optional(),
        fechaEsperada: z.string().max(50).optional(),
        observaciones: z.string().max(5000).optional(),
        lineas: z.array(z.object({ codigo: z.string().max(1000), cantidad: numeroOTexto, costo: numeroOTexto.optional() })).max(MAX_LINEAS_COMPRA)
      })).min(1).max(50)
    }),
    async manejador({ cuerpo, ctx }) {
      const hoy = reloj.hoy();
      const vistos = new Set<string>();
      const validadas = cuerpo.ordenes.map((o) => {
        const clave = String(o.proveedor).trim();
        if (vistos.has(clave)) throw errores.solicitud('Un proveedor aparece en dos órdenes; junte sus productos en una sola.');
        vistos.add(clave);
        const fechaEsperada = o.fechaEsperada ?? (o.diasEntrega !== undefined ? sumarDias(hoy, Math.ceil(o.diasEntrega)) : undefined);
        return validarOrden({
          proveedor: o.proveedor, bodega: cuerpo.bodega ?? 'PRINCIPAL', fecha: hoy, fechaEsperada,
          observaciones: (o.observaciones ?? '').trim() || 'Creada desde el pedido sugerido.', lineas: o.lineas
        }, hoy);
      });
      const numeros = await enTransaccion(pool, async (c) => {
        const r2: string[] = [];
        for (const v of validadas) r2.push(await insertarOrden(c, d, ctx, v, 'PEDIDO_SUGERIDO'));
        return r2;
      });
      return {
        ok: true, ordenes: numeros,
        mensaje: (numeros.length === 1 ? `Se creó la orden ${numeros[0]}` : `Se crearon ${numeros.length} órdenes (${numeros.join(', ')})`) +
          ' en borrador. Revíselas y envíelas al proveedor desde Órdenes de compra.'
      };
    }
  });
}
