// Gestión de usuarios y control de roles.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type TestAgent from 'supertest/lib/agent.js';
import { CLAVES, crearEntorno, type Entorno } from './ayuda.js';

let e: Entorno;
let admin: TestAgent;
beforeAll(async () => { e = await crearEntorno(); admin = await e.agente('admin'); });
afterAll(async () => { await e?.cerrar(); });

const ultimaAuditoria = async (accion: string) =>
  (await e.sql<{ objeto: string; detalle: string }>('SELECT objeto, detalle FROM auditoria WHERE accion = ? ORDER BY id_evento DESC LIMIT 1', [accion]))[0];

describe('Listar usuarios', () => {
  it('ADMIN ve los usuarios de su empresa, sin hashes ni secretos', async () => {
    const r = await admin.get('/api/usuarios');
    expect(r.body.usuarios.map((u: { usuario: string }) => u.usuario)).toEqual(['admin', 'admin2', 'bodega1', 'ver1']);
    expect(Object.keys(r.body.usuarios[0]).sort()).toEqual(['activo', 'bodegas', 'creado', 'dosPasosActiva', 'nombre', 'rol', 'ultimoAcceso', 'usuario']);
    expect(r.body.usuarios[0].creado).toMatch(/^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/);
    expect(JSON.stringify(r.body)).not.toMatch(/argon2/);
  });

  it('BODEGA y CONSULTA no pueden listar usuarios; queda en la auditoría con un mensaje que no revela el rol', async () => {
    for (const u of ['bodega1', 'ver1']) {
      const r = await (await e.agente(u)).get('/api/usuarios');
      expect(r.status).toBe(403);
      expect(r.body.mensaje).toBe('Su rol no tiene permiso para hacer esto. Si lo necesita, pídaselo a un administrador.');
      expect(JSON.stringify(r.body)).not.toMatch(/BODEGA|CONSULTA|ADMIN/);
    }
    expect((await ultimaAuditoria('Acceso denegado')).detalle).toBe('Intentó una acción reservada para: ADMIN');
  });

  it('los accesos denegados repetidos no inundan la auditoría (tope de 10 cada 10 minutos)', async () => {
    const bod = await e.agente('bodega1');
    for (let i = 0; i < 25; i++) await bod.get('/api/auditoria');
    const [n] = await e.sql<{ n: number }>("SELECT COUNT(*) AS n FROM auditoria WHERE accion = 'Acceso denegado' AND usuario = 'bodega1'");
    expect(Number(n.n)).toBeLessThanOrEqual(10);
  });
});

describe('Crear usuarios', () => {
  it('crea un usuario que puede entrar (el nombre de usuario se guarda en minúsculas)', async () => {
    const r = await admin.post('/api/usuarios').send({ usuario: 'Auditor1', nombre: 'Ana Auditora', rol: 'consulta', clave: 'OtraClave#1' });
    expect(r.status).toBe(201);
    expect(r.body.mensaje).toBe('Listo: usuario creado. Dele a la persona su usuario y su contraseña en privado.');
    expect((await e.http().post('/api/sesion').send({ usuario: 'auditor1', clave: 'OtraClave#1' })).status).toBe(200);
    expect(await ultimaAuditoria('Usuario creado')).toMatchObject({ objeto: 'auditor1', detalle: 'Rol: CONSULTA' });
  });

  it.each([
    [{ usuario: 'ab', nombre: 'Nombre', rol: 'CONSULTA', clave: 'ClaveLarga1' }, /de 3 a 30 letras/],
    [{ usuario: 'con espacio', nombre: 'Nombre', rol: 'CONSULTA', clave: 'ClaveLarga1' }, /de 3 a 30 letras/],
    [{ usuario: 'nuevo1', nombre: 'N', rol: 'CONSULTA', clave: 'ClaveLarga1' }, /nombre completo/],
    [{ usuario: 'nuevo1', nombre: 'Nombre', rol: 'JEFE', clave: 'ClaveLarga1' }, /Elija el rol/],
    [{ usuario: 'nuevo1', nombre: 'Nombre', rol: 'CONSULTA' }, /Falta la contraseña/],
    [{ usuario: 'nuevo1', nombre: 'Nombre', rol: 'CONSULTA', clave: 'corta' }, /de 8 a 128/]
  ])('valida los datos (%#)', async (datos, mensaje) => {
    const r = await admin.post('/api/usuarios').send(datos);
    expect(r.status).toBe(400);
    expect(r.body.mensaje).toMatch(mensaje);
  });

  it('rechaza un nombre de usuario repetido', async () => {
    const r = await admin.post('/api/usuarios').send({ usuario: 'BODEGA1', nombre: 'Otro', rol: 'BODEGA', clave: 'ClaveLarga1' });
    expect(r.status).toBe(409);
    expect(r.body.mensaje).toBe('Ese usuario ya existe en QASO SYSTEM. Elija otro, por ejemplo con el apellido.');
  });

  it('rechaza tipos de datos incorrectos con un mensaje en español', async () => {
    const r = await admin.post('/api/usuarios').send({ usuario: 'nuevo2', nombre: 'Nombre', rol: 'CONSULTA', clave: 'ClaveLarga1', activo: 'SI' });
    expect(r.status).toBe(400);
    expect(r.body.mensaje).toMatch(/Revise «activo»/);
  });
});

