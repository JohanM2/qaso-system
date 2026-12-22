// Verificación en dos pasos (opcional).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type TestAgent from 'supertest/lib/agent.js';
import { codigoDelPaso, pasoActual } from '../src/seguridad/totp.js';
import { CLAVES, crearEntorno, type Entorno } from './ayuda.js';

let e: Entorno;
let secreto = '';
beforeAll(async () => { e = await crearEntorno(); });
afterAll(async () => { await e?.cerrar(); });

const codigo = (desfasePasos = 0) => codigoDelPaso(secreto, pasoActual(e.deps.reloj.ahoraMs()) + desfasePasos);
const acciones = async () => (await e.sql<{ accion: string }>('SELECT accion FROM auditoria ORDER BY id_evento')).map((x) => x.accion);

describe('Configurar la verificación en dos pasos', () => {
  let ag: TestAgent;
  beforeAll(async () => { ag = await e.agente('bodega1'); });

  it('es opcional: por defecto está desactivada para todos, incluso ADMIN', async () => {
    const admin = await e.agente('admin');
    expect((await admin.get('/api/sesion')).body.dosPasosActiva).toBe(false);
    expect((await admin.get('/api/stock')).status).toBe(200);
  });

  it('genera un secreto, el enlace otpauth y un código QR', async () => {
    const r = await ag.post('/api/cuenta/dos-pasos');
    expect(r.status).toBe(200);
    expect(r.body.secreto).toMatch(/^[A-Z2-7]{32}$/);
    expect(r.body.enlace).toMatch(/^otpauth:\/\/totp\/QASO%20SYSTEM:bodega1\?secret=/);
    expect(r.body.qr).toMatch(/^data:image\/png;base64,/);
    secreto = r.body.secreto;
  });

  it('el secreto se guarda cifrado, nunca en texto plano', async () => {
    const [f] = await e.sql<{ totp_secreto_cifrado: Buffer; totp_activo: number }>("SELECT totp_secreto_cifrado, totp_activo FROM usuarios WHERE usuario = 'bodega1'");
    expect(f.totp_activo).toBe(0);
    expect(f.totp_secreto_cifrado.toString('latin1')).not.toContain(secreto);
    expect(f.totp_secreto_cifrado.length).toBeGreaterThan(28);
  });

  it('no se activa con un código incorrecto', async () => {
    const r = await ag.post('/api/cuenta/dos-pasos/activacion').send({ codigo: '000000' });
    expect(r.body.mensaje).toBe('El código no es correcto. Escriba el que muestra ahora la aplicación de su celular.');
    expect(await acciones()).toContain('Código de verificación fallido');
  });

  it('se activa con el código de la aplicación', async () => {
    const r = await ag.post('/api/cuenta/dos-pasos/activacion').send({ codigo: codigo() });
    expect(r.body.ok).toBe(true);
    expect(await acciones()).toContain('Verificación en dos pasos activada');
    expect((await ag.post('/api/cuenta/dos-pasos')).status).toBe(409);
  });
});

