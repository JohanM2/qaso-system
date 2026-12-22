// El buscador general «Buscar en QASO» (GET /api/busqueda y
// GET /api/plataforma/busqueda). Números de documento en sus distintas formas (calculados a mano), productos con su
// stock, proveedores por nombre, NIT o contacto, usuarios solo para ADMIN, empresas solo para PLATAFORMA, comodines,
// textos hostiles y aislamiento entre empresas.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type TestAgent from 'supertest/lib/agent.js';
import { leerReferencia } from '../src/busqueda/general.js';
import { cargarDemo, crearEntorno, expectOk, type Entorno } from './ayuda.js';

describe('Leer el número de un documento', () => {
  const TODOS = ['ORDEN', 'RECEPCION', 'TRASLADO', 'CONTEO'];
  it.each([
    ['OC-000012', ['ORDEN'], 12],
    ['oc 12', ['ORDEN'], 12],
    ['OC12', ['ORDEN'], 12],
    ['oc-12', ['ORDEN'], 12],
    ['Orden 12', ['ORDEN'], 12],
    ['orden de compra 12', ['ORDEN'], 12],
    ['Órdenes de compra 12', ['ORDEN'], 12],
    ['pedido no. 12', ['ORDEN'], 12],
    ['compra #12', ['ORDEN'], 12],
    ['R-000003', ['RECEPCION'], 3],
    ['recepción 3', ['RECEPCION'], 3],
    ['t 5', ['TRASLADO'], 5],
    ['Traslado N° 5', ['TRASLADO'], 5],
    ['CF-000001', ['CONTEO'], 1],
    ['conteo 1', ['CONTEO'], 1],
    ['12', TODOS, 12],
    ['  000012 ', TODOS, 12],
    ['#12', TODOS, 12],
    ['número 12', TODOS, 12],
    ['no 12', TODOS, 12]
  ])('«%s» → %j número %i', (texto, tipos, numero) => {
    expect(leerReferencia(texto)).toEqual({ tipos, numero });
  });

  it.each(['', 'guantes', 'oc', 'x 12', 'guantes 12', '0', 'OC-0', '1234567890', '12 oc', '1,5', '-3', 'oc 12 13'])('«%s» no es un número de documento', (texto) => {
    expect(leerReferencia(texto)).toBeNull();
  });
});

let e: Entorno;
let admin: TestAgent, bod: TestAgent, ver: TestAgent;
let idAndina = 0;

interface Respuesta {
  productos: { codigo: string; nombre: string; activo: boolean; cantidad: number; unidad: string }[];
  hayMasProductos: boolean;
  quisoDecir: string | null;
  bodega?: { codigo: string; nombre: string };
  documentos: { tipo: string; numero: string; estado: string; fecha: string; detalle: string; documentoProveedor?: string }[];
  proveedores: { id: number; nombre: string; nit: string; contacto: string; activo: boolean }[];
  hayMasProveedores: boolean;
  usuarios?: { usuario: string; nombre: string; rol: string; activo: boolean }[];
  hayMasUsuarios?: boolean;
}
const buscar = async (consulta: Record<string, string>, ag: TestAgent = ver) =>
  expectOk(await ag.get('/api/busqueda').query(consulta)).body as Respuesta;
const numeros = async (texto: string, ag: TestAgent = ver) => (await buscar({ texto }, ag)).documentos.map((d) => d.numero);

