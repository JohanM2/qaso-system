// Importación de productos desde Excel o CSV.
import zlib from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type TestAgent from 'supertest/lib/agent.js';
import { abrirXlsx } from '../src/archivos/xlsx.js';
import { leerCsv } from '../src/archivos/csv.js';
import { crearXlsx, letraColumna, type CeldaEscrita } from '../src/archivos/xlsx_escritor.js';
import { crearZip } from '../src/archivos/zip.js';
import { COLUMNAS, leerNumero, normalizarTitulo } from '../src/modulos/importacion.js';
import { crearEntorno, expectOk, type Entorno } from './ayuda.js';

let e: Entorno;
let admin: TestAgent, bod: TestAgent;
let hoy = '';

const TITULOS = ['Código', 'Nombre', 'Unidad', 'Grupo', 'Stock mínimo', 'Código de barras', 'Cantidad inicial', 'Costo por unidad', 'Bodega'];
const libro = (filas: CeldaEscrita[][], titulos: CeldaEscrita[] = TITULOS) => crearXlsx([{ nombre: 'Productos', filas: [titulos, ...filas], titulos: true }]);

const binario = (res: NodeJS.ReadableStream, cb: (err: Error | null, body: Buffer) => void) => {
  const partes: Buffer[] = [];
  res.on('data', (c: Buffer) => partes.push(c));
  res.on('end', () => cb(null, Buffer.concat(partes)));
};
const subir = (ag: TestAgent, ruta: 'revision' | '', archivo: Buffer, nombre = 'productos.xlsx') =>
  ag.post('/api/productos/importacion' + (ruta ? '/' + ruta : '')).query({ nombre }).set('Content-Type', 'application/octet-stream').send(archivo);
const revisar = async (archivo: Buffer) => expectOk(await subir(admin, 'revision', archivo)).body;

beforeAll(async () => {
  e = await crearEntorno();
  admin = await e.agente('admin');
  bod = await e.agente('bodega1');
  hoy = e.deps.reloj.hoy();
  expectOk(await admin.post('/api/productos').send({ codigo: 'EXIS-1', nombre: 'Producto que ya existe', unidad: 'Cajas', grupo: 'Aseo', codigoBarras: '7702001234561' }), 201);
  expectOk(await admin.post('/api/bodegas').send({ codigo: 'NORTE', nombre: 'Bodega norte' }), 201);
  expectOk(await admin.post('/api/bodegas').send({ codigo: 'VIEJA', nombre: 'Bodega vieja' }), 201);
  expectOk(await admin.patch('/api/bodegas/VIEJA/estado').send({ activo: false }));
});
afterAll(async () => { await e?.cerrar(); });

describe('Plantilla', () => {
  it('es un .xlsx con la hoja Productos (solo títulos) y la hoja Instrucciones; nuestro lector la lee igual', async () => {
    const r = expectOk(await admin.get('/api/productos/importacion/plantilla').buffer(true).parse(binario as never));
    expect(r.headers['content-type']).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(r.headers['content-disposition']).toContain('Plantilla_productos_QASO.xlsx');
    const l = await abrirXlsx(r.body as Buffer);
    expect(l.hojas).toEqual(['Productos', 'Instrucciones']);
    const filas = [];
    for await (const f of l.filas('Productos')) filas.push(f);
    expect(filas).toEqual([{ numero: 1, valores: COLUMNAS.map((c) => c.titulo) }]);
    const instrucciones = [];
    for await (const f of l.filas('Instrucciones')) instrucciones.push(f.valores);
    expect(instrucciones.find((v) => v[0] === 'Bodega')?.[2]).toBe('PRINCIPAL');
    // Los títulos de la plantilla se reconocen todos
    for (const c of COLUMNAS) expect(c.nombres).toContain(normalizarTitulo(c.titulo));
    // La plantilla vacía no tiene productos
    const rev = await subir(admin, 'revision', r.body as Buffer);
    expect(rev.status).toBe(400);
    expect(rev.body.mensaje).toBe('El archivo solo tiene los títulos. Escriba un producto por fila, desde la segunda fila.');
  });
});

