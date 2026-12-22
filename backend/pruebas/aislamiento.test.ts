// Aislamiento entre empresas, probado en TODAS las rutas de la API.
//
// La empresa A (la principal) tiene datos con marcas reconocibles. La empresa B se crea desde la
// plataforma. Su administrador recorre cada ruta registrada (también las que se agreguen en el
// futuro), primero sin parámetros y luego apuntando a los datos de A (códigos, números, ids,
// bodegas y usuarios de A). En cada llamada se comprueba que:
//   - la respuesta no contiene ninguna marca de A (ni en JSON, ni en CSV, ni dentro de un archivo comprimido);
//   - los datos de A siguen idénticos (se compara una huella de todas sus tablas).
// Además, el rol PLATAFORMA no entra a ninguna ruta de negocio y ningún rol de empresa entra a las de la plataforma.
import zlib from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type TestAgent from 'supertest/lib/agent.js';
import type request from 'supertest';
import { TABLAS } from '../src/respaldo.js';
import { crearEntorno, expectOk, type Entorno } from './ayuda.js';

let e: Entorno;
let adminA: TestAgent, jefeB: TestAgent, consultaB: TestAgent, plat: TestAgent;
let idProveedorA = 0;

/** Textos que solo existen en la empresa A. */
const MARCAS = ['Marcador secreto A', 'Proveedor marcador A', 'Bodega marcador A', 'usuario.secreto.a', 'Usuario secreto A',
  'FAC-SECRETO-A', 'Observación secreta A', 'Empresa principal', 'Calle secreta A', 'BARRAS-SECRETO-A', 'Conteo secreto A'];

const binario = (res: NodeJS.ReadableStream, cb: (err: Error | null, body: Buffer) => void) => {
  const partes: Buffer[] = [];
  res.on('data', (c: Buffer) => partes.push(c));
  res.on('end', () => cb(null, Buffer.concat(partes)));
};

/** Texto completo de una respuesta (descomprime los archivos .gz). */
function textoDe(r: request.Response): string {
  const b = r.body as Buffer;
  if (!Buffer.isBuffer(b)) return JSON.stringify(r.body);
  return b.subarray(0, 2).toString('hex') === '1f8b' ? zlib.gunzipSync(b).toString('utf8') : b.toString('utf8');
}

/** Huella de todos los datos de la empresa A (sin auditoría ni sesiones, que sí crecen con cada solicitud). */
async function huellaA(): Promise<string> {
  const partes: string[] = [];
  for (const t of TABLAS) {
    if (t === 'auditoria' || t === 'roles') continue;
    const columnas = t === 'usuarios' ? 'id_usuario, usuario, nombre, id_rol, hash_clave, activo, totp_activo, debe_cambiar_clave' : '*';
    partes.push(t + ':' + JSON.stringify(await e.sql(`SELECT ${columnas} FROM ${t} WHERE id_empresa = 1 ORDER BY 1, 2, 3`)));
  }
  return partes.join('\n');
}

