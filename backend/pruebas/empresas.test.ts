// Varias empresas en la misma aplicación.
// Rol PLATAFORMA, creación y administración de empresas, contraseña temporal, "Mi empresa",
// exportación de los datos de una empresa y auditoría separada por empresa.
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type TestAgent from 'supertest/lib/agent.js';
import { crearOActualizarUsuario } from '../src/herramientas.js';
import { crearEntorno, expectOk, type Entorno } from './ayuda.js';

let e: Entorno;
let admin: TestAgent, bod: TestAgent, ver: TestAgent, plat: TestAgent;
let idNueva = 0;
const CLAVE_TEMPORAL = 'Temporal#2026';
const CLAVE_NUEVA = 'Definitiva#2026';

const binario = (res: NodeJS.ReadableStream, cb: (err: Error | null, body: Buffer) => void) => {
  const partes: Buffer[] = [];
  res.on('data', (c: Buffer) => partes.push(c));
  res.on('end', () => cb(null, Buffer.concat(partes)));
};

const empresaNueva = (cambios: Record<string, unknown> = {}) => ({
  nombre: 'Ferretería El Tornillo', nit: '900123456', direccion: 'Calle 10 # 20-30', telefono: '601 555 0101', correo: 'Contacto@Tornillo.test',
  administradores: [
    { usuario: 'jefe.tornillo', nombre: 'Jefe Tornillo', clave: CLAVE_TEMPORAL },
    { usuario: 'jefa.tornillo', nombre: 'Jefa Tornillo', clave: CLAVE_TEMPORAL }
  ],
  ...cambios
});

/** Agente del administrador de la empresa nueva, ya con su contraseña definitiva. */
async function jefeTornillo(): Promise<TestAgent> {
  const ag = e.http();
  expectOk(await ag.post('/api/sesion').send({ usuario: 'jefe.tornillo', clave: CLAVE_NUEVA }));
  return ag;
}

beforeAll(async () => {
  e = await crearEntorno();
  [admin, bod, ver, plat] = await Promise.all([e.agente('admin'), e.agente('bodega1'), e.agente('ver1'), e.agente('plataforma')]);
});
afterAll(async () => { await e?.cerrar(); });

describe('Rol PLATAFORMA', () => {
  it('inicia sesión sin empresa ni bodegas', async () => {
    const r = await e.http().post('/api/sesion').send({ usuario: 'plataforma', clave: 'ClavePlataforma#2026' });
    expect(r.body).toMatchObject({ ok: true, rol: 'PLATAFORMA', empresa: '', debeCambiarClave: false });
    const s = (await plat.get('/api/sesion')).body;
    expect(s).toMatchObject({ rol: 'PLATAFORMA', empresa: '' });
    expect(s.bodegas).toBeUndefined();
    const [u] = await e.sql<{ id_empresa: number | null }>("SELECT id_empresa FROM usuarios WHERE usuario = 'plataforma'");
    expect(u.id_empresa).toBeNull();
  });

  it('no entra a ninguna ruta de negocio, y queda en la auditoría de la plataforma', async () => {
    for (const [metodo, ruta] of [['get', '/api/stock'], ['get', '/api/productos'], ['get', '/api/usuarios'], ['get', '/api/auditoria'],
      ['get', '/api/empresa'], ['get', '/api/proveedores'], ['get', '/api/sistema/integridad'], ['post', '/api/movimientos']] as const) {
      expect((await plat[metodo](ruta)).status, ruta).toBe(403);
    }
    const [a] = await e.sql<{ id_empresa: number | null; detalle: string }>(
      "SELECT id_empresa, detalle FROM auditoria WHERE accion = 'Acceso denegado' AND usuario = 'plataforma' ORDER BY id_evento DESC LIMIT 1");
    expect(a.id_empresa).toBeNull();
    expect(a.detalle).toMatch(/reservada para/);
  });

  it('sí usa su propia cuenta (sesión y dos pasos)', async () => {
    expect((await plat.get('/api/sesion')).body).toMatchObject({ dosPasosActiva: true, dosPasosObligatoria: true, verificacionPendiente: false });
    // Ya tiene los dos pasos activos (son obligatorios para su rol; ver dos_pasos_plataforma.test.ts)
    expect((await plat.post('/api/cuenta/dos-pasos')).body.mensaje).toBe('La verificación en dos pasos ya está activa. No tiene que hacer nada más.');
  });

  it('las rutas de la plataforma son solo para PLATAFORMA', async () => {
    for (const ag of [admin, bod, ver]) {
      expect((await ag.get('/api/plataforma/empresas')).status).toBe(403);
      expect((await ag.post('/api/plataforma/empresas').send(empresaNueva())).status).toBe(403);
      expect((await ag.get('/api/plataforma/auditoria')).status).toBe(403);
    }
  });

  it('un ADMIN no puede crear usuarios PLATAFORMA', async () => {
    const r = await admin.post('/api/usuarios').send({ usuario: 'colado', nombre: 'Colado', rol: 'PLATAFORMA', clave: 'ClaveColado#2026' });
    expect(r.status).toBe(400);
    expect(r.body.mensaje).toBe('Elija el rol: Administrador, Bodega o Consulta.');
  });
});

