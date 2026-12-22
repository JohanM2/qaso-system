// Inicio de sesión, sesiones, bloqueo y cambio de contraseña.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CLAVES, crearEntorno, type Entorno } from './ayuda.js';

let e: Entorno;
beforeAll(async () => { e = await crearEntorno(); });
afterAll(async () => { await e?.cerrar(); });

const auditoria = (accion: string) => e.sql<{ usuario: string; detalle: string; ip: string }>('SELECT usuario, detalle, ip FROM auditoria WHERE accion = ? ORDER BY id_evento', [accion]);

describe('Inicio de sesión', () => {
  it('con usuario y contraseña correctos entrega una cookie protegida', async () => {
    const r = await e.http().post('/api/sesion').send({ usuario: ' Admin ', clave: CLAVES.admin });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, usuario: 'admin', rol: 'ADMIN', verificacionPendiente: false });
    const cookie = String(r.headers['set-cookie']);
    expect(cookie).toMatch(/qaso_sesion=[A-Za-z0-9_-]{43};/);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    expect(cookie).toMatch(/Path=\/api/);
    expect(cookie).toMatch(/Max-Age=28800/);
    expect((await auditoria('Inicio de sesión')).at(-1)?.usuario).toBe('admin');
  });

  it('la base guarda solo la huella del token, nunca el token', async () => {
    const r = await e.http().post('/api/sesion').send({ usuario: 'ver1', clave: CLAVES.ver1 });
    const token = String(r.headers['set-cookie']).match(/qaso_sesion=([^;]+)/)![1];
    const filas = await e.sql<{ n: number }>('SELECT COUNT(*) AS n FROM sesiones WHERE hash_token = ?', [Buffer.from(token)]);
    expect(Number(filas[0].n)).toBe(0);
    expect(Number((await e.sql<{ n: number }>('SELECT COUNT(*) AS n FROM sesiones WHERE hash_token = UNHEX(SHA2(?, 256))', [token]))[0].n)).toBe(1);
  });

  it('contraseña incorrecta: mensaje genérico y queda en la auditoría', async () => {
    const r = await e.http().post('/api/sesion').send({ usuario: 'bodega1', clave: 'mala' });
    expect(r.status).toBe(401);
    expect(r.body).toMatchObject({ ok: false, codigo: 'CREDENCIALES_INVALIDAS', mensaje: 'Usuario o contraseña incorrectos.' });
    expect((await auditoria('Inicio de sesión fallido')).at(-1)).toMatchObject({ usuario: 'bodega1', detalle: 'Intento 1 de 5' });
  });

  it('usuario inexistente: mismo mensaje, y no se guarda lo que escribieron', async () => {
    const r = await e.http().post('/api/sesion').send({ usuario: 'MiClaveSecreta99', clave: 'x' });
    expect(r.body.mensaje).toBe('Usuario o contraseña incorrectos.');
    const todo = JSON.stringify(await e.sql('SELECT * FROM auditoria'));
    expect(todo.toLowerCase()).not.toContain('miclavesecreta99');
    expect((await auditoria('Inicio de sesión fallido')).at(-1)?.usuario).toBe('(desconocido)');
  });

  it('la auditoría no se puede inundar con usuarios inventados (tope de 20 cada 10 minutos)', async () => {
    const antes = (await auditoria('Inicio de sesión fallido')).length;
    for (let i = 0; i < 40; i++) await e.http().post('/api/sesion').set('X-Forwarded-For', '10.9.9.' + i).send({ usuario: 'fantasma' + i, clave: 'x' });
    expect((await auditoria('Inicio de sesión fallido')).length - antes).toBeLessThanOrEqual(20);
  });

  it('pide usuario y contraseña, y no procesa contraseñas gigantes', async () => {
    expect((await e.http().post('/api/sesion').send({ usuario: 'admin' })).body.mensaje).toBe('Escriba su usuario y su contraseña.');
    expect((await e.http().post('/api/sesion').send({})).status).toBe(400);
    const r = await e.http().post('/api/sesion').send({ usuario: 'admin', clave: 'x'.repeat(900) });
    expect(r.status).toBe(401);
  });

  it('un usuario inactivo o sin contraseña no puede entrar', async () => {
    await e.sql("INSERT INTO usuarios (id_empresa, usuario, nombre, id_rol, activo) VALUES (1, 'sistema', 'Sistema', 3, FALSE)");
    expect((await e.http().post('/api/sesion').send({ usuario: 'sistema', clave: 'cualquiera' })).status).toBe(401);
  });
});

