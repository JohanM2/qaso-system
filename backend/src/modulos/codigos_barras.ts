// Códigos de barras: validación, códigos internos y lectura de lo que entrega el escáner.
//
// - EAN-8, UPC-A (12 dígitos), EAN-13 y GTIN-14 llevan un dígito de verificación (módulo 10 de GS1).
//   Si el código es solo de dígitos y tiene una de esas longitudes, se revisa ese dígito.
// - Cualquier otro texto imprimible (ASCII) de hasta 64 caracteres se acepta como Code 128.
// - Los códigos internos son EAN-13 con el prefijo 2009: GS1 reserva los prefijos 200 a 299 para uso
//   dentro de la propia empresa, así que nunca chocan con el código de un fabricante.
import { errores } from '../errores.js';

export const MAX_CODIGO_BARRAS = 64;
export const PREFIJO_INTERNO = '2009';
const PATRON_IMPRIMIBLE = /^[!-~]([ -~]*[!-~])?$/;
const LONGITUDES_GTIN = [8, 12, 13, 14];

/** Dígito de verificación GS1 para los dígitos dados (sin el dígito final). */
export function digitoGtin(cuerpo: string): number {
  let suma = 0;
  // Desde la derecha, los dígitos se multiplican alternadamente por 3 y por 1
  for (let i = 0; i < cuerpo.length; i++) {
    const n = cuerpo.charCodeAt(cuerpo.length - 1 - i) - 48;
    suma += i % 2 === 0 ? n * 3 : n;
  }
  return (10 - (suma % 10)) % 10;
}

export const esGtin = (v: string) => /^\d+$/.test(v) && LONGITUDES_GTIN.includes(v.length);

export const gtinValido = (v: string) => esGtin(v) && digitoGtin(v.slice(0, -1)) === Number(v[v.length - 1]);

/**
 * Valida el código de barras que llega de un formulario. Vacío = sin código (null).
 * Lanza un error 400 con un mensaje para el usuario si no es válido.
 */
export function leerCodigoBarras(v: string | undefined | null): string | null {
  const t = (v ?? '').trim();
  if (!t) return null;
  if (t.length > MAX_CODIGO_BARRAS) throw errores.solicitud(`El código de barras es muy largo: máximo ${MAX_CODIGO_BARRAS} caracteres. Revise que esté bien escrito.`);
  if (!PATRON_IMPRIMIBLE.test(t)) throw errores.solicitud('El código de barras solo puede tener letras sin tilde, números, espacios y los signos del teclado.');
  if (esGtin(t) && !gtinValido(t)) throw errores.solicitud('El último número del código de barras no cuadra con los demás. Revise que esté bien escrito o escanéelo.');
  return t;
}

/** Código interno EAN-13 número n: 2009 + 8 dígitos + dígito de verificación. */
export function codigoInterno(n: number): string {
  if (!Number.isSafeInteger(n) || n < 1 || n > 99_999_999) throw new Error('Número de código interno fuera de rango');
  const cuerpo = PREFIJO_INTERNO + String(n).padStart(8, '0');
  return cuerpo + digitoGtin(cuerpo);
}

/** Si el texto es un código interno, su número; si no, null. */
export function numeroInterno(v: string | null): number | null {
  if (!v || !/^2009\d{9}$/.test(v) || !gtinValido(v)) return null;
  return Number(v.slice(4, 12));
}

export interface ValorEscaneado {
  /** Código de producto sacado de la dirección de un QR de etiqueta, si lo era. */
  codigoQr: string | null;
  /** Texto a buscar como código de barras (con sus variantes UPC/EAN). */
  barras: string[];
  /** Texto a buscar como código de producto. */
  codigo: string;
}

/**
 * Lo que entrega un escáner (cámara o lector USB) puede ser:
 *   - la dirección del QR de una etiqueta: https://…/productos/P001 → código P001;
 *   - un código de barras: se busca tal cual y, para UPC-A y EAN-13 que empieza por 0, también en la otra forma
 *     (algunos lectores agregan o quitan ese 0);
 *   - el código del producto (las etiquetas sin código de barras lo llevan en Code 128).
 */
export function leerValorEscaneado(valor: string): ValorEscaneado {
  const t = valor.trim();
  let codigoQr: string | null = null;
  const qr = /^https?:\/\/[^/\s]+(?:\/[^?#\s]*)?\/productos\/([^/?#\s]+)\/?(?:[?#].*)?$/i.exec(t);
  if (qr) {
    try {
      codigoQr = decodeURIComponent(qr[1]).trim().toUpperCase() || null;
    } catch {
      codigoQr = null;
    }
  }
  const barras = [t];
  if (/^\d{12}$/.test(t)) barras.push('0' + t);
  if (/^0\d{12}$/.test(t)) barras.push(t.slice(1));
  return { codigoQr, barras, codigo: t.toUpperCase() };
}
