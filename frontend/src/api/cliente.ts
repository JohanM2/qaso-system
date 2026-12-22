// Cliente de la API. Todas las llamadas pasan por aquí: envían la cookie de sesión y el usuario de la pestaña,
// convierten los errores en ErrorApi con el mensaje del servidor y avisan cuando la sesión expira o cambió.

export class ErrorApi extends Error {
  constructor(public readonly estado: number, public readonly codigo: string, mensaje: string, public readonly referencia?: string) {
    super(mensaje);
    this.name = 'ErrorApi';
  }
}

/** Evento que se dispara cuando el servidor dice que la sesión ya no es válida. */
export const EVENTO_SESION_EXPIRADA = 'qaso:sesion-expirada';
const CODIGOS_SIN_SESION = ['SESION_EXPIRADA', 'NO_AUTENTICADO'];

/**
 * Evento que se dispara cuando el servidor dice que la sesión de la cookie es de otro usuario: en otra pestaña
 * de este navegador se salió y se entró con otra cuenta (409 SESION_CAMBIADA). La sesión de la pestaña se pone al día.
 */
export const EVENTO_SESION_CAMBIADA = 'qaso:sesion-cambiada';

/** Usuario con el que esta pestaña cree trabajar; va en cada solicitud (X-Qaso-Usuario). Lo fija el estado de la sesión. */
let usuarioPestana: string | null = null;
export function fijarUsuarioPestana(usuario: string | null): void { usuarioPestana = usuario; }

type Metodo = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** Arma una ruta con parámetros de consulta, omitiendo los vacíos. */
export function conConsulta(ruta: string, consulta?: Record<string, string | number | undefined | null>): string {
  if (!consulta) return ruta;
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(consulta)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const q = p.toString();
  return q ? `${ruta}?${q}` : ruta;
}

async function convertirError(r: Response): Promise<ErrorApi> {
  let cuerpo: { codigo?: string; mensaje?: string; referencia?: string } = {};
  try { cuerpo = await r.json(); } catch { /* respuesta sin JSON */ }
  const mensaje = cuerpo.mensaje ?? (r.status >= 500 ? 'La aplicación tuvo un problema. Vuelva a intentar en un momento.' : 'No se pudo hacer. Vuelva a intentar.');
  const e = new ErrorApi(r.status, cuerpo.codigo ?? 'ERROR', mensaje, cuerpo.referencia);
  if (r.status === 401 && CODIGOS_SIN_SESION.includes(e.codigo)) window.dispatchEvent(new CustomEvent(EVENTO_SESION_EXPIRADA, { detail: e }));
  if (r.status === 409 && e.codigo === 'SESION_CAMBIADA') window.dispatchEvent(new CustomEvent(EVENTO_SESION_CAMBIADA, { detail: e }));
  return e;
}

interface Opciones {
  /** No enviar X-Qaso-Usuario: para preguntar quién es el usuario actual de la cookie (GET /sesion al ponerse al día). */
  sinUsuario?: boolean;
}

async function enviar(metodo: Metodo, ruta: string, cuerpo?: unknown, op: Opciones = {}): Promise<Response> {
  const encabezados: Record<string, string> = { Accept: 'application/json' };
  // Un archivo (Blob) va tal cual; lo demás, como JSON
  const archivo = typeof Blob !== 'undefined' && cuerpo instanceof Blob;
  if (cuerpo !== undefined) encabezados['Content-Type'] = archivo ? 'application/octet-stream' : 'application/json';
  if (usuarioPestana && !op.sinUsuario) encabezados['X-Qaso-Usuario'] = usuarioPestana;
  let r: Response;
  try {
    r = await fetch('/api' + ruta, {
      method: metodo,
      credentials: 'same-origin',
      headers: encabezados,
      body: cuerpo === undefined ? undefined : archivo ? (cuerpo as Blob) : JSON.stringify(cuerpo)
    });
  } catch {
    throw new ErrorApi(0, 'SIN_CONEXION', 'No hay conexión con QASO SYSTEM. Revise el internet y vuelva a intentar.');
  }
  if (!r.ok) throw await convertirError(r);
  return r;
}

export async function pedir<T>(metodo: Metodo, ruta: string, cuerpo?: unknown, op: Opciones = {}): Promise<T> {
  const r = await enviar(metodo, ruta, cuerpo, op);
  return (await r.json()) as T;
}

export const api = {
  get: <T>(ruta: string, consulta?: Record<string, string | number | undefined | null>) => pedir<T>('GET', conConsulta(ruta, consulta)),
  /** Quién es el usuario de la cookie, sin decir a nombre de quién se pregunta (para ponerse al día). */
  sesionActual: <T>() => pedir<T>('GET', '/sesion', undefined, { sinUsuario: true }),
  post: <T>(ruta: string, cuerpo: unknown = {}) => pedir<T>('POST', ruta, cuerpo),
  put: <T>(ruta: string, cuerpo: unknown) => pedir<T>('PUT', ruta, cuerpo),
  patch: <T>(ruta: string, cuerpo: unknown) => pedir<T>('PATCH', ruta, cuerpo),
  delete: <T>(ruta: string, cuerpo?: unknown) => pedir<T>('DELETE', ruta, cuerpo),
  /** Envía un archivo tal cual (application/octet-stream), por ejemplo el Excel de la importación de productos. */
  archivo: <T>(ruta: string, datos: Blob, consulta?: Record<string, string | number | undefined | null>) => pedir<T>('POST', conConsulta(ruta, consulta), datos)
};

/** Nombre de archivo del encabezado Content-Disposition. */
export function nombreArchivo(encabezado: string | null, porDefecto: string): string {
  const m = encabezado?.match(/filename="([^"]+)"/);
  return m ? m[1] : porDefecto;
}

/** Descarga un archivo que entrega la API (CSV, respaldo) y lo guarda en el equipo. */
export async function descargarDeApi(ruta: string, porDefecto: string): Promise<string> {
  const r = await enviar('GET', ruta);
  const nombre = nombreArchivo(r.headers.get('content-disposition'), porDefecto);
  guardarArchivo(await r.blob(), nombre);
  return nombre;
}

export function guardarArchivo(datos: Blob, nombre: string): void {
  const url = URL.createObjectURL(datos);
  const a = document.createElement('a');
  a.href = url;
  a.download = nombre;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Codifica un código de producto para usarlo en la ruta (puede tener /, = u otros signos). */
export const rutaProducto = (codigo: string) => '/productos/' + encodeURIComponent(codigo);
