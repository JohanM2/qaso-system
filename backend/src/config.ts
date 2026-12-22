// Configuración del backend. Se lee del archivo .env de la raíz del proyecto y se valida al
// arrancar: si falta algo o tiene un valor inválido, el servidor no inicia (falla temprano y claro).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

/** Carpeta backend/ (funciona igual desde src/ con tsx que desde dist/src/ compilado). */
export function carpetaBackend(): string {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  while (!fs.existsSync(path.join(dir, 'package.json'))) {
    const arriba = path.dirname(dir);
    if (arriba === dir) throw new Error('No se encontró la carpeta del backend');
    dir = arriba;
  }
  return dir;
}

export const RAIZ_BACKEND = carpetaBackend();
export const RAIZ_PROYECTO = path.dirname(RAIZ_BACKEND);
export const RUTA_ENV = path.join(RAIZ_PROYECTO, '.env');

const booleano = z.enum(['true', 'false']).transform((v) => v === 'true');
const entero = (min: number, max: number, def: number) => z.coerce.number().int().min(min).max(max).default(def);

const esquema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PUERTO_API: entero(1, 65535, 3000),
  DB_HOST: z.string().min(1).default('127.0.0.1'),
  DB_PUERTO: entero(1, 65535, 3306),
  DB_SOCKET: z.string().default('').transform((s) => s.trim() || null)
    .refine((s) => s === null || s.startsWith('/'), 'Debe ser la ruta absoluta del socket de MySQL'),
  DB_NOMBRE: z.string().regex(/^[a-z][a-z0-9_]{2,30}$/),
  DB_APP_USUARIO: z.string().min(1),
  DB_APP_CLAVE: z.string().min(1),
  DB_CONEXIONES: entero(1, 100, 10),
  ORIGENES_PERMITIDOS: z.string().default('')
    .transform((s) => s.split(',').map((x) => x.trim()).filter(Boolean))
    .pipe(z.array(z.url())),
  COOKIE_SEGURA: booleano.default(false),
  CONFIAR_PROXY: z.string().default('loopback'),
  ZONA_HORARIA: z.string().default('America/Bogota').refine((tz) => {
    try { new Intl.DateTimeFormat('es', { timeZone: tz }); return true; } catch { return false; }
  }, 'Zona horaria inválida'),
  SESION_INACTIVIDAD_MINUTOS: entero(5, 1440, 60),
  SESION_MAXIMA_HORAS: entero(1, 24, 8),
  TOTP_CLAVE_CIFRADO: z.string().refine((s) => Buffer.from(s, 'base64').length === 32,
    'Debe ser una llave de 32 bytes en base64'),
  ARGON2_MEMORIA_KIB: entero(1024, 1048576, 19456),
  ARGON2_ITERACIONES: entero(1, 10, 2),
  LIMITE_LOGIN_IP: entero(1, 100000, 30),
  LIMITE_SOLICITUDES_SESION: entero(1, 1000000, 1200),
  LIMITE_GLOBAL_IP: entero(1, 1000000, 3000),
  MAX_INTENTOS_LOGIN: entero(1, 100, 5),
  ESPERA_MINIMA_FALLO_MS: entero(0, 5000, 300),
  BLOQUEO_MINUTOS: entero(1, 1440, 10),
  BODEGA_PREDETERMINADA: z.string().min(1).default('PRINCIPAL'),
  RUTA_RESPALDOS: z.string().default(path.join(RAIZ_BACKEND, 'almacen', 'respaldos')),
  NIVEL_REGISTRO: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DOCUMENTACION_API: booleano.optional()
});

export type Config = ReturnType<typeof normalizar>;

function normalizar(e: z.infer<typeof esquema>) {
  return {
    entorno: e.NODE_ENV,
    produccion: e.NODE_ENV === 'production',
    puerto: e.PUERTO_API,
    bd: {
      host: e.DB_HOST, puerto: e.DB_PUERTO, socket: e.DB_SOCKET,
      nombre: e.DB_NOMBRE, usuario: e.DB_APP_USUARIO, clave: e.DB_APP_CLAVE, conexiones: e.DB_CONEXIONES
    },
    origenesPermitidos: e.ORIGENES_PERMITIDOS,
    cookieSegura: e.COOKIE_SEGURA,
    confiarProxy: e.CONFIAR_PROXY,
    zonaHoraria: e.ZONA_HORARIA,
    sesion: { inactividadMin: e.SESION_INACTIVIDAD_MINUTOS, maximaHoras: e.SESION_MAXIMA_HORAS },
    totpLlave: Buffer.from(e.TOTP_CLAVE_CIFRADO, 'base64'),
    argon2: { memoriaKib: e.ARGON2_MEMORIA_KIB, iteraciones: e.ARGON2_ITERACIONES },
    limites: { loginIp: e.LIMITE_LOGIN_IP, solicitudesSesion: e.LIMITE_SOLICITUDES_SESION, globalIp: e.LIMITE_GLOBAL_IP },
    intentos: { maximo: e.MAX_INTENTOS_LOGIN, bloqueoMin: e.BLOQUEO_MINUTOS, esperaMinimaFalloMs: e.ESPERA_MINIMA_FALLO_MS },
    bodegaPredeterminada: e.BODEGA_PREDETERMINADA,
    rutaRespaldos: path.resolve(RAIZ_BACKEND, e.RUTA_RESPALDOS),
    nivelRegistro: e.NIVEL_REGISTRO,
    documentacionApi: e.DOCUMENTACION_API ?? e.NODE_ENV !== 'production'
  };
}

/**
 * Lee y valida la configuración. "cambios" permite a las pruebas reemplazar valores
 * (por ejemplo, usar la base qaso_pruebas) sin tocar el archivo .env.
 */
export function cargarConfig(cambios: Record<string, string | undefined> = {}): Config {
  const delArchivo = fs.existsSync(RUTA_ENV) ? dotenv.parse(fs.readFileSync(RUTA_ENV)) : {};
  const valores: Record<string, string | undefined> = { ...delArchivo, ...process.env, ...cambios };
  const r = esquema.safeParse(valores);
  if (!r.success) {
    const detalle = r.error.issues.map((i) => '  - ' + i.path.join('.') + ': ' + i.message).join('\n');
    throw new Error('Configuración inválida en .env:\n' + detalle);
  }
  const cfg = normalizar(r.data);
  if (cfg.produccion && !cfg.cookieSegura) throw new Error('Configuración inválida: en producción COOKIE_SEGURA debe ser true.');
  if (cfg.produccion && cfg.origenesPermitidos.length === 0) throw new Error('Configuración inválida: en producción defina ORIGENES_PERMITIDOS.');
  return cfg;
}
