// Conteo físico con escáner.
//
//   1. abrir:    ADMIN o BODEGA (en sus bodegas) abre el conteo de una bodega; solo uno abierto por bodega;
//   2. contar:   cada lectura del escáner suma 1 (o la cantidad indicada) al producto; también se puede
//                escribir la cantidad o quitar un producto. Varias personas pueden contar a la vez;
//   3. aplicar:  un ADMIN compara lo contado con el stock de la bodega en ese momento y registra cada
//                diferencia como ajuste con motivo "Conteo físico" (los ajustes siguen siendo solo del ADMIN);
//   o anular:    un ADMIN lo anula con motivo, sin mover el inventario.
//
// Conteo a ciegas: mientras el conteo está abierto, solo el ADMIN ve el stock del sistema y las
// diferencias; quien cuenta no las ve, para que cuente lo que hay y no lo que espera encontrar.
// Los productos que no se contaron no se ajustan, salvo que el ADMIN pida tomarlos como 0 al aplicar.
//
// Concurrencia: cada lectura bloquea el conteo en modo compartido y suma en una sola sentencia
// (INSERT … ON DUPLICATE KEY UPDATE), así dos lecturas simultáneas nunca se pierden. Aplicar y anular lo
// bloquean en modo exclusivo: esperan a que terminen las lecturas en curso y las nuevas esperan a que acaben.
import { z } from 'zod';
import { AUD } from '../auditoria.js';
import { consultar, consultarUno, ejecutar, enTransaccion, type Conexion, type Ejecutor } from '../bd.js';
import type { Dependencias } from '../dependencias.js';
import { errores } from '../errores.js';
import type { Contexto, RegistroRutas } from '../http.js';
import { fechaVista } from '../tiempo.js';
import { condicionTexto } from '../busqueda/listas.js';
import { bodegaPorCodigo, bodegaParaRegistrar, exigirPermisoBodega, idsAsignadas, normalizarCodigoBodega, type Bodega } from './bodegas_comun.js';
import { CANTIDAD_MAXIMA, MAX_OBSERVACIONES, aNumero, mapaStock, productoEscaneado, productoPorCodigo, redondear, stockProducto } from './inventario_comun.js';
import { registrarMovimiento } from './movimientos.js';
import { normalizarCodigo } from './productos.js';

const TODOS = ['ADMIN', 'BODEGA', 'CONSULTA'] as const;
const ESTADOS = ['ABIERTO', 'APLICADO', 'ANULADO'] as const;
export const MAX_LINEAS_CONTEO = 5000;
export const MOTIVO_CONTEO = 'Conteo físico';
const numeroOTexto = z.union([z.number(), z.string().max(50)]);
const parametroId = z.object({ id: z.string().max(30) });

/** Número visible de un conteo: CF-000012 (consecutivo por empresa). */
export const numeroConteo = (n: number) => 'CF-' + String(n).padStart(6, '0');

/** Acepta "12" o "CF-000012". */
function leerNumero(texto: string): number {
  const m = /^(?:CF-)?(\d{1,12})$/i.exec(texto.trim());
  const n = m ? Number(m[1]) : NaN;
  if (!Number.isSafeInteger(n) || n <= 0) throw errores.noEncontrado('Ese conteo no existe. Búsquelo en la lista de conteos.');
  return n;
}

interface FilaConteo {
  id_conteo: number;
  numero: number;
  estado: (typeof ESTADOS)[number];
  observaciones: string | null;
  abierto_en: string;
  aplicado_en: string | null;
  anulado_en: string | null;
  motivo_anulacion: string | null;
  id_bodega: number;
  bodega_codigo: string;
  bodega_nombre: string;
  bodega_activa: number;
  abierto_por: string;
  aplicado_por: string | null;
  anulado_por: string | null;
  productos: number;
  lecturas: number;
}

