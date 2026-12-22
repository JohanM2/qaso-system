// Lector de .xlsx, limpieza de Online Retail II y evaluación con origen móvil.
// No usan el archivo grande: el .xlsx y las series se arman aquí mismo, con valores conocidos.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { celda, escribirDatos, leerDatos, separarCsv, type Preparacion } from '../evaluacion/datos.js';
import {
  compararConPromedioMovil, evaluarProductos, evaluarSerie, pares, productosElegibles, resumir, simularMetodo, SEMANAS_PRUEBA
} from '../evaluacion/evaluacion.js';
import { calcularResumen, escribirResultados, inventarioEnServicio, textoInforme } from '../evaluacion/evaluar.js';
import { marcas } from '../evaluacion/graficas.js';
import { demandaSemanal, esCodigoProducto, inicioSemana, limpiar, semanasEntre, type DemandaSemanal, type Linea } from '../evaluacion/limpieza.js';
import { abrirXlsx, columnaDe, decodificar, elementos, serialAFecha } from '../src/archivos/xlsx.js';

// ---------- Un .xlsx mínimo hecho a mano ----------

function zip(entradas: { nombre: string; texto: string; sinComprimir?: boolean }[]): Buffer {
  const partes: Buffer[] = [], central: Buffer[] = [];
  let desplazamiento = 0;
  for (const e of entradas) {
    const datos = Buffer.from(e.texto, 'utf8');
    const comp = e.sinComprimir ? datos : zlib.deflateRawSync(datos);
    const nombre = Buffer.from(e.nombre);
    const metodo = e.sinComprimir ? 0 : 8;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(metodo, 8);
    local.writeUInt32LE(zlib.crc32(datos), 14); local.writeUInt32LE(comp.length, 18); local.writeUInt32LE(datos.length, 22);
    local.writeUInt16LE(nombre.length, 26);
    partes.push(local, nombre, comp);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(metodo, 10);
    c.writeUInt32LE(zlib.crc32(datos), 16); c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(datos.length, 24);
    c.writeUInt16LE(nombre.length, 28); c.writeUInt32LE(desplazamiento, 42);
    central.push(c, nombre);
    desplazamiento += 30 + nombre.length + comp.length;
  }
  const dir = Buffer.concat(central);
  const fin = Buffer.alloc(22);
  fin.writeUInt32LE(0x06054b50, 0); fin.writeUInt16LE(entradas.length, 8); fin.writeUInt16LE(entradas.length, 10);
  fin.writeUInt32LE(dir.length, 12); fin.writeUInt32LE(desplazamiento, 16);
  return Buffer.concat([...partes, dir, fin]);
}

const HOJA = `<?xml version="1.0"?><worksheet><sheetData>
<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="inlineStr"><is><t>Fecha</t></is></c></row>
<row r="2"><c r="A2"><v>12.5</v></c><c r="B2" t="s"><v>2</v></c><c r="C2" s="1"><v>40148.322916666664</v></c><c r="E2" t="b"><v>1</v></c></row>
<row r="3"><c r="B3" t="str"><v>a &amp; b</v></c><c r="C3" s="1"/></row>
<row r="4" spans="1:2"><c><v>7</v></c><c><v>8</v></c></row>
</sheetData><rowBreaks count="0"/></worksheet>`;
const COMPARTIDAS = '<sst><si><t>C&#243;digo</t></si><si><t xml:space="preserve">Nombre </t></si>' +
  '<si><r><t>Día </t></r><r><rPr/><t>&amp; noche</t></r><rPh><t>X</t></rPh></si></sst>';
const libroXlsx = (pr = '<workbookPr/>') => zip([
  { nombre: 'xl/workbook.xml', texto: `<workbook>${pr}<sheets><sheet name="Hoja &amp; 1" sheetId="1" r:id="rId1"/></sheets></workbook>` },
  { nombre: 'xl/_rels/workbook.xml.rels', texto: '<Relationships><Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/></Relationships>' },
  { nombre: 'xl/sharedStrings.xml', texto: COMPARTIDAS, sinComprimir: true },
  { nombre: 'xl/worksheets/sheet1.xml', texto: HOJA }
]);