describe('Bloqueo por intentos fallidos', () => {
  it('5 intentos fallidos desde una IP bloquean esa IP por 10 minutos, aunque luego use la contraseña correcta', async () => {
    for (let i = 0; i < 5; i++) await e.http().post('/api/sesion').set('X-Forwarded-For', '203.0.113.7').send({ usuario: 'admin2', clave: 'mala' });
    const r = await e.http().post('/api/sesion').set('X-Forwarded-For', '203.0.113.7').send({ usuario: 'admin2', clave: CLAVES.admin2 });
    expect(r.status).toBe(429);
    expect(r.body.mensaje).toMatch(/muchos intentos fallidos. Por seguridad, espere 10 minutos/);
    expect((await auditoria('Cuenta bloqueada')).at(-1)?.detalle).toMatch(/203\.0\.113\.7/);
  });

  it('el administrador real sigue entrando desde su propio equipo', async () => {
    const r = await e.http().post('/api/sesion').set('X-Forwarded-For', '198.51.100.20').send({ usuario: 'admin2', clave: CLAVES.admin2 });
    expect(r.status).toBe(200);
  });

  it('pasados los 10 minutos la IP bloqueada puede volver a intentar', async () => {
    e.avanzar(11 * 60_000);
    const r = await e.http().post('/api/sesion').set('X-Forwarded-For', '203.0.113.7').send({ usuario: 'admin2', clave: CLAVES.admin2 });
    expect(r.status).toBe(200);
  });
});

describe('Sesiones', () => {
  it('GET /api/sesion devuelve los datos del usuario', async () => {
    const ag = await e.agente('bodega1');
    expect((await ag.get('/api/sesion')).body).toMatchObject({ ok: true, usuario: 'bodega1', rol: 'BODEGA', dosPasosActiva: false });
  });

  it('sin cookie o con una cookie inventada o malformada se rechaza', async () => {
    expect((await e.http().get('/api/stock')).body.codigo).toBe('NO_AUTENTICADO');
    for (const c of ['qaso_sesion=' + 'x'.repeat(43), 'qaso_sesion=' + 'x'.repeat(400), 'qaso_sesion=%7B%22a%22%3A1%7D']) {
      const r = await e.http().get('/api/stock').set('Cookie', c);
      expect(r.status).toBe(401);
      expect(r.body.codigo).toBe('SESION_EXPIRADA');
    }
  });

  it('se cierra tras 1 hora sin actividad (nuevo)', async () => {
    const ag = await e.agente('ver1');
    e.avanzar(59 * 60_000);
    expect((await ag.get('/api/stock')).status).toBe(200);
    e.avanzar(59 * 60_000);
    expect((await ag.get('/api/stock')).status).toBe(200);
    e.avanzar(61 * 60_000);
    const r = await ag.get('/api/stock');
    expect(r.body.codigo).toBe('SESION_EXPIRADA');
    expect((await e.sql<{ motivo_cierre: string }>('SELECT motivo_cierre FROM sesiones ORDER BY id_sesion DESC LIMIT 1'))[0].motivo_cierre).toBe('inactividad');
  });

  it('se cierra a las 8 horas aunque se siga usando (expiración absoluta)', async () => {
    const ag = await e.agente('ver1');
    // 8 pasos de 59 minutos = 7 h 52 min: la sesión sigue viva porque se usa antes de cada hora
    for (let h = 0; h < 8; h++) {
      e.avanzar(59 * 60_000);
      expect((await ag.get('/api/stock')).status).toBe(200);
    }
    e.avanzar(10 * 60_000);
    expect((await ag.get('/api/stock')).body.codigo).toBe('SESION_EXPIRADA');
  });

  it('cerrar sesión invalida la cookie y queda en la auditoría', async () => {
    const ag = await e.agente('bodega1');
    expect((await ag.delete('/api/sesion')).body.mensaje).toBe('Sesión cerrada.');
    expect((await ag.get('/api/sesion')).status).toBe(401);
    expect((await auditoria('Cierre de sesión')).at(-1)?.usuario).toBe('bodega1');
  });
});

