import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, conConsulta, ErrorApi, EVENTO_SESION_CAMBIADA, EVENTO_SESION_EXPIRADA, fijarUsuarioPestana, nombreArchivo, rutaProducto } from './cliente';

const respuesta = (estado: number, cuerpo: unknown) =>
  new Response(JSON.stringify(cuerpo), { status: estado, headers: { 'Content-Type': 'application/json' } });

afterEach(() => vi.unstubAllGlobals());

describe('Cliente de la API', () => {
  it('arma la consulta omitiendo los valores vacíos', () => {
    expect(conConsulta('/movimientos', { desde: '2026-01-01', tipo: '', texto: undefined, n: 0 })).toBe('/movimientos?desde=2026-01-01&n=0');
    expect(conConsulta('/stock')).toBe('/stock');
  });

  it('codifica códigos de producto con signos especiales', () => {
    expect(rutaProducto('A/B=1')).toBe('/productos/A%2FB%3D1');
  });

  it('lee el nombre del archivo de Content-Disposition', () => {
    expect(nombreArchivo('attachment; filename="Inventario_2026.csv"', 'x.csv')).toBe('Inventario_2026.csv');
    expect(nombreArchivo(null, 'x.csv')).toBe('x.csv');
  });

  it('envía JSON con la cookie de la misma página y devuelve la respuesta', async () => {
    const f = vi.fn().mockResolvedValue(respuesta(200, { ok: true, valor: 1 }));
    vi.stubGlobal('fetch', f);
    expect(await api.post('/productos', { codigo: 'P1' })).toEqual({ ok: true, valor: 1 });
    const [url, opciones] = f.mock.calls[0];
    expect(url).toBe('/api/productos');
    expect(opciones).toMatchObject({ method: 'POST', credentials: 'same-origin', body: '{"codigo":"P1"}' });
    expect(opciones.headers['Content-Type']).toBe('application/json');
  });

  it('convierte los errores en ErrorApi con el mensaje y la referencia del servidor', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(respuesta(500, { ok: false, codigo: 'ERROR_INTERNO', mensaje: 'No se pudo.', referencia: 'AB12CD34' })));
    const e = await api.get('/stock').catch((x) => x);
    expect(e).toBeInstanceOf(ErrorApi);
    expect(e).toMatchObject({ estado: 500, codigo: 'ERROR_INTERNO', message: 'No se pudo.', referencia: 'AB12CD34' });
  });

  it('avisa a la aplicación cuando la sesión expiró', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(respuesta(401, { ok: false, codigo: 'SESION_EXPIRADA', mensaje: 'Su sesión expiró.' })));
    const escucha = vi.fn();
    window.addEventListener(EVENTO_SESION_EXPIRADA, escucha);
    await api.get('/stock').catch(() => {});
    window.removeEventListener(EVENTO_SESION_EXPIRADA, escucha);
    expect(escucha).toHaveBeenCalledTimes(1);
  });

  it('un 401 por credenciales incorrectas NO cierra la sesión', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(respuesta(401, { ok: false, codigo: 'CREDENCIALES_INVALIDAS', mensaje: 'Usuario o contraseña incorrectos.' })));
    const escucha = vi.fn();
    window.addEventListener(EVENTO_SESION_EXPIRADA, escucha);
    await api.post('/sesion', {}).catch(() => {});
    window.removeEventListener(EVENTO_SESION_EXPIRADA, escucha);
    expect(escucha).not.toHaveBeenCalled();
  });

  it('sin conexión da un mensaje claro', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    const e = await api.get('/stock').catch((x) => x);
    expect(e).toMatchObject({ codigo: 'SIN_CONEXION', message: expect.stringMatching(/No hay conexión/) });
  });

  it('si el servidor responde sin JSON, usa un mensaje genérico', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>', { status: 502 })));
    const e = (await api.get('/stock').catch((x) => x)) as ErrorApi;
    expect(e.message).toMatch(/La aplicación tuvo un problema/);
  });
});

describe('Varias pestañas', () => {
  afterEach(() => fijarUsuarioPestana(null));

  it('cada solicitud dice a nombre de qué usuario la hace la pestaña (X-Qaso-Usuario)', async () => {
    const f = vi.fn().mockImplementation(() => Promise.resolve(respuesta(200, { ok: true })));
    vi.stubGlobal('fetch', f);
    await api.get('/stock');
    expect(f.mock.calls[0][1].headers['X-Qaso-Usuario']).toBeUndefined(); // todavía sin sesión
    fijarUsuarioPestana('admin1');
    await api.get('/stock');
    await api.post('/movimientos', { codigo: 'P1' });
    expect(f.mock.calls[1][1].headers['X-Qaso-Usuario']).toBe('admin1');
    expect(f.mock.calls[2][1].headers['X-Qaso-Usuario']).toBe('admin1');
  });

  it('para ponerse al día pregunta quién es el usuario de la cookie, sin decir a nombre de quién', async () => {
    const f = vi.fn().mockResolvedValue(respuesta(200, { ok: true, usuario: 'operador' }));
    vi.stubGlobal('fetch', f);
    fijarUsuarioPestana('admin1');
    expect(await api.sesionActual()).toMatchObject({ usuario: 'operador' });
    expect(f.mock.calls[0][0]).toBe('/api/sesion');
    expect(f.mock.calls[0][1].headers['X-Qaso-Usuario']).toBeUndefined();
  });

  it('si la sesión cambió en otra pestaña (409 SESION_CAMBIADA), avisa a la aplicación; un 409 común no', async () => {
    const escucha = vi.fn();
    window.addEventListener(EVENTO_SESION_CAMBIADA, escucha);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(respuesta(409, { ok: false, codigo: 'SESION_CAMBIADA', mensaje: 'La sesión cambió en otra pestaña.' })));
    await api.get('/stock').catch(() => {});
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(respuesta(409, { ok: false, codigo: 'CONFLICTO', mensaje: 'Ya existe.' })));
    await api.post('/productos', {}).catch(() => {});
    window.removeEventListener(EVENTO_SESION_CAMBIADA, escucha);
    expect(escucha).toHaveBeenCalledTimes(1);
  });
});