describe('Modificar usuarios', () => {
  it('cambia nombre y rol y audita el detalle', async () => {
    const r = await admin.put('/api/usuarios/ver1').send({ nombre: 'Consulta Uno', rol: 'BODEGA', activo: true });
    expect(r.body.mensaje).toBe('Listo: se guardaron los cambios del usuario.');
    expect((await ultimaAuditoria('Usuario modificado')).detalle).toBe('nombre; rol CONSULTA → BODEGA; bodegas: (ninguna) → PRINCIPAL');
    await admin.put('/api/usuarios/ver1').send({ nombre: 'Consulta Uno', rol: 'CONSULTA', activo: true });
  });

  it('el cambio de rol se aplica de inmediato en la sesión abierta', async () => {
    const ver = await e.agente('ver1');
    expect((await ver.post('/api/productos').send({ codigo: 'X1', nombre: 'Prueba' })).status).toBe(403);
    await admin.put('/api/usuarios/ver1').send({ nombre: 'Consulta Uno', rol: 'BODEGA', activo: true });
    expect((await ver.post('/api/productos').send({ codigo: 'X1', nombre: 'Prueba' })).status).toBe(201);
    await admin.put('/api/usuarios/ver1').send({ nombre: 'Consulta Uno', rol: 'CONSULTA', activo: true });
  });

  it('restablecer la contraseña cierra las sesiones de ese usuario y quita su bloqueo', async () => {
    const ver = await e.agente('ver1');
    for (let i = 0; i < 5; i++) await e.http().post('/api/sesion').set('X-Forwarded-For', '192.0.2.77').send({ usuario: 'ver1', clave: 'mala' });
    const r = await admin.put('/api/usuarios/ver1').send({ nombre: 'Consulta Uno', rol: 'CONSULTA', activo: true, clave: 'otraClave77' });
    expect(r.body.ok).toBe(true);
    expect((await ver.get('/api/sesion')).status).toBe(401);
    expect((await e.http().post('/api/sesion').set('X-Forwarded-For', '192.0.2.77').send({ usuario: 'ver1', clave: 'otraClave77' })).status).toBe(200);
    expect((await ultimaAuditoria('Usuario modificado')).detalle).toBe('contraseña restablecida');
    CLAVES.ver1 = 'otraClave77';
  });

  it('desactivar un usuario cierra su sesión y ya no puede entrar', async () => {
    const ver = await e.agente('ver1');
    await admin.put('/api/usuarios/ver1').send({ nombre: 'Consulta Uno', rol: 'CONSULTA', activo: false });
    expect((await ver.get('/api/sesion')).status).toBe(401);
    expect((await e.http().post('/api/sesion').send({ usuario: 'ver1', clave: CLAVES.ver1 })).status).toBe(401);
    await admin.put('/api/usuarios/ver1').send({ nombre: 'Consulta Uno', rol: 'CONSULTA', activo: true });
    expect((await e.http().post('/api/sesion').send({ usuario: 'ver1', clave: CLAVES.ver1 })).status).toBe(200);
  });

  it('un usuario inexistente da 404', async () => {
    expect((await admin.put('/api/usuarios/nadie').send({ nombre: 'Nadie', rol: 'CONSULTA', activo: true })).status).toBe(404);
  });
});

describe('Siempre al menos dos administradores', () => {
  it('con 2 administradores no se puede quitar el rol ni desactivar a ninguno', async () => {
    let r = await admin.put('/api/usuarios/admin2').send({ nombre: 'Segunda administradora', rol: 'BODEGA', activo: true });
    expect(r.status).toBe(400);
    expect(r.body.mensaje).toMatch(/al menos 2 administradores activos/);
    r = await admin.put('/api/usuarios/admin2').send({ nombre: 'Segunda administradora', rol: 'ADMIN', activo: false });
    expect(r.body.mensaje).toMatch(/al menos 2 administradores activos/);
  });

  it('con un tercer administrador ya se puede quitar el rol a uno', async () => {
    await admin.post('/api/usuarios').send({ usuario: 'admin3', nombre: 'Tercer admin', rol: 'ADMIN', clave: 'ClaveAdmin3#' });
    const r = await admin.put('/api/usuarios/admin3').send({ nombre: 'Tercer admin', rol: 'BODEGA', activo: true });
    expect(r.body.ok).toBe(true);
  });

  it('un administrador no puede quitarse el rol a sí mismo ni desactivarse', async () => {
    await admin.put('/api/usuarios/admin3').send({ nombre: 'Tercer admin', rol: 'ADMIN', activo: true });
    const r = await admin.put('/api/usuarios/admin').send({ nombre: 'Administrador', rol: 'CONSULTA', activo: true });
    expect(r.body.mensaje).toBe('No puede quitarse su propio rol de administrador ni desactivar su propia cuenta. Pídaselo a otro administrador.');
  });

  it('un administrador puede cambiar su propia contraseña desde Usuarios y conserva su sesión', async () => {
    const r = await admin.put('/api/usuarios/admin').send({ nombre: 'Administrador', rol: 'ADMIN', activo: true, clave: 'AdminNueva22' });
    expect(r.body.ok).toBe(true);
    expect((await admin.get('/api/sesion')).status).toBe(200);
    CLAVES.admin = 'AdminNueva22';
  });
});
