// Lectura y escritura de los datos preparados (demanda semanal por producto).
//
// Archivos en evaluacion/datos/ (los produce «npm run prediccion:preparar»):
// - demanda_semanal.csv: codigo,semana,unidades (solo las semanas con venta del producto);
// - productos.csv: codigo,descripcion,precio_mediano;
// - preparacion.json: fuente, huella del archivo original, reglas de limpieza y semanas.
// Son datos derivados de Online Retail II (licencia CC BY 4.0, se cita la fuente en el README).
import fs from 'node:fs';
import path from 'node:path';
import type { DemandaSemanal, ProductoDatos, Regla } from './limpieza.js';

export interface Preparacion {
  fuente: string;
  licencia: string;
  cita: string;
  archivo: string;
  sha256: string;
  filasLeidas: number;
  filasValidas: number;
  reglas: Regla[];
  anulacionesSinPareja: number;
  codigosExcluidos: { codigo: string; descripcion: string; lineas: number }[];
  semanas: string[];
  cerradas: string[];
  productos: number;
}

/** Campo CSV con comillas solo si hace falta (coma, comillas o salto de línea). */
export function celda(v: string | number): string {
  const s = String(v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

/** Separa una línea CSV respetando las comillas. */
export function separarCsv(linea: string): string[] {
  const r: string[] = [];
  let actual = '';
  let comillas = false;
  for (let i = 0; i < linea.length; i++) {
    const c = linea[i];
    if (comillas) {
      if (c === '"' && linea[i + 1] === '"') { actual += '"'; i++; }
      else if (c === '"') comillas = false;
      else actual += c;
    } else if (c === '"') comillas = true;
    else if (c === ',') { r.push(actual); actual = ''; }
    else actual += c;
  }
  r.push(actual);
  return r;
}

const redondear = (n: number) => Math.round(n * 1e6) / 1e6;

export function escribirDatos(dir: string, d: DemandaSemanal, prep: Preparacion): void {
  fs.mkdirSync(dir, { recursive: true });
  const filas = ['codigo,semana,unidades'];
  for (const p of d.productos) {
    p.demanda.forEach((u, i) => { if (u !== 0) filas.push([celda(p.codigo), d.semanas[i], redondear(u)].join(',')); });
  }
  fs.writeFileSync(path.join(dir, 'demanda_semanal.csv'), filas.join('\n') + '\n', 'utf8');
  const productos = ['codigo,descripcion,precio_mediano'];
  for (const p of d.productos) productos.push([celda(p.codigo), celda(p.descripcion), redondear(p.precio)].join(','));
  fs.writeFileSync(path.join(dir, 'productos.csv'), productos.join('\n') + '\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'preparacion.json'), JSON.stringify(prep, null, 2) + '\n', 'utf8');
}

export function leerDatos(dir: string): { demanda: DemandaSemanal; preparacion: Preparacion } {
  const preparacion = JSON.parse(fs.readFileSync(path.join(dir, 'preparacion.json'), 'utf8')) as Preparacion;
  const indice = new Map(preparacion.semanas.map((s, i) => [s, i]));
  const productos = new Map<string, ProductoDatos>();
  const lineasProductos = fs.readFileSync(path.join(dir, 'productos.csv'), 'utf8').split(/\r?\n/).slice(1).filter(Boolean);
  for (const l of lineasProductos) {
    const [codigo, descripcion, precio] = separarCsv(l);
    productos.set(codigo, { codigo, descripcion, precio: Number(precio), demanda: new Array(preparacion.semanas.length).fill(0) });
  }
  const lineas = fs.readFileSync(path.join(dir, 'demanda_semanal.csv'), 'utf8').split(/\r?\n/).slice(1).filter(Boolean);
  for (const l of lineas) {
    const [codigo, semana, unidades] = separarCsv(l);
    const p = productos.get(codigo);
    const i = indice.get(semana);
    if (!p || i === undefined) throw new Error(`Línea de demanda inconsistente: ${l}`);
    p.demanda[i] = Number(unidades);
  }
  return {
    demanda: { semanas: preparacion.semanas, cerradas: preparacion.cerradas, productos: [...productos.values()] },
    preparacion
  };
}