describe('Lector de .xlsx', () => {
  it('lee hojas, cadenas compartidas, números, fechas, lógicos y celdas vacías', async () => {
    const libro = await abrirXlsx(libroXlsx());
    expect(libro.hojas).toEqual(['Hoja & 1']);
    expect(libro.fecha1904).toBe(false);
    const filas = [];
    for await (const f of libro.filas('Hoja & 1')) filas.push(f);
    expect(filas.map((f) => f.numero)).toEqual([1, 2, 3, 4]);
    expect(filas[0].valores).toEqual(['Código', 'Nombre ', 'Fecha']);
    expect(filas[1].valores).toEqual([12.5, 'Día & noche', 40148.322916666664, null, true]);
    expect(filas[2].valores).toEqual([null, 'a & b', null]);
    expect(filas[3].valores).toEqual([7, 8]);
    expect(serialAFecha(filas[1].valores[2] as number)).toBe('2009-12-01 07:45:00');
    await expect(async () => { for await (const _ of libro.filas('Otra')) { /* nada */ } }).rejects.toThrow('no tiene la hoja');
  });

  it('libros con fechas desde 1904, archivos que no son zip y partes que faltan', async () => {
    expect((await abrirXlsx(libroXlsx('<workbookPr date1904="1"/>'))).fecha1904).toBe(true);
    expect(serialAFecha(0, true)).toBe('1904-01-01 00:00:00');
    await expect(abrirXlsx(Buffer.from('esto no es un zip'.repeat(3)))).rejects.toThrow('no es un zip');
    await expect(abrirXlsx(zip([{ nombre: 'otra.txt', texto: 'x' }]))).rejects.toThrow('xl/workbook.xml');
  });

  it('arma los elementos aunque lleguen partidos entre trozos y no confunde <rowBreaks> con <row>', async () => {
    async function* trozos() { for (const t of ['<ro', 'w r="1"><c>1</c></r', 'ow><row r="2"/>', '<rowBreaks/>', '<r']) yield t; }
    const r: string[] = [];
    for await (const e of elementos(trozos(), 'row')) r.push(e);
    expect(r).toEqual(['<row r="1"><c>1</c></row>', '<row r="2"/>']);
  });

  it('entidades, caracteres escapados por Excel y columnas', () => {
    expect(decodificar('a &lt;b&gt; &quot;c&quot; &apos;d&apos; &#xE9; &#233;_x000D_')).toBe('a <b> "c" \'d\' é é\r');
    expect(decodificar('sin entidades')).toBe('sin entidades');
    expect(columnaDe('A1')).toBe(0);
    expect(columnaDe('Z9')).toBe(25);
    expect(columnaDe('AA10')).toBe(26);
  });
});

// ---------- Limpieza ----------

const linea = (x: Partial<Linea>): Linea => ({
  hoja: 'Year 2009-2010', factura: '100', codigo: '85123A', descripcion: 'CORAZÓN', cantidad: 1, fecha: '2010-01-05 10:00:00',
  precio: 2, cliente: 1, pais: 'United Kingdom', ...x
});

