// Prepara los datos de Online Retail II para la evaluación del pronóstico.
//
// Uso (carpeta backend/): npm run prediccion:preparar
// Lee evaluacion/datos/crudos/online_retail_II.xlsx (descargado de UCI), comprueba que es el archivo
// documentado (huella SHA-256 y número de filas), lo limpia (evaluacion/limpieza.ts) y escribe la demanda
// semanal por producto en evaluacion/datos/. La evaluación y las pruebas usan esos archivos, no el .xlsx.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { escribirDatos, type Preparacion } from './datos.js';
import { demandaSemanal, limpiar, type Linea } from './limpieza.js';
import { abrirXlsx, serialAFecha, type Valor } from '../src/archivos/xlsx.js';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const DATOS = path.join(AQUI, 'datos');
const ARCHIVO = path.join(DATOS, 'crudos', 'online_retail_II.xlsx');

export const SHA256_ESPERADO = 'bcbe73b35f5b7babf197fb0cb983a11f5d9ff929078d4aa53d171b1f2df2e980';
/** Filas de datos que informa UCI (sin los encabezados de las dos hojas). */
export const FILAS_ESPERADAS = 1_067_371;
const COLUMNAS = ['Invoice', 'StockCode', 'Description', 'Quantity', 'InvoiceDate', 'Price', 'Customer ID', 'Country'];

const texto = (v: Valor) => (v === null ? '' : String(v));

async function principal() {
  if (!fs.existsSync(ARCHIVO)) {
    console.error('No se encontró ' + ARCHIVO + '. Descárguelo de https://archive.ics.uci.edu/dataset/502/online+retail+ii (ver evaluacion/README.md).');
    process.exit(1);
  }
  const t0 = Date.now();
  const buf = fs.readFileSync(ARCHIVO);
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  if (sha256 !== SHA256_ESPERADO) throw new Error(`La huella del archivo (${sha256}) no es la documentada (${SHA256_ESPERADO}).`);

  const libro = await abrirXlsx(buf);
  const lineas: Linea[] = [];
  for (const hoja of libro.hojas) {
    let col: number[] = [];
    for await (const f of libro.filas(hoja)) {
      if (f.numero === 1) {
        col = COLUMNAS.map((c) => f.valores.indexOf(c));
        if (col.some((i) => i < 0)) throw new Error(`La hoja ${hoja} no tiene las columnas esperadas: ${COLUMNAS.join(', ')}.`);
        continue;
      }
      const v = (k: number) => f.valores[col[k]] ?? null;
      const fecha = v(4);
      if (typeof fecha !== 'number') throw new Error(`Fecha inválida en la fila ${f.numero} de ${hoja}.`);
      lineas.push({
        hoja,
        factura: texto(v(0)),
        codigo: texto(v(1)),
        descripcion: texto(v(2)),
        cantidad: Number(v(3)),
        fecha: serialAFecha(fecha, libro.fecha1904),
        precio: Number(v(5)),
        cliente: v(6) === null ? null : Number(v(6)),
        pais: texto(v(7))
      });
    }
  }
  if (lineas.length !== FILAS_ESPERADAS) throw new Error(`Se leyeron ${lineas.length} filas y UCI informa ${FILAS_ESPERADAS}.`);

  const limpieza = limpiar(lineas);
  const demanda = demandaSemanal(limpieza.validas);
  const prep: Preparacion = {
    fuente: 'Online Retail II, UCI Machine Learning Repository (https://archive.ics.uci.edu/dataset/502/online+retail+ii)',
    licencia: 'CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/)',
    cita: 'Chen, D. (2012). Online Retail II [Dataset]. UCI Machine Learning Repository. https://doi.org/10.24432/C5CG6D',
    archivo: 'online_retail_II.xlsx',
    sha256,
    filasLeidas: lineas.length,
    filasValidas: limpieza.validas.length,
    reglas: limpieza.reglas,
    anulacionesSinPareja: limpieza.anulacionesSinPareja,
    codigosExcluidos: limpieza.codigosExcluidos.slice(0, 40),
    semanas: demanda.semanas,
    cerradas: demanda.cerradas,
    productos: demanda.productos.length
  };
  escribirDatos(DATOS, demanda, prep);

  console.log(`Archivo: ${prep.archivo} (SHA-256 ${sha256})`);
  console.log(`Filas leídas: ${prep.filasLeidas.toLocaleString('es-CO')}`);
  for (const r of prep.reglas) console.log(`  − ${r.lineas.toLocaleString('es-CO').padStart(9)}  ${r.descripcion}`);
  console.log(`Filas válidas: ${prep.filasValidas.toLocaleString('es-CO')} (anulaciones sin venta igual anterior: ${prep.anulacionesSinPareja})`);
  console.log(`Semanas con ventas: ${prep.semanas.length} (${prep.semanas[0]} a ${prep.semanas.at(-1)}); cerradas: ${prep.cerradas.join(', ') || 'ninguna'}`);
  console.log(`Productos: ${prep.productos}`);
  console.log(`Listo en ${((Date.now() - t0) / 1000).toFixed(1)} s. Archivos en ${DATOS}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  principal().catch((e) => { console.error(e); process.exit(1); });
}