beforeAll(async () => {
  e = await crearEntorno();
  [admin, bod, ver] = await Promise.all([e.agente('admin'), e.agente('bodega1'), e.agente('ver1')]);
  const hoy = e.deps.reloj.hoy();
  await cargarDemo(admin); // P001 Tornillo 1/4" (5 en PRINCIPAL), P002 Guantes de nitrilo, P003 Aceite hidráulico, P004 Disco de corte
  expectOk(await admin.post('/api/bodegas').send({ codigo: 'NORTE', nombre: 'Bodega norte' }), 201);
  expectOk(await admin.post('/api/movimientos').send({ codigo: 'P001', fecha: hoy, tipo: 'INGRESO', cantidad: 3, bodega: 'NORTE' }), 201);
  idAndina = expectOk(await admin.post('/api/proveedores').send({ nombre: 'Distribuidora Andina', nit: '900123456', contacto: 'Laura Gómez' }), 201).body.id;
  const idNorte = expectOk(await admin.post('/api/proveedores').send({ nombre: 'Suministros del Norte', contacto: 'Carlos Ruiz' }), 201).body.id;
  const idVieja = expectOk(await admin.post('/api/proveedores').send({ nombre: 'Andina Vieja', contacto: 'Nadie' }), 201).body.id;
  expectOk(await admin.patch(`/api/proveedores/${idVieja}/estado`).send({ activo: false }));
  // 12 órdenes de compra: OC-000001 (enviada y con una recepción) a OC-000012 (borradores)
  for (let i = 1; i <= 12; i++) {
    expectOk(await admin.post('/api/ordenes-compra').send({
      proveedor: i % 2 ? idAndina : idNorte, bodega: 'PRINCIPAL', lineas: [{ codigo: 'P002', cantidad: 5, costo: 1000 }]
    }), 201);
  }
  expectOk(await admin.post('/api/ordenes-compra/1/envio'));
  // R-000001 de la orden 1 (factura FV-4521) y R-000002, compra directa (remisión REM 77)
  expectOk(await admin.post('/api/recepciones').send({ orden: 'OC-000001', documento: 'FV-4521', lineas: [{ codigo: 'P002', cantidad: 2 }] }), 201);
  expectOk(await admin.post('/api/recepciones').send({ proveedor: idNorte, bodega: 'NORTE', documento: 'REM 77', lineas: [{ codigo: 'P002', cantidad: 1, costo: 900 }] }), 201);
  // T-000001: 1 tornillo de PRINCIPAL a NORTE, en camino (PRINCIPAL queda con 4)
  expectOk(await admin.post('/api/traslados').send({ origen: 'PRINCIPAL', destino: 'NORTE', fecha: hoy, lineas: [{ codigo: 'P001', cantidad: 1 }] }), 201);
  // CF-000001: conteo abierto en NORTE
  expectOk(await admin.post('/api/conteos').send({ bodega: 'NORTE' }), 201);
});
afterAll(async () => { await e?.cerrar(); });

describe('GET /api/busqueda: documentos por su número', () => {
  it('una orden de compra en todas sus formas', async () => {
    for (const t of ['OC-000012', 'oc 12', 'OC12', 'orden 12', 'orden de compra 12', 'pedido no. 12', '12']) {
      expect(await numeros(t), t).toEqual(['OC-000012']);
    }
    expect(await numeros('oc 13')).toEqual([]);
  });

  it('con solo el número trae el de cada tipo; con el nombre del documento, solo ese tipo', async () => {
    expect(await numeros('1')).toEqual(['OC-000001', 'R-000001', 'T-000001', 'CF-000001']);
    expect(await numeros('2')).toEqual(['OC-000002', 'R-000002']);
    expect(await numeros('R-1')).toEqual(['R-000001']);
    expect(await numeros('recepción 2')).toEqual(['R-000002']);
    expect(await numeros('t 1')).toEqual(['T-000001']);
    expect(await numeros('Traslado 1')).toEqual(['T-000001']);
    expect(await numeros('CF-000001')).toEqual(['CF-000001']);
    expect(await numeros('conteo 1')).toEqual(['CF-000001']);
    expect(await numeros('conteo 2')).toEqual([]);
  });

  it('cada documento trae su estado, su fecha y lo que ayuda a reconocerlo', async () => {
    const hoy = e.deps.reloj.hoy().split('-').reverse().join('/');
    expect((await buscar({ texto: '1' })).documentos).toEqual([
      { tipo: 'ORDEN', numero: 'OC-000001', estado: 'PARCIAL', fecha: hoy, detalle: 'Distribuidora Andina · Bodega principal' },
      { tipo: 'RECEPCION', numero: 'R-000001', estado: 'RECIBIDA', fecha: hoy, detalle: 'Distribuidora Andina · Bodega principal · orden OC-000001', documentoProveedor: 'FV-4521' },
      { tipo: 'TRASLADO', numero: 'T-000001', estado: 'EN_TRANSITO', fecha: hoy, detalle: 'Bodega principal → Bodega norte' },
      { tipo: 'CONTEO', numero: 'CF-000001', estado: 'ABIERTO', fecha: hoy, detalle: 'Bodega norte' }
    ]);
    expect((await buscar({ texto: 'oc 2' })).documentos).toEqual([
      { tipo: 'ORDEN', numero: 'OC-000002', estado: 'BORRADOR', fecha: hoy, detalle: 'Suministros del Norte · Bodega principal' }
    ]);
    expect((await buscar({ texto: 'r 2' })).documentos[0].detalle).toBe('Suministros del Norte · Bodega norte · compra directa');
  });

  it('una recepción también por la factura o remisión del proveedor, escrita completa', async () => {
    expect(await numeros('FV-4521')).toEqual(['R-000001']);
    expect(await numeros('fv-4521')).toEqual(['R-000001']);
    expect(await numeros('REM 77')).toEqual(['R-000002']);
    expect(await numeros('FV-452')).toEqual([]);
    expect(await numeros('4521')).toEqual([]);
  });

  it('lo que no es un número de documento no trae documentos', async () => {
    for (const t of ['guantes', 'x 12', '0', 'OC-0', '1234567890', 'oc 12 13']) expect(await numeros(t), t).toEqual([]);
  });
});

