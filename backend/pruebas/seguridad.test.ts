// Protecciones transversales: encabezados, origen, límites, rutas protegidas, documentación,
// separación entre empresas y herramientas de consola.
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearOActualizarUsuario } from '../src/herramientas.js';
import { CLAVES, crearEntorno, type Entorno } from './ayuda.js';

let e: Entorno;
beforeAll(async () => { e = await crearEntorno(); });
afterAll(async () => { await e?.cerrar(); });

describe('Encabezados y formato de las solicitudes', () => {
  it('envía encabezados de seguridad (Helmet) y oculta la tecnología del servidor', async () => {
    const r = await e.http().get('/api/salud');
    expect(r.headers['x-powered-by']).toBeUndefined();
    expect(r.headers['content-security-policy']).toMatch(/default-src 'self'/);
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['strict-transport-security']).toMatch(/max-age=/);
    expect(r.headers['x-frame-options']).toBe('SAMEORIGIN');
  });

  it('JSON mal formado: 400 sin detalles internos', async () => {
    const r = await e.http().post('/api/sesion').set('Content-Type', 'application/json').send('{"usuario": ');
    expect(r.status).toBe(400);
    expect(r.body).toEqual({ ok: false, codigo: 'SOLICITUD_INVALIDA', mensaje: 'No se pudo leer lo que se envió. Recargue la página y vuelva a intentar.' });
  });

  it('cuerpo de más de 100 KB: 413', async () => {
    const r = await e.http().post('/api/sesion').send({ usuario: 'a', clave: 'x'.repeat(150_000) });
    expect(r.status).toBe(413);
  });

  it('rutas inexistentes: 404 en JSON', async () => {
    const r = await e.http().get('/api/no-existe');
    expect(r.status).toBe(404);
    expect(r.body.codigo).toBe('NO_ENCONTRADO');
  });
});

describe('Protección contra solicitudes desde otros sitios (CSRF)', () => {
  it('rechaza un POST con un origen no permitido', async () => {
    const r = await e.http().post('/api/sesion').set('Origin', 'https://sitio-malicioso.example').send({ usuario: 'admin', clave: CLAVES.admin });
    expect(r.status).toBe(403);
    expect(r.body.codigo).toBe('ORIGEN_NO_PERMITIDO');
  });
  it('rechaza solicitudes que el navegador marca como de otro sitio', async () => {
    expect((await e.http().post('/api/sesion').set('Sec-Fetch-Site', 'cross-site').send({})).status).toBe(403);
  });
  it('acepta el origen del frontend configurado y las lecturas (GET) de cualquier origen', async () => {
    expect((await e.http().post('/api/sesion').set('Origin', 'http://localhost:5173').send({ usuario: 'admin', clave: CLAVES.admin })).status).toBe(200);
    expect((await e.http().get('/api/salud').set('Origin', 'https://otro.example')).status).toBe(200);
  });
});