describe('Crear empresas', () => {
  it('valida los datos y exige exactamente 2 administradores distintos', async () => {
    const casos: [Record<string, unknown>, number, RegExp][] = [
      [{ administradores: [] }, 400, /los 2 administradores/],
      [{ administradores: [empresaNueva().administradores[0]] }, 400, /los 2 administradores/],
      [{ administradores: [empresaNueva().administradores[0], empresaNueva().administradores[0]] }, 400, /mismo usuario/],
      [{ administradores: [{ usuario: 'x.y', nombre: 'Corta', clave: 'corta' }, empresaNueva().administradores[1]] }, 400, /administrador 1/],
      [{ administradores: [{ usuario: 'A', nombre: 'Inválido', clave: CLAVE_TEMPORAL }, empresaNueva().administradores[1]] }, 400, /de 3 a 30/],
      [{ nombre: 'x' }, 400, /2 a 100 caracteres/],
      [{ nit: '900123456-1' }, 400, /después del guion/],
      [{ correo: 'no-es-correo' }, 400, /correo/],
      [{ telefono: 'llámeme' }, 400, /teléfono/],
      [{ nombre: 'EMPRESA PRINCIPAL' }, 409, /ese nombre/],
      [{ administradores: [{ usuario: 'admin', nombre: 'Repetido', clave: CLAVE_TEMPORAL }, empresaNueva().administradores[1]] }, 409, /«admin» ya existe/]
    ];
    for (const [cambios, estado, mensaje] of casos) {
      const r = await plat.post('/api/plataforma/empresas').send(empresaNueva(cambios));
      expect(r.status, JSON.stringify(cambios)).toBe(estado);
      expect(r.body.mensaje).toMatch(mensaje);
    }
    expect((await e.sql('SELECT id_empresa FROM empresas')).length).toBe(1);
  });

  it('crea la empresa con su bodega, catálogos y 2 administradores con contraseña temporal', async () => {
    const r = expectOk(await plat.post('/api/plataforma/empresas').send(empresaNueva()), 201);
    idNueva = r.body.id;
    expect(r.body.mensaje).toMatch(/Ferretería El Tornillo/);
    const [emp] = await e.sql<{ nit: string; correo: string }>('SELECT nit, correo FROM empresas WHERE id_empresa = ?', [idNueva]);
    expect(emp).toMatchObject({ nit: '900123456-8', correo: 'contacto@tornillo.test' });
    const contar = async (t: string) => Number((await e.sql<{ n: number }>(`SELECT COUNT(*) AS n FROM ${t} WHERE id_empresa = ?`, [idNueva]))[0].n);
    expect([await contar('bodegas'), await contar('unidades'), await contar('grupos')]).toEqual([1, 14, 11]);
    const admins = await e.sql<{ usuario: string; id_rol: number; debe_cambiar_clave: number }>(
      'SELECT usuario, id_rol, debe_cambiar_clave FROM usuarios WHERE id_empresa = ? ORDER BY usuario', [idNueva]);
    expect(admins).toEqual([
      { usuario: 'jefa.tornillo', id_rol: 1, debe_cambiar_clave: 1 },
      { usuario: 'jefe.tornillo', id_rol: 1, debe_cambiar_clave: 1 }
    ]);
    const eventos = await e.sql<{ accion: string; usuario: string }>('SELECT accion, usuario FROM auditoria WHERE id_empresa = ? ORDER BY id_evento', [idNueva]);
    expect(eventos.map((x) => x.accion)).toEqual(['Empresa creada', 'Usuario creado', 'Usuario creado']);
    expect(eventos.every((x) => x.usuario === 'plataforma')).toBe(true);
  });

  it('la lista trae los conteos y el resumen de las tarjetas, sin datos de negocio', async () => {
    const r = (await plat.get('/api/plataforma/empresas')).body;
    expect(r.resumen).toMatchObject({ empresas: 2, activas: 2, inactivas: 0, usuariosActivos: 6 });
    expect(r.resumen.sesionesAbiertas).toBeGreaterThanOrEqual(4);
    const tornillo = r.empresas.find((x: { id: number }) => x.id === idNueva);
    expect(tornillo).toMatchObject({ nombre: 'Ferretería El Tornillo', nit: '900123456-8', activo: true, usuariosActivos: 2, administradores: 2, ultimoAcceso: '' });
    const principal = r.empresas.find((x: { id: number }) => x.id === 1);
    expect(principal).toMatchObject({ usuariosActivos: 4, administradores: 2 });
    expect(JSON.stringify(r)).not.toMatch(/productos|movimientos|stock/i);
  });

  it('con la contraseña temporal solo se puede cambiar la contraseña', async () => {
    const ag = e.http();
    const login = expectOk(await ag.post('/api/sesion').send({ usuario: 'jefe.tornillo', clave: CLAVE_TEMPORAL }));
    expect(login.body).toMatchObject({ rol: 'ADMIN', empresa: 'Ferretería El Tornillo', debeCambiarClave: true });
    const bloqueada = await ag.get('/api/stock');
    expect(bloqueada.status).toBe(403);
    expect(bloqueada.body.codigo).toBe('CAMBIO_CLAVE_REQUERIDO');
    expect((await ag.get('/api/sesion')).body.debeCambiarClave).toBe(true);
    expectOk(await ag.put('/api/cuenta/clave').send({ claveActual: CLAVE_TEMPORAL, claveNueva: CLAVE_NUEVA }));
    expect((await ag.get('/api/sesion')).body.debeCambiarClave).toBe(false);
    expect((await ag.get('/api/stock')).body.productos).toEqual([]);
    expect((await ag.get('/api/empresa')).body.empresa).toMatchObject({ nombre: 'Ferretería El Tornillo', nit: '900123456-8' });
  });

  it('cada empresa numera sus documentos desde 1', async () => {
    const jefe = await jefeTornillo();
    for (const ag of [admin, jefe]) {
      expectOk(await ag.post('/api/productos').send({ codigo: 'T1', nombre: 'Tornillo', unidad: 'Unidades', grupo: 'General', stockMin: 1 }), 201);
      const prv = expectOk(await ag.post('/api/proveedores').send({ nombre: 'Proveedor común' }), 201).body.id;
      const r1 = expectOk(await ag.post('/api/recepciones').send({ proveedor: prv, bodega: 'PRINCIPAL', lineas: [{ codigo: 'T1', cantidad: 5, costo: 100 }] }), 201);
      expect(r1.body.numero).toBe('R-000001');
      const oc = expectOk(await ag.post('/api/ordenes-compra').send({ proveedor: prv, bodega: 'PRINCIPAL', lineas: [{ codigo: 'T1', cantidad: 2, costo: 100 }] }), 201);
      expect(oc.body.numero).toBe('OC-000001');
    }
    expectOk(await admin.post('/api/bodegas').send({ codigo: 'NORTE', nombre: 'Norte' }), 201);
    const t = expectOk(await admin.post('/api/traslados').send({ origen: 'PRINCIPAL', destino: 'NORTE', fecha: e.deps.reloj.hoy(), lineas: [{ codigo: 'T1', cantidad: 1 }] }), 201);
    expect(t.body).toMatchObject({ id: 1, numero: 'T-000001' });
    expect((await admin.get('/api/traslados/T-000001')).body.traslado.numero).toBe('T-000001');
    expect((await jefe.get('/api/traslados/T-000001')).status).toBe(404);
    expect((await jefe.get('/api/recepciones/R-000001')).body.recepcion.proveedor.nombre).toBe('Proveedor común');
  });
});

