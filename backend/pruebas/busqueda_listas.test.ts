// La caja «Buscar…» de las listas (GET /api/ordenes-compra, /recepciones,
// /traslados, /conteos y /auditoria con «texto»). Los resultados esperados están calculados a mano a partir de los datos
// que se crean aquí: cada palabra en cualquier orden y sin importar tildes, los números de documento en sus distintas
// formas, los productos de cada documento, los roles, el aislamiento entre empresas y los textos raros.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type TestAgent from 'supertest/lib/agent.js';
import { condicionTexto } from '../src/busqueda/listas.js';
import { cargarDemo, crearEntorno, expectOk, type Entorno } from './ayuda.js';

describe('Condición SQL de «Buscar…»', () => {
  const ORDENES = {
    columnas: ['pr.nombre', 'o.observaciones'],
    subconsulta: 'EXISTS (SELECT 1 FROM x WHERE (p.nombre LIKE ? OR p.codigo LIKE ?))',
    numero: { tipo: 'ORDEN' as const, columna: 'o.numero' }
  };

  it('sin texto no filtra', () => {
    expect(condicionTexto(undefined, ORDENES)).toBeNull();
    expect(condicionTexto('   ', ORDENES)).toBeNull();
  });

  it('con el nombre del documento busca solo ese número', () => {
    for (const t of ['oc 12', 'OC-000012', 'orden 12', 'OC12']) expect(condicionTexto(t, ORDENES), t).toEqual({ sql: 'o.numero = ?', params: [12] });
  });

  it('solo un número: ese documento o el texto', () => {
    const c = condicionTexto('12', ORDENES)!;
    expect(c.sql).toBe('(o.numero = ? OR ((pr.nombre LIKE ? OR o.observaciones LIKE ? OR EXISTS (SELECT 1 FROM x WHERE (p.nombre LIKE ? OR p.codigo LIKE ?)))))');
    expect(c.params).toEqual([12, '%12%', '%12%', '%12%', '%12%']);
  });

  it('cada palabra en alguna columna o en la subconsulta, sin tildes; los comodines se buscan como texto', () => {
    const c = condicionTexto('Jabón  50%', ORDENES)!;
    expect(c.sql).toBe('((pr.nombre LIKE ? OR o.observaciones LIKE ? OR EXISTS (SELECT 1 FROM x WHERE (p.nombre LIKE ? OR p.codigo LIKE ?))) AND ' +
      '(pr.nombre LIKE ? OR o.observaciones LIKE ? OR EXISTS (SELECT 1 FROM x WHERE (p.nombre LIKE ? OR p.codigo LIKE ?))))');
    expect(c.params).toEqual(['%jabon%', '%jabon%', '%jabon%', '%jabon%', '%50\\%%', '%50\\%%', '%50\\%%', '%50\\%%']);
  });

  it('el número de otro documento solo cuenta si la lista lo conoce; si no, son palabras', () => {
    const traslados = { columnas: ['t.observaciones'], numero: { tipo: 'TRASLADO' as const, columna: 't.numero' } };
    expect(condicionTexto('oc 12', traslados)).toEqual({ sql: '((t.observaciones LIKE ?) AND (t.observaciones LIKE ?))', params: ['%oc%', '%12%'] });
    const recepciones = { columnas: ['pr.nombre'], numero: { tipo: 'RECEPCION' as const, columna: 'r.numero' }, otros: [{ tipo: 'ORDEN' as const, columna: 'o.numero' }] };
    expect(condicionTexto('oc 12', recepciones)).toEqual({ sql: 'o.numero = ?', params: [12] });
    // Solo un número: el de la propia lista, nunca el del documento relacionado
    expect(condicionTexto('12', recepciones)).toEqual({ sql: '(r.numero = ? OR ((pr.nombre LIKE ?)))', params: [12, '%12%'] });
  });
});

let e: Entorno;
let admin: TestAgent, bod: TestAgent, ver: TestAgent;
let idAndina = 0, idNorte = 0;

const oc = (...n: number[]) => n.map((x) => 'OC-' + String(x).padStart(6, '0'));
const lista = async (ruta: string, clave: string, consulta: Record<string, string>, ag: TestAgent = ver): Promise<string[]> =>
  (expectOk(await ag.get('/api/' + ruta).query(consulta)).body[clave] as { numero: string }[]).map((x) => x.numero);
