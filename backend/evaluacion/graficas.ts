// Gráficas SVG del informe de evaluación (para el documento de grado), sin paquetes externos.
//
// Reglas de la guía de visualización del proyecto: un solo eje de valores por gráfica, colores fijos por
// método (motor = azul, promedio móvil = naranja, los mismos de la aplicación), validados para daltonismo
// (ΔE 24,7 entre los dos), leyenda siempre que hay dos series y etiquetas directas en los valores clave,
// cuadrícula y ejes discretos. Son imágenes para imprimir: la «vista de tabla» de cada una es el informe
// de texto y los CSV que se generan junto a ellas.

export const COLOR = {
  motor: '#2a78d6',
  base: '#eb6834',
  real: '#52514e',
  tinta: '#0b0b0b',
  tintaSuave: '#52514e',
  apagado: '#898781',
  rejilla: '#e1e0d9',
  eje: '#c3c2b7',
  superficie: '#ffffff'
} as const;

const FUENTE = 'system-ui, -apple-system, "Segoe UI", sans-serif';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const num = (n: number) => +n.toFixed(2);

export const formatoEs = (n: number, decimales = 1) =>
  n.toLocaleString('es-CO', { minimumFractionDigits: decimales, maximumFractionDigits: decimales });

function marco(ancho: number, alto: number, titulo: string, descripcion: string, cuerpo: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${ancho} ${alto}" width="${ancho}" height="${alto}" role="img" aria-labelledby="t d" font-family='${FUENTE}'>
<title id="t">${esc(titulo)}</title>
<desc id="d">${esc(descripcion)}</desc>
<rect width="${ancho}" height="${alto}" fill="${COLOR.superficie}"/>
<text x="24" y="32" font-size="17" font-weight="600" fill="${COLOR.tinta}">${esc(titulo)}</text>
${cuerpo}
</svg>
`;
}

/** Valores «redondos» para las marcas del eje (1, 2 o 5 × 10^k). */
export function marcas(min: number, max: number, cuantas = 5): number[] {
  if (!(max > min)) return [min];
  const paso0 = (max - min) / cuantas;
  const p = 10 ** Math.floor(Math.log10(paso0));
  const paso = [1, 2, 2.5, 5, 10].map((f) => f * p).find((s) => s >= paso0)!;
  const r: number[] = [];
  for (let v = Math.ceil(min / paso) * paso; v <= max + paso * 1e-9; v += paso) r.push(+v.toPrecision(12));
  return r;
}

const anchoLeyenda = (series: { nombre: string; forma?: 'linea' | 'barra' }[]) =>
  series.reduce((s, x) => s + (x.forma === 'linea' ? 26 : 18) + x.nombre.length * 7.2 + 22, -22);

function leyenda(x: number, y: number, series: { nombre: string; color: string; forma?: 'linea' | 'barra' }[]): string {
  let cx = x;
  return series.map((s) => {
    const muestra = s.forma === 'linea'
      ? `<line x1="${cx}" y1="${y - 4}" x2="${cx + 18}" y2="${y - 4}" stroke="${s.color}" stroke-width="2.5" stroke-linecap="round"/>`
      : `<rect x="${cx}" y="${y - 10}" width="12" height="12" rx="2" fill="${s.color}"/>`;
    const ancho = (s.forma === 'linea' ? 26 : 18);
    const t = `<text x="${cx + ancho}" y="${y}" font-size="13" fill="${COLOR.tintaSuave}">${esc(s.nombre)}</text>`;
    cx += ancho + s.nombre.length * 7.2 + 22;
    return muestra + t;
  }).join('\n');
}

export interface Barra { etiqueta: string; valor: number; destacada?: 'motor' | 'base' }

/** Barras horizontales de una sola serie (magnitud por categoría). Las destacadas llevan su color propio. */
export function barrasHorizontales(op: { titulo: string; descripcion: string; nota: string; barras: Barra[]; formato: (v: number) => string; referencia?: { valor: number; texto: string } }): string {
  const ancho = 760, izq = 250, der = 90, arriba = 64, fila = 30;
  const alto = arriba + op.barras.length * fila + 58;
  const max = Math.max(...op.barras.map((b) => b.valor), op.referencia?.valor ?? 0) * 1.05;
  const x = (v: number) => izq + (v / max) * (ancho - izq - der);
  const ejes = marcas(0, max).map((v) => `<line x1="${num(x(v))}" y1="${arriba - 6}" x2="${num(x(v))}" y2="${arriba + op.barras.length * fila}" stroke="${COLOR.rejilla}"/>` +
    `<text x="${num(x(v))}" y="${arriba + op.barras.length * fila + 18}" font-size="12" fill="${COLOR.apagado}" text-anchor="middle">${esc(op.formato(v))}</text>`).join('\n');
  const barras = op.barras.map((b, i) => {
    const y = arriba + i * fila + 7;
    const color = b.destacada === 'motor' ? COLOR.motor : b.destacada === 'base' ? COLOR.base : '#9ec5f4';
    const peso = b.destacada ? '600' : '400';
    return `<text x="${izq - 10}" y="${y + 12}" font-size="13" fill="${COLOR.tinta}" font-weight="${peso}" text-anchor="end">${esc(b.etiqueta)}</text>` +
      `<rect x="${izq}" y="${y}" width="${num(Math.max(1, x(b.valor) - izq))}" height="16" rx="3" fill="${color}"/>` +
      `<text x="${num(x(b.valor) + 6)}" y="${y + 12}" font-size="12" fill="${COLOR.tinta}">${esc(op.formato(b.valor))}</text>`;
  }).join('\n');
  const ref = op.referencia
    ? `<line x1="${num(x(op.referencia.valor))}" y1="${arriba - 10}" x2="${num(x(op.referencia.valor))}" y2="${arriba + op.barras.length * fila}" stroke="${COLOR.tintaSuave}" stroke-dasharray="4 4"/>` +
      `<text x="${num(x(op.referencia.valor) + 4)}" y="${arriba - 12}" font-size="12" fill="${COLOR.tintaSuave}">${esc(op.referencia.texto)}</text>`
    : '';
  const nota = `<text x="24" y="${alto - 14}" font-size="12" fill="${COLOR.tintaSuave}">${esc(op.nota)}</text>`;
  return marco(ancho, alto, op.titulo, op.descripcion, [ejes, `<line x1="${izq}" y1="${arriba - 6}" x2="${izq}" y2="${arriba + op.barras.length * fila}" stroke="${COLOR.eje}"/>`, barras, ref, nota].join('\n'));
}

/** Barras agrupadas: dos series (motor y promedio móvil) por categoría, en barras horizontales. */
export function barrasPareadas(op: { titulo: string; descripcion: string; nota: string; grupos: { etiqueta: string; motor: number; base: number }[]; formato: (v: number) => string }): string {
  const ancho = 760, izq = 220, der = 90, arriba = 82, grupo = 58;
  const alto = arriba + op.grupos.length * grupo + 50;
  const max = Math.max(...op.grupos.flatMap((g) => [g.motor, g.base])) * 1.08;
  const x = (v: number) => izq + (v / max) * (ancho - izq - der);
  const fondo = arriba + op.grupos.length * grupo;
  const ejes = marcas(0, max).map((v) => `<line x1="${num(x(v))}" y1="${arriba - 6}" x2="${num(x(v))}" y2="${fondo}" stroke="${COLOR.rejilla}"/>` +
    `<text x="${num(x(v))}" y="${fondo + 18}" font-size="12" fill="${COLOR.apagado}" text-anchor="middle">${esc(op.formato(v))}</text>`).join('\n');
  const barras = op.grupos.map((g, i) => {
    const y = arriba + i * grupo + 6;
    const fila = (v: number, color: string, dy: number) =>
      `<rect x="${izq}" y="${y + dy}" width="${num(Math.max(1, x(v) - izq))}" height="18" rx="3" fill="${color}"/>` +
      `<text x="${num(x(v) + 6)}" y="${y + dy + 13}" font-size="12" fill="${COLOR.tinta}">${esc(op.formato(v))}</text>`;
    return `<text x="${izq - 10}" y="${y + 24}" font-size="13" fill="${COLOR.tinta}" text-anchor="end">${esc(g.etiqueta)}</text>` +
      fila(g.motor, COLOR.motor, 0) + fila(g.base, COLOR.base, 20);
  }).join('\n');
  const ley = leyenda(izq, 58, [{ nombre: 'Motor (elección automática)', color: COLOR.motor }, { nombre: 'Promedio móvil', color: COLOR.base }]);
  const nota = `<text x="24" y="${alto - 14}" font-size="12" fill="${COLOR.tintaSuave}">${esc(op.nota)}</text>`;
  return marco(ancho, alto, op.titulo, op.descripcion, [ley, ejes, `<line x1="${izq}" y1="${arriba - 6}" x2="${izq}" y2="${fondo}" stroke="${COLOR.eje}"/>`, barras, nota].join('\n'));
}

export interface Serie {
  nombre: string;
  color: string;
  puntos: { x: number; y: number; etiqueta?: string }[];
  marcadores?: boolean;
  discontinua?: boolean;
  /** Dónde va el nombre de la serie junto a su último punto (por defecto, a la derecha). */
  etiquetaFinal?: 'derecha' | 'arriba' | 'abajo';
}

/** Líneas en un plano x–y con un solo eje de valores. */
export function lineas(op: {
  titulo: string; descripcion: string; nota: string; series: Serie[];
  ejeX: { titulo: string; formato: (v: number) => string; min?: number; max?: number; marcas?: number[] };
  ejeY: { titulo: string; formato: (v: number) => string; min?: number; max?: number };
  sombra?: { desde: number; hasta: number; texto: string };
}): string {
  const ancho = 760, alto = 420, izq = 78, der = 150, arriba = 74, abajo = 72;
  const xs = op.series.flatMap((s) => s.puntos.map((p) => p.x));
  const ys = op.series.flatMap((s) => s.puntos.map((p) => p.y));
  const x0 = op.ejeX.min ?? Math.min(...xs), x1 = op.ejeX.max ?? Math.max(...xs);
  const y0 = op.ejeY.min ?? Math.min(0, ...ys), y1 = op.ejeY.max ?? Math.max(...ys) * 1.05;
  const X = (v: number) => izq + ((v - x0) / (x1 - x0 || 1)) * (ancho - izq - der);
  const Y = (v: number) => alto - abajo - ((v - y0) / (y1 - y0 || 1)) * (alto - arriba - abajo);
  const partes: string[] = [];
  if (op.sombra) {
    partes.push(`<rect x="${num(X(op.sombra.desde))}" y="${arriba}" width="${num(X(op.sombra.hasta) - X(op.sombra.desde))}" height="${alto - arriba - abajo}" fill="#f0efec"/>`);
    partes.push(`<text x="${num(X(op.sombra.desde) + 6)}" y="${arriba + 16}" font-size="12" fill="${COLOR.tintaSuave}">${esc(op.sombra.texto)}</text>`);
  }
  for (const v of marcas(y0, y1)) {
    partes.push(`<line x1="${izq}" y1="${num(Y(v))}" x2="${ancho - der}" y2="${num(Y(v))}" stroke="${COLOR.rejilla}"/>`);
    partes.push(`<text x="${izq - 8}" y="${num(Y(v) + 4)}" font-size="12" fill="${COLOR.apagado}" text-anchor="end">${esc(op.ejeY.formato(v))}</text>`);
  }
  for (const v of op.ejeX.marcas ?? marcas(x0, x1, 6)) {
    partes.push(`<text x="${num(X(v))}" y="${alto - abajo + 18}" font-size="12" fill="${COLOR.apagado}" text-anchor="middle">${esc(op.ejeX.formato(v))}</text>`);
  }
  partes.push(`<line x1="${izq}" y1="${alto - abajo}" x2="${ancho - der}" y2="${alto - abajo}" stroke="${COLOR.eje}"/>`);
  partes.push(`<text x="${(izq + ancho - der) / 2}" y="${alto - abajo + 40}" font-size="12" fill="${COLOR.tintaSuave}" text-anchor="middle">${esc(op.ejeX.titulo)}</text>`);
  partes.push(`<text x="${izq}" y="${arriba - 12}" font-size="12" fill="${COLOR.tintaSuave}">${esc(op.ejeY.titulo)}</text>`);
  const finales: { x: number; y: number; nombre: string; anclaje: string }[] = [];
  for (const s of op.series) {
    const d = s.puntos.map((p, i) => (i ? 'L' : 'M') + num(X(p.x)) + ' ' + num(Y(p.y))).join(' ');
    partes.push(`<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"${s.discontinua ? ' stroke-dasharray="6 4"' : ''}/>`);
    if (s.marcadores) {
      for (const p of s.puntos) {
        partes.push(`<circle cx="${num(X(p.x))}" cy="${num(Y(p.y))}" r="4.5" fill="${s.color}" stroke="${COLOR.superficie}" stroke-width="2"/>`);
        if (p.etiqueta) partes.push(`<text x="${num(X(p.x) + 8)}" y="${num(Y(p.y) + 18)}" font-size="11" fill="${COLOR.tintaSuave}">${esc(p.etiqueta)}</text>`);
      }
    }
    // Etiqueta directa junto al último punto
    const u = s.puntos.at(-1)!;
    const pos = s.etiquetaFinal ?? 'derecha';
    finales.push(pos === 'derecha'
      ? { x: X(u.x) + 10, y: Y(u.y) + 4, nombre: s.nombre, anclaje: 'start' }
      : { x: X(u.x), y: Y(u.y) + (pos === 'arriba' ? -12 : 22), nombre: s.nombre, anclaje: 'middle' });
  }
  // Separa verticalmente las etiquetas que quedarían una encima de otra
  finales.sort((a, b) => a.y - b.y);
  for (let i = 1; i < finales.length; i++) {
    const a = finales[i - 1], b = finales[i];
    if (Math.abs(a.x - b.x) < 110 && b.y - a.y < 15) b.y = a.y + 15;
  }
  for (const f of finales) partes.push(`<text x="${num(f.x)}" y="${num(f.y)}" font-size="12" font-weight="600" fill="${COLOR.tinta}" text-anchor="${f.anclaje}">${esc(f.nombre)}</text>`);
  const items = op.series.map((s) => ({ nombre: s.nombre, color: s.color, forma: 'linea' as const }));
  partes.push(leyenda(Math.max(izq + 170, ancho - 24 - anchoLeyenda(items)), 56, items));
  partes.push(`<text x="24" y="${alto - 12}" font-size="12" fill="${COLOR.tintaSuave}">${esc(op.nota)}</text>`);
  return marco(ancho, alto, op.titulo, op.descripcion, partes.join('\n'));
}
