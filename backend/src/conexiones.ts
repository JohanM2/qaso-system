import type { Server } from 'node:http';

/** Tiempo que Node mantiene abierta una conexión sin uso (mayor que los 50 s de Nginx). */
export const CONEXION_INACTIVA_MS = 65_000;

export function ajustarConexiones(servidor: Server): void {
  servidor.keepAliveTimeout = CONEXION_INACTIVA_MS;
  // Debe ser mayor que keepAliveTimeout (si no, Node puede cortar una conexión que está por recibir encabezados)
  servidor.headersTimeout = CONEXION_INACTIVA_MS + 1_000;
}