const SQL_CONTEOS =
  'SELECT k.id_conteo, k.numero, k.estado, k.observaciones, k.abierto_en, k.aplicado_en, k.anulado_en, k.motivo_anulacion, ' +
  'k.id_bodega, b.codigo AS bodega_codigo, b.nombre AS bodega_nombre, b.activo AS bodega_activa, ' +
  'ua.usuario AS abierto_por, up.usuario AS aplicado_por, un.usuario AS anulado_por, ' +
  '(SELECT COUNT(*) FROM conteos_detalle d WHERE d.id_empresa = k.id_empresa AND d.id_conteo = k.id_conteo) AS productos, ' +
  '(SELECT COALESCE(SUM(d.lecturas), 0) FROM conteos_detalle d WHERE d.id_empresa = k.id_empresa AND d.id_conteo = k.id_conteo) AS lecturas ' +
  'FROM conteos k JOIN bodegas b ON b.id_bodega = k.id_bodega JOIN usuarios ua ON ua.id_usuario = k.id_usuario ' +
  'LEFT JOIN usuarios up ON up.id_usuario = k.id_usuario_aplica LEFT JOIN usuarios un ON un.id_usuario = k.id_usuario_anula ' +
  'WHERE k.id_empresa = ?';

/** Lo que el usuario de la sesión puede hacer con el conteo (la interfaz lo usa para mostrar los botones). */
function permisos(f: FilaConteo, ctx: Contexto, asignadas: number[]) {
  const abierto = f.estado === 'ABIERTO';
  const rol = ctx.usuario.rol;
  const activa = f.bodega_activa === 1;
  return {
    puedeContar: abierto && activa && (rol === 'ADMIN' || (rol === 'BODEGA' && asignadas.includes(f.id_bodega))),
    puedeAplicar: abierto && activa && rol === 'ADMIN',
    puedeAnular: abierto && rol === 'ADMIN',
    /** Conteo a ciegas: el stock del sistema solo se muestra al ADMIN o cuando el conteo ya no está abierto. */
    veStock: !abierto || rol === 'ADMIN'
  };
}

function aConteo(f: FilaConteo, ctx: Contexto, asignadas: number[]) {
  return {
    id: f.numero, numero: numeroConteo(f.numero), estado: f.estado,
    bodega: { codigo: f.bodega_codigo, nombre: f.bodega_nombre },
    productos: Number(f.productos), lecturas: Number(f.lecturas),
    observaciones: f.observaciones ?? '',
    abiertoPor: f.abierto_por, abierto: fechaVista(f.abierto_en, true),
    aplicadoPor: f.aplicado_por ?? '', aplicado: fechaVista(f.aplicado_en, true),
    anuladoPor: f.anulado_por ?? '', anulado: fechaVista(f.anulado_en, true), motivoAnulacion: f.motivo_anulacion ?? '',
    ...permisos(f, ctx, asignadas)
  };
}

const asignadasDe = (ej: Ejecutor, ctx: Contexto) => (ctx.usuario.rol === 'BODEGA' ? idsAsignadas(ej, ctx.usuario.id) : Promise.resolve([]));

/**
 * Bloquea el conteo (por su número) y exige que siga ABIERTO.
 * "compartido" para contar (varias lecturas a la vez); "exclusivo" para aplicarlo o anularlo.
 */
async function conteoAbierto(c: Conexion, idEmpresa: number, numero: number, bloqueo: 'compartido' | 'exclusivo'): Promise<{ id: number; bodega: Bodega }> {
  const f = await consultarUno<{ id_conteo: number; estado: string; id_bodega: number }>(c,
    'SELECT id_conteo, estado, id_bodega FROM conteos WHERE id_empresa = ? AND numero = ?' + (bloqueo === 'compartido' ? ' FOR SHARE' : ' FOR UPDATE'),
    [idEmpresa, numero]);
  if (!f) throw errores.noEncontrado('Ese conteo no existe. Búsquelo en la lista de conteos.');
  if (f.estado === 'APLICADO') throw errores.conflicto(`El conteo ${numeroConteo(numero)} ya se aplicó y no se puede cambiar. Si falta algo, abra un conteo nuevo.`);
  if (f.estado === 'ANULADO') throw errores.conflicto(`El conteo ${numeroConteo(numero)} está anulado y no se puede cambiar. Abra un conteo nuevo.`);
  const b = await consultarUno<{ codigo: string }>(c, 'SELECT codigo FROM bodegas WHERE id_bodega = ?', [f.id_bodega]);
  const bodega = await bodegaPorCodigo(c, idEmpresa, b!.codigo, 'compartido');
  return { id: f.id_conteo, bodega: bodega! };
}