describe('Todas las rutas están protegidas y documentadas', () => {
  it('solo /api/salud y /api/sesion (POST) son públicas', () => {
    const publicas = e.rutas.rutas.filter((r) => r.acceso === 'publico').map((r) => r.metodo.toUpperCase() + ' ' + r.ruta);
    expect(publicas.sort()).toEqual(['GET /salud', 'POST /sesion']);
  });

  it('sin sesión, todas las demás rutas responden 401', async () => {
    for (const r of e.rutas.rutas.filter((x) => x.acceso !== 'publico')) {
      const ruta = '/api' + r.ruta.replace(/:(\w+)/g, 'X');
      const res = await e.http()[r.metodo](ruta).send({});
      expect(res.status, r.metodo + ' ' + ruta).toBe(401);
    }
  });

  it('el documento OpenAPI describe todas las rutas, con su seguridad y sus esquemas', async () => {
    const doc = (await e.http().get('/api/openapi.json')).body;
    expect(doc.openapi).toBe('3.1.0');
    const operaciones = Object.entries(doc.paths as Record<string, Record<string, { security: unknown[]; summary: string }>>)
      .flatMap(([ruta, ops]) => Object.entries(ops).map(([m, op]) => ({ clave: m + ' ' + ruta, op })));
    expect(operaciones).toHaveLength(e.rutas.rutas.length);
    for (const r of e.rutas.rutas) {
      const clave = r.metodo + ' /api' + r.ruta.replace(/:(\w+)/g, '{$1}');
      const op = operaciones.find((o) => o.clave === clave);
      expect(op, clave).toBeDefined();
      expect(op!.op.summary).toBe(r.resumen);
      expect(op!.op.security).toEqual(r.acceso === 'publico' ? [] : [{ cookieSesion: [] }]);
    }
    expect(doc.paths['/api/movimientos'].post.requestBody.content['application/json'].schema.properties).toHaveProperty('cantidad');
    expect(doc.paths['/api/productos/{codigo}'].get.parameters[0]).toMatchObject({ name: 'codigo', in: 'path', required: true });
  });

  it('la interfaz Swagger se sirve en /api/docs', async () => {
    const r = await e.http().get('/api/docs/');
    expect(r.status).toBe(200);
    expect(r.text).toMatch(/swagger-ui/i);
  });
});

describe('Separación entre empresas', () => {
  it('un usuario de otra empresa no ve ni toca los productos de la primera', async () => {
    const admin = await e.agente('admin');
    await admin.post('/api/productos').send({ codigo: 'SECRETO', nombre: 'Producto de la empresa 1' });
    await e.sql("INSERT INTO empresas (nombre) VALUES ('Empresa dos')");
    const [{ id }] = await e.sql<{ id: number }>("SELECT id_empresa AS id FROM empresas WHERE nombre = 'Empresa dos'");
    await e.sql("INSERT INTO bodegas (id_empresa, codigo, nombre) VALUES (?, 'PRINCIPAL', 'Bodega dos')", [id]);
    await crearOActualizarUsuario(e.deps, { usuario: 'jefe.dos', nombre: 'Jefe dos', clave: 'ClaveDos#2026', rol: 'ADMIN', idEmpresa: id });
    const dos = e.http();
    await dos.post('/api/sesion').send({ usuario: 'jefe.dos', clave: 'ClaveDos#2026' });
    expect((await dos.get('/api/stock')).body.productos).toEqual([]);
    expect((await dos.get('/api/productos/SECRETO')).status).toBe(404);
    expect((await dos.post('/api/movimientos').send({ codigo: 'SECRETO', fecha: '2026-11-01', tipo: 'INGRESO', cantidad: 1 })).status).toBe(404);
    expect((await dos.get('/api/usuarios')).body.usuarios.map((u: { usuario: string }) => u.usuario)).toEqual(['jefe.dos']);
    expect((await dos.put('/api/usuarios/admin').send({ nombre: 'Hackeado', rol: 'CONSULTA', activo: false })).status).toBe(404);
    // Y puede usar el mismo código en su empresa
    expect((await dos.post('/api/productos').send({ codigo: 'SECRETO', nombre: 'Otro producto' })).status).toBe(201);
  });

  it('si la empresa se desactiva, sus usuarios ya no pueden entrar', async () => {
    await e.sql("UPDATE empresas SET activo = FALSE, inactivada_en = NOW(), motivo_inactivacion = 'Prueba de inactivación' WHERE nombre = 'Empresa dos'");
    expect((await e.http().post('/api/sesion').send({ usuario: 'jefe.dos', clave: 'ClaveDos#2026' })).status).toBe(401);
  });
});

