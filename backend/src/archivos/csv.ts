// Lector de archivos CSV para la importación de productos (sin paquetes externos).
// - Codificación: UTF-8 (con o sin BOM), UTF-16 con BOM («Texto Unicode» de Excel) o, si no es UTF-8 válido,
//   Windows-1252 (el «CSV (delimitado por comas)» que guarda Excel en español en Windows).
// - Separador: el que más aparece en la primera línea entre «;», «,» y tabulador (Excel en español usa «;»);
//   también entiende la línea «sep=;» que agrega Excel.
// - Comillas como en el RFC 4180 («"» dentro de un texto entre comillas se escribe «""»).
// - Límites: deja de leer después de «maxFilas» filas con datos y lee como máximo «maxColumnas» columnas.

export interface FilaCsv {
  /** Número de la fila en el archivo (desde 1, contando los títulos). */
  numero: number;
  valores: string[];
}

export interface ResultadoCsv {
  filas: FilaCsv[];
  separador: string;
  /** true si había más filas con datos que «maxFilas». */
  excede: boolean;
}

export class ErrorCsv extends Error {}

export function decodificarTexto(buf: Buffer): string {
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return new TextDecoder('utf-8').decode(buf.subarray(3));
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf.subarray(2));
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf.subarray(2));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder('windows-1252').decode(buf);
  }
}

function elegirSeparador(primeraLinea: string): string {
  const cuenta: Record<string, number> = { ';': 0, ',': 0, '\t': 0 };
  let comillas = false;
  for (const ch of primeraLinea) {
    if (ch === '"') comillas = !comillas;
    else if (!comillas && ch in cuenta) cuenta[ch]++;
  }
  const [mejor, n] = Object.entries(cuenta).sort((a, b) => b[1] - a[1])[0];
  return n > 0 ? mejor : ',';
}

export function leerCsv(buf: Buffer, maxFilas: number, maxColumnas = 50): ResultadoCsv {
  let texto = decodificarTexto(buf);
  if (texto.includes('\u0000')) throw new ErrorCsv('El archivo no es de texto.');
  let numero = 1;
  const sep = texto.match(/^sep=(.)\r?\n/i);
  let separador: string;
  if (sep) {
    separador = sep[1];
    texto = texto.slice(sep[0].length);
    numero = 2;
  } else {
    const fin = texto.search(/\r|\n/);
    separador = elegirSeparador(fin < 0 ? texto : texto.slice(0, fin));
  }

  const filas: FilaCsv[] = [];
  let valores: string[] = [];
  let campo = '';
  let comillas = false;
  let inicioFila = numero;
  let excede = false;
  // Las filas con datos que se pueden guardar: los títulos + maxFilas
  const limite = maxFilas + 1;

  const cerrarCampo = () => { if (valores.length < maxColumnas) valores.push(campo); campo = ''; };
  const cerrarFila = () => {
    cerrarCampo();
    if (valores.some((v) => v.trim() !== '')) {
      if (filas.length >= limite) excede = true;
      else filas.push({ numero: inicioFila, valores });
    }
    valores = [];
  };

  for (let i = 0; i < texto.length && !excede; i++) {
    const ch = texto[i];
    if (comillas) {
      if (ch === '"') {
        if (texto[i + 1] === '"') { campo += '"'; i++; } else comillas = false;
      } else {
        if (ch === '\n') numero++;
        campo += ch;
      }
    } else if (ch === '"' && campo === '') {
      comillas = true;
    } else if (ch === separador) {
      cerrarCampo();
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && texto[i + 1] === '\n') i++;
      cerrarFila();
      numero++;
      inicioFila = numero;
    } else {
      campo += ch;
    }
  }
  if (!excede && (campo !== '' || valores.length)) cerrarFila();
  return { filas, separador, excede };
}
