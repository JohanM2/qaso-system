// Acceso a MySQL: grupo de conexiones con el usuario de la aplicación (solo datos) y consultas preparadas.
import mysql from 'mysql2/promise';
import type { Config } from './config.js';

export type Pool = mysql.Pool;
export type Conexion = mysql.PoolConnection;
export type Ejecutor = Pool | Conexion;
export type Valor = string | number | boolean | null | Date | Buffer;

export function crearPool(cfg: Config, desfaseZona: string): Pool {
  const pool = mysql.createPool({
    ...(cfg.bd.socket ? { socketPath: cfg.bd.socket } : { host: cfg.bd.host, port: cfg.bd.puerto }),
    user: cfg.bd.usuario,
    password: cfg.bd.clave,
    database: cfg.bd.nombre,
    connectionLimit: cfg.bd.conexiones,
    charset: 'utf8mb4',
    dateStrings: true,        // fechas como texto 'AAAA-MM-DD HH:mm:ss' (sin conversiones de zona en JS)
    decimalNumbers: true,     // DECIMAL como número
    multipleStatements: false // una sola sentencia por llamada
  });
  // Cada conexión usa la zona horaria del negocio para CURRENT_TIMESTAMP y las fechas
  pool.pool.on('connection', (c) => { c.query("SET time_zone = '" + desfaseZona + "'"); });
  return pool;
}

const limpiar = (params: readonly (Valor | undefined)[]) => params.map((p) => (p === undefined ? null : p));

/** SELECT con sentencia preparada. */
export async function consultar<T = Record<string, unknown>>(ej: Ejecutor, sql: string, params: readonly (Valor | undefined)[] = []): Promise<T[]> {
  const [filas] = await ej.execute(sql, limpiar(params));
  return filas as T[];
}

export async function consultarUno<T = Record<string, unknown>>(ej: Ejecutor, sql: string, params: readonly (Valor | undefined)[] = []): Promise<T | null> {
  const filas = await consultar<T>(ej, sql, params);
  return filas.length ? filas[0] : null;
}

/** INSERT / UPDATE / DELETE con sentencia preparada. */
export async function ejecutar(ej: Ejecutor, sql: string, params: readonly (Valor | undefined)[] = []): Promise<mysql.ResultSetHeader> {
  const [r] = await ej.execute(sql, limpiar(params));
  return r as mysql.ResultSetHeader;
}

/**
 * Ejecuta fn dentro de una transacción: confirma si termina bien y revierte si falla.
 *
 * Usa READ COMMITTED: cada lectura ve lo último confirmado. Las reglas de stock dependen de eso:
 * primero se bloquea la fila del producto (FOR UPDATE) y después se suma el saldo, que debe incluir
 * lo que otra transacción acaba de confirmar. Con REPEATABLE READ (el valor por defecto de MySQL) la
 * transacción podría quedarse con una "foto" tomada antes del bloqueo y aceptar una salida sin stock.
 */
export async function enTransaccion<T>(pool: Pool, fn: (c: Conexion) => Promise<T>): Promise<T> {
  const c = await pool.getConnection();
  try {
    await c.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
    await c.beginTransaction();
    const r = await fn(c);
    await c.commit();
    return r;
  } catch (e) {
    await c.rollback().catch(() => { /* la conexión pudo cerrarse */ });
    throw e;
  } finally {
    c.release();
  }
}

/**
 * Ejecuta varias consultas de solo lectura sobre una misma "foto" de la base de datos.
 * Con REPEATABLE READ y WITH CONSISTENT SNAPSHOT, todas las lecturas ven los datos tal como estaban
 * al empezar: si alguien registra un movimiento mientras se calcula el panel, los indicadores no se
 * mezclan (unos con el movimiento y otros sin él). READ ONLY impide cualquier cambio por error.
 */
export async function enLecturaConsistente<T>(pool: Pool, fn: (c: Conexion) => Promise<T>): Promise<T> {
  const c = await pool.getConnection();
  try {
    await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    await c.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
    const r = await fn(c);
    await c.commit();
    return r;
  } catch (e) {
    await c.rollback().catch(() => { /* la conexión pudo cerrarse */ });
    throw e;
  } finally {
    c.release();
  }
}

/** Escapa los comodines de LIKE para buscar el texto literal. */
export function patronLike(texto: string, modo: 'contiene' | 'empieza' = 'contiene'): string {
  const t = texto.replace(/[\\%_]/g, (c) => '\\' + c);
  return modo === 'empieza' ? t + '%' : '%' + t + '%';
}