const ordenes = (texto: string, extra: Record<string, string> = {}, ag?: TestAgent) => lista('ordenes-compra', 'ordenes', { texto, ...extra }, ag);
const recepciones = (texto: string, ag?: TestAgent) => lista('recepciones', 'recepciones', { texto }, ag);
const traslados = (texto: string, ag?: TestAgent) => lista('traslados', 'traslados', { texto }, ag);
const conteos = (texto: string, ag?: TestAgent) => lista('conteos', 'conteos', { texto }, ag);

beforeAll(async () => {
  e = await crearEntorno();
  [admin, bod, ver] = await Promise.all([e.agente('admin'), e.agente('bodega1'), e.agente('ver1')]);
  const hoy = e.deps.reloj.hoy();
  await cargarDemo(admin); // P001 Tornillo 1/4" (5 en PRINCIPAL), P002 Guantes de nitrilo, P003 Aceite hidráulico, P004 Disco de corte
  expectOk(await admin.post('/api/bodegas').send({ codigo: 'NORTE', nombre: 'Bodega norte' }), 201);
  idAndina = expectOk(await admin.post('/api/proveedores').send({ nombre: 'Distribuidora Andina', nit: '900123456' }), 201).body.id;
  idNorte = expectOk(await admin.post('/api/proveedores').send({ nombre: 'Suministros del Norte' }), 201).body.id;
  const idNandu = expectOk(await admin.post('/api/proveedores').send({ nombre: 'Papelería Ñandú' }), 201).body.id;
  const orden = async (proveedor: number, lineas: { codigo: string; cantidad: number; costo: number }[], observaciones = '') =>
    expectOk(await admin.post('/api/ordenes-compra').send({ proveedor, bodega: 'PRINCIPAL', observaciones, lineas }), 201);
  // OC-000001: Andina, guantes y tornillos · OC-000002: Norte, aceite · OC-000003 a OC-000012: discos (impares Andina, pares Norte)
  // · OC-000013: Ñandú, tornillos
  await orden(idAndina, [{ codigo: 'P002', cantidad: 5, costo: 1000 }, { codigo: 'P001', cantidad: 1, costo: 500 }], 'Pedido urgente de fin de mes');
  await orden(idNorte, [{ codigo: 'P003', cantidad: 2, costo: 9000 }], 'Entrega en la bodega norte');
  for (let i = 3; i <= 12; i++) await orden(i % 2 ? idAndina : idNorte, [{ codigo: 'P004', cantidad: 1, costo: 4800 }]);
  await orden(idNandu, [{ codigo: 'P001', cantidad: 10, costo: 450 }], 'Para la oficina');
  // R-000001: 2 guantes de la orden 1 (queda PARCIAL), factura FV-4521 · R-000002: compra directa de aceite en NORTE, remisión REM 77
  expectOk(await admin.post('/api/ordenes-compra/1/envio'));
  expectOk(await admin.post('/api/recepciones').send({ orden: 'OC-000001', documento: 'FV-4521', lineas: [{ codigo: 'P002', cantidad: 2 }] }), 201);
  expectOk(await admin.post('/api/recepciones').send({ proveedor: idNorte, bodega: 'NORTE', documento: 'REM 77', lineas: [{ codigo: 'P003', cantidad: 1, costo: 9000 }] }), 201);
  // T-000001: un tornillo a NORTE · T-000002: el aceite vuelve a PRINCIPAL
  expectOk(await admin.post('/api/traslados').send({ origen: 'PRINCIPAL', destino: 'NORTE', fecha: hoy, observaciones: 'Para la obra del centro', lineas: [{ codigo: 'P001', cantidad: 1 }] }), 201);
  expectOk(await admin.post('/api/traslados').send({ origen: 'NORTE', destino: 'PRINCIPAL', fecha: hoy, lineas: [{ codigo: 'P003', cantidad: 1 }] }), 201);
  // CF-000001 en NORTE y CF-000002 en PRINCIPAL
  expectOk(await admin.post('/api/conteos').send({ bodega: 'NORTE', observaciones: 'Cierre de diciembre' }), 201);
  expectOk(await admin.post('/api/conteos').send({ bodega: 'PRINCIPAL', observaciones: 'Estante A' }), 201);
});
afterAll(async () => { await e?.cerrar(); });