describe('Auditoría separada por empresa', () => {
  it('el ADMIN ve solo su empresa (incluidos los cambios de la plataforma en ella)', async () => {
    await e.http().post('/api/sesion').send({ usuario: 'no.existe', clave: 'Cualquiera#2026' });
    const jefe = await jefeTornillo();
    const propia = (await jefe.get('/api/auditoria')).body.filas as { accion: string; usuario: string; empresa: string }[];
    expect(propia.map((f) => f.accion)).toEqual(expect.arrayContaining(['Empresa creada', 'Cambio de contraseña', 'Mercancía recibida']));
    expect(propia.every((f) => f.empresa === 'Ferretería El Tornillo')).toBe(true);
    const principal = (await admin.get('/api/auditoria')).body.filas as { usuario: string; detalle: string; empresa: string }[];
    expect(principal.some((f) => f.usuario === 'jefe.tornillo' || f.usuario === '(desconocido)')).toBe(false);
    expect(principal.every((f) => f.empresa === 'Empresa principal')).toBe(true);
  });

  it('la plataforma ve sus propias acciones y los intentos con usuarios que no existen, no lo que hacen las empresas', async () => {
    const filas = (await plat.get('/api/plataforma/auditoria')).body.filas as { accion: string; usuario: string; empresa: string }[];
    expect(filas.some((f) => f.usuario === '(desconocido)' && f.accion === 'Inicio de sesión fallido')).toBe(true);
    expect(filas.some((f) => f.accion === 'Empresa creada' && f.empresa === 'Ferretería El Tornillo')).toBe(true);
    expect(filas.some((f) => ['Producto creado', 'Mercancía recibida', 'Traslado enviado'].includes(f.accion))).toBe(false);
  });
});

