// Escritor mínimo de libros .xlsx (sin paquetes externos), para la plantilla de la importación de productos.
// Escribe textos (en línea, sin tabla de cadenas compartidas) y números; títulos en negrita con la primera fila fija;
// ancho de cada columna y, si se pide, formato de texto en la columna (así Excel no le quita los ceros a la
// izquierda a un código como 0012 ni convierte un código de barras largo en 7,70E+12).
import { crearZip } from './zip.js';

export type CeldaEscrita = string | number | null;

export interface ColumnaEscrita {
  /** Ancho en caracteres. */
  ancho: number;
  /** true: la columna tiene formato de texto. */
  texto?: boolean;
}

export interface HojaEscrita {
  nombre: string;
  filas: CeldaEscrita[][];
  columnas?: ColumnaEscrita[];
  /** true: la primera fila son títulos (negrita y fija al desplazarse). */
  titulos?: boolean;
  /** true: los textos largos se ven en varias líneas (hoja de instrucciones). */
  ajustarTexto?: boolean;
}

/** Quita los caracteres que XML 1.0 no admite y escapa los especiales. */
function xml(t: string): string {
  return t
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Letra de la columna n (desde 0): 0 → A, 25 → Z, 26 → AA. */
export function letraColumna(n: number): string {
  let s = '';
  for (let x = n + 1; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
}

// Estilos (cellXfs): 0 normal, 1 negrita, 2 texto (formato «@»), 3 ajustar texto, 4 negrita + texto
const ESTILOS =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="5">' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
  '<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf>' +
  '<xf numFmtId="49" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyNumberFormat="1"/>' +
  '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

function hojaXml(h: HojaEscrita): string {
  const cols = h.columnas ?? [];
  let s = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">';
  s += '<sheetViews><sheetView workbookViewId="0">' +
    (h.titulos ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' : '') + '</sheetView></sheetViews>';
  if (cols.length) {
    s += '<cols>' + cols.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.ancho}" customWidth="1"${c.texto ? ' style="2"' : ''}/>`).join('') + '</cols>';
  }
  s += '<sheetData>';
  h.filas.forEach((fila, f) => {
    s += `<row r="${f + 1}">`;
    fila.forEach((v, c) => {
      if (v === null || v === '') return;
      const ref = letraColumna(c) + (f + 1);
      const titulo = h.titulos && f === 0;
      const estilo = titulo ? (cols[c]?.texto ? 4 : 1) : cols[c]?.texto ? 2 : h.ajustarTexto ? 3 : 0;
      const atr = estilo ? ` s="${estilo}"` : '';
      if (typeof v === 'number' && Number.isFinite(v)) s += `<c r="${ref}"${atr}><v>${v}</v></c>`;
      else s += `<c r="${ref}"${atr} t="inlineStr"><is><t xml:space="preserve">${xml(String(v))}</t></is></c>`;
    });
    s += '</row>';
  });
  return s + '</sheetData></worksheet>';
}

export function crearXlsx(hojas: HojaEscrita[]): Buffer {
  const tipos =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    hojas.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') +
    '</Types>';
  const rels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    '</Relationships>';
  const libro =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheets>' + hojas.map((h, i) => `<sheet name="${xml(h.nombre)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') + '</sheets></workbook>';
  const relsLibro =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    hojas.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
    `<Relationship Id="rId${hojas.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    '</Relationships>';
  return crearZip([
    { nombre: '[Content_Types].xml', datos: tipos },
    { nombre: '_rels/.rels', datos: rels },
    { nombre: 'xl/workbook.xml', datos: libro },
    { nombre: 'xl/_rels/workbook.xml.rels', datos: relsLibro },
    { nombre: 'xl/styles.xml', datos: ESTILOS },
    ...hojas.map((h, i) => ({ nombre: `xl/worksheets/sheet${i + 1}.xml`, datos: hojaXml(h) }))
  ]);
}