describe('Revisar e importar', () => {
  it('revisa sin guardar nada y luego importa todo en una transacción: productos, unidades y grupos nuevos y la cantidad inicial con su costo', async () => {
    const archivo = libro([
      ['imp-001', 'Jabón líquido 1 litro', 'cajas', 'Aseo nuevo', 10, '7702001234578', 24, 8500, null],
      [1002, 'Detergente en polvo', null, null, null, null, '3,5', '2.500,50', 'norte'],
      ['IMP-003', 'Escoba', 'Unidades', 'aseo', null, null, null, null, null],
      ['IMP-004', 'Trapero', 'Unidades', 'Aseo', null, null, 6, null, null]
    ]);
    const rev = await revisar(archivo);
    expect(rev.archivo).toEqual({ tipo: 'xlsx', hoja: 'Productos' });
    expect(rev.columnas).toEqual({ reconocidas: TITULOS, ignoradas: [] });
    expect(rev.filas.map((f: Record<string, unknown>) => [f.fila, f.codigo, f.unidad, f.grupo, f.stockMinimo, f.codigoBarras, f.cantidad, f.costo, f.bodega, f.errores, f.avisos])).toEqual([
      [2, 'IMP-001', 'Cajas', 'Aseo nuevo', 10, '7702001234578', 24, 8500, 'PRINCIPAL', [], []],
      [3, '1002', 'Unidades', 'General', 0, '', 3.5, 2500.5, 'NORTE', [], []],
      [4, 'IMP-003', 'Unidades', 'Aseo', 0, '', 0, null, 'PRINCIPAL', [], []],
      [5, 'IMP-004', 'Unidades', 'Aseo', 0, '', 6, null, 'PRINCIPAL', [], ['Sin costo: este producto no tendrá valor en pesos hasta su primera compra.']]
    ]);
    expect(rev.resumen).toEqual({
      productos: 4, conErrores: 0, conAvisos: 1, conCantidad: 3, sinCosto: 1, unidadesIniciales: 33.5,
      valorInicial: 24 * 8500 + 3.5 * 2500.5, unidadesNuevas: [], gruposNuevos: ['Aseo nuevo'], puedeImportar: true
    });
    // Revisar no guarda nada
    expect((await e.sql<{ n: number }>("SELECT COUNT(*) AS n FROM productos WHERE codigo LIKE 'IMP-%' OR codigo = '1002'"))[0].n).toBe(0);

    const r = expectOk(await subir(admin, '', archivo, 'mis productos.xlsx'), 201);
    expect(r.body.mensaje).toBe('Listo: se crearon 4 productos; 3 con cantidad inicial.');
    const creados = await e.sql<{ codigo: string; nombre: string; unidad: string; grupo: string; stock_minimo: string; codigo_barras: string | null }>(
      'SELECT p.codigo, p.nombre, u.nombre AS unidad, g.nombre AS grupo, p.stock_minimo, p.codigo_barras FROM productos p ' +
      "JOIN unidades u ON u.id_unidad = p.id_unidad JOIN grupos g ON g.id_grupo = p.id_grupo WHERE p.codigo LIKE 'IMP-%' OR p.codigo = '1002' ORDER BY p.codigo");
    expect(creados.map((p) => [p.codigo, p.unidad, p.grupo, Number(p.stock_minimo), p.codigo_barras])).toEqual([
      ['1002', 'Unidades', 'General', 0, null],
      ['IMP-001', 'Cajas', 'Aseo nuevo', 10, '7702001234578'],
      ['IMP-003', 'Unidades', 'Aseo', 0, null],
      ['IMP-004', 'Unidades', 'Aseo', 0, null]
    ]);
    // La cantidad inicial es una entrada de hoy con su costo, en su bodega
    const movs = await e.sql<{ codigo: string; bodega: string; fecha: string; tipo: string; cantidad: string; costo_unitario: string | null; observaciones: string }>(
      'SELECT p.codigo, b.codigo AS bodega, m.fecha, m.tipo, m.cantidad, m.costo_unitario, m.observaciones FROM movimientos m ' +
      "JOIN productos p ON p.id_producto = m.id_producto JOIN bodegas b ON b.id_bodega = m.id_bodega WHERE p.codigo LIKE 'IMP-%' OR p.codigo = '1002' ORDER BY p.codigo");
    expect(movs.map((m) => [m.codigo, m.bodega, String(m.fecha).slice(0, 10), m.tipo, Number(m.cantidad), m.costo_unitario === null ? null : Number(m.costo_unitario), m.observaciones])).toEqual([
      ['1002', 'NORTE', hoy, 'INGRESO', 3.5, 2500.5, 'Inventario inicial (importación)'],
      ['IMP-001', 'PRINCIPAL', hoy, 'INGRESO', 24, 8500, 'Inventario inicial (importación)'],
      ['IMP-004', 'PRINCIPAL', hoy, 'INGRESO', 6, null, 'Inventario inicial (importación)']
    ]);
    // El kardex empieza con ese valor
    const k = expectOk(await admin.get('/api/productos/IMP-001/kardex')).body;
    expect(k.final).toEqual({ cantidad: 24, costoPromedio: 8500, valor: 204000 });
    expect(k.filas[0].detalle).toBe('Inventario inicial (importación)');
    // Un solo evento de auditoría con el resumen
    const [ev] = await e.sql<{ objeto: string; detalle: string }>("SELECT objeto, detalle FROM auditoria WHERE accion = 'Productos importados'");
    expect(ev.objeto).toBe('mis productos.xlsx');
    expect(ev.detalle).toBe('4 productos · 3 con cantidad inicial (33,5 unidades, valor $212.751,75) · Grupos nuevos: Aseo nuevo · Códigos: IMP-001, 1002, IMP-003, IMP-004');

    // Subir el mismo archivo otra vez no duplica nada: ahora cada código ya existe
    const otraVez = await subir(admin, '', archivo);
    expect(otraVez.status).toBe(400);
    expect(otraVez.body.mensaje).toBe('No se importó nada: 4 filas tienen errores. Pulse «Revisar» para verlos, corríjalos en el archivo y vuelva a subirlo.');
    expect((await revisar(archivo)).filas[0].errores).toEqual(['Ya hay un producto con el código IMP-001. Quítelo del archivo o cámbiele el código.',
      'Ese código de barras ya lo tiene el producto IMP-001. Revise que sea el producto correcto.']);
    expect((await e.sql<{ n: number }>("SELECT COUNT(*) AS n FROM productos WHERE codigo LIKE 'IMP-%' OR codigo = '1002'"))[0].n).toBe(4);
  });

  it('cada error de una fila dice qué hacer; con una fila con errores no se importa ninguna', async () => {
    const rev = await revisar(libro([
      ['ERR-1', 'Bien', null, null, null, null, null, null, null],
      ['err-1', 'Repetido en el archivo', null, null, null, null, null, null, null],
      ['EXIS-1', 'Ya existe', null, null, null, null, null, null, null],
      ['7702001234561', 'Código igual a un código de barras', null, null, null, null, null, null, null],
      [null, 'Sin código', null, null, null, null, null, null, null],
      ['ERR-5', null, null, null, null, null, null, null, null],
      ['ERR-6', 'X', null, null, null, null, null, null, null],
      ['ERR-7', 'Números malos', null, null, 'diez', null, '-2', '1,2,3', null],
      ['ERR-8', 'Barras mal', null, null, null, '7702001234562', null, null, null],
      ['ERR-9', 'Barras de otro producto', null, null, null, '7702001234561', null, null, null],
      ['ERR-10', 'Barras = código de otra fila', null, null, null, 'ERR-1', null, null, null],
      ['ERR-11', 'Bodega que no existe', null, null, null, null, 5, 100, 'SUR'],
      ['ERR-12', 'Bodega inactiva', null, null, null, null, null, null, 'vieja'],
      ['E'.repeat(41), 'Código largo', null, null, null, null, null, null, null],
      ['ERR-14', 'Costo sin cantidad', null, null, null, null, null, 500, null]
    ]));
    const errs = Object.fromEntries(rev.filas.map((f: { fila: number; errores: string[]; avisos: string[] }) => [f.fila, [...f.errores, ...f.avisos.map((a) => 'AVISO: ' + a)]]));
    expect(errs).toEqual({
      2: [],
      3: ['El código ERR-1 ya está en la fila 2. Deje una sola fila por producto.'],
      4: ['Ya hay un producto con el código EXIS-1. Quítelo del archivo o cámbiele el código.'],
      5: ['El código 7702001234561 ya es el código de barras del producto EXIS-1. Use otro.'],
      6: ['Falta el código del producto.'],
      7: ['Falta el nombre del producto.'],
      8: ['Escriba el nombre del producto (al menos 2 letras).'],
      9: ['El stock mínimo no es un número. Escríbalo solo con números, por ejemplo 10 o 2,5.', 'La cantidad inicial no puede ser negativa.',
        'El costo no es un número. Escríbalo solo con números, por ejemplo 8500 o 8500,50.'],
      10: ['El último número del código de barras no cuadra con los demás. Revise que esté bien escrito o escanéelo.'],
      // Además, la fila 5 usa ese mismo número como código
      11: ['Ese código de barras ya lo tiene el producto EXIS-1. Revise que sea el producto correcto.',
        'Ese código de barras es el código del producto de la fila 5. Use otro.'],
      12: ['Ese código de barras es el código del producto de la fila 2. Use otro.'],
      13: ['La bodega SUR no existe. Escriba el código de una de sus bodegas, por ejemplo PRINCIPAL.'],
      14: ['La bodega VIEJA está inactiva. Use otra o pida a un administrador que la reactive.'],
      15: ['El código es muy largo: use máximo 40 caracteres.'],
      16: ['AVISO: El costo solo se usa con una cantidad inicial: este producto empieza sin existencias.']
    });
    expect(rev.resumen).toMatchObject({ productos: 15, conErrores: 13, puedeImportar: false });
    const antes = (await e.sql<{ n: number }>('SELECT COUNT(*) AS n FROM productos'))[0].n;
    const r = await subir(admin, '', libro([['ERR-1', 'Bien', null, null, null, null, 5, 10, null], ['ERR-1', 'Repetido', null, null, null, null, null, null, null]]));
    expect(r.status).toBe(400);
    expect(r.body.mensaje).toBe('No se importó nada: una fila tiene errores. Pulse «Revisar» para verlos, corríjalos en el archivo y vuelva a subirlo.');
    expect((await e.sql<{ n: number }>('SELECT COUNT(*) AS n FROM productos'))[0].n).toBe(antes);
  });

  it('reconoce títulos escritos de otra forma y en otro orden, e informa las columnas que no usa', async () => {
    const rev = await revisar(libro([['Rojo', 'TIT-1', 'Producto con títulos raros', 12, '1.500']],
      ['Color', 'CÓDIGO', 'Descripción', 'Existencias', 'Costo unitario (sin IVA)']));
    expect(rev.columnas).toEqual({ reconocidas: ['Código', 'Nombre', 'Cantidad inicial', 'Costo por unidad'], ignoradas: ['Color'] });
    expect(rev.filas[0]).toMatchObject({ codigo: 'TIT-1', nombre: 'Producto con títulos raros', cantidad: 12, costo: 1500, errores: [] });
    const sinNombre = await subir(admin, 'revision', libro([['A', 'B']], ['Código', 'Precio']));
    expect(sinNombre.status).toBe(400);
    expect(sinNombre.body.mensaje).toBe('No se encontró la columna «Nombre». La primera fila debe tener los títulos de la plantilla; descárguela y copie ahí sus productos.');
  });
});