/** Cantidad contada: 0 o mayor, con 2 decimales como máximo. */
function leerCantidad(v: unknown, minimo: 0 | 'positiva'): number {
  const n = redondear(aNumero(v));
  if (!Number.isFinite(n) || n < 0 || (minimo === 'positiva' && n === 0)) {
    throw errores.solicitud(minimo === 'positiva' ? 'Escriba una cantidad mayor que 0.' : 'Escriba cuánto contó: 0 o más.');
  }
  if (n > CANTIDAD_MAXIMA) throw errores.solicitud('La cantidad es demasiado grande. Revise que esté bien escrita.');
  return n;
}

async function exigirEspacio(c: Conexion, idEmpresa: number, idConteo: number, idProducto: number): Promise<void> {
  const ya = await consultarUno(c, 'SELECT 1 AS x FROM conteos_detalle WHERE id_conteo = ? AND id_producto = ?', [idConteo, idProducto]);
  if (ya) return;
  const n = await consultarUno<{ n: number }>(c, 'SELECT COUNT(*) AS n FROM conteos_detalle WHERE id_empresa = ? AND id_conteo = ?', [idEmpresa, idConteo]);
  if (Number(n?.n) >= MAX_LINEAS_CONTEO) throw errores.solicitud(`Un conteo puede tener hasta ${MAX_LINEAS_CONTEO} productos distintos. Aplique este y abra otro para los demás.`);
}