describe('Herramientas de consola (recuperar la administración)', () => {
  it('crea un administrador y no duplica uno existente', async () => {
    expect(await crearOActualizarUsuario(e.deps, { usuario: 'Nuevo.Admin', nombre: 'Nuevo', clave: 'ClaveNueva#1' })).toBe('creado');
    await expect(crearOActualizarUsuario(e.deps, { usuario: 'nuevo.admin', nombre: 'Nuevo', clave: 'ClaveNueva#1' })).rejects.toThrow(/ya existe/);
  });

  it('recupera un administrador: lo reactiva, cambia la contraseña, cierra sus sesiones y puede quitar los dos pasos', async () => {
    const ag = await e.agente('admin2');
    await e.sql("UPDATE usuarios SET activo = FALSE, id_rol = 3, totp_activo = FALSE WHERE usuario = 'admin2'");
    const r = await crearOActualizarUsuario(e.deps, { usuario: 'admin2', nombre: 'Segunda administradora', clave: 'Recuperada#2026', recuperar: true, quitarDosPasos: true });
    expect(r).toBe('recuperado');
    expect((await ag.get('/api/sesion')).status).toBe(401);
    const nueva = await request(e.app).post('/api/sesion').send({ usuario: 'admin2', clave: 'Recuperada#2026' });
    expect(nueva.body).toMatchObject({ ok: true, rol: 'ADMIN' });
    const [a] = await e.sql<{ usuario: string; detalle: string }>("SELECT usuario, detalle FROM auditoria WHERE objeto = 'admin2' ORDER BY id_evento DESC LIMIT 1");
    expect(a.usuario).toBe('(consola del servidor)');
    expect(a.detalle).toMatch(/Recuperado desde la consola/);
  });

  it('valida los datos', async () => {
    await expect(crearOActualizarUsuario(e.deps, { usuario: 'x', nombre: 'Nombre', clave: 'ClaveLarga1' })).rejects.toThrow(/entre 3 y 30/);
    await expect(crearOActualizarUsuario(e.deps, { usuario: 'valido', nombre: 'N', clave: 'ClaveLarga1' })).rejects.toThrow(/nombre/);
    await expect(crearOActualizarUsuario(e.deps, { usuario: 'valido', nombre: 'Nombre', clave: 'corta' })).rejects.toThrow(/de 8 a 128/);
    await expect(crearOActualizarUsuario(e.deps, { usuario: 'jefe.dos', nombre: 'Jefe', clave: 'ClaveLarga1', recuperar: true })).rejects.toThrow(/otra empresa/);
  });
});

// Van al final: cada una crea su propia aplicación con límites bajos (y recrea la base de pruebas)
describe('Límites de solicitudes', () => {
  it('limita los intentos fallidos de inicio de sesión por IP (no cuenta los correctos)', async () => {
    const l = await crearEntorno({ cambios: { LIMITE_LOGIN_IP: '3' } });
    try {
      for (let i = 0; i < 3; i++) await l.http().post('/api/sesion').send({ usuario: 'usuario' + i, clave: 'mala' });
      const r = await l.http().post('/api/sesion').send({ usuario: 'admin', clave: CLAVES.admin });
      expect(r.status).toBe(429);
      expect(r.body.codigo).toBe('DEMASIADAS_SOLICITUDES');
      expect((await l.http().post('/api/sesion').set('X-Forwarded-For', '198.51.100.1').send({ usuario: 'admin', clave: CLAVES.admin })).status).toBe(200);
    } finally {
      await l.cerrar();
    }
  });

  it('limita las solicitudes por sesión', async () => {
    const l = await crearEntorno({ cambios: { LIMITE_SOLICITUDES_SESION: '5' } });
    try {
      const ag = await l.agente('ver1');
      const estados = [];
      for (let i = 0; i < 7; i++) estados.push((await ag.get('/api/stock')).status);
      expect(estados).toEqual([200, 200, 200, 200, 200, 429, 429]);
      const otra = await l.agente('ver1');
      expect((await otra.get('/api/stock')).status).toBe(200);
    } finally {
      await l.cerrar();
    }
  });
});