describe('Editar e inactivar empresas (PLATAFORMA)', () => {
  it('edita los datos, sin repetir el NIT de otra empresa, y lo audita en la empresa', async () => {
    expectOk(await admin.put('/api/empresa').send({ nombre: 'Empresa principal', nit: '800200300' }));
    const dup = await plat.put('/api/plataforma/empresas/' + idNueva).send({ nombre: 'Ferretería El Tornillo', nit: '800.200.300' });
    expect(dup.status).toBe(409);
    expect(dup.body.mensaje).toMatch(/Empresa principal/);
    expectOk(await plat.put('/api/plataforma/empresas/' + idNueva).send({ nombre: 'Ferretería El Tornillo S.A.S.', nit: '900123456-8', correo: 'compras@tornillo.test' }));
    expect((await plat.put('/api/plataforma/empresas/' + idNueva).send({ nombre: 'Ferretería El Tornillo S.A.S.', nit: '900123456-8', correo: 'compras@tornillo.test' })).body.mensaje)
      .toBe('No hubo cambios.');
    const [ev] = await e.sql<{ detalle: string; id_empresa: number }>("SELECT detalle, id_empresa FROM auditoria WHERE accion = 'Empresa editada' ORDER BY id_evento DESC LIMIT 1");
    expect(ev).toMatchObject({ id_empresa: idNueva });
    expect(ev.detalle).toMatch(/^Por la plataforma: nombre: Ferretería El Tornillo → Ferretería El Tornillo S\.A\.S\.; dirección; teléfono; correo$/);
  });

  it('una empresa que no existe responde 404', async () => {
    expect((await plat.put('/api/plataforma/empresas/999').send({ nombre: 'Nada' })).status).toBe(404);
    expect((await plat.patch('/api/plataforma/empresas/abc/estado').send({ activo: false, motivo: 'No existe' })).status).toBe(404);
  });

  it('inactivar exige motivo, cierra las sesiones de sus usuarios y les impide entrar', async () => {
    const jefe = await jefeTornillo();
    expect((await plat.patch(`/api/plataforma/empresas/${idNueva}/estado`).send({ activo: false, motivo: 'no' })).status).toBe(400);
    const r = expectOk(await plat.patch(`/api/plataforma/empresas/${idNueva}/estado`).send({ activo: false, motivo: 'Terminó el periodo de prueba' }));
    expect(r.body.mensaje).toMatch(/Se (cerró 1 sesión|cerraron [1-9]\d* sesiones)/);
    expect((await jefe.get('/api/stock')).status).toBe(401);
    expect((await e.http().post('/api/sesion').send({ usuario: 'jefe.tornillo', clave: CLAVE_NUEVA })).status).toBe(401);
    expect((await plat.patch(`/api/plataforma/empresas/${idNueva}/estado`).send({ activo: false, motivo: 'Otra vez' })).status).toBe(409);
    const lista = (await plat.get('/api/plataforma/empresas')).body;
    expect(lista.resumen).toMatchObject({ activas: 1, inactivas: 1, usuariosActivos: 4 });
    expect(lista.empresas.find((x: { id: number }) => x.id === idNueva)).toMatchObject({ activo: false, motivoInactivacion: 'Terminó el periodo de prueba' });
    // La empresa principal no se ve afectada
    expect((await admin.get('/api/stock')).status).toBe(200);
  });

  it('al reactivarla sus usuarios vuelven a entrar y conserva sus datos', async () => {
    expectOk(await plat.patch(`/api/plataforma/empresas/${idNueva}/estado`).send({ activo: true }));
    const jefe = await jefeTornillo();
    expect((await jefe.get('/api/stock')).body.productos.map((p: { codigo: string }) => p.codigo)).toEqual(['T1']);
  });
});