describe('Archivos CSV', () => {
  it('lee el CSV de Excel en español (punto y coma, Windows-1252, decimales con coma) y el UTF-8 con comillas', async () => {
    const ansi = Buffer.from('Código;Nombre;Cantidad inicial;Costo por unidad\r\nCSV-1;Café molido;2,5;"12.500,50"\r\n;;;\r\n', 'latin1');
    const rev = await revisar(ansi);
    expect(rev.archivo).toEqual({ tipo: 'csv', hoja: null });
    expect(rev.filas).toHaveLength(1);
    expect(rev.filas[0]).toMatchObject({ fila: 2, codigo: 'CSV-1', nombre: 'Café molido', cantidad: 2.5, costo: 12500.5, errores: [] });

    const utf8 = Buffer.from('﻿sep=,\nCódigo,Nombre\nCSV-2,"Tornillo 1/4"", ""grande"""\nCSV-3,"Dos\nlíneas"\n', 'utf8');
    const r2 = await revisar(utf8);
    expect(r2.filas.map((f: { fila: number; codigo: string; nombre: string }) => [f.fila, f.codigo, f.nombre])).toEqual([[3, 'CSV-2', 'Tornillo 1/4", "grande"'], [4, 'CSV-3', 'Dos\nlíneas']]);
  });

  it('lector de CSV: separador, filas vacías, límite de filas y columnas', () => {
    expect(leerCsv(Buffer.from('a\tb\n1\t2'), 10).separador).toBe('\t');
    expect(leerCsv(Buffer.from('a,b\n\n1,2\n'), 10).filas).toEqual([{ numero: 1, valores: ['a', 'b'] }, { numero: 3, valores: ['1', '2'] }]);
    const muchas = leerCsv(Buffer.from('t\n' + '1\n'.repeat(5)), 3);
    expect([muchas.filas.length, muchas.excede]).toEqual([4, true]);
    expect(leerCsv(Buffer.from(Array.from({ length: 80 }, (_, i) => 'c' + i).join(',')), 10, 50).filas[0].valores).toHaveLength(50);
  });
});