export function rutasConteos(r: RegistroRutas, d: Dependencias): void {
  const { pool, auditor, reloj } = d;

  r.agregar({
    metodo: 'post', ruta: '/conteos', etiqueta: 'Conteos', acceso: ['ADMIN', 'BODEGA'], estadoExito: 201,
    resumen: 'Abrir el conteo físico de una bodega',
    descripcion: 'Solo puede haber un conteo abierto por bodega. Un usuario BODEGA solo abre conteos en sus bodegas asignadas.',
    cuerpo: z.object({ bodega: z.string().max(100).optional(), observaciones: z.string().max(5000).optional() }),
    async manejador({ cuerpo, ctx }) {
      const observaciones = (cuerpo.observaciones ?? '').trim();
      if (observaciones.length > MAX_OBSERVACIONES) throw errores.solicitud(`Las observaciones son muy largas: use máximo ${MAX_OBSERVACIONES} caracteres.`);
      const e = ctx.usuario.idEmpresa;
      const r2 = await enTransaccion(pool, async (c) => {
        const bodega = await bodegaParaRegistrar(d, ctx, cuerpo.bodega, c, 'hacer conteos');
        const otro = await consultarUno<{ numero: number }>(c, "SELECT numero FROM conteos WHERE id_empresa = ? AND bodega_abierta = ?", [e, bodega.id]);
        if (otro) throw errores.conflicto(`Ya hay un conteo abierto en la bodega ${bodega.codigo}: el ${numeroConteo(otro.numero)}. Siga contando en ese, o aplíquelo o anúlelo primero.`);
        let id: number;
        try {
          // El número consecutivo de la empresa lo asigna la base de datos (disparador cnt_numero)
          id = (await ejecutar(c, 'INSERT INTO conteos (id_empresa, numero, id_bodega, bodega_abierta, observaciones, id_usuario, abierto_en) VALUES (?, 0, ?, ?, ?, ?, ?)',
            [e, bodega.id, bodega.id, observaciones || null, ctx.usuario.id, reloj.ahora()])).insertId;
        } catch (err) {
          // Otra persona abrió un conteo en la misma bodega en el mismo instante
          if ((err as { code?: string })?.code === 'ER_DUP_ENTRY') throw errores.conflicto(`Ya hay un conteo abierto en la bodega ${bodega.codigo}. Siga contando en ese.`);
          throw err;
        }
        const n = Number((await consultarUno<{ numero: number }>(c, 'SELECT numero FROM conteos WHERE id_conteo = ?', [id]))!.numero);
        await auditor.registrar(ctx.actor, AUD.CONTEO_ABIERTO, numeroConteo(n), 'Bodega ' + bodega.codigo + (observaciones ? ' · ' + observaciones : ''), c);
        return { n, bodega: bodega.codigo };
      });
      return { ok: true, id: r2.n, numero: numeroConteo(r2.n), mensaje: `Conteo ${numeroConteo(r2.n)} abierto en la bodega ${r2.bodega}. Ya puede escanear los productos.` };
    }
  });

  r.agregar({
    metodo: 'get', ruta: '/conteos', etiqueta: 'Conteos', acceso: TODOS,
    resumen: 'Listar conteos físicos (más recientes primero, máximo 200)',
    descripcion: '«texto» (búsqueda fácil): cada palabra en la bodega o las observaciones; «CF-000012» o «cf 12» buscan ese conteo.',
    consulta: z.object({ texto: z.string().max(500).optional(), estado: z.string().max(30).optional(), bodega: z.string().max(100).optional() }),
    async manejador({ consulta, ctx }) {
      const e = ctx.usuario.idEmpresa;
      const donde: string[] = [];
      const params: (string | number)[] = [e];
      const estado = (consulta.estado ?? '').trim().toUpperCase();
      if (estado) {
        if (!(ESTADOS as readonly string[]).includes(estado)) throw errores.solicitud('Ese estado de conteo no existe. Elija uno de la lista.');
        donde.push('k.estado = ?');
        params.push(estado);
      }
      const codigo = normalizarCodigoBodega(consulta.bodega);
      if (codigo && codigo !== 'TODAS') {
        const b = await bodegaPorCodigo(pool, e, codigo);
        if (!b) throw errores.noEncontrado('Esa bodega no existe. Elija una de la lista.');
        donde.push('k.id_bodega = ?');
        params.push(b.id);
      }
      const texto = condicionTexto(consulta.texto, {
        columnas: ['b.nombre', 'b.codigo', 'k.observaciones'],
        numero: { tipo: 'CONTEO', columna: 'k.numero' }
      });
      if (texto) { donde.push(texto.sql); params.push(...texto.params); }
      const filas = await consultar<FilaConteo>(pool, SQL_CONTEOS + donde.map((x) => ' AND ' + x).join('') + ' ORDER BY k.numero DESC LIMIT 200', params);
      const asignadas = await asignadasDe(pool, ctx);
      return { ok: true, conteos: filas.map((f) => aConteo(f, ctx, asignadas)) };
    }
  });

  r.agregar({
    metodo: 'get', ruta: '/conteos/:id', etiqueta: 'Conteos', acceso: TODOS,
    resumen: 'Detalle de un conteo: lo contado y, para el ADMIN, el stock del sistema y las diferencias',
    descripcion: 'Mientras el conteo está abierto, «enSistema», «diferencia» y el stock de «sinContar» solo se envían al ADMIN (conteo a ciegas). ' +
      '«sinContar» son los productos activos con stock en la bodega que aún no se han contado. Ya aplicado, «enSistema» es el stock en el momento de aplicarlo.',
    parametros: parametroId,
    async manejador({ parametros, ctx }) {
      const n = leerNumero(parametros.id);
      const e = ctx.usuario.idEmpresa;
      const f = await consultarUno<FilaConteo>(pool, SQL_CONTEOS + ' AND k.numero = ?', [e, n]);
      if (!f) throw errores.noEncontrado('Ese conteo no existe. Búsquelo en la lista de conteos.');
      const conteo = aConteo(f, ctx, await asignadasDe(pool, ctx));
      const lineas = await consultar<{ id_producto: number; codigo: string; codigo_barras: string | null; nombre: string; unidad: string; activo: number;
        cantidad: number; lecturas: number; stock_sistema: number | null; usuario: string; actualizado_en: string }>(pool,
        'SELECT p.id_producto, p.codigo, p.codigo_barras, p.nombre, un.nombre AS unidad, p.activo, d.cantidad, d.lecturas, d.stock_sistema, u.usuario, d.actualizado_en ' +
        'FROM conteos_detalle d JOIN productos p ON p.id_producto = d.id_producto JOIN unidades un ON un.id_unidad = p.id_unidad ' +
        'JOIN usuarios u ON u.id_usuario = d.id_usuario WHERE d.id_empresa = ? AND d.id_conteo = ? ORDER BY p.codigo', [e, f.id_conteo]);
      const abierto = f.estado === 'ABIERTO';
      const stockActual = abierto && conteo.veStock ? await mapaStock(pool, e, f.id_bodega) : new Map<number, number>();
      const enSistema = (idProducto: number, guardado: number | null): number | null => {
        if (!conteo.veStock || f.estado === 'ANULADO') return null;
        return abierto ? Math.max(0, redondear(stockActual.get(idProducto) ?? 0)) : guardado === null ? null : redondear(Number(guardado));
      };

      const salida = lineas.map((l) => {
        const sistema = enSistema(l.id_producto, l.stock_sistema);
        const cantidad = redondear(Number(l.cantidad));
        return {
          codigo: l.codigo, codigoBarras: l.codigo_barras ?? '', nombre: l.nombre, unidad: l.unidad, activo: l.activo === 1,
          cantidad, lecturas: Number(l.lecturas), enSistema: sistema, diferencia: sistema === null ? null : redondear(cantidad - sistema),
          actualizadoPor: l.usuario, actualizado: fechaVista(l.actualizado_en, true)
        };
      });

      let sinContar: { codigo: string; nombre: string; unidad: string; enSistema: number | null }[] = [];
      if (abierto) {
        const filas = await consultar<{ id_producto: number; codigo: string; nombre: string; unidad: string; stock: number }>(pool,
          'SELECT p.id_producto, p.codigo, p.nombre, un.nombre AS unidad, s.stock FROM v_stock s JOIN productos p ON p.id_producto = s.id_producto ' +
          'JOIN unidades un ON un.id_unidad = p.id_unidad WHERE s.id_empresa = ? AND s.id_bodega = ? AND s.stock > 0 AND p.activo = TRUE ' +
          'AND NOT EXISTS (SELECT 1 FROM conteos_detalle d WHERE d.id_conteo = ? AND d.id_producto = s.id_producto) ORDER BY p.codigo LIMIT 1000',
          [e, f.id_bodega, f.id_conteo]);
        sinContar = filas.map((x) => ({ codigo: x.codigo, nombre: x.nombre, unidad: x.unidad, enSistema: conteo.veStock ? redondear(Number(x.stock)) : null }));
      }

      const conDiferencia = salida.filter((l) => l.diferencia !== null && l.diferencia !== 0);
      return {
        ok: true,
        conteo: {
          ...conteo,
          lineas: salida,
          sinContar,
          resumen: conteo.veStock && f.estado !== 'ANULADO'
            ? {
                coinciden: salida.filter((l) => l.diferencia === 0).length,
                sobrantes: conDiferencia.filter((l) => l.diferencia! > 0).length,
                faltantes: conDiferencia.filter((l) => l.diferencia! < 0).length,
                unidadesSobrantes: redondear(conDiferencia.reduce((s, l) => s + Math.max(0, l.diferencia!), 0)),
                unidadesFaltantes: redondear(conDiferencia.reduce((s, l) => s + Math.max(0, -l.diferencia!), 0))
              }
            : null
        }
      };
    }
  });

  r.agregar({
    metodo: 'post', ruta: '/conteos/:id/lecturas', etiqueta: 'Conteos', acceso: ['ADMIN', 'BODEGA'],
    resumen: 'Registrar una lectura del escáner: suma la cantidad (1 si no se indica) al producto leído',
    descripcion: '«valor» es lo que leyó el escáner (QR de etiqueta, código de barras o código del producto). Varias personas pueden contar a la vez.',
    parametros: parametroId,
    cuerpo: z.object({ valor: z.string().max(500).optional(), cantidad: numeroOTexto.optional() }),
    async manejador({ parametros, cuerpo, ctx }) {
      const n = leerNumero(parametros.id);
      const valor = (cuerpo.valor ?? '').trim();
      if (!valor) throw errores.solicitud('Escriba o escanee el código del producto.');
      const suma = cuerpo.cantidad === undefined || cuerpo.cantidad === '' ? 1 : leerCantidad(cuerpo.cantidad, 'positiva');
      const e = ctx.usuario.idEmpresa;
      const r2 = await enTransaccion(pool, async (c) => {
        const k = await conteoAbierto(c, e, n, 'compartido');
        await exigirPermisoBodega(ctx, k.bodega, c, 'hacer conteos');
        // Bloquear el producto ordena las lecturas simultáneas del mismo producto (sin choques al crear su línea)
        const hallado = await productoEscaneado(c, e, valor, true);
        if (!hallado) throw errores.noEncontrado('No hay ningún producto con ese código. Revise el código o créelo primero.');
        const p = hallado.producto;
        if (!p.activo) throw errores.solicitud(`El producto ${p.codigo} está inactivo, así que no se cuenta.`);
        await exigirEspacio(c, e, k.id, p.id);
        const actual = await consultarUno<{ cantidad: number }>(c, 'SELECT cantidad FROM conteos_detalle WHERE id_conteo = ? AND id_producto = ?', [k.id, p.id]);
        if (Number(actual?.cantidad ?? 0) + suma > CANTIDAD_MAXIMA) throw errores.solicitud('La cantidad es demasiado grande. Revise que esté bien escrita.');
        await ejecutar(c,
          'INSERT INTO conteos_detalle (id_empresa, id_conteo, id_producto, cantidad, lecturas, id_usuario, actualizado_en) VALUES (?, ?, ?, ?, 1, ?, ?) ' +
          'ON DUPLICATE KEY UPDATE cantidad = cantidad + VALUES(cantidad), lecturas = lecturas + 1, id_usuario = VALUES(id_usuario), actualizado_en = VALUES(actualizado_en)',
          [e, k.id, p.id, suma, ctx.usuario.id, reloj.ahora()]);
        const f = await consultarUno<{ cantidad: number; lecturas: number }>(c, 'SELECT cantidad, lecturas FROM conteos_detalle WHERE id_conteo = ? AND id_producto = ?', [k.id, p.id]);
        return { p, cantidad: redondear(Number(f!.cantidad)), lecturas: Number(f!.lecturas) };
      });
      return {
        ok: true,
        producto: { codigo: r2.p.codigo, nombre: r2.p.nombre, unidad: r2.p.unidad },
        cantidad: r2.cantidad, lecturas: r2.lecturas,
        mensaje: `${r2.p.codigo} · ${r2.p.nombre}: cantidad contada ${r2.cantidad}.`
      };
    }
  });

  r.agregar({
    metodo: 'put', ruta: '/conteos/:id/productos/:codigo', etiqueta: 'Conteos', acceso: ['ADMIN', 'BODEGA'],
    resumen: 'Escribir la cantidad contada de un producto (reemplaza lo que había; 0 = se contó y no hay)',
    parametros: z.object({ id: z.string().max(30), codigo: z.string().max(200) }),
    cuerpo: z.object({ cantidad: numeroOTexto.optional() }),
    async manejador({ parametros, cuerpo, ctx }) {
      const n = leerNumero(parametros.id);
      const codigo = normalizarCodigo(parametros.codigo);
      const cantidad = leerCantidad(cuerpo.cantidad, 0);
      const e = ctx.usuario.idEmpresa;
      const p = await enTransaccion(pool, async (c) => {
        const k = await conteoAbierto(c, e, n, 'compartido');
        await exigirPermisoBodega(ctx, k.bodega, c, 'hacer conteos');
        const prod = await productoPorCodigo(c, e, codigo, true);
        if (!prod) throw errores.noEncontrado('Ese producto no existe. Revise el código.');
        if (!prod.activo) throw errores.solicitud(`El producto ${prod.codigo} está inactivo, así que no se cuenta.`);
        await exigirEspacio(c, e, k.id, prod.id);
        await ejecutar(c,
          'INSERT INTO conteos_detalle (id_empresa, id_conteo, id_producto, cantidad, lecturas, id_usuario, actualizado_en) VALUES (?, ?, ?, ?, 0, ?, ?) ' +
          'ON DUPLICATE KEY UPDATE cantidad = VALUES(cantidad), id_usuario = VALUES(id_usuario), actualizado_en = VALUES(actualizado_en)',
          [e, k.id, prod.id, cantidad, ctx.usuario.id, reloj.ahora()]);
        return prod;
      });
      return { ok: true, mensaje: `${p.codigo} · ${p.nombre}: cantidad contada ${cantidad}.` };
    }
  });

  r.agregar({
    metodo: 'delete', ruta: '/conteos/:id/productos/:codigo', etiqueta: 'Conteos', acceso: ['ADMIN', 'BODEGA'],
    resumen: 'Quitar un producto del conteo (por ejemplo, si se escaneó por error)',
    parametros: z.object({ id: z.string().max(30), codigo: z.string().max(200) }),
    async manejador({ parametros, ctx }) {
      const n = leerNumero(parametros.id);
      const codigo = normalizarCodigo(parametros.codigo);
      const e = ctx.usuario.idEmpresa;
      await enTransaccion(pool, async (c) => {
        const k = await conteoAbierto(c, e, n, 'compartido');
        await exigirPermisoBodega(ctx, k.bodega, c, 'hacer conteos');
        const prod = await productoPorCodigo(c, e, codigo);
        const r2 = prod ? await ejecutar(c, 'DELETE FROM conteos_detalle WHERE id_conteo = ? AND id_producto = ?', [k.id, prod.id]) : null;
        if (!r2 || r2.affectedRows === 0) throw errores.noEncontrado('Ese producto no está en el conteo. Puede que otra persona ya lo haya quitado.');
      });
      return { ok: true, mensaje: `Producto ${codigo} quitado del conteo.` };
    }
  });

  r.agregar({
    metodo: 'post', ruta: '/conteos/:id/aplicacion', etiqueta: 'Conteos', acceso: ['ADMIN'],
    resumen: 'Aplicar el conteo: cada diferencia con el stock de la bodega se registra como ajuste con motivo «Conteo físico»',
    descripcion: 'El stock se toma en el momento de aplicar, con los productos bloqueados. Los productos que no se contaron no se ajustan, ' +
      'salvo con «noContadosEnCero»: entonces los productos activos con stock en la bodega que no se contaron se toman como 0.',
    parametros: parametroId,
    cuerpo: z.object({ noContadosEnCero: z.boolean().optional() }),
    async manejador({ parametros, cuerpo, ctx }) {
      const n = leerNumero(parametros.id);
      const numero = numeroConteo(n);
      const e = ctx.usuario.idEmpresa;
      const r2 = await enTransaccion(pool, async (c) => {
        const k = await conteoAbierto(c, e, n, 'exclusivo');
        await exigirPermisoBodega(ctx, k.bodega, c, 'aplicar conteos');
        let enCero = 0;
        if (cuerpo.noContadosEnCero) {
          const r3 = await ejecutar(c,
            'INSERT INTO conteos_detalle (id_empresa, id_conteo, id_producto, cantidad, lecturas, id_usuario, actualizado_en) ' +
            'SELECT s.id_empresa, ?, s.id_producto, 0, 0, ?, ? FROM v_stock s JOIN productos p ON p.id_producto = s.id_producto ' +
            'WHERE s.id_empresa = ? AND s.id_bodega = ? AND s.stock > 0 AND p.activo = TRUE ' +
            'AND NOT EXISTS (SELECT 1 FROM conteos_detalle d WHERE d.id_conteo = ? AND d.id_producto = s.id_producto)',
            [k.id, ctx.usuario.id, reloj.ahora(), e, k.bodega.id, k.id]);
          enCero = r3.affectedRows;
        }
        // Orden fijo de bloqueo (por código), igual que en los traslados
        const lineas = await consultar<{ id_producto: number; codigo: string; cantidad: number }>(c,
          'SELECT d.id_producto, p.codigo, d.cantidad FROM conteos_detalle d JOIN productos p ON p.id_producto = d.id_producto ' +
          'WHERE d.id_empresa = ? AND d.id_conteo = ? ORDER BY p.codigo', [e, k.id]);
        if (lineas.length === 0) throw errores.solicitud('El conteo todavía no tiene productos. Cuente al menos uno antes de aplicarlo.');

        let ajustes = 0, sobran = 0, faltan = 0;
        for (const l of lineas) {
          await consultar(c, 'SELECT id_producto FROM productos WHERE id_producto = ? FOR UPDATE', [l.id_producto]);
          const sistema = Math.max(0, await stockProducto(c, e, k.bodega.id, l.id_producto));
          const contado = redondear(Number(l.cantidad));
          await ejecutar(c, 'UPDATE conteos_detalle SET stock_sistema = ? WHERE id_conteo = ? AND id_producto = ?', [sistema, k.id, l.id_producto]);
          const diferencia = redondear(contado - sistema);
          if (diferencia === 0) continue;
          await registrarMovimiento(d, ctx, {
            codigo: l.codigo, fecha: reloj.hoy(), tipo: diferencia > 0 ? 'AJUSTE_POSITIVO' : 'AJUSTE_NEGATIVO', cantidad: Math.abs(diferencia),
            motivo: MOTIVO_CONTEO, observaciones: 'Conteo físico ' + numero, bodega: k.bodega.codigo, idConteo: k.id
          }, c);
          ajustes++;
          if (diferencia > 0) sobran = redondear(sobran + diferencia); else faltan = redondear(faltan - diferencia);
        }
        await ejecutar(c, "UPDATE conteos SET estado = 'APLICADO', bodega_abierta = NULL, id_usuario_aplica = ?, aplicado_en = ? WHERE id_conteo = ?",
          [ctx.usuario.id, reloj.ahora(), k.id]);
        await auditor.registrar(ctx.actor, AUD.CONTEO_APLICADO, numero,
          `Bodega ${k.bodega.codigo} · ${lineas.length} producto(s) contado(s)` + (enCero ? ` (${enCero} no contado(s) en 0)` : '') +
          ` · ${ajustes} ajuste(s): +${sobran} / −${faltan} unidades`, c);
        return { productos: lineas.length, ajustes, sobran, faltan, enCero };
      });
      return {
        ok: true, ...r2,
        mensaje: r2.ajustes === 0
          ? `Conteo ${numero} aplicado. Todo coincide con el sistema: no hizo falta ajustar.`
          : `Conteo ${numero} aplicado: ${r2.ajustes === 1 ? 'se hizo 1 ajuste' : `se hicieron ${r2.ajustes} ajustes`} (+${r2.sobran} / −${r2.faltan} unidades).`
      };
    }
  });

  r.agregar({
    metodo: 'post', ruta: '/conteos/:id/anulacion', etiqueta: 'Conteos', acceso: ['ADMIN'],
    resumen: 'Anular un conteo abierto, con motivo (no mueve el inventario)',
    parametros: parametroId,
    cuerpo: z.object({ motivo: z.string().max(5000).optional() }),
    async manejador({ parametros, cuerpo, ctx }) {
      const n = leerNumero(parametros.id);
      const motivo = (cuerpo.motivo ?? '').trim();
      if (motivo.length < 5) throw errores.solicitud('Explique por qué anula el conteo (al menos 5 letras).');
      if (motivo.length > MAX_OBSERVACIONES) throw errores.solicitud(`El motivo es muy largo: use máximo ${MAX_OBSERVACIONES} caracteres.`);
      const e = ctx.usuario.idEmpresa;
      const numero = numeroConteo(n);
      await enTransaccion(pool, async (c) => {
        const k = await conteoAbierto(c, e, n, 'exclusivo');
        await ejecutar(c, "UPDATE conteos SET estado = 'ANULADO', bodega_abierta = NULL, id_usuario_anula = ?, anulado_en = ?, motivo_anulacion = ? WHERE id_conteo = ?",
          [ctx.usuario.id, reloj.ahora(), motivo, k.id]);
        await auditor.registrar(ctx.actor, AUD.CONTEO_ANULADO, numero, 'Bodega ' + k.bodega.codigo + ' · Motivo: ' + motivo, c);
      });
      return { ok: true, mensaje: `Listo: el conteo ${numero} quedó anulado. El stock no cambió.` };
    }
  });
}