describe('Mi empresa', () => {
  it('todos los roles de la empresa ven sus datos', async () => {
    for (const ag of [admin, bod, ver]) expect((await ag.get('/api/empresa')).body.empresa).toMatchObject({ nombre: 'Empresa principal', nit: '800200300-5' });
  });

  it('solo el ADMIN los edita, con las mismas validaciones', async () => {
    expect((await bod.put('/api/empresa').send({ nombre: 'Otra' })).status).toBe(403);
    expect((await admin.put('/api/empresa').send({ nombre: 'Empresa principal', correo: 'malo' })).status).toBe(400);
    expect((await admin.put('/api/empresa').send({ nombre: 'Ferretería El Tornillo S.A.S.' })).status).toBe(409);
    expectOk(await admin.put('/api/empresa').send({ nombre: 'Distribuidora Principal', nit: '800200300-5', direccion: 'Carrera 7 # 1-1', telefono: '+57 601 000 0000' }));
    expect((await ver.get('/api/sesion')).body.empresa).toBe('Distribuidora Principal');
    const [ev] = await e.sql<{ detalle: string; usuario: string }>("SELECT detalle, usuario FROM auditoria WHERE accion = 'Empresa editada' ORDER BY id_evento DESC LIMIT 1");
    expect(ev).toEqual({ usuario: 'admin', detalle: 'nombre: Empresa principal → Distribuidora Principal; dirección; teléfono' });
  });
});

