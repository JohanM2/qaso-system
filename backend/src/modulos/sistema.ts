import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { AUD } from '../auditoria.js';
import { consultar, consultarUno, ejecutar } from '../bd.js';
import { RAIZ_PROYECTO } from '../config.js';
import type { Dependencias } from '../dependencias.js';
import { errores } from '../errores.js';
import type { RegistroRutas } from '../http.js';
import { PATRON_ARCHIVO, TABLAS, crearRespaldo, listarRespaldos } from '../respaldo.js';
import { MIN_ADMINISTRADORES } from './usuarios.js';
import { numeroTraslado } from './bodegas_comun.js';
import { numeroOrden, numeroRecepcion } from './compras_comun.js';
import { numeroConteo } from './conteos.js';
import { GRUPOS_PREDETERMINADOS, UNIDADES_PREDETERMINADAS } from './inventario_comun.js';

const ESPERA_RESPALDO_MS = 60_000;
/** Los estados de una orden con palabras (los mensajes no muestran los nombres internos). */
const ESTADO_ORDEN_TEXTO: Record<string, string> = { BORRADOR: 'en borrador', ENVIADA: 'enviada', ANULADA: 'anulada' };

/** Cantidad de migraciones del proyecto (carpeta db/migraciones). */
function migracionesDelProyecto(): number | null {
  const dir = path.join(RAIZ_PROYECTO, 'db', 'migraciones');
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((a) => /^\d{3}_.+\.sql$/.test(a)).length : null;
}

