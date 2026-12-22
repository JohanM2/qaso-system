import type { ReactNode } from 'react';

export type TipoMensaje = 'exito' | 'error' | 'aviso' | 'info';

/**
 * Mensaje en línea. Los errores se anuncian de inmediato a los lectores de pantalla. «sinAnuncio»: el mensaje ya está
 * dentro de una región que se anuncia (por ejemplo, el resultado de una lista), así no se anuncia dos veces.
 */
export function Mensaje({ tipo = 'info', children, accion, sinAnuncio = false }: { tipo?: TipoMensaje; children: ReactNode; accion?: ReactNode; sinAnuncio?: boolean }) {
  if (!children) return null;
  return (
    <div className={`mensaje mensaje-${tipo}`} role={sinAnuncio ? undefined : tipo === 'error' ? 'alert' : 'status'}>
      <div className="mensaje-texto">{children}</div>
      {accion}
    </div>
  );
}

export function Cargando({ texto = 'Cargando…' }: { texto?: string }) {
  return <p className="cargando" role="status">{texto}</p>;
}

/** Texto de un error para mostrarlo al usuario (con la referencia si el servidor la dio). */
export function textoError(e: unknown): string {
  const err = e as { message?: string; referencia?: string };
  const base = err?.message || 'No se pudo hacer. Vuelva a intentar.';
  return err?.referencia ? `${base} (referencia ${err.referencia})` : base;
}