describe('Iniciar sesión con dos pasos', () => {
  it('tras la contraseña la sesión queda pendiente y no permite usar la API', async () => {
    e.avanzar(60_000);
    const ag = e.http();
    const r = await ag.post('/api/sesion').send({ usuario: 'bodega1', clave: CLAVES.bodega1 });
    expect(r.body).toMatchObject({ ok: true, dosPasosActiva: true, verificacionPendiente: true });
    expect((await ag.get('/api/stock')).body.codigo).toBe('SEGUNDO_FACTOR_REQUERIDO');
    expect((await ag.get('/api/sesion')).body.verificacionPendiente).toBe(true);
  });

  it('con el código correcto la sesión queda completa', async () => {
    e.avanzar(60_000);
    const ag = e.http();
    await ag.post('/api/sesion').send({ usuario: 'bodega1', clave: CLAVES.bodega1 });
    const r = await ag.post('/api/sesion/verificacion').send({ codigo: codigo() });
    expect(r.body).toMatchObject({ ok: true, verificacionPendiente: false });
    expect((await ag.get('/api/stock')).status).toBe(200);
    // Volver a enviar el código en una sesión ya verificada no hace daño
    expect((await ag.post('/api/sesion/verificacion').send({ codigo: '123456' })).body.ok).toBe(true);
  });

  it('el mismo código no se puede usar dos veces', async () => {
    const ag = e.http();
    await ag.post('/api/sesion').send({ usuario: 'bodega1', clave: CLAVES.bodega1 });
    const r = await ag.post('/api/sesion/verificacion').send({ codigo: codigo() });
    expect(r.body.mensaje).toBe('El código no es correcto. Escriba el que muestra ahora la aplicación de su celular.');
    const [f] = await e.sql<{ detalle: string }>("SELECT detalle FROM auditoria WHERE accion = 'Código de verificación fallido' ORDER BY id_evento DESC LIMIT 1");
    expect(f.detalle).toBe('Código ya utilizado');
  });

  it('5 códigos incorrectos cierran la sesión pendiente y bloquean', async () => {
    e.avanzar(60_000);
    const ag = e.http();
    await ag.post('/api/sesion').set('X-Forwarded-For', '203.0.113.99').send({ usuario: 'bodega1', clave: CLAVES.bodega1 });
    let ultimo;
    for (let i = 0; i < 5; i++) ultimo = await ag.post('/api/sesion/verificacion').set('X-Forwarded-For', '203.0.113.99').send({ codigo: '00000' + i });
    expect(ultimo!.status).toBe(429);
    expect((await ag.get('/api/sesion')).status).toBe(401);
  });
});

describe('Desactivar y restablecer', () => {
  it('desactivarla exige la contraseña', async () => {
    e.avanzar(60_000);
    const ag = e.http();
    await ag.post('/api/sesion').send({ usuario: 'bodega1', clave: CLAVES.bodega1 });
    await ag.post('/api/sesion/verificacion').send({ codigo: codigo() });
    expect((await ag.delete('/api/cuenta/dos-pasos').send({ clave: 'mala' })).body.mensaje).toBe('La contraseña actual no es correcta. Revísela y vuelva a intentar.');
    expect((await ag.delete('/api/cuenta/dos-pasos').send({ clave: CLAVES.bodega1 })).body.ok).toBe(true);
    expect((await e.http().post('/api/sesion').send({ usuario: 'bodega1', clave: CLAVES.bodega1 })).body.verificacionPendiente).toBe(false);
  });

  it('un administrador puede restablecerla a otro usuario que perdió el celular', async () => {
    const ver = await e.agente('ver1');
    const r = await ver.post('/api/cuenta/dos-pasos');
    secreto = r.body.secreto;
    await ver.post('/api/cuenta/dos-pasos/activacion').send({ codigo: codigo() });
    const admin = await e.agente('admin');
    expect((await admin.delete('/api/usuarios/ver1/dos-pasos')).body.mensaje).toBe('Listo: se quitó la verificación en dos pasos de esa cuenta. La persona puede activarla de nuevo en Mi cuenta.');
    expect((await admin.delete('/api/usuarios/nadie/dos-pasos')).status).toBe(404);
    expect((await e.http().post('/api/sesion').send({ usuario: 'ver1', clave: CLAVES.ver1 })).body.verificacionPendiente).toBe(false);
    expect(await acciones()).toContain('Verificación en dos pasos restablecida');
  });

  it('solo un ADMIN puede restablecerla', async () => {
    const bod = await e.agente('bodega1');
    expect((await bod.delete('/api/usuarios/ver1/dos-pasos')).status).toBe(403);
  });

  it('activar sin haber iniciado la configuración se rechaza', async () => {
    const ver = await e.agente('ver1');
    expect((await ver.post('/api/cuenta/dos-pasos/activacion').send({ codigo: '123456' })).body.mensaje).toMatch(/Primero toque «Activar verificación en dos pasos»/);
  });
});
