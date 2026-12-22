// Crea y reúne las piezas que comparten los módulos (base de datos, reloj, auditoría, seguridad).
import { crearAuditor, type Auditor } from './auditoria.js';
import { crearPool, type Pool } from './bd.js';
import type { Config } from './config.js';
import { errores } from './errores.js';
import { crearRegistro, type Registro } from './registro.js';
import { crearClaves, type Claves } from './seguridad/claves.js';
import { crearControlIntentos, type ControlIntentos } from './seguridad/intentos.js';
import { crearGestorSesiones, type GestorSesiones } from './seguridad/sesiones.js';
import { crearReloj, type Reloj } from './tiempo.js';

export interface Dependencias {
  cfg: Config;
  pool: Pool;
  reloj: Reloj;
  registro: Registro;
  auditor: Auditor;
  claves: Claves;
  sesiones: GestorSesiones;
  intentos: ControlIntentos;
  /** Códigos de dos pasos ya usados (usuario → último paso aceptado), para impedir reutilizarlos. */
  pasosTotpUsados: Map<number, number>;
  cerrar(): Promise<void>;
}

export interface OpcionesDependencias {
  /** Reloj alternativo para las pruebas (permite simular el paso del tiempo). */
  ahoraMs?: () => number;
  registro?: Registro;
}

export function crearDependencias(cfg: Config, op: OpcionesDependencias = {}): Dependencias {
  const reloj = crearReloj(cfg.zonaHoraria, op.ahoraMs);
  const registro = op.registro ?? crearRegistro(cfg.nivelRegistro);
  const pool = crearPool(cfg, reloj.desfase());

  return {
    cfg,
    pool,
    reloj,
    registro,
    auditor: crearAuditor(pool, registro, reloj.ahoraMs),
    claves: crearClaves(cfg.argon2),
    sesiones: crearGestorSesiones(pool, reloj, cfg.sesion),
    intentos: crearControlIntentos(cfg.intentos.maximo, cfg.intentos.bloqueoMin * 60_000, reloj.ahoraMs),
    pasosTotpUsados: new Map(),
    cerrar: () => pool.end()
  };
}

/** Convierte un error de "registro duplicado" de MySQL en un mensaje claro. */
export function siDuplicado(error: unknown, mensaje: string): never {
  if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') throw errores.conflicto(mensaje);
  throw error;
}
