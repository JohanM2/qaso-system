// Elegir un producto escribiendo parte de su nombre o de su código.
// Reglas de texto (normalizar, distancia de edición, «¿Quiso decir…?») con resultados calculados a mano, y la
// ruta GET /api/productos/sugerencias?texto=: orden, tildes, palabras en desorden, grupo, código de barras,
// inactivos, stock por bodega, roles, comodines y aislamiento entre empresas.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type TestAgent from 'supertest/lib/agent.js';
import {
  corregirTexto, distanciaEdicion, normalizar, palabraMasParecida, palabrasDe, separarPalabras, vocabulario
} from '../src/busqueda/texto.js';
import { cargarDemo, crearEntorno, expectOk, type Entorno } from './ayuda.js';

describe('Reglas de texto', () => {
  it('normaliza: minúsculas, sin tildes ni diéresis (la ñ queda como n, igual que MySQL) y un solo espacio', () => {
    expect(normalizar('  Jabón   LÍQUIDO\tPingüino Uña ')).toBe('jabon liquido pinguino una');
    expect(normalizar('')).toBe('');
  });

  it('separa las palabras sin repetir, máximo 8, y guarda cómo se escribieron', () => {
    expect(palabrasDe('Guantes  guantes NITRILO')).toEqual(['guantes', 'nitrilo']);
    expect(palabrasDe('a b c d e f g h i j')).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
    expect(palabrasDe('   ')).toEqual([]);
    expect(palabrasDe('x'.repeat(60))).toEqual(['x'.repeat(40)]);
    expect(separarPalabras('Martilo UÑA uña')).toEqual({ normales: ['martilo', 'una'], escritas: ['martilo', 'uña'] });
  });

  // Valores calculados a mano. OSA = alineamiento óptimo de cadenas: cada letra se edita una sola vez.
  it.each([
    ['tornillo', 'tornillo', 0],
    ['tornilo', 'tornillo', 1],   // falta una l
    ['tronillo', 'tornillo', 1],  // dos letras vecinas intercambiadas
    ['tornilla', 'tornillo', 1],  // una letra cambiada
    ['ca', 'ac', 1],              // intercambio
    ['kitten', 'sitting', 3],     // k→s, e→i, +g (ejemplo clásico)
    ['ca', 'abc', 3],             // OSA da 3 (la distancia de Damerau «completa» daría 2)
    ['', 'abc', 3],
    ['abc', '', 3]
  ])('distancia(%s, %s) = %i', (a, b, d) => {
    expect(distanciaEdicion(a, b)).toBe(d);
    expect(distanciaEdicion(b, a)).toBe(d);
  });

  it('con un tope, deja de contar en cuanto lo pasa', () => {
    expect(distanciaEdicion('kitten', 'sitting', 1)).toBe(2);
    expect(distanciaEdicion('a', 'abcd', 1)).toBe(2);
    expect(distanciaEdicion('abcdef', 'uvwxyz', 1)).toBe(2);
  });

  const voc = vocabulario(['Tornillo 1/4"', 'Tornillo de madera', 'Guantes de nitrilo', 'Martillo de uña', 'Jabón líquido', 'Tornasol']);

  it('el vocabulario cuenta en cuántos nombres está cada palabra (de 3 letras o más) y guarda su forma con tildes', () => {
    expect(voc.get('tornillo')).toEqual({ forma: 'tornillo', veces: 2 });
    expect(voc.get('jabon')).toEqual({ forma: 'jabón', veces: 1 });
    expect(voc.get('una')).toEqual({ forma: 'uña', veces: 1 });
    expect(voc.has('de')).toBe(false);
    expect(voc.has('1/4')).toBe(false);
  });

  it('la palabra más parecida: a una operación de la palabra completa o de su comienzo', () => {
    expect(palabraMasParecida('tornilo', voc)).toBe('tornillo');
    expect(palabraMasParecida('martilo', voc)).toBe('martillo');
    expect(palabraMasParecida('jabin', voc)).toBe('jabón');
    // «gaunte»: de «guantes» completa hay 2, pero de su comienzo «guante» solo 1 (el intercambio)
    expect(palabraMasParecida('gaunte', voc)).toBe('guantes');
    // «tornio» está a 1 de «tornil» (el comienzo de tornillo) y de «tornas» (tornasol): gana la de más nombres
    expect(palabraMasParecida('tornio', voc)).toBe('tornillo');
    expect(palabraMasParecida('tornillo', voc)).toBe('tornillo');
    // Con menos de 4 letras no se corrige; tampoco si nada está cerca
    expect(palabraMasParecida('tor', voc)).toBeNull();
    expect(palabraMasParecida('xyzw', voc)).toBeNull();
  });

  it('corrige solo las palabras que no aparecen y conserva cómo se escribieron las demás', () => {
    expect(corregirTexto(['martilo', 'una'], voc, [], ['martilo', 'uña'])).toBe('martillo uña');
    expect(corregirTexto(['nitrlo'], voc)).toBe('nitrilo');
    // Una palabra que está dentro de un código no se corrige
    expect(corregirTexto(['tornilo', 'p001'], voc, ['P0011'])).toBe('tornillo p001');
    // Sin nada que cambiar, o si una palabra no tiene parecida, no hay «¿Quiso decir…?»
    expect(corregirTexto(['tornillo'], voc)).toBeNull();
    expect(corregirTexto(['tornilo', 'xyzw'], voc)).toBeNull();
    expect(corregirTexto([], voc)).toBeNull();
  });
});