describe('Archivos que no sirven o son hostiles', () => {
  it('sin archivo, vacío, de Excel antiguo, que no es de texto, sin columnas o con demasiadas filas', async () => {
    const casos: [Buffer | Record<string, string>, string][] = [
      [{ archivo: 'no' }, 'Elija el archivo de Excel con los productos.'],
      [Buffer.from('\n\n  \n'), 'El archivo está vacío. Use la plantilla: en la primera fila van los títulos y desde la segunda, un producto por fila.'],
      [Buffer.from('d0cf11e0a1b11ae1' + '00'.repeat(100), 'hex'), 'Ese archivo es de una versión antigua de Excel (.xls). Ábralo en Excel, guárdelo como «Libro de Excel (.xlsx)» y vuelva a intentarlo.'],
      [Buffer.from('ab\u0000cd'), 'No se pudo leer el archivo. Ábralo en Excel, guárdelo como «Libro de Excel (.xlsx)» y vuelva a intentarlo.'],
      [Buffer.concat([Buffer.from('504b0304', 'hex'), Buffer.alloc(200, 7)]), 'No se pudo leer el archivo. Ábralo en Excel, guárdelo como «Libro de Excel (.xlsx)» y vuelva a intentarlo.'],
      [libro(Array.from({ length: 2001 }, (_, i) => ['M-' + i, 'Producto ' + i])), 'El archivo tiene más de 2.000 productos. Divídalo en archivos de máximo 2.000 y súbalos uno por uno.']
    ];
    for (const [archivo, mensaje] of casos) {
      const r = Buffer.isBuffer(archivo) ? await subir(admin, 'revision', archivo) : await admin.post('/api/productos/importacion/revision').send(archivo);
      expect(r.status, mensaje).toBe(400);
      expect(r.body.mensaje).toBe(mensaje);
    }
  });

  it('con 2.000 productos sí se importa, en pocos segundos', async () => {
    const archivo = libro(Array.from({ length: 2000 }, (_, i) => ['MAS-' + i, 'Producto masivo ' + i, 'Unidades', 'Masivos', 1, null, i % 3, i % 3 ? 100 + i : null, null]));
    expect(archivo.length).toBeLessThan(1024 * 1024);
    const t = performance.now();
    expectOk(await subir(admin, '', archivo), 201);
    expect(performance.now() - t).toBeLessThan(10_000);
    expect((await e.sql<{ n: number }>("SELECT COUNT(*) AS n FROM productos WHERE codigo LIKE 'MAS-%'"))[0].n).toBe(2000);
    expect((await e.sql<{ n: number }>("SELECT COUNT(*) AS n FROM movimientos m JOIN productos p ON p.id_producto = m.id_producto WHERE p.codigo LIKE 'MAS-%'"))[0].n).toBe(1333);
  }, 30_000);

  it('una «bomba zip» (un archivo pequeño que se infla a muchos megas) se rechaza sin agotar la memoria', async () => {
    const hoja = '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Código</t></is></c></row>' + ' '.repeat(30 * 1024 * 1024) + '</sheetData></worksheet>';
    const bomba = crearZip([
      { nombre: '[Content_Types].xml', datos: '<Types/>' },
      { nombre: 'xl/workbook.xml', datos: '<workbook><sheets><sheet name="Productos" sheetId="1" r:id="rId1"/></sheets></workbook>' },
      { nombre: 'xl/_rels/workbook.xml.rels', datos: '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>' },
      { nombre: 'xl/worksheets/sheet1.xml', datos: hoja }
    ]);
    expect(bomba.length).toBeLessThan(100 * 1024);
    const r = await subir(admin, 'revision', bomba);
    expect(r.status).toBe(400);
    expect(r.body.mensaje).toBe('El archivo es muy grande. Pártalo en varios, de 2.000 productos o menos.');
  });

  it('una fila enorme o con miles de columnas no traba el servidor', async () => {
    const enorme = libro([['GRANDE', 'x'.repeat(70_000)]]);
    const r = await subir(admin, 'revision', enorme);
    expect(r.status).toBe(400);
    expect(r.body.mensaje).toBe('El archivo es muy grande. Pártalo en varios, de 2.000 productos o menos.');
    // Una celda en una de las últimas columnas de Excel (XFC) no hace crecer la fila: después de la columna 50 no se lee
    expect(letraColumna(16382)).toBe('XFC');
    const rev = await revisar(crearXlsx([{ nombre: 'Productos', filas: [['Código', 'Nombre', ...Array(16380).fill(null), 'lejos'], ['LEJOS', 'Producto con una celda lejos']] }]));
    expect(rev.columnas.ignoradas).toEqual([]);
    expect(rev.filas[0]).toMatchObject({ codigo: 'LEJOS', errores: [] });
  });

  it('un archivo de más de 1 MB se rechaza antes de leerlo', async () => {
    const r = await subir(admin, 'revision', Buffer.alloc(1024 * 1024 + 1, 65));
    expect(r.status).toBe(413);
  });

  it('solo un ADMIN revisa, importa o descarga la plantilla', async () => {
    expect((await subir(bod, 'revision', libro([['B-1', 'De bodega']]))).status).toBe(403);
    expect((await subir(bod, '', libro([['B-1', 'De bodega']]))).status).toBe(403);
    expect((await bod.get('/api/productos/importacion/plantilla')).status).toBe(403);
  });
});

