import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type TestAgent from 'supertest/lib/agent.js';
import { crearEntorno, cargarDemo, type Entorno } from './ayuda.js';

let e: Entorno;
let admin: TestAgent;
let plat: TestAgent;
beforeAll(async () => {
  e = await crearEntorno();
  admin = await e.agente('admin');
  await cargarDemo(admin);
  plat = await e.agente('plataforma');
});
afterAll(async () => { await e?.cerrar(); });

const denegados = async () => Number((await e.sql<{ n: number }>("SELECT COUNT(*) AS n FROM auditoria WHERE accion = 'Acceso denegado'"))[0].n);

describe('La pestaña dice a nombre de quién pide (X-Qaso-Usuario)', () => {
  it('con el usuario de la sesión, todo sigue igual (sin importar mayúsculas ni espacios)', async () => {
    expect((await admin.get('/api/stock').set('X-Qaso-Usuario', 'admin')).status).toBe(200);
    expect((await admin.get('/api/stock').set('X-Qaso-Usuario', '  ADMIN ')).status).toBe(200);
  });

  it('sin el encabezado (Swagger, scripts, pruebas), todo sigue igual', async () => {
    expect((await admin.get('/api/stock')).status).toBe(200);
    expect((await plat.get('/api/stock')).status).toBe(403);
  });

  it('si la sesión es de otro usuario, no se atiende: 409 SESION_CAMBIADA, sin datos', async () => {
    const r = await admin.get('/api/stock').set('X-Qaso-Usuario', 'bodega1');
    expect(r.status).toBe(409);
    expect(r.body).toEqual({ ok: false, codigo: 'SESION_CAMBIADA', mensaje: expect.stringMatching(/otra pestaña/) });
    expect(r.body.filas ?? r.body.productos).toBeUndefined();
  });

  it('el caso de la prueba en el celular: una pestaña de admin con la sesión del operador ya no deja «Acceso denegado»', async () => {
    const antes = await denegados();
    for (const ruta of ['/api/panel?bodega=PRINCIPAL&dias=30', '/api/resumen', '/api/stock', '/api/bodegas', '/api/listas']) {
      const r = await plat.get(ruta).set('X-Qaso-Usuario', 'admin');
      expect(r.status, ruta).toBe(409);
      expect(r.body.codigo, ruta).toBe('SESION_CAMBIADA');
    }
    expect(await denegados()).toBe(antes);
    // Sin el encabezado, el intento sí es un acceso indebido y queda en la auditoría
    expect((await plat.get('/api/stock')).status).toBe(403);
    expect(await denegados()).toBe(antes + 1);
  });

  it('tampoco se cambian datos ni se cierra la sesión desde una pestaña desactualizada', async () => {
    const mov = await admin.post('/api/movimientos').set('X-Qaso-Usuario', 'ver1').send({ codigo: 'P001', fecha: '2026-11-20', tipo: 'INGRESO', cantidad: 1 });
    expect(mov.status).toBe(409);
    expect((await admin.delete('/api/sesion').set('X-Qaso-Usuario', 'ver1')).status).toBe(409);
    expect((await admin.get('/api/sesion')).status).toBe(200);
  });

  it('la pestaña puede preguntar quién es el usuario actual (GET /sesion sin el encabezado) para ponerse al día', async () => {
    const r = await plat.get('/api/sesion');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ usuario: 'plataforma', rol: 'PLATAFORMA' });
  });

  it('la documentación (OpenAPI) lo explica en la respuesta 409', async () => {
    const doc = (await e.http().get('/api/openapi.json')).body;
    const ruta = Object.keys(doc.paths).find((p) => p.endsWith('/stock'))!;
    expect(JSON.stringify(doc.paths[ruta].get.responses['409'])).toMatch(/SESION_CAMBIADA/);
  });
});