let e: Entorno;
let admin: TestAgent, bod: TestAgent, ver: TestAgent;

interface Opcion { codigo: string; nombre: string; activo: boolean; cantidad?: number; codigoBarras: string; unidad: string; grupo: string }
const buscar = async (consulta: Record<string, string>, ag: TestAgent = ver) => expectOk(await ag.get('/api/productos/sugerencias').query(consulta)).body as
  { productos: Opcion[]; hayMas: boolean; quisoDecir: string | null; bodega?: { codigo: string; nombre: string } };
const codigos = async (texto: string, extra: Record<string, string> = {}) => (await buscar({ texto, ...extra })).productos.map((p) => p.codigo);

beforeAll(async () => {
  e = await crearEntorno();
  [admin, bod, ver] = await Promise.all([e.agente('admin'), e.agente('bodega1'), e.agente('ver1')]);
  await cargarDemo(admin); // P001 Tornillo 1/4", P002 Guantes de nitrilo, P003 Aceite hidráulico, P004 Disco de corte
  const mas = [
    { codigo: 'TOR-10', nombre: 'Tornillo de madera', unidad: 'Cajas', grupo: 'Repuestos' },
    { codigo: 'P010', nombre: 'Pintura tornasol', unidad: 'Galones', grupo: 'Acabados' },
    { codigo: 'M-01', nombre: 'Motor eléctrico', unidad: 'Unidades', grupo: 'Equipos' },
    { codigo: 'H100', nombre: 'Martillo de uña', unidad: 'Unidades', grupo: 'Herramientas', codigoBarras: '7701234567897' },
    { codigo: 'JAB-01', nombre: 'Jabón líquido', unidad: 'Litros', grupo: 'Químicos' },
    { codigo: 'P0011', nombre: 'Arandela', unidad: 'Unidades', grupo: 'Repuestos' },
    { codigo: 'D-01', nombre: 'Destornillador de estrella', unidad: 'Unidades', grupo: 'Repuestos' }
  ];
  for (const p of mas) expectOk(await admin.post('/api/productos').send(p), 201);
  expectOk(await admin.post('/api/bodegas').send({ codigo: 'NORTE', nombre: 'Bodega norte' }), 201);
  expectOk(await admin.post('/api/movimientos').send({ codigo: 'P001', fecha: e.deps.reloj.hoy(), tipo: 'INGRESO', cantidad: 3, bodega: 'NORTE' }), 201);
});
afterAll(async () => { await e?.cerrar(); });