describe('Exportación de los datos de la empresa', () => {
  it('el ADMIN descarga solo los datos de su empresa, sin contraseñas, con su huella', async () => {
    const r = await admin.get('/api/empresa/exportacion').buffer(true).parse(binario as never);
    expect(r.status).toBe(200);
    expect(r.headers['content-disposition']).toMatch(/exportacion_empresa-1_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.json\.gz/);
    const datos = r.body as Buffer;
    expect(r.headers['x-huella-sha256']).toBe(crypto.createHash('sha256').update(datos).digest('hex'));
    const c = JSON.parse(zlib.gunzipSync(datos).toString('utf8')) as { formato: string; idEmpresa: number; tablas: Record<string, { columnas: string[]; filas: unknown[][] }> };
    expect(c).toMatchObject({ formato: 'qaso-exportacion-empresa', idEmpresa: 1 });
    for (const [t, tabla] of Object.entries(c.tablas)) {
      const i = tabla.columnas.indexOf('id_empresa');
      if (t === 'roles') { expect(i).toBe(-1); continue; }
      expect(i, t).toBeGreaterThanOrEqual(0);
      expect(tabla.filas.every((f) => f[i] === 1), t).toBe(true);
    }
    expect(c.tablas.usuarios.columnas).not.toContain('hash_clave');
    expect(c.tablas.usuarios.columnas).not.toContain('totp_secreto_cifrado');
    expect(c.tablas.roles.filas.map((f) => f[1])).toEqual(['ADMIN', 'BODEGA', 'CONSULTA']);
    // Nada de la otra empresa ni del operador de la plataforma, y ningún hash de contraseña
    expect(JSON.stringify(c)).not.toMatch(/jefe\.tornillo|Ferreter|"plataforma"|\$argon2/);
    const [ev] = await e.sql<{ objeto: string }>("SELECT objeto FROM auditoria WHERE accion = 'Datos de la empresa exportados'");
    expect(ev.objeto).toMatch(/^exportacion_empresa-1_/);
  });

  it('como máximo una por minuto, y solo el ADMIN', async () => {
    expect((await admin.get('/api/empresa/exportacion')).status).toBe(429);
    expect((await bod.get('/api/empresa/exportacion')).status).toBe(403);
    expect((await plat.get('/api/empresa/exportacion')).status).toBe(403);
  });
});

describe('Consola: operadores de la plataforma', () => {
  it('crea un operador sin empresa y no lo intercambia con un usuario de empresa', async () => {
    expect(await crearOActualizarUsuario(e.deps, { usuario: 'operador2', nombre: 'Operador dos', clave: 'Operador#2026', rol: 'PLATAFORMA' })).toBe('creado');
    const [u] = await e.sql<{ id_empresa: number | null; id_rol: number }>("SELECT id_empresa, id_rol FROM usuarios WHERE usuario = 'operador2'");
    expect(u).toEqual({ id_empresa: null, id_rol: 4 });
    await expect(crearOActualizarUsuario(e.deps, { usuario: 'operador2', nombre: 'Operador dos', clave: 'Operador#2026', rol: 'ADMIN', recuperar: true }))
      .rejects.toThrow(/no se intercambian/);
    await expect(crearOActualizarUsuario(e.deps, { usuario: 'admin', nombre: 'Admin', clave: 'Operador#2026', rol: 'PLATAFORMA', recuperar: true }))
      .rejects.toThrow(/no se intercambian/);
    expect(await crearOActualizarUsuario(e.deps, { usuario: 'operador2', nombre: 'Operador dos', clave: 'Recuperado#2026', rol: 'PLATAFORMA', recuperar: true })).toBe('recuperado');
  });

  it('no crea usuarios en una empresa que no existe', async () => {
    await expect(crearOActualizarUsuario(e.deps, { usuario: 'nadie', nombre: 'Nadie', clave: 'Nadie#2026', idEmpresa: 999 })).rejects.toThrow(/No existe la empresa 999/);
  });
});