beforeAll(async () => {
  e = await crearEntorno();
  adminA = await e.agente('admin');
  plat = await e.agente('plataforma');
  const hoy = e.deps.reloj.hoy();

  // Empresa A, con marcas en cada tipo de dato
  expectOk(await adminA.put('/api/empresa').send({ nombre: 'Empresa principal', direccion: 'Calle secreta A' }));
  expectOk(await adminA.post('/api/bodegas').send({ codigo: 'NORTEA', nombre: 'Bodega marcador A' }), 201);
  expectOk(await adminA.post('/api/productos').send({ codigo: 'ZZA-001', nombre: 'Marcador secreto A', unidad: 'Unidades', grupo: 'General', stockMin: 50, codigoBarras: 'BARRAS-SECRETO-A' }), 201);
  expectOk(await adminA.post('/api/movimientos').send({ codigo: 'ZZA-001', fecha: hoy, tipo: 'INGRESO', cantidad: 10 }), 201);
  idProveedorA = expectOk(await adminA.post('/api/proveedores').send({ nombre: 'Proveedor marcador A', nit: '900123456' }), 201).body.id;
  expectOk(await adminA.post('/api/ordenes-compra').send({ proveedor: idProveedorA, bodega: 'PRINCIPAL', lineas: [{ codigo: 'ZZA-001', cantidad: 5, costo: 10 }] }), 201);
  expectOk(await adminA.post('/api/ordenes-compra/1/envio'));
  expectOk(await adminA.post('/api/recepciones').send({ orden: 'OC-000001', documento: 'FAC-SECRETO-A', lineas: [{ codigo: 'ZZA-001', cantidad: 2 }] }), 201);
  expectOk(await adminA.post('/api/traslados').send({ origen: 'PRINCIPAL', destino: 'NORTEA', fecha: hoy, observaciones: 'Observación secreta A', lineas: [{ codigo: 'ZZA-001', cantidad: 1 }] }), 201);
  // Un conteo físico abierto, con un producto contado
  expectOk(await adminA.post('/api/conteos').send({ bodega: 'PRINCIPAL', observaciones: 'Conteo secreto A' }), 201);
  expectOk(await adminA.post('/api/conteos/CF-000001/lecturas').send({ valor: 'BARRAS-SECRETO-A' }));
  expectOk(await adminA.post('/api/usuarios').send({ usuario: 'usuario.secreto.a', nombre: 'Usuario secreto A', rol: 'CONSULTA', clave: 'ClaveSecretaA#2026' }), 201);

  // Empresa B, creada por la plataforma; su administrador cambia la contraseña temporal
  expectOk(await plat.post('/api/plataforma/empresas').send({
    nombre: 'Empresa B', administradores: [
      { usuario: 'jefe.b', nombre: 'Jefe B', clave: 'TemporalB#2026' }, { usuario: 'jefa.b', nombre: 'Jefa B', clave: 'TemporalB#2026' }]
  }), 201);
  jefeB = e.http();
  expectOk(await jefeB.post('/api/sesion').send({ usuario: 'jefe.b', clave: 'TemporalB#2026' }));
  expectOk(await jefeB.put('/api/cuenta/clave').send({ claveActual: 'TemporalB#2026', claveNueva: 'DefinitivaB#2026' }));
  expectOk(await jefeB.post('/api/usuarios').send({ usuario: 'consulta.b', nombre: 'Consulta B', rol: 'CONSULTA', clave: 'ConsultaB#2026' }), 201);
  consultaB = e.http();
  expectOk(await consultaB.post('/api/sesion').send({ usuario: 'consulta.b', clave: 'ConsultaB#2026' }));
});
afterAll(async () => { await e?.cerrar(); });

