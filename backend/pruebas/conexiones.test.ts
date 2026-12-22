import http from 'node:http';
import { describe, expect, it } from 'vitest';
import { ajustarConexiones, CONEXION_INACTIVA_MS } from '../src/conexiones.js';

describe('Conexiones sin uso', () => {
  it('Node las mantiene más tiempo que Nginx (50 s) y espera los encabezados un poco más', () => {
    const s = http.createServer();
    expect(s.keepAliveTimeout).toBe(5_000); // el valor por defecto de Node, el que causaba la carrera
    ajustarConexiones(s);
    expect(s.keepAliveTimeout).toBe(CONEXION_INACTIVA_MS);
    expect(CONEXION_INACTIVA_MS).toBeGreaterThan(50_000);
    expect(s.headersTimeout).toBeGreaterThan(s.keepAliveTimeout);
  });
});
