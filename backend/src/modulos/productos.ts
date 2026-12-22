import { z } from 'zod';
import { AUD } from '../auditoria.js';
import { consultar, consultarUno, enTransaccion, ejecutar, patronLike } from '../bd.js';
import type { Dependencias } from '../dependencias.js';
import { siDuplicado } from '../dependencias.js';
import { errores } from '../errores.js';
import type { RegistroRutas } from '../http.js';
import { fechaVista } from '../tiempo.js';
import {
  CANTIDAD_MAXIMA, MAX_CODIGO, MAX_GRUPO, MAX_NOMBRE, MAX_UNIDAD, MOTIVOS_AJUSTE, SQL_DELTA, aNumero, delta, idCatalogo, mapaStockAlcance,
  mapaTransito, productoEscaneado, productoPorCodigo, productos, redondear, stockDe, type Producto
} from './inventario_comun.js';
import type { Ejecutor } from '../bd.js';
import { JOIN_NUMEROS, alcanceLectura, filtroAlcance, numeroTraslado } from './bodegas_comun.js';
import { numeroOrden, numeroRecepcion } from './compras_comun.js';
import { codigoInterno, leerCodigoBarras, numeroInterno } from './codigos_barras.js';
import { buscarProductos, stockDeProductos } from '../busqueda/productos.js';

const TODOS = ['ADMIN', 'BODEGA', 'CONSULTA'] as const;

export const SQL_STOCK_POR_BODEGA =
  'SELECT b.codigo, b.nombre, b.activo, s.stock FROM bodegas b LEFT JOIN (' +
  `SELECT m.id_bodega, SUM(${SQL_DELTA}) AS stock FROM movimientos m WHERE m.id_empresa = ? AND m.id_producto = ? GROUP BY m.id_bodega` +
  ') s ON s.id_bodega = b.id_bodega WHERE b.id_empresa = ? AND (b.activo = TRUE OR s.stock <> 0) ORDER BY b.codigo';
const numeroOTexto = z.union([z.number(), z.string().max(50)]);
const parametroCodigo = z.object({ codigo: z.string().max(200) });

const datosProducto = z.object({
  nombre: z.string().max(1000).optional(),
  unidad: z.string().max(1000).optional(),
  grupo: z.string().max(1000).optional(),
  stockMin: numeroOTexto.optional(),
  codigoBarras: z.string().max(1000).nullable().optional()
});

export const normalizarCodigo = (c: string | undefined) => (c ?? '').trim().toUpperCase();

/**
 * Un código de barras no se repite en la empresa y no puede ser el código de OTRO producto
 * (así lo que lee el escáner nunca corresponde a dos productos). Se revisa dentro de la transacción.
 */
async function exigirBarrasLibre(c: Ejecutor, idEmpresa: number, barras: string, idPropio: number | null): Promise<void> {
  const otro = await consultarUno<{ codigo: string; barras: string | null }>(c,
    'SELECT codigo, codigo_barras AS barras FROM productos WHERE id_empresa = ? AND (codigo_barras = ? OR codigo = ?) AND id_producto <> ? LIMIT 1',
    [idEmpresa, barras, barras.toUpperCase(), idPropio ?? 0]);
  if (!otro) return;
  throw errores.conflicto(otro.barras !== null && otro.barras.toUpperCase() === barras.toUpperCase()
    ? `Ese código de barras ya lo tiene el producto ${otro.codigo}. Revise que sea el producto correcto.`
    : `Ese código de barras es el código del producto ${otro.codigo}. Use otro.`);
}

const DUPLICADO_BARRAS = 'Ese código de barras ya lo tiene otro producto. Revise que sea el producto correcto.';

/** Datos públicos de un producto que resuelve el escáner. */
const aEscaneado = (p: Producto) => ({ codigo: p.codigo, codigoBarras: p.codigoBarras ?? '', nombre: p.nombre, unidad: p.unidad, grupo: p.grupo, activo: p.activo });