describe('Órdenes de compra: «Buscar…»', () => {
  it('por producto, proveedor y observaciones, con las palabras en cualquier orden y sin tildes', async () => {
    expect(await ordenes('guantes')).toEqual(oc(1));
    expect(await ordenes('nitrilo GUANTES')).toEqual(oc(1));
    expect(await ordenes('andina')).toEqual(oc(11, 9, 7, 5, 3, 1));
    expect(await ordenes('andina disco')).toEqual(oc(11, 9, 7, 5, 3));
    expect(await ordenes('hidraulico')).toEqual(oc(2));
    expect(await ordenes('urgente')).toEqual(oc(1));
    // «bodega» solo está en las observaciones de la orden 2; «norte», también en su proveedor
    expect(await ordenes('bodega norte')).toEqual(oc(2));
    expect(await ordenes('P004')).toEqual(oc(12, 11, 10, 9, 8, 7, 6, 5, 4, 3));
    expect(await ordenes('tornillo')).toEqual(oc(13, 1));
    // La ñ cuenta como n y las tildes no importan
    expect(await ordenes('nandu')).toEqual(oc(13));
    expect(await ordenes('PAPELERIA ñandú')).toEqual(oc(13));
  });

  it('por número: con el nombre del documento, solo ese; solo el número, ese o el texto', async () => {
    expect(await ordenes('oc 12')).toEqual(oc(12));
    expect(await ordenes('OC-000003')).toEqual(oc(3));
    expect(await ordenes('orden 1')).toEqual(oc(1));
    expect(await ordenes('12')).toEqual(oc(12));
    // «1»: la orden 1, y la 13 porque su producto es el P001
    expect(await ordenes('1')).toEqual(oc(13, 1));
    expect(await ordenes('oc 14')).toEqual([]);
  });

  it('se combina con los demás filtros', async () => {
    expect(await ordenes('andina', { estado: 'PARCIAL' })).toEqual(oc(1));
    expect(await ordenes('disco', { proveedor: String(idNorte) })).toEqual(oc(12, 10, 8, 6, 4));
    expect(await ordenes('guantes', { proveedor: String(idNorte) })).toEqual([]);
    expect(await ordenes('tornillo', { producto: 'P001' })).toEqual(oc(13, 1));
  });

  it('nada coincide, comodines y comillas: lista vacía, sin errores', async () => {
    for (const t of ['xyzqw', '%', '_', "'", '\\', '" OR 1=1 --']) expect(await ordenes(t), t).toEqual([]);
  });
});

describe('Recepciones, traslados y conteos: «Buscar…»', () => {
  it('recepciones por factura o remisión, proveedor, producto y número; «oc 1», las de esa orden', async () => {
    expect(await recepciones('FV-4521')).toEqual(['R-000001']);
    expect(await recepciones('4521')).toEqual(['R-000001']);
    expect(await recepciones('rem 77')).toEqual(['R-000002']);
    expect(await recepciones('guantes')).toEqual(['R-000001']);
    expect(await recepciones('andina guantes')).toEqual(['R-000001']);
    expect(await recepciones('andina aceite')).toEqual([]);
    expect(await recepciones('norte')).toEqual(['R-000002']);
    expect(await recepciones('r 2')).toEqual(['R-000002']);
    expect(await recepciones('recepción 1')).toEqual(['R-000001']);
    // «2»: la recepción 2, y la 1 porque su producto es el P002
    expect(await recepciones('2')).toEqual(['R-000002', 'R-000001']);
    expect(await recepciones('oc 1')).toEqual(['R-000001']);
    expect(await recepciones('oc 2')).toEqual([]);
  });

  it('traslados por bodega (nombre o código), producto, observaciones y número', async () => {
    expect(await traslados('norte')).toEqual(['T-000002', 'T-000001']);
    expect(await traslados('obra centro')).toEqual(['T-000001']);
    expect(await traslados('tornillo')).toEqual(['T-000001']);
    expect(await traslados('aceite')).toEqual(['T-000002']);
    expect(await traslados('t 1')).toEqual(['T-000001']);
    expect(await traslados('traslado 2')).toEqual(['T-000002']);
    expect(await traslados('1')).toEqual(['T-000001']);
    expect(await traslados('disco')).toEqual([]);
  });

  it('conteos por bodega, observaciones y número', async () => {
    expect(await conteos('diciembre')).toEqual(['CF-000001']);
    expect(await conteos('norte')).toEqual(['CF-000001']);
    expect(await conteos('principal')).toEqual(['CF-000002']);
    expect(await conteos('estante')).toEqual(['CF-000002']);
    expect(await conteos('cf 2')).toEqual(['CF-000002']);
    expect(await conteos('conteo 1')).toEqual(['CF-000001']);
  });

  it('los tres roles de la empresa buscan en las listas; un texto de más de 500 letras se rechaza', async () => {
    for (const ag of [admin, bod, ver]) {
      expect(await ordenes('guantes', {}, ag)).toEqual(oc(1));
      expect(await recepciones('FV-4521', ag)).toEqual(['R-000001']);
      expect(await traslados('obra', ag)).toEqual(['T-000001']);
      expect(await conteos('estante', ag)).toEqual(['CF-000002']);
    }
    expect(await ordenes('guantes '.repeat(70).slice(0, 500))).toEqual(oc(1));
    for (const ruta of ['ordenes-compra', 'recepciones', 'traslados', 'conteos', 'auditoria']) {
      expect((await admin.get('/api/' + ruta).query({ texto: 'x'.repeat(501) })).status, ruta).toBe(400);
    }
  });
});

