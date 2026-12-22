// Registro técnico del servidor (pino). Aquí sí van los detalles de los errores, nunca en la respuesta.
import { pino, type Logger } from 'pino';

export type Registro = Logger;

export function crearRegistro(nivel: string): Registro {
  return pino({
    level: nivel,
    base: { app: 'qaso-backend' },
    // Nunca se registran contraseñas, cookies ni códigos de verificación
    redact: { paths: ['clave', 'claveActual', 'claveNueva', 'codigo', '*.clave', '*.cookie', 'req.headers.cookie'], censor: '[oculto]' }
  });
}