describe('GET /api/busqueda: productos, proveedores y usuarios', () => {
  it('productos como en la parte A, con su stock en la bodega pedida o en todas', async () => {
    const r = await buscar({ texto: 'tornillo' });
    expect(r.bodega).toEqual({ codigo: 'TODAS', nombre: 'Todas las bodegas' });
    // 5 + 3 que entraron a NORTE − 1 que va en camino
    expect(r.productos.map((p) => [p.codigo, p.cantidad, p.unidad])).toEqual([['P001', 7, 'Unidades']]);
    expect((await buscar({ texto: 'tornillo', bodega: 'PRINCIPAL' })).productos[0].cantidad).toBe(4);
    expect((await buscar({ texto: 'tornillo', bodega: 'norte' })).productos[0].cantidad).toBe(3);
    const mal = await ver.get('/api/busqueda').query({ texto: 'tornillo', bodega: 'NO-EXISTE' });
    expect(mal.status).toBe(404);
    expect(mal.body.mensaje).toBe('Esa bodega no existe. Elija una de la lista.');
  });

  it('los productos inactivos salen, marcados', async () => {
    expectOk(await admin.patch('/api/productos/P004/estado').send({ activo: false }));
    try {
      expect((await buscar({ texto: 'disco' })).productos.map((p) => [p.codigo, p.activo])).toEqual([['P004', false]]);
    } finally {
      expectOk(await admin.patch('/api/productos/P004/estado').send({ activo: true }));
    }
  });

  it('máximo 5 productos, y avisa si hay más', async () => {
    for (let i = 1; i <= 6; i++) expectOk(await admin.post('/api/productos').send({ codigo: 'LIJ-' + i, nombre: 'Lija número ' + i }), 201);
    const r = await buscar({ texto: 'lija' });
    expect(r.productos).toHaveLength(5);
    expect(r.hayMasProductos).toBe(true);
    expect((await buscar({ texto: 'lija 6' })).hayMasProductos).toBe(false);
  });

  it('«¿Quiso decir…?» para un producto mal escrito, pero no para un número de documento', async () => {
    const r = await buscar({ texto: 'tornilo' });
    expect(r.quisoDecir).toBe('tornillo');
    expect(r.productos.map((p) => p.codigo)).toEqual(['P001']);
    // «orden 77» no es un documento que exista ni un producto, y no se «corrige» como si fuera un nombre
    expect(await buscar({ texto: 'orden 77' })).toMatchObject({ productos: [], quisoDecir: null, documentos: [] });
  });

  it('proveedores por nombre, NIT (con o sin puntos) o contacto, sin importar tildes; primero los activos', async () => {
    const nombres = async (t: string) => (await buscar({ texto: t })).proveedores.map((p) => p.nombre);
    expect(await nombres('andina')).toEqual(['Distribuidora Andina', 'Andina Vieja']);
    expect(await nombres('900123456')).toEqual(['Distribuidora Andina']);
    expect(await nombres('900.123.456')).toEqual(['Distribuidora Andina']);
    expect(await nombres('laura gomez')).toEqual(['Distribuidora Andina']);
    expect(await nombres('ruiz')).toEqual(['Suministros del Norte']);
    expect(await nombres('andina ruiz')).toEqual([]);
    const r = await buscar({ texto: 'andina' });
    expect(r.proveedores[0]).toEqual({ id: idAndina, nombre: 'Distribuidora Andina', nit: '900123456-8', contacto: 'Laura Gómez', activo: true });
    expect(r.proveedores[1].activo).toBe(false);
  });

  it('usuarios solo para ADMIN, por usuario o nombre', async () => {
    const r = await buscar({ texto: 'bodeg' }, admin);
    expect(r.usuarios).toEqual([{ usuario: 'bodega1', nombre: 'Bodeguero', rol: 'BODEGA', activo: true }]);
    expect((await buscar({ texto: 'segunda' }, admin)).usuarios!.map((u) => u.usuario)).toEqual(['admin2']);
    expect((await buscar({ texto: 'admin' }, admin)).usuarios!.map((u) => u.usuario)).toEqual(['admin', 'admin2']);
    for (const ag of [bod, ver]) {
      const otro = await buscar({ texto: 'bodeg' }, ag);
      expect(otro).not.toHaveProperty('usuarios');
      expect(JSON.stringify(otro)).not.toContain('Bodeguero');
    }
  });
});

