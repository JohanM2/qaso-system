// Auditoría de las acciones sensibles. Nunca interrumpe la operación principal si falla.
import { ejecutar, type Ejecutor } from './bd.js';
import type { Registro } from './registro.js';

export const AUD = {
  LOGIN_OK: 'Inicio de sesión',
  LOGIN_FALLIDO: 'Inicio de sesión fallido',
  BLOQUEO: 'Cuenta bloqueada',
  LOGOUT: 'Cierre de sesión',
  CAMBIO_CLAVE: 'Cambio de contraseña',
  CAMBIO_CLAVE_FALLIDO: 'Cambio de contraseña fallido',
  ACCESO_DENEGADO: 'Acceso denegado',
  USUARIO_CREADO: 'Usuario creado',
  USUARIO_MODIFICADO: 'Usuario modificado',
  PRODUCTO_CREADO: 'Producto creado',
  PRODUCTO_EDITADO: 'Producto editado',
  PRODUCTO_INACTIVADO: 'Producto inactivado',
  PRODUCTO_REACTIVADO: 'Producto reactivado',
  AJUSTE: 'Ajuste de inventario',
  CONTEO_OK: 'Conteo sin diferencia',
  EXPORTACION: 'Exportación de stock',
  INICIALIZACION: 'Sistema inicializado',
  RESPALDO: 'Respaldo creado',
  RESPALDO_DESCARGADO: 'Respaldo descargado',
  DOS_PASOS_ACTIVADA: 'Verificación en dos pasos activada',
  DOS_PASOS_DESACTIVADA: 'Verificación en dos pasos desactivada',
  DOS_PASOS_RESTABLECIDA: 'Verificación en dos pasos restablecida',
  DOS_PASOS_FALLIDA: 'Código de verificación fallido',
  BODEGA_CREADA: 'Bodega creada',
  BODEGA_EDITADA: 'Bodega editada',
  BODEGA_INACTIVADA: 'Bodega inactivada',
  BODEGA_REACTIVADA: 'Bodega reactivada',
  TRASLADO_ENVIADO: 'Traslado enviado',
  TRASLADO_RECIBIDO: 'Traslado recibido',
  TRASLADO_ANULADO: 'Traslado anulado',
  PROVEEDOR_CREADO: 'Proveedor creado',
  PROVEEDOR_EDITADO: 'Proveedor editado',
  PROVEEDOR_INACTIVADO: 'Proveedor inactivado',
  PROVEEDOR_REACTIVADO: 'Proveedor reactivado',
  ORDEN_CREADA: 'Orden de compra creada',
  ORDEN_EDITADA: 'Orden de compra editada',
  ORDEN_ENVIADA: 'Orden de compra enviada',
  ORDEN_ANULADA: 'Orden de compra anulada',
  ORDEN_CERRADA: 'Orden de compra cerrada',
  MERCANCIA_RECIBIDA: 'Mercancía recibida',
  EMPRESA_CREADA: 'Empresa creada',
  EMPRESA_EDITADA: 'Empresa editada',
  EMPRESA_INACTIVADA: 'Empresa inactivada',
  EMPRESA_REACTIVADA: 'Empresa reactivada',
  DATOS_EXPORTADOS: 'Datos de la empresa exportados',
  CODIGO_INTERNO_GENERADO: 'Código de barras interno generado',
  CONTEO_ABIERTO: 'Conteo físico abierto',
  CONTEO_APLICADO: 'Conteo físico aplicado',
  CONTEO_ANULADO: 'Conteo físico anulado',
  REPOSICION_EDITADA: 'Parámetros del pedido sugerido editados',
  PRODUCTOS_IMPORTADOS: 'Productos importados',
  KARDEX_EXPORTADO: 'Kardex descargado'
} as const;

export type Accion = (typeof AUD)[keyof typeof AUD];

/** Quién hizo la acción (se guarda como texto para conservar la evidencia). */
export interface Actor {
  idEmpresa?: number | null;
  idUsuario?: number | null;
  usuario?: string | null;
  rol?: string | null;
  ip?: string | null;
}

export interface Auditor {
  registrar(actor: Actor, accion: Accion, objeto?: string | null, detalle?: string | null, ej?: Ejecutor): Promise<void>;
  /** Igual que registrar, con un tope por ventana de 10 minutos para que nadie inunde el registro. */
  registrarLimitado(clave: string, maximo: number, actor: Actor, accion: Accion, objeto?: string | null, detalle?: string | null): Promise<void>;
}

const corte = (v: string | null | undefined, n: number) => (v === null || v === undefined ? null : String(v).slice(0, n));

export function crearAuditor(ejecutorBase: Ejecutor, registro: Registro, ahoraMs: () => number): Auditor {
  const ventanas = new Map<string, { n: number; hasta: number }>();
  const VENTANA_MS = 10 * 60 * 1000;

  async function registrar(actor: Actor, accion: Accion, objeto?: string | null, detalle?: string | null, ej?: Ejecutor) {
    try {
      await ejecutar(ej ?? ejecutorBase,
        'INSERT INTO auditoria (id_empresa, id_usuario, usuario, rol, accion, objeto, detalle, ip) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [actor.idEmpresa ?? null, actor.idUsuario ?? null, corte(actor.usuario, 60), corte(actor.rol, 20), accion,
          corte(objeto, 60), corte(detalle, 1000), corte(actor.ip, 45)]);
    } catch (error) {
      registro.error({ err: error, accion }, 'No se pudo escribir en la auditoría');
    }
  }

  async function registrarLimitado(clave: string, maximo: number, actor: Actor, accion: Accion, objeto?: string | null, detalle?: string | null) {
    const ahora = ahoraMs();
    const v = ventanas.get(clave);
    if (v && v.hasta > ahora) {
      if (v.n >= maximo) return;
      v.n++;
    } else {
      ventanas.set(clave, { n: 1, hasta: ahora + VENTANA_MS });
      if (ventanas.size > 10000) for (const [k, x] of ventanas) if (x.hasta <= ahora) ventanas.delete(k);
    }
    await registrar(actor, accion, objeto, detalle);
  }

  return { registrar, registrarLimitado };
}
