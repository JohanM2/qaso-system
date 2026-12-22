export interface ControlIntentos {
  bloqueado(usuario: string, ip: string): boolean;
  /** Suma un fallo y devuelve cuántos lleva en la ventana actual. */
  fallo(usuario: string, ip: string): number;
  limpiar(usuario: string, ip: string): void;
  /** Quita todos los bloqueos de un usuario (al restablecer su contraseña). */
  limpiarUsuario(usuario: string): void;
}

export function crearControlIntentos(maximo: number, bloqueoMs: number, ahoraMs: () => number): ControlIntentos {
  const registro = new Map<string, { n: number; hasta: number }>();
  const clave = (u: string, ip: string) => u.toLowerCase() + '|' + ip;

  const vigente = (k: string) => {
    const r = registro.get(k);
    if (r && r.hasta <= ahoraMs()) { registro.delete(k); return undefined; }
    return r;
  };

  return {
    bloqueado: (u, ip) => (vigente(clave(u, ip))?.n ?? 0) >= maximo,
    fallo(u, ip) {
      const k = clave(u, ip);
      const r = vigente(k);
      const n = (r?.n ?? 0) + 1;
      registro.set(k, { n, hasta: ahoraMs() + bloqueoMs });
      if (registro.size > 50000) for (const [x] of registro) vigente(x);
      return n;
    },
    limpiar: (u, ip) => { registro.delete(clave(u, ip)); },
    limpiarUsuario(u) {
      const prefijo = u.toLowerCase() + '|';
      for (const k of [...registro.keys()]) if (k.startsWith(prefijo)) registro.delete(k);
    }
  };
}