export function validarDatosProducto(nombre: string, unidad: string, grupo: string): void {
  if (nombre.length < 2) throw errores.solicitud('Escriba el nombre del producto (al menos 2 letras).');
  if (nombre.length > MAX_NOMBRE) throw errores.solicitud(`El nombre es muy largo: use máximo ${MAX_NOMBRE} caracteres.`);
  if (!unidad || !grupo) throw errores.solicitud('Elija la unidad y el grupo del producto.');
  if (unidad.length > MAX_UNIDAD) throw errores.solicitud(`La unidad es muy larga: use máximo ${MAX_UNIDAD} caracteres.`);
  if (grupo.length > MAX_GRUPO) throw errores.solicitud(`El grupo es muy largo: use máximo ${MAX_GRUPO} caracteres.`);
}

/** Stock mínimo: ahora admite decimales. Vacío, inválido o negativo = 0. */
function leerStockMinimo(v: unknown): number {
  const n = aNumero(v);
  if (!Number.isFinite(n) || n < 0) return 0;
  if (n > CANTIDAD_MAXIMA) throw errores.solicitud('El stock mínimo es demasiado grande. Revise que esté bien escrito.');
  return redondear(n);
}

export function rutasProductos(r: RegistroRutas, d: Dependencias): void {
  const { pool, auditor, reloj } = d;

  r.agregar({
    metodo: 'get', ruta: '/listas', etiqueta: 'Productos', acceso: TODOS,
    resumen: 'Unidades, grupos y motivos de ajuste para los formularios',
    async manejador({ ctx }) {
      const e = ctx.usuario.idEmpresa;
      return {
        ok: true,
        unidades: (await consultar<{ nombre: string }>(pool, 'SELECT nombre FROM unidades WHERE id_empresa = ? ORDER BY nombre', [e])).map((x) => x.nombre),
        grupos: (await consultar<{ nombre: string }>(pool, 'SELECT nombre FROM grupos WHERE id_empresa = ? ORDER BY nombre', [e])).map((x) => x.nombre),
        motivos: MOTIVOS_AJUSTE
      };
    }
  });

  r.agregar({
    metodo: 'get', ruta: '/productos/sugerencias', etiqueta: 'Productos', acceso: TODOS,
    resumen: 'Elegir un producto escribiendo parte de su nombre o de su código (máximo 12)',
    descripcion: '«texto» busca cada palabra en el nombre, el código, el grupo y el comienzo del código de barras, en cualquier orden y sin importar ' +
      'mayúsculas ni tildes. Primero el código o el código de barras exacto, después el código que empieza por lo escrito, el nombre que empieza ' +
      'por lo escrito, el nombre con una palabra que empieza por lo escrito y el resto, por nombre. «hayMas» avisa que hay más de 12. ' +
      'Si nada coincide, «quisoDecir» trae el texto corregido (una letra de diferencia, distancia de Damerau-Levenshtein) y sus productos. ' +
      'Con «bodega» (un código o TODAS) cada producto trae «cantidad», su stock ahí. Con inactivos=true también salen los inactivos (activo = false). ' +
      'Sin «texto», «codigo» se comporta como antes: productos activos cuyo código empieza por él (máximo 10).',
    consulta: z.object({
      texto: z.string().max(500).optional(),
      codigo: z.string().max(500).optional(),
      bodega: z.string().max(50).optional(),
      inactivos: z.enum(['true', 'false']).optional()
    }),
    async manejador({ consulta, ctx }) {
      const e = ctx.usuario.idEmpresa;
      if (consulta.texto === undefined) {
        const texto = normalizarCodigo(consulta.codigo).slice(0, MAX_CODIGO);
        if (!texto) return { ok: true, productos: [] };
        const lista = await productos(pool, e, " AND p.activo = 1 AND p.codigo LIKE ? ORDER BY p.codigo LIMIT 10", [patronLike(texto, 'empieza')]);
        return { ok: true, productos: lista.map((p) => ({ codigo: p.codigo, nombre: p.nombre, unidad: p.unidad, grupo: p.grupo })) };
      }
      // La bodega se revisa aunque no haya texto: una bodega que no existe es un error, no una lista vacía
      const alcance = consulta.bodega ? await alcanceLectura(d, e, consulta.bodega) : null;
      const r2 = await buscarProductos(pool, e, consulta.texto, { inactivos: consulta.inactivos === 'true' });
      const stock = alcance ? await stockDeProductos(pool, e, r2.productos.map((p) => p.id), alcance.todas ? null : alcance.bodega.id) : null;
      return {
        ok: true,
        productos: r2.productos.map((p) => ({
          codigo: p.codigo, codigoBarras: p.codigoBarras ?? '', nombre: p.nombre, unidad: p.unidad, grupo: p.grupo, activo: p.activo,
          ...(stock ? { cantidad: stock.get(p.id) ?? 0 } : {})
        })),
        hayMas: r2.hayMas,
        quisoDecir: r2.quisoDecir,
        ...(alcance ? { bodega: alcance.todas ? { codigo: 'TODAS', nombre: 'Todas las bodegas' } : { codigo: alcance.bodega.codigo, nombre: alcance.bodega.nombre } } : {})
      };
    }
  });

  r.agregar({
    metodo: 'get', ruta: '/productos/escaneo', etiqueta: 'Productos', acceso: TODOS,
    resumen: 'Identificar el producto que leyó el escáner (cámara o lector USB)',
    descripcion: '«valor» es lo leído: la dirección del QR de una etiqueta (…/productos/P001), un código de barras (EAN, UPC o Code 128) ' +
      'o el código del producto. Para UPC-A y EAN-13 que empieza por 0 también se busca la otra forma. «coincidencia» dice qué se reconoció: QR, BARRAS o CODIGO. ' +
      'También devuelve los productos inactivos (con activo = false), para que la interfaz pueda avisarlo.',
    consulta: z.object({ valor: z.string().max(500).optional() }),
    async manejador({ consulta, ctx }) {
      const valor = (consulta.valor ?? '').trim();
      if (!valor) throw errores.solicitud('Escriba o escanee el código.');
      const r2 = await productoEscaneado(pool, ctx.usuario.idEmpresa, valor);
      if (!r2) throw errores.noEncontrado('No hay ningún producto con ese código. Revise el código o créelo en «Nuevo producto».');
      return { ok: true, coincidencia: r2.coincidencia, producto: aEscaneado(r2.producto) };
    }
  });

  r.agregar({
    metodo: 'get', ruta: '/productos', etiqueta: 'Productos', acceso: TODOS,
    resumen: 'Buscar productos activos por código, nombre, grupo o código de barras (exacto)',
    descripcion: '«cantidad» es el stock en «bodega» (un código, TODAS o nada = la predeterminada).',
    consulta: z.object({ texto: z.string().max(500).optional(), bodega: z.string().max(50).optional() }),
    async manejador({ consulta, ctx }) {
      const t = (consulta.texto ?? '').trim().toLowerCase().slice(0, 100);
      if (!t) return { ok: true, productos: [] };
      const patron = patronLike(t);
      const e = ctx.usuario.idEmpresa;
      const mapa = await mapaStockAlcance(pool, e, await alcanceLectura(d, e, consulta.bodega));
      const lista = await productos(pool, e,
        ' AND p.activo = 1 AND (LOWER(p.codigo) LIKE ? OR LOWER(p.nombre) LIKE ? OR LOWER(g.nombre) LIKE ? OR p.codigo_barras = ?) ORDER BY p.nombre',
        [patron, patron, patron, (consulta.texto ?? '').trim().slice(0, 64)]);
      return {
        ok: true,
        productos: lista.map((p) => ({ codigo: p.codigo, codigoBarras: p.codigoBarras ?? '', nombre: p.nombre, unidad: p.unidad, grupo: p.grupo, stockMin: p.stockMin, cantidad: stockDe(mapa, p.id) }))
      };
    }
  });

  r.agregar({
    metodo: 'post', ruta: '/productos', etiqueta: 'Productos', acceso: ['ADMIN', 'BODEGA'], estadoExito: 201,
    resumen: 'Registrar un producto',
    descripcion: 'El código se guarda en mayúsculas y no se puede cambiar después. Si la unidad o el grupo no existen, se crean. ' +
      '«codigoBarras» es opcional (EAN-8, UPC-A y EAN-13 deben tener bien su dígito de verificación; otro texto se toma como Code 128).',
    cuerpo: datosProducto.extend({ codigo: z.string().max(1000).optional() }),
    async manejador({ cuerpo, ctx }) {
      const codigo = normalizarCodigo(cuerpo.codigo);
      const nombre = (cuerpo.nombre ?? '').trim();
      if (!codigo || !nombre) throw errores.solicitud('Escriba el código y el nombre del producto.');
      const unidad = (cuerpo.unidad ?? '').trim() || 'Unidades';
      const grupo = (cuerpo.grupo ?? '').trim() || 'General';
      if (codigo.length > MAX_CODIGO) throw errores.solicitud(`El código es muy largo: use máximo ${MAX_CODIGO} caracteres.`);
      validarDatosProducto(nombre, unidad, grupo);
      const stockMin = leerStockMinimo(cuerpo.stockMin);
      const barras = leerCodigoBarras(cuerpo.codigoBarras);
      const e = ctx.usuario.idEmpresa;

      try {
        await enTransaccion(pool, async (c) => {
          if (await productoPorCodigo(c, e, codigo, true)) throw errores.conflicto('Ya hay un producto con ese código. Use otro código o busque el que ya existe.');
          const choque = await consultarUno<{ codigo: string }>(c, 'SELECT codigo FROM productos WHERE id_empresa = ? AND codigo_barras = ? LIMIT 1', [e, codigo]);
          if (choque) throw errores.conflicto(`Ese código ya es el código de barras del producto ${choque.codigo}. Use otro.`);
          if (barras) await exigirBarrasLibre(c, e, barras, null);
          await ejecutar(c, 'INSERT INTO productos (id_empresa, codigo, codigo_barras, nombre, id_unidad, id_grupo, stock_minimo, activo, creado_por, creado_en) VALUES (?, ?, ?, ?, ?, ?, ?, TRUE, ?, ?)',
            [e, codigo, barras, nombre, await idCatalogo(c, 'unidades', e, unidad), await idCatalogo(c, 'grupos', e, grupo), stockMin, ctx.usuario.id, reloj.ahora()]);
        });
      } catch (err) {
        siDuplicado(err, (err as { message?: string })?.message?.includes('uq_prd_barras') ? DUPLICADO_BARRAS : 'Ya hay un producto con ese código. Use otro código o busque el que ya existe.');
      }
      await auditor.registrar(ctx.actor, AUD.PRODUCTO_CREADO, codigo, nombre + (barras ? ' · Código de barras ' + barras : ''));
      return { ok: true, mensaje: 'Listo: producto creado.' };
    }
  });

  r.agregar({
    metodo: 'get', ruta: '/productos/:codigo', etiqueta: 'Productos', acceso: TODOS,
    resumen: 'Ficha del producto: datos, stock, totales, últimos movimientos y serie para la gráfica',
    descripcion: 'El historial y el stock son de «bodega» (un código, TODAS o nada = la predeterminada). «porBodega», «enTransito», «porRecibir» y «ordenesAbiertas» ' +
      'siempre son de toda la empresa. «ultimaCompra» es el costo de la recepción más reciente.',
    parametros: parametroCodigo,
    consulta: z.object({ bodega: z.string().max(50).optional() }),
    async manejador({ parametros, consulta, ctx }) {
      const e = ctx.usuario.idEmpresa;
      const p = await productoPorCodigo(pool, e, normalizarCodigo(parametros.codigo));
      if (!p) throw errores.noEncontrado('Ese producto no existe. Revise el código.');
      const alcance = await alcanceLectura(d, e, consulta.bodega);
      const fa = filtroAlcance(alcance);
      const lista = await consultar<{ fecha: string; tipo: string; cantidad: number; observaciones: string | null; motivo: string | null; usuario: string; bodega: string; traslado: number | null; recepcion: number | null }>(pool,
        'SELECT m.fecha, m.tipo, m.cantidad, m.observaciones, m.motivo, u.usuario, b.codigo AS bodega, t.numero AS traslado, r.numero AS recepcion FROM movimientos m ' +
        'JOIN usuarios u ON u.id_usuario = m.id_usuario JOIN bodegas b ON b.id_bodega = m.id_bodega ' + JOIN_NUMEROS +
        'WHERE m.id_empresa = ?' + fa.sql + ' AND m.id_producto = ? ORDER BY m.fecha, m.id_movimiento', [e, ...fa.params, p.id]);
      const porBodega = await consultar<{ codigo: string; nombre: string; activo: number; stock: number | null }>(pool,
        SQL_STOCK_POR_BODEGA, [e, p.id, e]);
      const enTransito = (await mapaTransito(pool, e)).get(p.id) ?? 0;
      // Compras. Lo pendiente es de toda la empresa, igual que «enTransito».
      const [abiertas, ultimaCompra] = await Promise.all([
        consultar<{ numero: number; bodega: string; fecha_esperada: string | null; pendiente: number }>(pool,
          'SELECT v.numero, b.codigo AS bodega, v.fecha_esperada, v.pendiente FROM v_compras_pendientes v JOIN bodegas b ON b.id_bodega = v.id_bodega ' +
          'WHERE v.id_empresa = ? AND v.id_producto = ? ORDER BY v.numero', [e, p.id]),
        consultarUno<{ costo_unitario: number; fecha: string; proveedor: string }>(pool,
          'SELECT rd.costo_unitario, r.fecha, pr.nombre AS proveedor FROM recepciones_detalle rd ' +
          'JOIN recepciones r ON r.id_empresa = rd.id_empresa AND r.id_recepcion = rd.id_recepcion JOIN proveedores pr ON pr.id_proveedor = r.id_proveedor ' +
          'WHERE rd.id_empresa = ? AND rd.id_producto = ? ORDER BY r.fecha DESC, r.id_recepcion DESC LIMIT 1', [e, p.id])
      ]);

      let saldo = 0, ingresos = 0, salidas = 0;
      // Con TODAS, los traslados no son ingresos ni salidas de la empresa: solo cambian la mercancía de lugar
      const cuenta = (tipo: string) => !(alcance.todas && tipo.startsWith('TRASLADO_'));
      const movs = lista.map((m) => {
        const cambio = delta(m.tipo, Number(m.cantidad));
        if (cuenta(m.tipo)) { if (cambio > 0) ingresos += cambio; else salidas -= cambio; }
        saldo = redondear(saldo + cambio);
        return { fechaIso: m.fecha, fecha: fechaVista(m.fecha), tipo: m.tipo, cantidad: Number(m.cantidad), saldo,
          usuario: m.usuario || 'N/A', observaciones: m.observaciones ?? '', motivo: m.motivo ?? '',
          bodega: m.bodega, traslado: m.traslado ? numeroTraslado(m.traslado) : '',
          recepcion: m.recepcion ? numeroRecepcion(m.recepcion) : '' };
      });

      return {
        ok: true,
        producto: { codigo: p.codigo, codigoBarras: p.codigoBarras ?? '', nombre: p.nombre, unidad: p.unidad, grupo: p.grupo, stockMin: p.stockMin, creado: fechaVista(p.creado, true), activo: p.activo },
        bodega: alcance.todas ? 'TODAS' : alcance.bodega.codigo,
        stock: Math.max(0, saldo),
        stockTotal: Math.max(0, redondear(porBodega.reduce((s, b) => s + Number(b.stock ?? 0), 0))),
        enTransito,
        porRecibir: redondear(abiertas.reduce((s, a) => s + Number(a.pendiente), 0)),
        ordenesAbiertas: abiertas.map((a) => ({
          numero: numeroOrden(a.numero), bodega: a.bodega, fechaEsperada: fechaVista(a.fecha_esperada), pendiente: redondear(Number(a.pendiente))
        })),
        ultimaCompra: ultimaCompra
          ? { costo: Number(ultimaCompra.costo_unitario), fecha: fechaVista(ultimaCompra.fecha), proveedor: ultimaCompra.proveedor }
          : null,
        porBodega: porBodega.map((b) => ({ codigo: b.codigo, nombre: b.nombre, activo: b.activo === 1, stock: Math.max(0, redondear(Number(b.stock ?? 0))) })),
        totales: { ingresos: redondear(ingresos), salidas: redondear(salidas), movimientos: movs.length },
        hoy: reloj.hoy(),
        serie: movs.slice(-200).map((m) => ({ fecha: m.fechaIso, stock: m.saldo })),
        movimientos: movs.slice(-15).reverse().map(({ fechaIso: _f, ...resto }) => resto)
      };
    }
  });

  r.agregar({
    metodo: 'put', ruta: '/productos/:codigo', etiqueta: 'Productos', acceso: ['ADMIN'],
    resumen: 'Editar nombre, unidad, grupo, stock mínimo y código de barras (el código no cambia)',
    descripcion: 'Sin «codigoBarras», el código de barras no cambia; con texto vacío o null, se quita. El cambio queda en la auditoría con el valor anterior y el nuevo.',
    parametros: parametroCodigo,
    cuerpo: datosProducto,
    async manejador({ parametros, cuerpo, ctx }) {
      const codigo = normalizarCodigo(parametros.codigo);
      const nombre = (cuerpo.nombre ?? '').trim();
      const unidad = (cuerpo.unidad ?? '').trim();
      const grupo = (cuerpo.grupo ?? '').trim();
      if (!codigo) throw errores.solicitud('Escriba el código del producto.');
      validarDatosProducto(nombre, unidad, grupo);
      const stockMin = leerStockMinimo(cuerpo.stockMin);
      const cambiaBarras = cuerpo.codigoBarras !== undefined;
      const barras = cambiaBarras ? leerCodigoBarras(cuerpo.codigoBarras) : null;
      const e = ctx.usuario.idEmpresa;

      let cambios: string[] = [];
      try {
        cambios = await enTransaccion(pool, async (c) => {
          const antes = await productoPorCodigo(c, e, codigo, true);
          if (!antes) throw errores.noEncontrado('Ese producto no existe. Revise el código.');
          const nuevasBarras = cambiaBarras ? barras : antes.codigoBarras;
          if (nuevasBarras && nuevasBarras !== antes.codigoBarras) await exigirBarrasLibre(c, e, nuevasBarras, antes.id);
          const lista: string[] = [];
          if (antes.nombre !== nombre) lista.push('nombre: ' + antes.nombre + ' → ' + nombre);
          if (antes.unidad !== unidad) lista.push('unidad: ' + antes.unidad + ' → ' + unidad);
          if (antes.grupo !== grupo) lista.push('grupo: ' + antes.grupo + ' → ' + grupo);
          if (antes.stockMin !== stockMin) lista.push('stock mínimo: ' + antes.stockMin + ' → ' + stockMin);
          if (antes.codigoBarras !== nuevasBarras) lista.push('código de barras: ' + (antes.codigoBarras ?? '(ninguno)') + ' → ' + (nuevasBarras ?? '(ninguno)'));
          await ejecutar(c, 'UPDATE productos SET nombre = ?, id_unidad = ?, id_grupo = ?, stock_minimo = ?, codigo_barras = ? WHERE id_producto = ?',
            [nombre, await idCatalogo(c, 'unidades', e, unidad), await idCatalogo(c, 'grupos', e, grupo), stockMin, nuevasBarras, antes.id]);
          return lista;
        });
      } catch (err) {
        siDuplicado(err, DUPLICADO_BARRAS);
      }
      if (cambios.length) await auditor.registrar(ctx.actor, AUD.PRODUCTO_EDITADO, codigo, cambios.join('; '));
      return { ok: true, mensaje: 'Listo: se guardaron los cambios del producto.' };
    }
  });

  r.agregar({
    metodo: 'patch', ruta: '/productos/:codigo/estado', etiqueta: 'Productos', acceso: ['ADMIN'],
    resumen: 'Inactivar o reactivar un producto (nunca se borra: su historial se conserva)',
    parametros: parametroCodigo,
    cuerpo: z.object({ activo: z.boolean() }),
    async manejador({ parametros, cuerpo, ctx }) {
      const codigo = normalizarCodigo(parametros.codigo);
      if (!codigo) throw errores.solicitud('Escriba el código del producto.');
      const e = ctx.usuario.idEmpresa;
      const p = await enTransaccion(pool, async (c) => {
        const actual = await productoPorCodigo(c, e, codigo, true);
        if (!actual) throw errores.noEncontrado('Ese producto no existe. Revise el código.');
        await ejecutar(c, 'UPDATE productos SET activo = ? WHERE id_producto = ?', [cuerpo.activo, actual.id]);
        return actual;
      });
      if (p.activo !== cuerpo.activo) {
        await auditor.registrar(ctx.actor, cuerpo.activo ? AUD.PRODUCTO_REACTIVADO : AUD.PRODUCTO_INACTIVADO, codigo, p.nombre);
      }
      return { ok: true, mensaje: cuerpo.activo ? 'Listo: el producto está activo otra vez.' : 'Listo: el producto quedó desactivado. No se borra nada de su historia.' };
    }
  });

  r.agregar({
    metodo: 'post', ruta: '/productos/:codigo/codigo-interno', etiqueta: 'Productos', acceso: ['ADMIN'], estadoExito: 201,
    resumen: 'Generar un código de barras interno (EAN-13 con prefijo 2009) para un producto que no tiene',
    descripcion: 'Los prefijos GS1 200 a 299 son de uso interno: el código nunca coincide con el de un fabricante. El número es consecutivo por empresa ' +
      'y salta los que ya estén en uso (por ejemplo, escritos a mano).',
    parametros: parametroCodigo,
    async manejador({ parametros, ctx }) {
      const codigo = normalizarCodigo(parametros.codigo);
      if (!codigo) throw errores.solicitud('Escriba el código del producto.');
      const e = ctx.usuario.idEmpresa;
      const barras = await enTransaccion(pool, async (c) => {
        const p = await productoPorCodigo(c, e, codigo, true);
        if (!p) throw errores.noEncontrado('Ese producto no existe. Revise el código.');
        if (!p.activo) throw errores.solicitud('El producto está inactivo, así que no se puede usar. Actívelo de nuevo primero.');
        if (p.codigoBarras) throw errores.conflicto(`El producto ya tiene el código de barras ${p.codigoBarras}. Si quiere cambiarlo, edite el producto.`);
        // La fila del contador queda bloqueada hasta el fin de la transacción: dos solicitudes simultáneas no toman el mismo número
        await ejecutar(c, "INSERT INTO consecutivos (id_empresa, documento, ultimo) VALUES (?, 'CODIGO_INTERNO', 0) ON DUPLICATE KEY UPDATE ultimo = ultimo", [e]);
        const fila = await consultarUno<{ ultimo: number }>(c, "SELECT ultimo FROM consecutivos WHERE id_empresa = ? AND documento = 'CODIGO_INTERNO' FOR UPDATE", [e]);
        const mayor = await consultarUno<{ b: string }>(c,
          "SELECT codigo_barras AS b FROM productos WHERE id_empresa = ? AND codigo_barras REGEXP '^2009[0-9]{9}$' ORDER BY codigo_barras DESC LIMIT 1", [e]);
        let n = Math.max(Number(fila?.ultimo ?? 0), numeroInterno(mayor?.b ?? null) ?? 0) + 1;
        let candidato = codigoInterno(n);
        // Un código de producto igual al candidato (raro, pero posible) también se salta
        while (await consultarUno(c, 'SELECT 1 AS x FROM productos WHERE id_empresa = ? AND (codigo_barras = ? OR codigo = ?) LIMIT 1', [e, candidato, candidato])) {
          candidato = codigoInterno(++n);
        }
        await ejecutar(c, "UPDATE consecutivos SET ultimo = ? WHERE id_empresa = ? AND documento = 'CODIGO_INTERNO'", [n, e]);
        await ejecutar(c, 'UPDATE productos SET codigo_barras = ? WHERE id_producto = ?', [candidato, p.id]);
        await auditor.registrar(ctx.actor, AUD.CODIGO_INTERNO_GENERADO, codigo, p.nombre + ' · ' + candidato, c);
        return candidato;
      });
      return { ok: true, codigoBarras: barras, mensaje: `Código de barras ${barras} asignado al producto ${codigo}.` };
    }
  });
}