describe('GET /api/busqueda: textos raros y permisos', () => {
  const VACIA = { ok: true, productos: [], hayMasProductos: false, quisoDecir: null, documentos: [], proveedores: [], hayMasProveedores: false };

  it('el texto vacío no trae nada; los comodines de LIKE se buscan como texto', async () => {
    expect(await buscar({})).toEqual(VACIA);
    expect(await buscar({ texto: '   ' })).toEqual(VACIA);
    for (const t of ['%', '_', '\\', '%%%', '___1', "'"]) {
      const r = await buscar({ texto: t }, admin);
      expect(r, t).toMatchObject({ productos: [], documentos: [], proveedores: [], usuarios: [] });
    }
  });

  it('un texto muy largo se recorta; uno de más de 500 caracteres se rechaza', async () => {
    expect((await buscar({ texto: 'tornillo '.repeat(55).slice(0, 500) })).productos.map((p) => p.codigo)).toEqual(['P001']);
    expect((await ver.get('/api/busqueda').query({ texto: 'x'.repeat(501) })).status).toBe(400);
    expect((await ver.get('/api/busqueda?texto=a&texto=b')).status).toBe(400);
  });

  it('es para los tres roles de la empresa; la plataforma tiene la suya', async () => {
    for (const ag of [admin, bod, ver]) {
      expect((await ag.get('/api/busqueda').query({ texto: 'oc 1' })).status).toBe(200);
      expect((await ag.get('/api/plataforma/busqueda').query({ texto: 'empresa' })).status).toBe(403);
    }
    expect((await e.http().get('/api/busqueda').query({ texto: 'oc 1' })).status).toBe(401);
    const plat = await e.agente('plataforma');
    expect((await plat.get('/api/busqueda').query({ texto: 'oc 1' })).status).toBe(403);
  });
});

describe('Aislamiento entre empresas y búsqueda de la plataforma', () => {
  let otra: TestAgent, plat: TestAgent;
  beforeAll(async () => {
    plat = await e.agente('plataforma');
    expectOk(await plat.post('/api/plataforma/empresas').send({
      nombre: 'Ferretería La Otra', nit: '800765432', administradores: [
        { usuario: 'jefe.otra', nombre: 'Jefe otra', clave: 'TemporalO#2026' }, { usuario: 'jefa.otra', nombre: 'Jefa otra', clave: 'TemporalO#2026' }]
    }), 201);
    otra = e.http();
    expectOk(await otra.post('/api/sesion').send({ usuario: 'jefe.otra', clave: 'TemporalO#2026' }));
    expectOk(await otra.put('/api/cuenta/clave').send({ claveActual: 'TemporalO#2026', claveNueva: 'DefinitivaO#2026' }));
    expectOk(await otra.post('/api/productos').send({ codigo: 'O1', nombre: 'Clavo de acero', unidad: 'Unidades', grupo: 'General' }), 201);
  });

  it('otra empresa no encuentra nada de esta: ni productos, ni documentos, ni proveedores, ni usuarios', async () => {
    // Con «1» encuentra su propio producto O1, pero ningún documento de esta empresa
    expect(await numeros('1', otra)).toEqual([]);
    for (const texto of ['tornillo', 'tornilo', 'P001', 'OC-000001', 'R-1', 'T-1', 'CF-1', 'FV-4521', 'andina', '900123456', 'laura', 'bodeg', 'admin2']) {
      const r = await buscar({ texto }, otra);
      expect(r, texto).toMatchObject({ productos: [], quisoDecir: null, documentos: [], proveedores: [], usuarios: [] });
      for (const marca of ['Tornillo', 'Andina', 'FV-4521', 'Bodeguero', 'Bodega norte']) expect(JSON.stringify(r), texto).not.toContain(marca);
    }
    // Y lo suyo sí
    expect((await buscar({ texto: 'clavo' }, otra)).productos.map((p) => p.codigo)).toEqual(['O1']);
    expect((await buscar({ texto: 'clavo' })).productos).toEqual([]);
    // La bodega de otra empresa no existe para esta
    expect((await otra.get('/api/busqueda').query({ texto: 'clavo', bodega: 'NORTE' })).status).toBe(404);
  });

  it('el operador de la plataforma encuentra empresas por nombre o NIT, primero las activas; nada de negocio', async () => {
    const empresas = async (texto: string) => expectOk(await plat.get('/api/plataforma/busqueda').query({ texto })).body;
    expect(await empresas('otra')).toEqual({ ok: true, empresas: [{ id: expect.any(Number), nombre: 'Ferretería La Otra', nit: '800765432-3', activo: true }], hayMasEmpresas: false });
    expect((await empresas('ferreteria')).empresas.map((x: { nombre: string }) => x.nombre)).toEqual(['Ferretería La Otra']);
    expect((await empresas('800.765.432')).empresas).toHaveLength(1);
    expect((await empresas('principal')).empresas.map((x: { nombre: string }) => x.nombre)).toEqual(['Empresa principal']);
    expect(await empresas('')).toEqual({ ok: true, empresas: [], hayMasEmpresas: false });
    expect(await empresas('tornillo')).toEqual({ ok: true, empresas: [], hayMasEmpresas: false });
    expect((await empresas('%')).empresas).toEqual([]);
  });
});
