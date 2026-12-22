// La verificación en dos pasos es obligatoria para el rol PLATAFORMA (el operador del sistema ve
// todas las empresas y hace los respaldos completos). Para los roles de una empresa sigue siendo opcional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type TestAgent from 'supertest/lib/agent.js';
import { crearOActualizarUsuario } from '../src/herramientas.js';
import { codigoDelPaso, pasoActual } from '../src/seguridad/totp.js';
import { CLAVES, crearEntorno, expectOk, type Entorno } from './ayuda.js';

let e: Entorno;
const CLAVE = 'OperadorNuevo#2026';
beforeAll(async () => {
  e = await crearEntorno();
  // Un operador recién creado desde la consola: todavía no tiene los dos pasos
  await crearOActualizarUsuario(e.deps, { usuario: 'operador.nuevo', nombre: 'Operador nuevo', clave: CLAVE, rol: 'PLATAFORMA' });
});
afterAll(async () => { await e?.cerrar(); });

const codigo = (secreto: string, desfasePasos = 0) => codigoDelPaso(secreto, pasoActual(e.deps.reloj.ahoraMs()) + desfasePasos);
const acciones = async (usuario: string) =>
  (await e.sql<{ accion: string }>('SELECT accion FROM auditoria WHERE usuario = ? ORDER BY id_evento', [usuario])).map((x) => x.accion);

async function ingresar(): Promise<{ ag: TestAgent; cuerpo: Record<string, unknown> }> {
  const ag = e.http();
  const r = expectOk(await ag.post('/api/sesion').send({ usuario: 'operador.nuevo', clave: CLAVE }));
  return { ag, cuerpo: r.body };
}

describe('Operador de la plataforma sin los dos pasos', () => {
  let ag: TestAgent;
  let secreto = '';

  it('entra con la contraseña, y la sesión le avisa que los dos pasos son obligatorios', async () => {
    const r = await ingresar();
    ag = r.ag;
    expect(r.cuerpo).toMatchObject({ ok: true, rol: 'PLATAFORMA', dosPasosActiva: false, dosPasosObligatoria: true, verificacionPendiente: false });
    expect((await ag.get('/api/sesion')).body).toMatchObject({ dosPasosActiva: false, dosPasosObligatoria: true });
  });

  it('no puede usar ninguna ruta de la plataforma hasta activarlos', async () => {
    for (const [metodo, ruta] of [['get', '/api/plataforma/empresas'], ['get', '/api/plataforma/auditoria'], ['get', '/api/respaldos'],
      ['post', '/api/respaldos']] as const) {
      const r = await ag[metodo](ruta);
      expect(r.status, ruta).toBe(403);
      expect(r.body.codigo, ruta).toBe('DOS_PASOS_REQUERIDO');
    }
    // Las rutas de negocio le siguen cerradas por su rol (no por los dos pasos)
    expect((await ag.get('/api/stock')).body.codigo).toBe('SIN_PERMISO');
  });

  it('sí puede usar su cuenta: cambiar la contraseña y configurar los dos pasos', async () => {
    expectOk(await ag.put('/api/cuenta/clave').send({ claveActual: CLAVE, claveNueva: CLAVE + 'x' }));
    expectOk(await ag.put('/api/cuenta/clave').send({ claveActual: CLAVE + 'x', claveNueva: CLAVE }));
    const r = expectOk(await ag.post('/api/cuenta/dos-pasos'));
    expect(r.body.qr).toMatch(/^data:image\/png;base64,/);
    secreto = r.body.secreto;
  });

  it('al activarlos, la misma sesión ya puede usar las rutas de la plataforma', async () => {
    expect((await ag.post('/api/cuenta/dos-pasos/activacion').send({ codigo: '000000' })).status).toBe(400);
    expect((await ag.get('/api/plataforma/empresas')).status).toBe(403);
    expectOk(await ag.post('/api/cuenta/dos-pasos/activacion').send({ codigo: codigo(secreto) }));
    expect((await ag.get('/api/plataforma/empresas')).status).toBe(200);
    expect(await acciones('operador.nuevo')).toContain('Verificación en dos pasos activada');
  });

  it('desde entonces, cada inicio de sesión pide el código', async () => {
    e.avanzar(60_000);
    const { ag: otra, cuerpo } = await ingresar();
    expect(cuerpo).toMatchObject({ dosPasosActiva: true, verificacionPendiente: true });
    expect((await otra.get('/api/plataforma/empresas')).body.codigo).toBe('SEGUNDO_FACTOR_REQUERIDO');
    expectOk(await otra.post('/api/sesion/verificacion').send({ codigo: codigo(secreto) }));
    expect((await otra.get('/api/plataforma/empresas')).status).toBe(200);
  });

  it('no los puede desactivar, ni siquiera con la contraseña correcta', async () => {
    const r = await ag.delete('/api/cuenta/dos-pasos').send({ clave: CLAVE });
    expect(r.status).toBe(409);
    expect(r.body.mensaje).toMatch(/obligatoria y no se puede desactivar/);
    const [f] = await e.sql<{ totp_activo: number }>("SELECT totp_activo FROM usuarios WHERE usuario = 'operador.nuevo'");
    expect(f.totp_activo).toBe(1);
    expect(await acciones('operador.nuevo')).not.toContain('Verificación en dos pasos desactivada');
  });

  it('si pierde el celular, la consola del servidor los quita y al entrar debe activarlos de nuevo', async () => {
    expect(await crearOActualizarUsuario(e.deps, {
      usuario: 'operador.nuevo', nombre: 'Operador nuevo', clave: CLAVE, rol: 'PLATAFORMA', recuperar: true, quitarDosPasos: true
    })).toBe('recuperado');
    // La recuperación cerró sus sesiones
    expect((await ag.get('/api/sesion')).status).toBe(401);
    const { ag: nueva, cuerpo } = await ingresar();
    expect(cuerpo).toMatchObject({ dosPasosActiva: false, dosPasosObligatoria: true, verificacionPendiente: false });
    expect((await nueva.get('/api/plataforma/empresas')).body.codigo).toBe('DOS_PASOS_REQUERIDO');
  });
});

describe('Los roles de una empresa no cambian', () => {
  it('para ADMIN, BODEGA y CONSULTA los dos pasos siguen siendo opcionales', async () => {
    for (const usuario of ['admin', 'bodega1', 'ver1']) {
      const ag = e.http();
      const r = expectOk(await ag.post('/api/sesion').send({ usuario, clave: CLAVES[usuario] }));
      expect(r.body, usuario).toMatchObject({ dosPasosActiva: false, dosPasosObligatoria: false });
      expect((await ag.get('/api/stock')).status, usuario).toBe(200);
    }
  });

  it('el operador de prueba de las demás pruebas ya tiene los dos pasos activos', async () => {
    const plat = await e.agente('plataforma');
    expect((await plat.get('/api/sesion')).body).toMatchObject({ dosPasosActiva: true, verificacionPendiente: false });
    expect((await plat.get('/api/plataforma/empresas')).status).toBe(200);
  });
});