describe('Lector de .xlsx ante archivos dañados (cada defensa, una por una)', () => {
  const base = () => crearXlsx([{ nombre: 'Productos', filas: [['Código', 'Nombre'], ['A1', 'Producto']] }]);
  /** Posiciones del zip: fin del directorio central, inicio del directorio y cada encabezado central. */
  function partes(b: Buffer) {
    const fin = b.length - 22;
    const inicio = b.readUInt32LE(fin + 16);
    const centrales: number[] = [];
    for (let p = inicio; p < fin; p += 46 + b.readUInt16LE(p + 28)) centrales.push(p);
    return { fin, inicio, centrales };
  }
  const leer = async (b: Buffer) => { const l = await abrirXlsx(b, { limiteDescomprimido: 1024 * 1024 }); for await (const _ of l.filas('Productos')) { /* recorrer */ } };

  it('rechaza con un mensaje claro cada forma de archivo dañado', async () => {
    await expect(leer(Buffer.from('PK'))).rejects.toThrow('no es un zip válido');
    let b = base(); b.writeUInt16LE(0xffff, partes(b).fin + 10);
    await expect(leer(b)).rejects.toThrow('Zip64');
    b = base(); b.writeUInt32LE(0, partes(b).inicio);
    await expect(leer(b)).rejects.toThrow('directorio central del zip está dañado');
    b = base(); b.writeUInt32LE(0, 0);
    await expect(leer(b)).rejects.toThrow('encabezado de [Content_Types].xml');
    b = base(); for (const c of partes(b).centrales) b.writeUInt32LE(0x7fffffff, c + 20);
    await expect(leer(b)).rejects.toThrow('está cortada');
    b = base(); for (const c of partes(b).centrales) b.writeUInt16LE(12, c + 10);
    await expect(leer(b)).rejects.toThrow('método de compresión no soportado (12)');
    // Datos comprimidos dañados: zlib falla y el lector lo convierte en «parte dañada»
    b = base(); const { centrales } = partes(b);
    const local = b.readUInt32LE(centrales[2] + 42);
    b.fill(0xff, local + 30 + b.readUInt16LE(local + 26), local + 30 + b.readUInt16LE(local + 26) + 8);
    await expect(leer(b)).rejects.toThrow('está dañada');
    await expect(leer(crearZip([{ nombre: 'otra.txt', datos: 'x' }]))).rejects.toThrow('xl/workbook.xml');
  });

  it('una parte sin comprimir, una hoja que no existe y una celda sin cerrar', async () => {
    const sinComprimir = crearZip([
      { nombre: 'xl/workbook.xml', datos: '<workbook><sheets><sheet name="Productos" sheetId="1" r:id="rId1"/></sheets></workbook>', comprimir: false },
      { nombre: 'xl/_rels/workbook.xml.rels', datos: '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>' },
      { nombre: 'xl/worksheets/sheet1.xml', datos: '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Código</t></is></c><c r="B1" t="inlineStr"><is><t>Nombre</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>X1</t></is></c><c r="B2"><v>3</v></row></sheetData></worksheet>' }
    ]);
    const l = await abrirXlsx(sinComprimir);
    await expect((async () => { for await (const _ of l.filas('Otra')) { /* nada */ } })()).rejects.toThrow('no tiene la hoja «Otra»');
    await expect((async () => { for await (const _ of l.filas('Productos')) { /* nada */ } })()).rejects.toThrow('Una fila del archivo está dañada');
    const r = await subir(admin, 'revision', sinComprimir);
    expect(r.status).toBe(400);
    expect(r.body.mensaje).toBe('No se pudo leer el archivo. Ábralo en Excel, guárdelo como «Libro de Excel (.xlsx)» y vuelva a intentarlo.');
  });

  it('CSV en «Texto Unicode» de Excel (UTF-16 con BOM, separado por tabuladores)', async () => {
    const texto = 'Código\tNombre\r\nU16-1\tAgua de ñame\r\n';
    const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(texto, 'utf16le')]);
    const rev = await revisar(utf16);
    expect(rev.filas[0]).toMatchObject({ codigo: 'U16-1', nombre: 'Agua de ñame', errores: [] });
    const be = Buffer.from(texto, 'utf16le').swap16();
    expect(leerCsv(Buffer.concat([Buffer.from([0xfe, 0xff]), be]), 10).filas[1].valores).toEqual(['U16-1', 'Agua de ñame']);
  });
});