describe('Acceso directo a los datos de otra empresa', () => {
  it('cada recurso de A responde «no existe» para B', async () => {
    const casos: [keyof TestAgent & ('get' | 'post' | 'put' | 'patch' | 'delete'), string, Record<string, unknown>?][] = [
      ['get', '/api/productos/ZZA-001'],
      ['put', '/api/productos/ZZA-001', { nombre: 'Hackeado', unidad: 'Unidades', grupo: 'General', stockMin: 0 }],
      ['patch', '/api/productos/ZZA-001/estado', { activo: false }],
      ['post', '/api/movimientos', { codigo: 'ZZA-001', fecha: e.deps.reloj.hoy(), tipo: 'SALIDA', cantidad: 1 }],
      ['post', '/api/ajustes/conteo', { codigo: 'ZZA-001', stockContado: 0, motivo: 'Conteo físico' }],
      ['get', '/api/ordenes-compra/OC-000001'],
      ['post', '/api/ordenes-compra/OC-000001/cierre', { motivo: 'Cierre ajeno' }],
      ['post', '/api/ordenes-compra/OC-000001/anulacion', { motivo: 'Anulación ajena' }],
      ['post', '/api/recepciones', { orden: 'OC-000001', lineas: [{ codigo: 'ZZA-001', cantidad: 1 }] }],
      ['get', '/api/recepciones/R-000001'],
      ['get', '/api/traslados/T-000001'],
      ['post', '/api/traslados/T-000001/recepcion'],
      ['post', '/api/traslados/T-000001/anulacion', { motivo: 'Anulación ajena' }],
      ['put', `/api/proveedores/${idProveedorA}`, { nombre: 'Hackeado' }],
      ['patch', `/api/proveedores/${idProveedorA}/estado`, { activo: false }],
      ['put', '/api/bodegas/NORTEA', { nombre: 'Hackeada' }],
      ['patch', '/api/bodegas/NORTEA/estado', { activo: false }],
      ['get', '/api/stock?bodega=NORTEA'],
      ['put', '/api/usuarios/usuario.secreto.a', { nombre: 'Hackeado', rol: 'CONSULTA', activo: false }],
      ['delete', '/api/usuarios/usuario.secreto.a/dos-pasos'],
      ['get', '/api/productos/escaneo?valor=BARRAS-SECRETO-A'],
      ['post', '/api/productos/ZZA-001/codigo-interno'],
      ['get', '/api/conteos/CF-000001'],
      ['post', '/api/conteos/CF-000001/lecturas', { valor: 'BARRAS-SECRETO-A' }],
      ['put', '/api/conteos/CF-000001/productos/ZZA-001', { cantidad: 5 }],
      ['delete', '/api/conteos/CF-000001/productos/ZZA-001'],
      ['post', '/api/conteos/CF-000001/aplicacion'],
      ['post', '/api/conteos/CF-000001/anulacion', { motivo: 'Anulación ajena' }],
      ['get', '/api/prediccion/productos/ZZA-001'],
      ['post', '/api/pedido-sugerido/ordenes', { ordenes: [{ proveedor: idProveedorA, lineas: [{ codigo: 'B1', cantidad: 1, costo: 1 }] }] }],
      ['get', '/api/productos/ZZA-001/kardex'],
      ['get', '/api/productos/ZZA-001/kardex/exportacion']
    ];
    const antes = await huellaA();
    for (const [metodo, ruta, cuerpo] of casos) {
      const r = await jefeB[metodo](ruta).send(cuerpo ?? {});
      expect(r.status, `${metodo.toUpperCase()} ${ruta}: ${JSON.stringify(r.body)}`).toBe(404);
      for (const m of MARCAS) expect(JSON.stringify(r.body), ruta).not.toContain(m);
    }
    expect(await huellaA()).toBe(antes);
  });

  it('una recepción directa de B no puede usar el proveedor de A', async () => {
    expectOk(await jefeB.post('/api/productos').send({ codigo: 'B1', nombre: 'Producto B', unidad: 'Unidades', grupo: 'General' }), 201);
    const r = await jefeB.post('/api/recepciones').send({ proveedor: idProveedorA, bodega: 'PRINCIPAL', lineas: [{ codigo: 'B1', cantidad: 1, costo: 1 }] });
    expect(r.status).toBe(404);
    expect(r.body.mensaje).toBe('Ese proveedor no existe. Elija uno de la lista.');
  });
});

