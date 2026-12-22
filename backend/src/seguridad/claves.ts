import argon2 from 'argon2';
import { errores } from '../errores.js';

export const MIN_CLAVE = 8;
export const MAX_CLAVE = 128;

export interface Claves {
  hash(clave: string): Promise<string>;
  /** Verifica sin revelar por el tiempo de respuesta si el usuario existe (hash es null). */
  verificar(hash: string | null, clave: string): Promise<boolean>;
  /** true si el hash se hizo con parámetros distintos a los actuales (se recalcula al iniciar sesión). */
  necesitaRecalcular(hash: string): boolean;
}

export function crearClaves(opciones: { memoriaKib: number; iteraciones: number }): Claves {
  const parametros = { type: argon2.argon2id as 2, memoryCost: opciones.memoriaKib, timeCost: opciones.iteraciones, parallelism: 1 };
  let ficticio: Promise<string> | null = null;

  return {
    hash: (clave) => argon2.hash(clave, parametros),
    async verificar(hash, clave) {
      if (!hash) {
        // Usuario inexistente o sin contraseña: se calcula igual para que la respuesta tarde lo mismo
        ficticio ??= argon2.hash('usuario-inexistente', parametros);
        await argon2.verify(await ficticio, clave).catch(() => false);
        return false;
      }
      try {
        return await argon2.verify(hash, clave);
      } catch {
        return false;
      }
    },
    necesitaRecalcular(hash) {
      try {
        return argon2.needsRehash(hash, { memoryCost: parametros.memoryCost, timeCost: parametros.timeCost, parallelism: parametros.parallelism });
      } catch {
        return true;
      }
    }
  };
}

export function validarClaveNueva(clave: string, etiqueta = 'La contraseña'): void {
  if (clave.length < MIN_CLAVE || clave.length > MAX_CLAVE) {
    throw errores.solicitud(`${etiqueta} debe tener de ${MIN_CLAVE} a ${MAX_CLAVE} letras, números o signos.`);
  }
}