describe('Limpieza de Online Retail II', () => {
  it('semanas de lunes a domingo y códigos de producto', () => {
    expect(inicioSemana('2011-12-04')).toBe('2011-11-28'); // domingo
    expect(inicioSemana('2009-12-07')).toBe('2009-12-07'); // lunes
    expect(semanasEntre('2011-11-14', '2011-11-28')).toEqual(['2011-11-14', '2011-11-21', '2011-11-28']);
    expect(['85123A', '22086', '84997c'.toUpperCase(), '15056BL'].every(esCodigoProducto)).toBe(true);
    expect(['POST', 'DOT', 'M', 'C2', 'BANK CHARGES', 'AMAZONFEE', 'TEST001', 'gift_0001_10', '8512', 'DCGS0058'].some(esCodigoProducto)).toBe(false);
  });

  it('aplica cada regla en orden y cuenta lo que quitó', () => {
    const lineas: Linea[] = [
      linea({ factura: '1', fecha: '2010-01-05 10:00:00', cantidad: 5 }),                                       // válida
      linea({ factura: '1', fecha: '2010-01-05 10:00:00', cantidad: 5 }),                                       // repetida exacta
      linea({ hoja: 'Year 2010-2011', factura: '9', fecha: '2010-12-03 09:00:00' }),                            // solape entre hojas
      linea({ factura: '2', fecha: '2010-01-06 10:00:00', cantidad: 80, cliente: 7 }),                          // venta más antigua (sigue)
      linea({ factura: '3', fecha: '2010-01-07 10:00:00', cantidad: 80, cliente: 7 }),                          // venta que se anula
      linea({ factura: 'C4', fecha: '2010-01-07 11:00:00', cantidad: -80, cliente: 7 }),                        // su anulación
      linea({ factura: 'c5', fecha: '2010-01-08 11:00:00', cantidad: -3, cliente: 7 }),                         // anulación sin pareja
      linea({ factura: 'A6', fecha: '2010-01-08 11:00:00', cantidad: 1 }),                                      // ajuste contable
      linea({ factura: '7', codigo: 'post', fecha: '2010-01-08 12:00:00' }),                                    // portes
      linea({ factura: '8', cantidad: -2, fecha: '2010-01-08 12:00:00' }),                                      // ajuste de existencias
      linea({ factura: '9', precio: 0, fecha: '2010-01-08 12:00:00' }),                                         // regalo
      linea({ factura: '10', fecha: '2009-12-02 12:00:00' }),                                                   // semana incompleta inicial
      linea({ factura: '11', fecha: '2011-12-09 12:00:00' })                                                    // semana incompleta final
    ];
    const r = limpiar(lineas);
    expect(r.reglas.map((x) => [x.clave, x.lineas])).toEqual([
      ['solape', 1], ['repetidas', 1], ['ventas_anuladas', 1], ['anulaciones', 3], ['codigos', 1], ['cantidad', 1], ['precio', 1], ['fuera', 2]
    ]);
    expect(r.anulacionesSinPareja).toBe(1);
    expect(r.validas.map((l) => l.factura)).toEqual(['1', '2']);
    expect(r.codigosExcluidos).toEqual([{ codigo: 'POST', descripcion: 'CORAZÓN', lineas: 1 }]);
  });

  it('una anulación no se empareja con una venta posterior', () => {
    const r = limpiar([
      linea({ factura: 'C1', fecha: '2010-01-05 09:00:00', cantidad: -4, cliente: 2 }),
      linea({ factura: '2', fecha: '2010-01-05 10:00:00', cantidad: 4, cliente: 2 })
    ]);
    expect(r.validas).toHaveLength(1);
    expect(r.anulacionesSinPareja).toBe(1);
  });

  it('demanda semanal: suma por semana, quita las semanas sin ventas de la tienda y toma la descripción más usada', () => {
    const d = demandaSemanal([
      linea({ codigo: '11111', fecha: '2009-12-07 10:00:00', cantidad: 3, precio: 1, descripcion: 'A' }),
      linea({ codigo: '11111', fecha: '2009-12-13 10:00:00', cantidad: 2, precio: 3, descripcion: 'B' }),
      linea({ codigo: '11111', fecha: '2009-12-21 10:00:00', cantidad: 4, precio: 2, descripcion: 'B' }),
      linea({ codigo: '22222', fecha: '2011-11-28 10:00:00', cantidad: 1, precio: 5 })
    ]);
    // Semanas con ventas: 7/12/2009, 21/12/2009 y 28/11/2011; las demás quedan como cerradas
    expect(d.semanas).toEqual(['2009-12-07', '2009-12-21', '2011-11-28']);
    expect(d.cerradas).toContain('2009-12-14');
    expect(d.productos).toEqual([
      { codigo: '11111', descripcion: 'B', precio: 2, demanda: [5, 4, 0] },
      { codigo: '22222', descripcion: 'CORAZÓN', precio: 5, demanda: [0, 0, 1] }
    ]);
  });
});