describe('Números escritos por personas', () => {
  it('acepta las formas comunes en Colombia y rechaza lo que no es un número', () => {
    const casos: [unknown, number | null][] = [
      [null, null], ['', null], ['  ', null], [12, 12], [2.5, 2.5], ['2500', 2500], ['2500,5', 2500.5], ['2.500,5', 2500.5],
      ['2,500.5', 2500.5], ['$ 2.500', 2500], ['12.500.000', 12500000], ['1.25', 1.25], ['-3', -3]
    ];
    for (const [v, n] of casos) expect(leerNumero(v as string), String(v)).toBe(n);
    for (const v of ['diez', '1,2,3', '1e5', 'NaN', '2..5', true]) expect(leerNumero(v as string), String(v)).toBeNaN();
  });

  it('los títulos se comparan sin tildes, mayúsculas, espacios ni lo que va entre paréntesis', () => {
    expect(normalizarTitulo('  CÓDIGO de Barras ')).toBe('codigodebarras');
    expect(normalizarTitulo('Costo por unidad (sin IVA)')).toBe('costoporunidad');
  });

  it('el zip de la plantilla es válido para zlib (cada parte se descomprime igual)', async () => {
    const z = crearZip([{ nombre: 'a.txt', datos: 'hola' }]);
    // Encabezado local: los datos comprimidos empiezan en 30 + largo del nombre
    expect(zlib.inflateRawSync(z.subarray(35, 35 + z.readUInt32LE(18))).toString()).toBe('hola');
  });
});