describe('GET /api/productos/sugerencias?texto=', () => {
  it('orden: código exacto, código que empieza, nombre que empieza, palabra del nombre que empieza y el resto', async () => {
    // TOR-10: su código empieza por «tor»; P001: su nombre empieza por «tor»; P010: «Pintura tornasol» (una palabra
    // empieza por «tor»); D-01 «Destornillador» y M-01 «Motor» lo tienen en medio (por nombre)
    expect(await codigos('tor')).toEqual(['TOR-10', 'P001', 'P010', 'D-01', 'M-01']);
    expect(await codigos('tornill')).toEqual(['P001', 'TOR-10', 'D-01']);
    expect(await codigos('estrella tornill')).toEqual(['D-01']);
    expect(await codigos('P001')).toEqual(['P001', 'P0011']);
    expect(await codigos('p001')).toEqual(['P001', 'P0011']);
  });

  it('sin importar mayúsculas ni tildes, y con las palabras en cualquier orden', async () => {
    for (const t of ['jabon liquido', 'JABÓN LÍQUIDO', 'liquido jabon', 'Líq Jab']) expect(await codigos(t), t).toEqual(['JAB-01']);
    for (const t of ['nitrilo guantes', 'GUANTES NITRILO', 'guan nitr']) expect(await codigos(t), t).toEqual(['P002']);
    expect(await codigos('hidraulico')).toEqual(['P003']);
    expect(await codigos('uña')).toEqual(['H100']);
    // Todas las palabras deben estar: «guantes» y «madera» no están en el mismo producto
    expect(await codigos('guantes madera')).toEqual([]);
  });

  it('busca también en el grupo y en el código de barras (exacto o su comienzo)', async () => {
    expect(await codigos('herramientas')).toEqual(['H100']);
    expect(await codigos('consumibles')).toEqual(['P003', 'P004']);
    expect(await codigos('7701234567897')).toEqual(['H100']);
    expect(await codigos('77012')).toEqual(['H100']);
    expect(await codigos('34567')).toEqual([]); // el código de barras se busca por su comienzo, no por el medio
  });

  it('devuelve los datos para elegir, sin el stock si no se pide una bodega', async () => {
    const r = await buscar({ texto: 'martillo' });
    expect(r).toEqual({
      ok: true, hayMas: false, quisoDecir: null,
      productos: [{ codigo: 'H100', codigoBarras: '7701234567897', nombre: 'Martillo de uña', unidad: 'Unidades', grupo: 'Herramientas', activo: true }]
    });
  });

  it('con una bodega trae el stock en esa bodega; con TODAS, el de la empresa', async () => {
    const principal = await buscar({ texto: 'tornillo', bodega: 'PRINCIPAL' });
    expect(principal.bodega).toEqual({ codigo: 'PRINCIPAL', nombre: expect.any(String) });
    expect(principal.productos.map((p) => [p.codigo, p.cantidad])).toEqual([['P001', 5], ['TOR-10', 0]]);
    expect((await buscar({ texto: 'tornillo 1/4', bodega: 'norte' })).productos.map((p) => p.cantidad)).toEqual([3]);
    const todas = await buscar({ texto: 'tornillo 1/4', bodega: 'TODAS' });
    expect(todas.bodega).toEqual({ codigo: 'TODAS', nombre: 'Todas las bodegas' });
    expect(todas.productos[0].cantidad).toBe(8);
    const r = await ver.get('/api/productos/sugerencias').query({ texto: 'tornillo', bodega: 'NO-EXISTE' });
    expect(r.status).toBe(404);
    expect(r.body.mensaje).toBe('Esa bodega no existe. Elija una de la lista.');
  });

  it('«¿Quiso decir…?»: si nada coincide, busca con la palabra que difiere en una letra', async () => {
    const r = await buscar({ texto: 'tornilo' });
    expect(r.quisoDecir).toBe('tornillo');
    expect(r.productos.map((p) => p.codigo)).toEqual(['P001', 'TOR-10']);
    expect((await buscar({ texto: 'gaunte nitrilo' })).quisoDecir).toBe('guantes nitrilo');
    expect((await buscar({ texto: 'Martilo uña' })).quisoDecir).toBe('martillo uña');
    expect((await buscar({ texto: 'jabin' })).quisoDecir).toBe('jabón');
    // Con stock también
    expect((await buscar({ texto: 'tornilo', bodega: 'PRINCIPAL' })).productos[0].cantidad).toBe(5);
    // Sin parecida, o con palabras de menos de 4 letras: lista vacía y sin sugerencia
    for (const t of ['xyzw', 'mrt', 'guantes latex']) expect(await buscar({ texto: t }), t).toEqual({ ok: true, productos: [], hayMas: false, quisoDecir: null });
  });

  it('los inactivos no salen salvo con inactivos=true, marcados; tampoco cuentan para «¿Quiso decir…?»', async () => {
    expectOk(await admin.patch('/api/productos/P004/estado').send({ activo: false }));
    try {
      expect(await codigos('disco')).toEqual([]);
      expect((await buscar({ texto: 'dsico' })).quisoDecir).toBeNull();
      const r = await buscar({ texto: 'disco', inactivos: 'true' });
      expect(r.productos.map((p) => [p.codigo, p.activo])).toEqual([['P004', false]]);
      expect((await buscar({ texto: 'dsico', inactivos: 'true' })).quisoDecir).toBe('disco');
      expect((await ver.get('/api/productos/sugerencias').query({ texto: 'disco', inactivos: 'si' })).status).toBe(400);
    } finally {
      expectOk(await admin.patch('/api/productos/P004/estado').send({ activo: true }));
    }
  });

  it('como máximo 12, y avisa si hay más', async () => {
    for (let i = 1; i <= 13; i++) expectOk(await admin.post('/api/productos').send({ codigo: 'SER-' + String(i).padStart(2, '0'), nombre: 'Serie ' + i }), 201);
    const r = await buscar({ texto: 'serie' });
    expect(r.productos).toHaveLength(12);
    expect(r.hayMas).toBe(true);
    expect((await buscar({ texto: 'serie 13' })).hayMas).toBe(false);
  });

  it('los comodines de LIKE se buscan como texto; el texto vacío no trae nada', async () => {
    for (const t of ['%', '_', '\\', '%%%', '___1', "'", '']) expect(await buscar({ texto: t }), t).toEqual({ ok: true, productos: [], hayMas: false, quisoDecir: null });
    expect(await codigos('1/4"')).toEqual(['P001']);
  });

  it('un texto muy largo se recorta; uno de más de 500 caracteres se rechaza', async () => {
    expect(await codigos('tornillo '.repeat(50).slice(0, 500))).toEqual(['P001', 'TOR-10']);
    expect((await ver.get('/api/productos/sugerencias').query({ texto: 'x'.repeat(501) })).status).toBe(400);
  });

  it('es para los tres roles de la empresa; no para la plataforma ni sin sesión', async () => {
    for (const ag of [admin, bod, ver]) expect((await ag.get('/api/productos/sugerencias').query({ texto: 'tornillo' })).status).toBe(200);
    expect((await e.http().get('/api/productos/sugerencias').query({ texto: 'tornillo' })).status).toBe(401);
    const plat = await e.agente('plataforma');
    expect((await plat.get('/api/productos/sugerencias').query({ texto: 'tornillo' })).status).toBe(403);
  });

  it('sin «texto», «codigo» sigue funcionando como antes (código que empieza, máximo 10)', async () => {
    const r = expectOk(await bod.get('/api/productos/sugerencias').query({ codigo: 'p00' })).body;
    expect(r.productos.map((p: { codigo: string }) => p.codigo)).toEqual(['P001', 'P0011', 'P002', 'P003', 'P004']);
    expect(Object.keys(r.productos[0]).sort()).toEqual(['codigo', 'grupo', 'nombre', 'unidad']);
  });

  it('otra empresa no encuentra nada de esta, ni siquiera como «¿Quiso decir…?»', async () => {
    const plat = await e.agente('plataforma');
    expectOk(await plat.post('/api/plataforma/empresas').send({
      nombre: 'Otra empresa', administradores: [
        { usuario: 'jefe.otra', nombre: 'Jefe otra', clave: 'TemporalO#2026' }, { usuario: 'jefa.otra', nombre: 'Jefa otra', clave: 'TemporalO#2026' }]
    }), 201);
    const otra = e.http();
    expectOk(await otra.post('/api/sesion').send({ usuario: 'jefe.otra', clave: 'TemporalO#2026' }));
    expectOk(await otra.put('/api/cuenta/clave').send({ claveActual: 'TemporalO#2026', claveNueva: 'DefinitivaO#2026' }));
    expectOk(await otra.post('/api/productos').send({ codigo: 'O1', nombre: 'Clavo de acero', unidad: 'Unidades', grupo: 'General' }), 201);
    for (const texto of ['tornillo', 'tornilo', 'P001', '7701234567897', 'herramientas', 'jabon']) {
      const r = await buscar({ texto, bodega: 'TODAS' }, otra);
      expect(r, texto).toMatchObject({ productos: [], quisoDecir: null });
    }
    expect((await buscar({ texto: 'calvo' }, otra)).quisoDecir).toBe('clavo');
    expect(await codigos('clavo')).toEqual([]);
  });
});