describe('Auditoría: «Buscar…» y usuario exacto', () => {
  const filas = async (consulta: Record<string, string>) =>
    expectOk(await admin.get('/api/auditoria').query(consulta)).body.filas as { usuario: string; accion: string; objeto: string; detalle: string }[];

  it('cada palabra en el usuario, la acción, el objeto o el detalle, sin tildes', async () => {
    const recibida = await filas({ texto: 'mercancia recibida' });
    expect(recibida.map((f) => f.objeto).sort()).toEqual(['R-000001', 'R-000002']);
    expect(new Set(recibida.map((f) => f.accion))).toEqual(new Set(['Mercancía recibida']));
    const orden2 = await filas({ texto: 'OC-000002' });
    expect(orden2.length).toBeGreaterThan(0);
    for (const f of orden2) expect((f.objeto + ' ' + f.detalle).toUpperCase()).toContain('OC-000002');
    const factura = await filas({ texto: 'fv-4521' });
    expect(factura.map((f) => f.objeto)).toEqual(['R-000001']);
    expect(await filas({ texto: 'xyzqw' })).toEqual([]);
    expect((await filas({ texto: 'conteo norte', accion: 'Conteo físico abierto' })).map((f) => f.objeto)).toEqual(['CF-000001']);
  });

  it('el usuario elegido de la lista es exacto: «admin» no trae lo de «admin2»', async () => {
    await e.agente('admin2'); // un inicio de sesión de admin2
    const parte = await filas({ usuario: 'admin' });
    expect(new Set(parte.map((f) => f.usuario))).toEqual(new Set(['admin', 'admin2']));
    const exacto = await filas({ usuario: 'admin', exacto: 'true' });
    expect(exacto.length).toBeGreaterThan(0);
    expect(new Set(exacto.map((f) => f.usuario))).toEqual(new Set(['admin']));
    expect((await admin.get('/api/auditoria').query({ usuario: 'admin', exacto: 'si' })).status).toBe(400);
    expect((await bod.get('/api/auditoria').query({ texto: 'admin' })).status).toBe(403);
  });
});

describe('Aislamiento entre empresas', () => {
  it('otra empresa no encuentra nada de esta en sus listas ni en su auditoría', async () => {
    const plat = await e.agente('plataforma');
    expectOk(await plat.post('/api/plataforma/empresas').send({
      nombre: 'Ferretería La Otra', nit: '800765432', administradores: [
        { usuario: 'jefe.otra', nombre: 'Jefe otra', clave: 'TemporalO#2026' }, { usuario: 'jefa.otra', nombre: 'Jefa otra', clave: 'TemporalO#2026' }]
    }), 201);
    const otra = e.http();
    expectOk(await otra.post('/api/sesion').send({ usuario: 'jefe.otra', clave: 'TemporalO#2026' }));
    expectOk(await otra.put('/api/cuenta/clave').send({ claveActual: 'TemporalO#2026', claveNueva: 'DefinitivaO#2026' }));
    for (const t of ['guantes', 'andina', 'oc 1', '1', '2', 'FV-4521', 'norte', 'tornillo', 'diciembre', 'obra']) {
      expect(await ordenes(t, {}, otra), t).toEqual([]);
      expect(await recepciones(t, otra), t).toEqual([]);
      expect(await traslados(t, otra), t).toEqual([]);
      expect(await conteos(t, otra), t).toEqual([]);
    }
    for (const t of ['OC-000001', 'FV-4521', 'admin', 'mercancia']) {
      const r = expectOk(await otra.get('/api/auditoria').query({ texto: t })).body.filas as { objeto: string; usuario: string }[];
      expect(r.filter((f) => /OC-0000|R-0000|^admin/.test(f.objeto + ' ' + f.usuario)), t).toEqual([]);
    }
  });
});
