// Documento OpenAPI 3.1 generado a partir de las rutas registradas y de sus esquemas Zod.
import { z } from 'zod';
import type { DefRuta, RegistroRutas } from './http.js';

type Json = Record<string, unknown>;

const aEsquema = (e: z.ZodType) => z.toJSONSchema(e, { io: 'input', unrepresentable: 'any' }) as Json;

function parametrosDe(esquema: z.ZodType | undefined, lugar: 'query' | 'path'): Json[] {
  if (!esquema || !(esquema instanceof z.ZodObject)) return [];
  return Object.entries(esquema.shape as Record<string, z.ZodType>).map(([nombre, campo]) => ({
    name: nombre,
    in: lugar,
    required: lugar === 'path' || !campo.safeParse(undefined).success,
    schema: aEsquema(campo)
  }));
}

const respuestaError = (descripcion: string) => ({
  description: descripcion,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } }
});

function operacion(d: DefRuta): Json {
  const roles = Array.isArray(d.acceso) ? d.acceso.join(', ')
    : d.acceso === 'sesion' ? 'cualquier usuario de una empresa (ADMIN, BODEGA o CONSULTA)'
      : d.acceso === 'cuenta' ? 'cualquier usuario con sesión, incluido PLATAFORMA' : 'público';
  const respuestas: Json = {
    [String(d.estadoExito ?? 200)]: d.tipoRespuesta === 'archivo'
      ? { description: 'Archivo', content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } } }
      : { description: 'Correcto', content: { 'application/json': { schema: { type: 'object', properties: { ok: { type: 'boolean' } } } } } },
    400: respuestaError('Datos inválidos o regla de negocio incumplida'),
    429: respuestaError('Demasiadas solicitudes'),
    500: respuestaError('Error interno (mensaje genérico con número de referencia)')
  };
  if (d.acceso !== 'publico') {
    respuestas[401] = respuestaError('Sin sesión, sesión expirada o falta el código de dos pasos');
    respuestas[409] = respuestaError('Conflicto con el estado de los datos o, si se envió X-Qaso-Usuario, la sesión de la cookie es de otro ' +
      'usuario porque se cambió en otra pestaña (código SESION_CAMBIADA)');
    if (d.acceso !== 'cuenta') {
      respuestas[403] = respuestaError('El rol del usuario no tiene permiso, su contraseña es temporal y debe cambiarla (código CAMBIO_CLAVE_REQUERIDO) ' +
        'o su rol exige la verificación en dos pasos y no la ha activado (código DOS_PASOS_REQUERIDO)');
    }
  }
  return {
    tags: [d.etiqueta],
    summary: d.resumen,
    description: [d.descripcion, `Acceso: ${roles}.`].filter(Boolean).join('\n\n'),
    operationId: d.metodo + d.ruta.replace(/[/:-]+(\w)/g, (_, c: string) => c.toUpperCase()),
    security: d.acceso === 'publico' ? [] : [{ cookieSesion: [] }],
    parameters: [...parametrosDe(d.parametros, 'path'), ...parametrosDe(d.consulta, 'query')],
    ...(d.cuerpo ? { requestBody: { required: true, content: { 'application/json': { schema: aEsquema(d.cuerpo) } } } } : {}),
    ...(d.archivo ? {
      requestBody: {
        required: true,
        description: `El archivo, tal cual (máximo ${Math.round(d.archivo.limiteBytes / 1024)} KB).`,
        content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } }
      }
    } : {}),
    responses: respuestas
  };
}

export function documentoOpenApi(registro: RegistroRutas): Json {
  const paths: Record<string, Json> = {};
  for (const d of registro.rutas) {
    const ruta = '/api' + d.ruta.replace(/:(\w+)/g, '{$1}');
    paths[ruta] = { ...(paths[ruta] ?? {}), [d.metodo]: operacion(d) };
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'QASO SYSTEM · API de inventario',
      version: '1.0.0',
      description: 'API REST de QASO SYSTEM. La sesión viaja en la cookie HttpOnly "qaso_sesion" que entrega POST /api/sesion. ' +
        'Todas las respuestas son JSON con el campo "ok"; los errores traen "codigo" y "mensaje".'
    },
    servers: [{ url: '/' }],
    tags: [...new Set(registro.rutas.map((r) => r.etiqueta))].map((name) => ({ name })),
    paths,
    components: {
      securitySchemes: { cookieSesion: { type: 'apiKey', in: 'cookie', name: 'qaso_sesion' } },
      schemas: {
        Error: {
          type: 'object',
          required: ['ok', 'codigo', 'mensaje'],
          properties: {
            ok: { type: 'boolean', const: false },
            codigo: { type: 'string', examples: ['SOLICITUD_INVALIDA'] },
            mensaje: { type: 'string' },
            referencia: { type: 'string', description: 'Solo en errores internos: número para buscar el detalle en el registro del servidor.' }
          }
        }
      }
    }
  };
}
