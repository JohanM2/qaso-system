// Verificación en dos pasos con códigos TOTP de 6 dígitos (RFC 6238), compatible con
// Google Authenticator, Microsoft Authenticator y similares. Implementada con el módulo
// crypto de Node para no depender de paquetes externos. El secreto se guarda cifrado (AES-256-GCM).
import crypto from 'node:crypto';

const ALFABETO = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const PASO_SEGUNDOS = 30;

export function base32Codificar(datos: Buffer): string {
  let bits = 0, valor = 0, salida = '';
  for (const byte of datos) {
    valor = (valor << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      salida += ALFABETO[(valor >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) salida += ALFABETO[(valor << (5 - bits)) & 31];
  return salida;
}

export function base32Decodificar(texto: string): Buffer {
  const limpio = texto.toUpperCase().replace(/=+$/, '').replace(/\s+/g, '');
  let bits = 0, valor = 0;
  const salida: number[] = [];
  for (const c of limpio) {
    const i = ALFABETO.indexOf(c);
    if (i === -1) throw new Error('Texto base32 inválido');
    valor = (valor << 5) | i;
    bits += 5;
    if (bits >= 8) {
      salida.push((valor >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(salida);
}

/** Secreto nuevo de 20 bytes (160 bits), en base32. */
export function generarSecreto(): string {
  return base32Codificar(crypto.randomBytes(20));
}

/** Código TOTP de un paso de tiempo concreto. */
export function codigoDelPaso(secretoBase32: string, paso: number, digitos = 6, algoritmo: 'sha1' | 'sha256' | 'sha512' = 'sha1'): string {
  const contador = Buffer.alloc(8);
  contador.writeBigUInt64BE(BigInt(paso));
  const hmac = crypto.createHmac(algoritmo, base32Decodificar(secretoBase32)).update(contador).digest();
  const desplazamiento = hmac[hmac.length - 1] & 0x0f;
  const numero = ((hmac[desplazamiento] & 0x7f) << 24) | (hmac[desplazamiento + 1] << 16) | (hmac[desplazamiento + 2] << 8) | hmac[desplazamiento + 3];
  return String(numero % 10 ** digitos).padStart(digitos, '0');
}

export const pasoActual = (ms: number) => Math.floor(ms / 1000 / PASO_SEGUNDOS);

/**
 * Verifica un código aceptando un paso antes o después (reloj del celular algo desfasado).
 * Devuelve el paso que coincidió (para impedir reutilizar el mismo código) o null.
 */
export function verificarCodigo(secretoBase32: string, codigo: string, ms: number, ventana = 1): number | null {
  if (!/^\d{6}$/.test(codigo)) return null;
  const actual = pasoActual(ms);
  for (let d = -ventana; d <= ventana; d++) {
    const esperado = codigoDelPaso(secretoBase32, actual + d);
    if (crypto.timingSafeEqual(Buffer.from(esperado), Buffer.from(codigo))) return actual + d;
  }
  return null;
}

/** Enlace otpauth:// que se muestra como código QR para registrar la cuenta en la app. */
export function enlaceOtpauth(emisor: string, cuenta: string, secretoBase32: string): string {
  const etiqueta = encodeURIComponent(emisor) + ':' + encodeURIComponent(cuenta);
  return `otpauth://totp/${etiqueta}?secret=${secretoBase32}&issuer=${encodeURIComponent(emisor)}&algorithm=SHA1&digits=6&period=${PASO_SEGUNDOS}`;
}

/** Cifra el secreto con AES-256-GCM: [12 bytes IV][16 bytes etiqueta][texto cifrado]. */
export function cifrar(texto: string, llave: Buffer): Buffer {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', llave, iv);
  const cifrado = Buffer.concat([c.update(texto, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), cifrado]);
}

export function descifrar(datos: Buffer, llave: Buffer): string {
  const d = crypto.createDecipheriv('aes-256-gcm', llave, datos.subarray(0, 12));
  d.setAuthTag(datos.subarray(12, 28));
  return Buffer.concat([d.update(datos.subarray(28)), d.final()]).toString('utf8');
}