export function rutasSistema(r: RegistroRutas, d: Dependencias): void {
  const { pool, auditor, cfg, reloj } = d;
  const ultimoRespaldo = new Map<number, number>();

  r.agregar({
    metodo: 'get', ruta: '/salud', etiqueta: 'Sistema', acceso: 'publico',
    resumen: 'Estado del servicio (para el monitoreo)',
    async manejador({ res }) {
      try {
        await consultarUno(pool, 'SELECT 1 AS ok');
        return { ok: true, estado: 'en servicio' };
      } catch (error) {
        d.registro.error({ err: error }, 'La base de datos no responde');
        res.status(503);
        return { ok: false, estado: 'sin conexión con la base de datos' };
      }
    }
  });

  r.agregar({
    metodo: 'post', ruta: '/sistema/verificacion', etiqueta: 'Sistema', acceso: ['ADMIN'],
    resumen: 'Verificar el sistema y cargar las unidades y grupos predeterminados si no hay ninguno',
    async manejador({ ctx }) {
      const e = ctx.usuario.idEmpresa;
      for (const [tabla, nombres] of [['unidades', UNIDADES_PREDETERMINADAS], ['grupos', GRUPOS_PREDETERMINADOS]] as const) {
        const n = await consultarUno<{ n: number }>(pool, `SELECT COUNT(*) AS n FROM ${tabla} WHERE id_empresa = ?`, [e]);
        if (Number(n?.n) === 0) {
          for (const nombre of nombres) await ejecutar(pool, `INSERT IGNORE INTO ${tabla} (id_empresa, nombre) VALUES (?, ?)`, [e, nombre]);
        }
      }
      await auditor.registrar(ctx.actor, AUD.INICIALIZACION, '', 'Catálogos verificados');
      return { ok: true, mensaje: 'Todo bien: la aplicación responde y las unidades y los grupos están listos.' };
    }
  });

  r.agregar({
    metodo: 'get', ruta: '/sistema/integridad', etiqueta: 'Sistema', acceso: ['ADMIN'],
    resumen: 'Validar la integridad de los datos y la configuración',
    descripcion: 'Errores: problemas que hay que corregir. Avisos: recomendaciones.',
    async manejador({ ctx }) {
      const e = ctx.usuario.idEmpresa;
      const errores: string[] = [];
      const avisos: string[] = [];

      const existentes = (await consultar<{ t: string }>(pool,
        "SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE()")).map((x) => x.t.toLowerCase());
      for (const t of [...TABLAS, 'sesiones', 'schema_migraciones']) if (!existentes.includes(t)) errores.push('A la aplicación le falta una parte (' + t + '). Avise al soporte técnico.');
      if (errores.length) return { ok: true, errores, avisos };

      const version = Number((await consultarUno<{ v: number }>(pool, 'SELECT COALESCE(MAX(version), 0) AS v FROM schema_migraciones'))?.v);
      const esperadas = migracionesDelProyecto();
      if (esperadas !== null && version !== esperadas) errores.push(`La aplicación no está actualizada del todo (${version} de ${esperadas} cambios). Avise al soporte técnico.`);

      const bodega = await consultarUno(pool, 'SELECT id_bodega FROM bodegas WHERE id_empresa = ? AND codigo = ?', [e, cfg.bodegaPredeterminada]);
      if (!bodega) errores.push(`Falta la bodega principal (${cfg.bodegaPredeterminada}). Avise al soporte técnico.`);

      for (const f of await consultar<{ codigo: string; nombre: string }>(pool,
        'SELECT p.codigo, b.nombre FROM v_stock s JOIN productos p ON p.id_producto = s.id_producto JOIN bodegas b ON b.id_bodega = s.id_bodega ' +
        'WHERE s.id_empresa = ? AND s.stock < 0 LIMIT 50', [e])) {
        errores.push(`El producto ${f.codigo} tiene stock menor que 0 en ${f.nombre}. Haga un conteo y corríjalo con un ajuste.`);
      }

      for (const f of await consultar<{ codigo: string }>(pool,
        'SELECT p.codigo FROM v_stock s JOIN productos p ON p.id_producto = s.id_producto WHERE s.id_empresa = ? AND s.stock <> ' +
        '(SELECT m.stock_resultante FROM movimientos m WHERE m.id_empresa = s.id_empresa AND m.id_producto = s.id_producto AND m.id_bodega = s.id_bodega ' +
        'ORDER BY m.fecha DESC, m.id_movimiento DESC LIMIT 1) LIMIT 50', [e])) {
        avisos.push(`El último movimiento de ${f.codigo} guardó un saldo distinto del stock de hoy. Revise su historia en la ficha.`);
      }

      // Bodegas y traslados
      for (const f of await consultar<{ codigo: string }>(pool,
        'SELECT DISTINCT b.codigo FROM v_stock s JOIN bodegas b ON b.id_bodega = s.id_bodega WHERE s.id_empresa = ? AND b.activo = FALSE AND s.stock > 0 LIMIT 50', [e])) {
        errores.push(`La bodega ${f.codigo} está inactiva pero tiene stock. Reactívela y pase la mercancía a otra bodega.`);
      }
      // Por traslado y producto: lo que salió debe haber entrado (al destino si se recibió, al origen si se anuló)
      const lineas = await consultar<{ id_traslado: number; numero: number; estado: string; salidas: number; sale: number; entra: number }>(pool,
        'SELECT t.id_traslado, t.numero, t.estado, SUM(m.tipo = \'TRASLADO_SALIDA\') AS salidas, ' +
        "COALESCE(SUM(CASE WHEN m.tipo = 'TRASLADO_SALIDA' THEN m.cantidad END), 0) AS sale, " +
        "COALESCE(SUM(CASE WHEN m.tipo = 'TRASLADO_ENTRADA' THEN m.cantidad END), 0) AS entra " +
        'FROM traslados t LEFT JOIN movimientos m ON m.id_empresa = t.id_empresa AND m.id_traslado = t.id_traslado ' +
        'WHERE t.id_empresa = ? GROUP BY t.id_traslado, t.numero, t.estado, m.id_producto', [e]);
      const conProblema = new Map<number, string>();
      for (const l of lineas) {
        const n = numeroTraslado(l.numero);
        if (!Number(l.salidas)) conProblema.set(l.id_traslado, `El traslado ${n} no tiene productos o le falta su salida. Avise al soporte técnico.`);
        else if (l.estado === 'EN_TRANSITO' && Number(l.entra) > 0) conProblema.set(l.id_traslado, `El traslado ${n} sigue en camino pero ya tiene entradas. Avise al soporte técnico.`);
        else if (l.estado !== 'EN_TRANSITO' && Number(l.entra) !== Number(l.sale)) {
          conProblema.set(l.id_traslado, `En el traslado ${n} no cuadra lo que salió con lo que entró. Avise al soporte técnico.`);
        }
      }
      errores.push(...[...conProblema.values()].slice(0, 50));

      // Compras. Cada producto recibido tiene exactamente su ingreso (misma bodega, cantidad y costo), y nada más
      for (const f of await consultar<{ numero: number }>(pool,
        'SELECT r.numero FROM recepciones r WHERE r.id_empresa = ? AND (' +
        ' NOT EXISTS (SELECT 1 FROM recepciones_detalle rd WHERE rd.id_empresa = r.id_empresa AND rd.id_recepcion = r.id_recepcion)' +
        ' OR EXISTS (SELECT 1 FROM recepciones_detalle rd WHERE rd.id_empresa = r.id_empresa AND rd.id_recepcion = r.id_recepcion AND 1 <> (' +
        '   SELECT COUNT(*) FROM movimientos m WHERE m.id_empresa = rd.id_empresa AND m.id_recepcion = rd.id_recepcion AND m.id_producto = rd.id_producto' +
        "   AND m.tipo = 'INGRESO' AND m.id_bodega = r.id_bodega AND m.cantidad = rd.cantidad AND m.costo_unitario <=> rd.costo_unitario))" +
        ' OR EXISTS (SELECT 1 FROM movimientos m WHERE m.id_empresa = r.id_empresa AND m.id_recepcion = r.id_recepcion AND NOT EXISTS (' +
        '   SELECT 1 FROM recepciones_detalle rd WHERE rd.id_empresa = m.id_empresa AND rd.id_recepcion = m.id_recepcion AND rd.id_producto = m.id_producto))' +
        ') LIMIT 50', [e])) {
        errores.push(`En la recepción ${numeroRecepcion(f.numero)} no cuadran los productos recibidos con sus entradas. Avise al soporte técnico.`);
      }
      // El estado de cada orden debe coincidir con lo recibido
      for (const f of await consultar<{ numero: number; estado: string; recepciones: number; excedidas: number; pendientes: number }>(pool,
        'SELECT o.numero, o.estado, ' +
        '(SELECT COUNT(*) FROM recepciones r WHERE r.id_empresa = o.id_empresa AND r.id_orden = o.id_orden) AS recepciones, ' +
        'SUM(x.recibida > x.cantidad) AS excedidas, SUM(x.recibida < x.cantidad) AS pendientes ' +
        'FROM ordenes_compra o JOIN (SELECT d.id_empresa, d.id_orden, d.cantidad, ' +
        '  (SELECT COALESCE(SUM(rd.cantidad), 0) FROM recepciones_detalle rd WHERE rd.id_empresa = d.id_empresa AND rd.id_detalle_orden = d.id_detalle) AS recibida ' +
        '  FROM ordenes_compra_detalle d WHERE d.id_empresa = ?) x ON x.id_empresa = o.id_empresa AND x.id_orden = o.id_orden ' +
        'WHERE o.id_empresa = ? GROUP BY o.id_orden, o.numero, o.estado', [e, e])) {
        const n = numeroOrden(f.numero);
        const rec = Number(f.recepciones), excedidas = Number(f.excedidas), pendientes = Number(f.pendientes);
        if (excedidas > 0) errores.push(`En la orden ${n} se recibió más de lo pedido. Avise al soporte técnico.`);
        else if (['BORRADOR', 'ANULADA', 'ENVIADA'].includes(f.estado) && rec > 0) errores.push(`La orden ${n} está ${ESTADO_ORDEN_TEXTO[f.estado] ?? f.estado} pero tiene recepciones. Avise al soporte técnico.`);
        else if (f.estado === 'RECIBIDA' && pendientes > 0) errores.push(`La orden ${n} dice que llegó completa, pero le falta mercancía. Avise al soporte técnico.`);
        else if (f.estado === 'PARCIAL' && (rec === 0 || pendientes === 0)) errores.push(`La orden ${n} dice que llegó en parte, pero eso no coincide con lo recibido. Avise al soporte técnico.`);
      }
      const prvInactivos = Number((await consultarUno<{ n: number }>(pool,
        "SELECT COUNT(DISTINCT o.id_proveedor) AS n FROM ordenes_compra o JOIN proveedores p ON p.id_proveedor = o.id_proveedor " +
        "WHERE o.id_empresa = ? AND p.activo = FALSE AND o.estado IN ('BORRADOR','ENVIADA','PARCIAL')", [e]))?.n);
      if (prvInactivos > 0) avisos.push(prvInactivos === 1 ? 'Hay 1 proveedor inactivo con órdenes de compra sin terminar. Hay que recibir, cerrar o anular esas órdenes.'
        : `Hay ${prvInactivos} proveedores inactivos con órdenes de compra sin terminar. Hay que recibir, cerrar o anular esas órdenes.`);
      const vencidas = Number((await consultarUno<{ n: number }>(pool,
        "SELECT COUNT(*) AS n FROM ordenes_compra WHERE id_empresa = ? AND estado IN ('ENVIADA','PARCIAL') AND fecha_esperada < ?", [e, reloj.hoy()]))?.n);
      if (vencidas > 0) avisos.push(vencidas === 1 ? 'Hay 1 orden de compra atrasada: ya pasó su fecha de entrega y falta mercancía. Llame al proveedor.'
        : `Hay ${vencidas} órdenes de compra atrasadas: ya pasó su fecha de entrega y falta mercancía. Llame a los proveedores.`);

      // Conteos físicos. Un conteo aplicado tiene exactamente un ajuste por cada producto con diferencia
      // (de esa diferencia y en su bodega) y ninguno más; uno abierto o anulado no tiene ajustes.
      for (const f of await consultar<{ numero: number; estado: string }>(pool,
        'SELECT k.numero, k.estado FROM conteos k WHERE k.id_empresa = ? AND (' +
        " (k.estado <> 'APLICADO' AND EXISTS (SELECT 1 FROM movimientos m WHERE m.id_empresa = k.id_empresa AND m.id_conteo = k.id_conteo))" +
        " OR (k.estado = 'APLICADO' AND (" +
        '   EXISTS (SELECT 1 FROM conteos_detalle cd WHERE cd.id_empresa = k.id_empresa AND cd.id_conteo = k.id_conteo AND (cd.stock_sistema IS NULL OR' +
        '     (cd.cantidad <> cd.stock_sistema) <> EXISTS (SELECT 1 FROM movimientos m WHERE m.id_empresa = cd.id_empresa AND m.id_conteo = cd.id_conteo' +
        '       AND m.id_producto = cd.id_producto AND m.id_bodega = k.id_bodega AND m.cantidad = ABS(cd.cantidad - cd.stock_sistema)' +
        "       AND m.tipo = IF(cd.cantidad > cd.stock_sistema, 'AJUSTE_POSITIVO', 'AJUSTE_NEGATIVO'))))" +
        '   OR EXISTS (SELECT 1 FROM movimientos m WHERE m.id_empresa = k.id_empresa AND m.id_conteo = k.id_conteo AND NOT EXISTS (' +
        '     SELECT 1 FROM conteos_detalle cd WHERE cd.id_conteo = m.id_conteo AND cd.id_producto = m.id_producto AND cd.cantidad <> cd.stock_sistema))' +
        '))) ORDER BY k.numero LIMIT 50', [e])) {
        errores.push(`En el conteo físico ${numeroConteo(f.numero)} no cuadran las diferencias con sus ajustes. Avise al soporte técnico.`);
      }
      const abiertos = Number((await consultarUno<{ n: number }>(pool,
        "SELECT COUNT(*) AS n FROM conteos WHERE id_empresa = ? AND estado = 'ABIERTO' AND abierto_en < ?", [e, reloj.hoy()]))?.n);
      if (abiertos > 0) avisos.push(abiertos === 1 ? 'Hay 1 conteo físico abierto desde antes de hoy: aplíquelo o anúlelo.'
        : `Hay ${abiertos} conteos físicos abiertos desde antes de hoy: aplíquelos o anúlelos.`);

      const sinBodega = Number((await consultarUno<{ n: number }>(pool,
        'SELECT COUNT(*) AS n FROM usuarios u JOIN roles r ON r.id_rol = u.id_rol WHERE u.id_empresa = ? AND r.nombre = \'BODEGA\' AND u.activo = TRUE ' +
        'AND NOT EXISTS (SELECT 1 FROM usuarios_bodegas ub JOIN bodegas b ON b.id_bodega = ub.id_bodega WHERE ub.id_usuario = u.id_usuario AND b.activo = TRUE)', [e]))?.n);
      if (sinBodega > 0) avisos.push(sinBodega === 1 ? 'Hay 1 usuario de bodega sin ninguna bodega activa. Así no puede trabajar: asígnele una en Usuarios.'
        : `Hay ${sinBodega} usuarios de bodega sin ninguna bodega activa. Así no pueden trabajar: asígneles una en Usuarios.`);

      const admins = Number((await consultarUno<{ n: number }>(pool,
        "SELECT COUNT(*) AS n FROM usuarios u JOIN roles r ON r.id_rol = u.id_rol WHERE u.id_empresa = ? AND r.nombre = 'ADMIN' AND u.activo = TRUE", [e]))?.n);
      if (admins === 0) errores.push('No hay ningún administrador activo. Avise al soporte técnico.');
      else if (admins < MIN_ADMINISTRADORES) avisos.push(`Solo hay ${admins} administrador activo. Cree otro en Usuarios: se recomiendan al menos ${MIN_ADMINISTRADORES}.`);

      const sinClave = Number((await consultarUno<{ n: number }>(pool,
        'SELECT COUNT(*) AS n FROM usuarios WHERE id_empresa = ? AND activo = TRUE AND hash_clave IS NULL', [e]))?.n);
      if (sinClave > 0) avisos.push(sinClave === 1 ? 'Hay 1 usuario activo sin contraseña: no podrá entrar. Póngale una en Usuarios.'
        : `Hay ${sinClave} usuarios activos sin contraseña: no podrán entrar. Póngales una en Usuarios.`);

      // Si la base está en otro equipo, la conexión debe ir cifrada (el socket local nunca sale del equipo)
      if (!cfg.bd.socket && !['127.0.0.1', 'localhost', '::1'].includes(cfg.bd.host)) {
        const ssl = await consultarUno<{ Value: string }>(pool, "SHOW SESSION STATUS LIKE 'Ssl_cipher'");
        if (!ssl?.Value) errores.push('La conexión con los datos no va cifrada. Avise al soporte técnico.');
      }
      return { ok: true, errores, avisos };
    }
  });

  // El respaldo completo tiene los datos de todas las empresas, así que es solo del operador
  // de la plataforma. El ADMIN de cada empresa exporta sus propios datos (GET /empresa/exportacion).
  r.agregar({
    metodo: 'post', ruta: '/respaldos', etiqueta: 'Plataforma', acceso: ['PLATAFORMA'], estadoExito: 201,
    resumen: 'Crear un respaldo completo de la base de datos (todas las empresas)',
    descripcion: 'Se guarda en el servidor (carpeta configurada en RUTA_RESPALDOS) con su huella SHA-256. Como máximo uno por minuto.',
    async manejador({ ctx }) {
      const ahora = reloj.ahoraMs();
      if ((ultimoRespaldo.get(0) ?? 0) + ESPERA_RESPALDO_MS > ahora) {
        throw errores.demasiados('Ya se creó un respaldo hace menos de un minuto. Espere un momento y vuelva a intentar.');
      }
      ultimoRespaldo.set(0, ahora);
      const r2 = await crearRespaldo(pool, cfg.rutaRespaldos, reloj);
      await auditor.registrar(ctx.actor, AUD.RESPALDO, r2.archivo, `${r2.filas} filas · ${r2.bytes} bytes · SHA-256 ${r2.huella.slice(0, 16)}…`);
      return { ok: true, mensaje: `Respaldo creado: "${r2.archivo}".`, archivo: r2.archivo, bytes: r2.bytes, huella: r2.huella, filas: r2.filas };
    }
  });

  r.agregar({
    metodo: 'get', ruta: '/respaldos', etiqueta: 'Plataforma', acceso: ['PLATAFORMA'],
    resumen: 'Listar los respaldos guardados en el servidor',
    async manejador() {
      return { ok: true, respaldos: listarRespaldos(cfg.rutaRespaldos) };
    }
  });

  r.agregar({
    metodo: 'get', ruta: '/respaldos/:archivo', etiqueta: 'Plataforma', acceso: ['PLATAFORMA'], tipoRespuesta: 'archivo',
    resumen: 'Descargar un respaldo',
    parametros: z.object({ archivo: z.string().max(100) }),
    async manejador({ parametros, ctx, res }) {
      // Solo nombres con el formato exacto: impide salir de la carpeta (../)
      if (!PATRON_ARCHIVO.test(parametros.archivo)) throw errores.noEncontrado('Ese respaldo no existe. Elija uno de la lista.');
      const ruta = path.join(cfg.rutaRespaldos, parametros.archivo);
      if (!fs.existsSync(ruta)) throw errores.noEncontrado('Ese respaldo no existe. Elija uno de la lista.');
      await auditor.registrar(ctx.actor, AUD.RESPALDO_DESCARGADO, parametros.archivo);
      res.setHeader('Content-Type', 'application/gzip');
      res.setHeader('Content-Disposition', `attachment; filename="${parametros.archivo}"`);
      res.send(fs.readFileSync(ruta));
      return undefined;
    }
  });
}