describe('Archivos de datos preparados', () => {
  it('CSV con comas y comillas, ida y vuelta', () => {
    expect(celda('a,b')).toBe('"a,b"');
    expect(celda('dijo "hola"')).toBe('"dijo ""hola"""');
    expect(separarCsv('x,"a,b","dijo ""hola""",3')).toEqual(['x', 'a,b', 'dijo "hola"', '3']);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qaso-datos-'));
    const d: DemandaSemanal = { semanas: ['2010-01-04', '2010-01-11'], cerradas: [], productos: [{ codigo: '12345', descripcion: 'TAZA, "GRANDE"', precio: 1.25, demanda: [0, 3.5] }] };
    escribirDatos(dir, d, { semanas: d.semanas, cerradas: [] } as unknown as Preparacion);
    expect(leerDatos(dir).demanda).toEqual(d);
    fs.writeFileSync(path.join(dir, 'demanda_semanal.csv'), 'codigo,semana,unidades\n99999,2010-01-04,1\n');
    expect(() => leerDatos(dir)).toThrow('inconsistente');
    fs.rmSync(dir, { recursive: true });
  });
});

// ---------- Evaluación con origen móvil ----------

function azar(semilla: number) {
  let a = semilla >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 80 semanas y 14 productos: 12 elegibles con patrones distintos, 1 nuevo y 1 que dejó de venderse. */
function datosSinteticos(): DemandaSemanal {
  const r = azar(20261129);
  const semanas = semanasEntre('2010-01-04', '2011-07-11');
  const n = semanas.length;
  const productos = Array.from({ length: 12 }, (_, i) => ({
    codigo: String(10000 + i), descripcion: 'PRODUCTO ' + i, precio: 1 + i,
    demanda: Array.from({ length: n }, (_, t) => {
      if (i % 3 === 0) return Math.round(20 + 0.3 * t + r() * 8);         // con tendencia
      if (i % 3 === 1) return t === 0 || r() < 0.3 ? Math.round(5 + r() * 10) : 0;    // intermitente (vende desde la 1.ª semana)
      return Math.round(1 + r() * 40);                                                // errática
    })
  }));
  productos.push({ codigo: '20000', descripcion: 'NUEVO', precio: 1, demanda: semanas.map((_, t) => (t >= 10 ? 5 : 0)) });
  productos.push({ codigo: '20001', descripcion: 'DESCONTINUADO', precio: 1, demanda: semanas.map((_, t) => (t < 30 ? 5 : 0)) });
  return { semanas, cerradas: [], productos };
}

describe('Evaluación con origen móvil', () => {
  const d = datosSinteticos();

  it('elige productos con historia suficiente y activos antes de la prueba', () => {
    const { inicio, elegibles } = productosElegibles(d);
    expect(inicio).toBe(d.semanas.length - SEMANAS_PRUEBA);
    expect(elegibles.map((e) => e.producto.codigo)).not.toContain('20000');   // empezó 10 semanas tarde: menos de 52
    expect(elegibles.map((e) => e.producto.codigo)).not.toContain('20001');   // sin ventas en las 13 semanas previas
    expect(elegibles).toHaveLength(12);
    expect(() => productosElegibles(d, d.semanas.length)).toThrow();
  });

  it('cada pronóstico usa solo lo vendido hasta la semana anterior (sin mirar el futuro)', () => {
    const serie = d.productos[0].demanda;
    const inicio = 54;
    const a = evaluarSerie(serie, inicio, 6);
    const cambiada = [...serie];
    cambiada[inicio + 3] += 500; // cambia la venta de la 4.ª semana de prueba
    const b = evaluarSerie(cambiada, inicio, 6);
    // Los orígenes 0 a 3 (hechos antes de conocer esa semana) no cambian; el 4 en adelante sí
    for (let k = 0; k <= 3; k++) expect(b.pronosticos.MOTOR[k]).toEqual(a.pronosticos.MOTOR[k]);
    expect(b.pronosticos.SES[4]).not.toEqual(a.pronosticos.SES[4]);
  });

  it('métricas, Wilcoxon, simulación e informe con todos los archivos', () => {
    const { inicio, elegibles, productos } = evaluarProductos(d);
    expect(elegibles).toBe(12);
    expect(evaluarProductos(d, SEMANAS_PRUEBA, undefined, 3).productos).toHaveLength(3);
    // 26 semanas de prueba y 4 horizontes: 26 + 25 + 24 + 23 pares
    expect(pares(productos[0], 'MOTOR', null).reales).toHaveLength(98);
    expect(pares(productos[0], 'MOTOR', 4).reales).toHaveLength(23);
    const m = resumir(productos, 'MOTOR', 1);
    expect(m.productos).toBe(12);
    expect(m.mae).toBeGreaterThan(0);
    const c = compararConPromedioMovil(productos, 'MASE');
    expect(c.gana + c.empata + c.pierde).toBe(12);
    const s95 = simularMetodo(productos, 'MOTOR', 95), s80 = simularMetodo(productos, 'MOTOR', 80);
    expect(s95.valorInventario).toBeGreaterThan(s80.valorInventario);
    expect(s95.tasaServicio).toBeGreaterThanOrEqual(s80.tasaServicio);
    expect(simularMetodo(productos, 'MOTOR', 95, 'MAYOR').valorInventario).toBeGreaterThanOrEqual(s95.valorInventario);

    const prep = { fuente: 'prueba', licencia: 'CC BY 4.0', cita: 'cita', archivo: 'x.xlsx', sha256: 'abc', filasLeidas: 10, filasValidas: 8,
      reglas: [{ clave: 'r', descripcion: 'Regla', lineas: 2 }], anulacionesSinPareja: 0, codigosExcluidos: [], semanas: d.semanas, cerradas: [], productos: 14 } as Preparacion;
    const r = calcularResumen(d, prep, productos, inicio, elegibles, null, 1.5, new Date('2026-11-29T12:00:00Z'));
    expect(r.igualServicio).toHaveLength(4);
    const texto = textoInforme(r);
    expect(texto).toContain('3. Resultado principal');
    expect(texto).toContain('Prueba de Wilcoxon');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qaso-eval-'));
    fs.writeFileSync(path.join(dir, 'grafica_vieja.svg'), '<svg/>');
    const archivos = escribirResultados(dir, r, productos, d, inicio);
    expect(archivos).toEqual(expect.arrayContaining(['evaluacion.txt', 'resumen.json', 'metricas_por_producto.csv',
      'grafica_mase_por_metodo.svg', 'grafica_por_tipo_demanda.svg', 'grafica_servicio_inventario.svg']));
    expect(fs.existsSync(path.join(dir, 'grafica_vieja.svg'))).toBe(false);
    for (const a of archivos.filter((x) => x.endsWith('.svg'))) {
      const svg = fs.readFileSync(path.join(dir, a), 'utf8');
      expect(svg.startsWith('<svg')).toBe(true);
      expect(svg).toContain('<title id="t">');
    }
    expect(fs.readFileSync(path.join(dir, 'metricas_por_producto.csv'), 'utf8').split('\n')).toHaveLength(14); // encabezado + 12 + final
    fs.rmSync(dir, { recursive: true });
  });

  it('interpolación en la curva de servicio y marcas de los ejes', () => {
    const curva = [
      { metodo: 'PROMEDIO_MOVIL' as const, nivelServicio: 90, tasaServicio: 0.8, semanasConFaltante: 0, valorInventario: 100, unidadesInventario: 0 },
      { metodo: 'PROMEDIO_MOVIL' as const, nivelServicio: 95, tasaServicio: 0.9, semanasConFaltante: 0, valorInventario: 200, unidadesInventario: 0 }
    ];
    expect(inventarioEnServicio(curva, 0.85)).toBeCloseTo(150, 10);
    expect(inventarioEnServicio(curva, 0.95)).toBeNull();
    expect(marcas(0, 1.05)).toEqual([0, 0.25, 0.5, 0.75, 1]);
    expect(marcas(80, 96)).toEqual([80, 85, 90, 95]);
    expect(marcas(3, 3)).toEqual([3]);
  });
});
