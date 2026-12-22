// Reglas de los códigos de barras en la interfaz. Las mismas del servidor
// (backend/src/modulos/codigos_barras.ts), para avisar antes de enviar y para dibujar las etiquetas.

/** Dígito de verificación GS1 (EAN-8, UPC-A, EAN-13, GTIN-14) de los dígitos dados, sin el último. */
export function digitoGtin(cuerpo: string): number {
  let suma = 0;
  for (let i = 0; i < cuerpo.length; i++) {
    const n = cuerpo.charCodeAt(cuerpo.length - 1 - i) - 48;
    suma += i % 2 === 0 ? n * 3 : n;
  }
  return (10 - (suma % 10)) % 10;
}

const LONGITUDES_GTIN = [8, 12, 13, 14];
export const esGtin = (v: string) => /^\d+$/.test(v) && LONGITUDES_GTIN.includes(v.length);
export const gtinValido = (v: string) => esGtin(v) && digitoGtin(v.slice(0, -1)) === Number(v[v.length - 1]);

/** Error del código de barras escrito en un formulario, o '' si está bien (vacío también está bien). */
export function errorCodigoBarras(v: string): string {
  const t = v.trim();
  if (!t) return '';
  if (t.length > 64) return 'El código de barras es muy largo: máximo 64 caracteres. Revise que esté bien escrito.';
  if (!/^[!-~]([ -~]*[!-~])?$/.test(t)) return 'El código de barras solo puede tener letras sin tilde, números, espacios y los signos del teclado.';
  if (esGtin(t) && !gtinValido(t)) return 'El último número del código de barras no cuadra con los demás. Revise que esté bien escrito o escanéelo.';
  return '';
}

/** Tipo de código de barras con que se imprime un valor (nombres de bwip-js). */
export type Simbologia = 'ean13' | 'ean8' | 'upca' | 'code128';

export function simbologia(valor: string): Simbologia {
  if (gtinValido(valor)) {
    if (valor.length === 13) return 'ean13';
    if (valor.length === 8) return 'ean8';
    if (valor.length === 12) return 'upca';
  }
  return 'code128';
}

export const NOMBRE_SIMBOLOGIA: Record<Simbologia, string> = { ean13: 'EAN-13', ean8: 'EAN-8', upca: 'UPC-A', code128: 'Code 128' };

/**
 * Dirección que lleva el QR de la etiqueta: abre la ficha del producto en QASO SYSTEM.
 * Se arma con la dirección desde donde se imprime (en local, la del equipo; en producción, el dominio).
 */
export const direccionQr = (codigo: string, origen = window.location.origin) => `${origen}/productos/${encodeURIComponent(codigo)}`;

/**
 * ¿Lo que llegó a un campo de código parece salido de un lector (código de barras o QR), y no un
 * código de producto escrito a mano? Se usa con los lectores USB que "escriben" el código y Enter.
 */
export const pareceEscaneado = (v: string) => /^https?:\/\//i.test(v.trim()) || /^\d{8,14}$/.test(v.trim());

/** Una línea editable con producto y cantidad (traslados, órdenes y recepciones). */
export interface LineaConCantidad { clave: number; codigo: string; cantidad: string }

/**
 * Agrega a la lista el producto leído por el escáner: si ya está, le suma 1; si no, ocupa la primera
 * línea vacía o se agrega una nueva con cantidad 1. Devuelve la lista nueva (no cambia la original).
 */
export function sumarLectura<L extends LineaConCantidad>(lineas: L[], codigo: string, nueva: (datos: Partial<L>) => L, maximo = 100): { lineas: L[]; mensaje: string } {
  const c = codigo.trim().toUpperCase();
  const i = lineas.findIndex((l) => l.codigo.trim().toUpperCase() === c);
  if (i >= 0) {
    const actual = Number(lineas[i].cantidad);
    const cantidad = String(Math.round(((Number.isFinite(actual) ? actual : 0) + 1) * 100) / 100);
    return { lineas: lineas.map((l, k) => (k === i ? { ...l, cantidad } : l)), mensaje: `${c}: ${cantidad}` };
  }
  const vacia = lineas.findIndex((l) => !l.codigo.trim());
  if (vacia >= 0) {
    return { lineas: lineas.map((l, k) => (k === vacia ? { ...l, codigo: c, cantidad: l.cantidad.trim() || '1' } : l)), mensaje: `${c}: 1` };
  }
  if (lineas.length >= maximo) return { lineas, mensaje: `No caben más productos (máximo ${maximo}).` };
  return { lineas: [...lineas, nueva({ codigo: c, cantidad: '1' } as Partial<L>)], mensaje: `${c}: 1` };
}