describe('Cambio de contraseña', () => {
  it('rechaza la contraseña actual errónea, y lo audita', async () => {
    const ag = await e.agente('bodega1');
    const r = await ag.put('/api/cuenta/clave').send({ claveActual: 'incorrecta', claveNueva: 'nuevaClave9' });
    expect(r.body.mensaje).toBe('La contraseña actual no es correcta. Revísela y vuelva a intentar.');
    expect((await auditoria('Cambio de contraseña fallido')).length).toBeGreaterThan(0);
  });

  it('exige una contraseña nueva distinta y de 8 a 128 caracteres', async () => {
    const ag = await e.agente('bodega1');
    expect((await ag.put('/api/cuenta/clave').send({ claveActual: CLAVES.bodega1, claveNueva: CLAVES.bodega1 })).body.mensaje).toMatch(/distinta/);
    expect((await ag.put('/api/cuenta/clave').send({ claveActual: CLAVES.bodega1, claveNueva: 'corta' })).body.mensaje).toMatch(/de 8 a 128/);
  });

  it('cierra las demás sesiones del usuario y conserva la actual', async () => {
    const vieja = await e.agente('bodega1');
    const actual = await e.agente('bodega1');
    const r = await actual.put('/api/cuenta/clave').send({ claveActual: CLAVES.bodega1, claveNueva: 'NuevaClave#9' });
    expect(r.body.mensaje).toBe('Listo: su contraseña cambió.');
    expect((await actual.get('/api/sesion')).status).toBe(200);
    expect((await vieja.get('/api/sesion')).status).toBe(401);
    expect((await e.http().post('/api/sesion').send({ usuario: 'bodega1', clave: 'NuevaClave#9' })).status).toBe(200);
    CLAVES.bodega1 = 'NuevaClave#9';
  });

  it('ninguna contraseña queda escrita en la base (solo hashes argon2id)', async () => {
    const todo = JSON.stringify(await e.sql('SELECT * FROM usuarios')) + JSON.stringify(await e.sql('SELECT * FROM auditoria'));
    expect(todo).not.toContain('NuevaClave#9');
    const hashes = await e.sql<{ hash_clave: string }>('SELECT hash_clave FROM usuarios WHERE hash_clave IS NOT NULL');
    hashes.forEach((h) => expect(h.hash_clave).toMatch(/^\$argon2id\$/));
  });

  it('adivinar la contraseña actual desde una sesión abierta también se bloquea', async () => {
    const ag = await e.agente('ver1', '192.0.2.50');
    for (let i = 0; i < 5; i++) await ag.put('/api/cuenta/clave').set('X-Forwarded-For', '192.0.2.50').send({ claveActual: 'mala' + i, claveNueva: 'loquesea123' });
    const r = await ag.put('/api/cuenta/clave').set('X-Forwarded-For', '192.0.2.50').send({ claveActual: CLAVES.ver1, claveNueva: 'loquesea123' });
    expect(r.status).toBe(429);
  });
});

describe('Errores sin detalles internos', () => {
  it('si la base de datos falla, el usuario ve un mensaje genérico con número de referencia', async () => {
    const { crearApp } = await import('../src/app.js');
    const { configPruebas } = await import('./ayuda.js');
    const roto = crearApp(configPruebas({ DB_APP_CLAVE: 'clave-equivocada' }));
    const request = (await import('supertest')).default;
    const r = await request(roto.app).post('/api/sesion').send({ usuario: 'admin', clave: 'x' });
    expect(r.status).toBe(500);
    expect(r.body).toMatchObject({ ok: false, codigo: 'ERROR_INTERNO', mensaje: expect.stringMatching(/Algo salió mal/) });
    expect(r.body.referencia).toMatch(/^[0-9A-F]{8}$/);
    expect(JSON.stringify(r.body)).not.toMatch(/Access denied|qaso_app|mysql|ER_/i);
    const salud = await request(roto.app).get('/api/salud');
    expect(salud.status).toBe(503);
    expect(salud.body.ok).toBe(false);
    await roto.deps.cerrar();
  });
});