describe('Recorrido de todas las rutas de la API', () => {
  it('el administrador de B nunca ve ni cambia datos de A, en ninguna ruta', async () => {
    const hoy = e.deps.reloj.hoy();
    const parametros = (ruta: string): Record<string, string> => ({
      codigo: ruta.startsWith('/bodegas') ? 'NORTEA' : 'ZZA-001',
      numero: '1',
      id: ruta.startsWith('/proveedores') ? String(idProveedorA) : '1',
      usuario: 'usuario.secreto.a',
      archivo: 'respaldo_2026-01-01_00-00-00.json.gz'
    });
    const consulta = { bodega: 'NORTEA', proveedor: String(idProveedorA), orden: '1', codigo: 'ZZA-001', texto: 'Marcador', usuario: 'usuario.secreto.a', valor: 'BARRAS-SECRETO-A', estado: 'ABIERTO' };
    const cuerpo = {
      codigo: 'ZZA-001', nombre: 'Intruso', unidad: 'Unidades', grupo: 'General', stockMin: 1, activo: false,
      fecha: hoy, tipo: 'SALIDA', cantidad: 1, stockContado: 0, motivo: 'Intento de intrusión', observaciones: 'Intruso',
      bodega: 'NORTEA', origen: 'NORTEA', destino: 'PRINCIPAL', proveedor: idProveedorA, orden: 'OC-000001', documento: 'X',
      lineas: [{ codigo: 'ZZA-001', cantidad: 1, costo: 1 }], usuario: 'usuario.secreto.a', rol: 'CONSULTA',
      clave: 'ClaveIntruso#2026', bodegas: ['NORTEA'], codigoBarras: '', direccion: 'Intrusa', valor: 'BARRAS-SECRETO-A', noContadosEnCero: true,
      nivelServicio: 90, diasRevision: 7, diasEntrega: 3,
      ordenes: [{ proveedor: idProveedorA, lineas: [{ codigo: 'ZZA-001', cantidad: 1, costo: 1 }] }]
    };

    const antes = await huellaA();
    const probadas: string[] = [];
    for (const d of e.rutas.rutas) {
      if (d.acceso === 'publico' || d.acceso === 'cuenta') continue;
      const p = parametros(d.ruta);
      const ruta = d.ruta.replace(/:(\w+)/g, (_, k: string) => {
        if (!(k in p)) throw new Error(`Falta un valor de prueba para el parámetro :${k} de ${d.ruta}`);
        return encodeURIComponent(p[k]);
      });
      const intentos = d.metodo === 'get' ? [{ query: {} }, { query: consulta }] : [{ query: {} }];
      for (const x of intentos) {
        const r = await jefeB[d.metodo]('/api' + ruta).query(x.query).send(d.metodo === 'get' ? undefined : cuerpo).buffer(true).parse(binario as never);
        const nombre = `${d.metodo.toUpperCase()} ${d.ruta} ${JSON.stringify(x.query)} → ${r.status}`;
        expect(r.status, nombre).not.toBe(500);
        const texto = textoDe(r);
        for (const m of MARCAS) expect(texto.includes(m), `${nombre} contiene «${m}»`).toBe(false);
        expect(await huellaA(), `${nombre} cambió datos de la empresa A`).toBe(antes);
      }
      probadas.push(d.metodo + ' ' + d.ruta);
    }
    // Todas las rutas con sesión de empresa o de plataforma (todas, menos 2 públicas y 7 de la cuenta propia)
    expect(probadas).toHaveLength(e.rutas.rutas.length - 9);
  }, 120_000);

  it('el rol PLATAFORMA no entra a ninguna ruta de negocio, ni un rol de empresa a las de la plataforma', async () => {
    const p: Record<string, string> = { codigo: 'ZZA-001', numero: '1', id: '1', usuario: 'admin', archivo: 'x' };
    let negocio = 0, plataforma = 0;
    for (const d of e.rutas.rutas) {
      if (d.acceso === 'publico' || d.acceso === 'cuenta') continue;
      const ruta = '/api' + d.ruta.replace(/:(\w+)/g, (_, k: string) => p[k]);
      const soloPlataforma = Array.isArray(d.acceso) && d.acceso.includes('PLATAFORMA');
      if (soloPlataforma) {
        expect(d.acceso, d.ruta).toEqual(['PLATAFORMA']);
        for (const ag of [adminA, jefeB, consultaB]) expect((await ag[d.metodo](ruta).send({})).status, d.ruta).toBe(403);
        plataforma++;
      } else {
        expect((await plat[d.metodo](ruta).send({})).status, `${d.metodo} ${d.ruta}`).toBe(403);
        negocio++;
      }
    }
    expect(plataforma).toBe(9); // empresas (4), auditoría de la plataforma, respaldos (3) y búsqueda (parte B)
    expect(negocio).toBe(e.rutas.rutas.length - 9 - 9);
  }, 60_000);
});
