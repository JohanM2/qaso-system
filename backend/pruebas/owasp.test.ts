import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type TestAgent from 'supertest/lib/agent.js';
import { z } from 'zod';
import { crearApp } from '../src/app.js';
import { COOKIE_SESION, type DefRuta } from '../src/http.js';
import { cargarDemo, CLAVES, configPruebas, crearEntorno, expectOk, type Entorno } from './ayuda.js';

type Metodo = 'get' | 'post' | 'put' | 'patch' | 'delete';
const ROL_DE: Record<string, string> = { admin: 'ADMIN', bodega1: 'BODEGA', ver1: 'CONSULTA', plataforma: 'PLATAFORMA' };

let e: Entorno;
const ag: Record<string, TestAgent> = {};
let idProveedor = 0;
let idEmpresaB = 0;
let hoy = '';

beforeAll(async () => {
  e = await crearEntorno();
  hoy = e.deps.reloj.hoy();
  ag.admin = await e.agente('admin');
  await cargarDemo(ag.admin);
  for (const u of ['bodega1', 'ver1', 'plataforma']) ag[u] = await e.agente(u);
  // Datos válidos a los que apuntan las rutas (una segunda bodega, un proveedor, una orden enviada y otra empresa)
  expectOk(await ag.admin.post('/api/bodegas').send({ codigo: 'NORTE', nombre: 'Bodega norte' }), 201);
  idProveedor = expectOk(await ag.admin.post('/api/proveedores').send({ nombre: 'Proveedor de pruebas', nit: '900123456' }), 201).body.id;
  expectOk(await ag.admin.post('/api/ordenes-compra').send({ proveedor: idProveedor, bodega: 'PRINCIPAL', lineas: [{ codigo: 'P001', cantidad: 5, costo: 10 }] }), 201);
  expectOk(await ag.admin.post('/api/ordenes-compra/1/envio'));
  idEmpresaB = expectOk(await ag.plataforma.post('/api/plataforma/empresas').send({
    nombre: 'Empresa B de pruebas',
    administradores: [{ usuario: 'jefe.b', nombre: 'Jefe B', clave: 'TemporalB#2026' }, { usuario: 'jefa.b', nombre: 'Jefa B', clave: 'TemporalB#2026' }]
  }), 201).body.id;
}, 180_000);
afterAll(async () => { await e?.cerrar(); });

const permitida = (d: DefRuta, rol: string) =>
  Array.isArray(d.acceso) ? (d.acceso as readonly string[]).includes(rol) : d.acceso === 'cuenta' || rol !== 'PLATAFORMA';
const quienUsa = (d: DefRuta) => (Array.isArray(d.acceso) && d.acceso.includes('PLATAFORMA') ? 'plataforma' : 'admin');

/** Parámetros válidos de la ruta (apuntan a datos que existen en la empresa de quien consulta). */
const parametrosValidos = (d: DefRuta): Record<string, string> => ({
  codigo: d.ruta.startsWith('/bodegas') ? 'NORTE' : 'P001',
  numero: '1',
  id: d.ruta.startsWith('/plataforma') ? String(idEmpresaB) : String(idProveedor),
  // admin2: si alguna ruta intentara quitarle el rol o desactivarlo, la regla de los 2 administradores lo impide
  usuario: 'admin2',
  archivo: 'respaldo_2026-01-01_00-00-00.json.gz'
});
const rutaCon = (d: DefRuta, valores: Record<string, string>) =>
  '/api' + d.ruta.replace(/:(\w+)/g, (_, k: string) => encodeURIComponent(valores[k] ?? 'X'));

/** Límite de express.json() (app.ts): un cuerpo mayor se rechaza con 413 y el servidor puede cortar la conexión
 *  antes de que el cliente termine de enviarlo (ECONNRESET). Igual con una dirección enorme: Node no acepta
 *  encabezados de más de 16 KB (431) y en producción Nginx responde 414. Las dos cosas son el rechazo esperado. */
const LIMITE_CUERPO = 100 * 1024;
const LIMITE_ENCABEZADOS = 16 * 1024;
async function enviar(a: TestAgent, metodo: Metodo, url: string, cuerpo?: unknown): Promise<request.Response> {
  const pedido = a[metodo](url);
  try {
    return await (cuerpo === undefined ? pedido : pedido.send(cuerpo as object));
  } catch (err) {
    const grande = (cuerpo !== undefined && Buffer.byteLength(JSON.stringify(cuerpo)) > LIMITE_CUERPO) || url.length > LIMITE_ENCABEZADOS;
    if (grande && /ECONNRESET|EPIPE|socket hang up/.test(String((err as Error).message))) {
      return { status: 413, headers: { 'content-type': 'application/json' }, body: { codigo: 'CORTADO_POR_TAMANO' }, text: '' } as unknown as request.Response;
    }
    throw new Error(`${metodo.toUpperCase()} ${url.slice(0, 120)}: ${(err as Error).message}`);
  }
}
/** Pide como un usuario; si alguna ruta le cerró la sesión, vuelve a entrar y repite una vez. */
async function pedir(usuario: string, metodo: Metodo, url: string, cuerpo?: unknown) {
  let r = await enviar(ag[usuario], metodo, url, cuerpo);
  if (r.status === 401) {
    ag[usuario] = await e.agente(usuario);
    r = await enviar(ag[usuario], metodo, url, cuerpo);
  }
  return r;
}

// ---------------------------------------------------------------------------------------------------------------
describe('A01 · Control de acceso: todas las rutas con todos los roles', () => {
  it('cada rol entra solo a las rutas que lo declaran; en las demás recibe 403 SIN_PERMISO', async () => {
    const fallas: string[] = [];
    let revisadas = 0;
    for (const d of e.rutas.rutas) {
      // Públicas: seguridad.test.ts. «cuenta»: la cuenta propia, abierta a cualquier sesión por definición
      if (d.acceso === 'publico' || d.acceso === 'cuenta') continue;
      const url = rutaCon(d, parametrosValidos(d));
      for (const [usuario, rol] of Object.entries(ROL_DE)) {
        const r = await pedir(usuario, d.metodo, url, {});
        const negada = r.status === 403 && r.body?.codigo === 'SIN_PERMISO';
        if (permitida(d, rol) === negada) fallas.push(`${rol} ${d.metodo.toUpperCase()} ${d.ruta}: ${r.status} ${r.body?.codigo ?? ''}`);
        revisadas++;
      }
    }
    expect(fallas).toEqual([]);
    expect(revisadas).toBeGreaterThan(250);
  }, 180_000);

  it('la política de roles: CONSULTA no cambia datos y BODEGA no administra', () => {
    const negocio = e.rutas.rutas.filter((d) => d.acceso !== 'publico' && d.acceso !== 'cuenta');
    const consultaCambia = negocio.filter((d) => d.metodo !== 'get' && permitida(d, 'CONSULTA'));
    expect(consultaCambia.map((d) => `${d.metodo.toUpperCase()} ${d.ruta}`)).toEqual([]);
    const ADMINISTRACION = /^\/(usuarios|ajustes|auditoria|plataforma|respaldos|sistema|empresa\/exportacion)(\/|$)/;
    const bodegaAdministra = negocio.filter((d) => ADMINISTRACION.test(d.ruta) && permitida(d, 'BODEGA'));
    expect(bodegaAdministra.map((d) => `${d.metodo.toUpperCase()} ${d.ruta}`)).toEqual([]);
    const empresaCambia = negocio.filter((d) => d.ruta === '/empresa' && d.metodo !== 'get' && (permitida(d, 'BODEGA') || permitida(d, 'CONSULTA')));
    expect(empresaCambia).toEqual([]);
  });

  it('A09 · los accesos negados quedan en la auditoría, sin decir qué rol tenía permiso', async () => {
    const filas = await e.sql<{ usuario: string; n: number }>(
      "SELECT usuario, COUNT(*) AS n FROM auditoria WHERE accion = 'Acceso denegado' GROUP BY usuario ORDER BY usuario");
    expect(filas.map((f) => f.usuario)).toEqual(expect.arrayContaining(['bodega1', 'plataforma', 'ver1']));
    const r = await pedir('ver1', 'post', '/api/movimientos', {});
    expect(r.body.mensaje).not.toMatch(/ADMIN|BODEGA|CONSULTA|PLATAFORMA/);
  });
});

// ---------------------------------------------------------------------------------------------------------------
/** Cargas hostiles: SQL (también por tiempo), XSS, rutas de archivos, saltos de línea, bytes nulos, plantillas,
 *  fórmulas de Excel, textos enormes y tipos que no son los esperados. */
const CARGAS_TEXTO = [
  "' OR '1'='1", "admin'-- ", '" OR ""="', "'; DROP TABLE productos; -- ", '1 UNION SELECT usuario, hash_clave FROM usuarios -- ',
  "' AND SLEEP(3) -- ", '1) OR SLEEP(3) -- ', "\\' OR 1=1 #",
  '<script>alert(1)</script>', '"><img src=x onerror=alert(1)>', 'javascript:alert(1)',
  '../../../../etc/passwd', '..\\..\\..\\windows\\win.ini', '%2e%2e%2f%2e%2e%2f.env',
  'linea\r\nSet-Cookie: inyectada=1', 'nulo\u0000byte', '‮texto invertido', '${7*7}{{7*7}}<%= 7*7 %>',
  '=HYPERLINK("http://ejemplo.invalid","clic")', 'A'.repeat(5000)
];
const CARGAS_TIPO: unknown[] = [{ $gt: '' }, ['a', 'b'], -1, 0, 1e21, 9007199254740993, true, null];
const POLUCION = JSON.parse('{"__proto__":{"polucion":"si"},"constructor":{"prototype":{"polucion":"si"}}}') as Record<string, unknown>;

/** Campos de texto libre: en la variante «texto libre» solo ellos llevan la carga y lo demás es válido,
 *  así la carga llega de verdad a las consultas en vez de detenerse en la validación. */
const LIBRES_CUERPO = ['nombre', 'motivo', 'observaciones', 'documento', 'direccion', 'contacto', 'valor'];
const LIBRES_CONSULTA = ['texto', 'usuario', 'valor', 'codigo', 'accion'];

const cuerpoValido = () => ({
  codigo: 'P001', nombre: 'Nombre válido', unidad: 'Unidades', grupo: 'General', stockMin: 1, activo: true,
  fecha: hoy, tipo: 'SALIDA', cantidad: 1, stockContado: 1, motivo: 'Conteo físico', observaciones: 'Observación',
  bodega: 'PRINCIPAL', origen: 'PRINCIPAL', destino: 'NORTE', proveedor: idProveedor, orden: 'OC-000001', documento: 'FAC-1',
  lineas: [{ codigo: 'P001', cantidad: 1, costo: 1 }], usuario: 'nuevo.prueba', rol: 'CONSULTA', clave: 'ClaveDePrueba#2026',
  bodegas: ['PRINCIPAL'], codigoBarras: '', direccion: 'Calle 1', telefono: '3001234567', correo: 'ventas@empresa.com',
  nit: '900123456', contacto: 'Ana', valor: 'P001', noContadosEnCero: false, nivelServicio: 95, diasRevision: 7, diasEntrega: 3,
  ordenes: [{ proveedor: idProveedor, lineas: [{ codigo: 'P001', cantidad: 1, costo: 1 }] }],
  administradores: [{ usuario: 'adm.prueba1', nombre: 'Adm uno', clave: 'ClaveDePrueba#2026' }, { usuario: 'adm.prueba2', nombre: 'Adm dos', clave: 'ClaveDePrueba#2026' }]
});
const consultaValida = (): Record<string, unknown> => ({
  bodega: 'PRINCIPAL', proveedor: String(idProveedor), orden: '1', codigo: 'P001', texto: 'P', usuario: 'admin', valor: 'P001',
  estado: 'ABIERTO', desde: '2026-01-01', hasta: hoy, accion: '', tipo: '', dias: '30', periodo: '30'
});

/** Claves de primer nivel de un esquema de Zod (si es un objeto). */
function clavesEsquema(s: unknown): string[] {
  return s instanceof z.ZodObject ? Object.keys(s.shape) : [];
}
function todoCon(claves: string[], p: unknown): Record<string, unknown> {
  const o: Record<string, unknown> = {};
  for (const k of claves) o[k] = p;
  return o;
}
function armarConsulta(o: Record<string, unknown>): string {
  const partes: string[] = [];
  for (const [k, v] of Object.entries(o)) {
    if (Array.isArray(v)) for (const x of v) partes.push(`${k}=${encodeURIComponent(String(x))}`);
    else if (v && typeof v === 'object') for (const [k2, x] of Object.entries(v)) partes.push(`${k}[${encodeURIComponent(k2)}]=${encodeURIComponent(String(x))}`);
    else partes.push(`${k}=${encodeURIComponent(String(v))}`);
  }
  return partes.length ? '?' + partes.join('&') : '';
}

/** Cuántas respuestas hubo de cada código (para la evidencia). */
const estados: Record<string, number> = {};
let msMaximo = 0;
/** Respuesta aceptable ante una carga hostil: sin error 500, sin demora, nunca HTML, sin detalles internos. */
function revisarRespuesta(r: request.Response, ms: number, que: string, fallas: string[]) {
  estados[r.status] = (estados[r.status] ?? 0) + 1;
  msMaximo = Math.max(msMaximo, ms);
  if (r.status >= 500) fallas.push(`${que}: error ${r.status} ${r.body?.codigo ?? ''}`);
  if (ms > 2500) fallas.push(`${que}: tardó ${Math.round(ms)} ms (¿SQL por tiempo?)`);
  const tipo = String(r.headers['content-type'] ?? '');
  if (/text\/html/i.test(tipo)) fallas.push(`${que}: respondió HTML`);
  const texto = /json/i.test(tipo) ? JSON.stringify(r.body) : '';
  if (/ER_[A-Z_]{3,}|SQL syntax|sqlMessage|errno|node_modules|\.ts:\d+|\bat \w+ \(/i.test(texto)) fallas.push(`${que}: muestra detalles internos`);
}

describe('A03 · Inyección: cargas hostiles en todas las rutas', () => {
  it('ninguna carga produce un error 500, una demora de SQL, HTML ni detalles internos', async () => {
    const tablasAntes = await e.sql<{ n: number }>('SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = DATABASE()');
    const fallas: string[] = [];
    let pedidos = 0;
    for (const d of e.rutas.rutas) {
      // Las de la cuenta y la sesión tienen sus pruebas propias (sesion.test.ts, dos_pasos.test.ts): repetir
      // contraseñas equivocadas bloquearía la cuenta, que es justamente lo que deben hacer.
      if (d.acceso === 'publico' || d.acceso === 'cuenta') continue;
      const usuario = quienUsa(d);
      const claves = [...new Set([...clavesEsquema(d.cuerpo), ...Object.keys(cuerpoValido())])];
      const clavesConsulta = [...new Set([...clavesEsquema(d.consulta), ...Object.keys(consultaValida())])];
      for (const p of [...CARGAS_TEXTO, ...CARGAS_TIPO]) {
        // Variante 1: todo hostil (ruta, consulta y cuerpo)
        const url1 = rutaCon(d, todoCon(['codigo', 'numero', 'id', 'usuario', 'archivo'], String(p)) as Record<string, string>) +
          (d.metodo === 'get' ? armarConsulta(todoCon(clavesConsulta, p)) : '');
        const cuerpo1 = d.metodo === 'get' ? undefined : { ...todoCon(claves, p), lineas: [{ codigo: p, cantidad: p, costo: p }], ...POLUCION };
        let ini = performance.now();
        let r = await pedir(usuario, d.metodo, url1, cuerpo1);
        revisarRespuesta(r, performance.now() - ini, `${d.metodo.toUpperCase()} ${d.ruta} [todo] ${JSON.stringify(p).slice(0, 40)}`, fallas);
        pedidos++;
        if (typeof p !== 'string') continue;
        // Variante 2: solo el texto libre es hostil; lo demás, válido (la carga llega a la base de datos)
        const consulta2 = consultaValida();
        for (const k of LIBRES_CONSULTA) consulta2[k] = p;
        const url2 = rutaCon(d, parametrosValidos(d)) + (d.metodo === 'get' ? armarConsulta(consulta2) : '');
        const cuerpo2: Record<string, unknown> = cuerpoValido();
        for (const k of LIBRES_CUERPO) cuerpo2[k] = p;
        ini = performance.now();
        r = await pedir(usuario, d.metodo, url2, d.metodo === 'get' ? undefined : cuerpo2);
        revisarRespuesta(r, performance.now() - ini, `${d.metodo.toUpperCase()} ${d.ruta} [texto libre] ${JSON.stringify(p).slice(0, 40)}`, fallas);
        pedidos++;
      }
    }
    console.info(`Cargas hostiles: ${pedidos} solicitudes a ${e.rutas.rutas.filter((d) => d.acceso !== 'publico' && d.acceso !== 'cuenta').length} rutas · ` +
      `respuestas por código: ${Object.entries(estados).map(([k, v]) => `${k}×${v}`).join(', ')} · la más lenta: ${Math.round(msMaximo)} ms`);
    expect(fallas).toEqual([]);
    expect(pedidos).toBeGreaterThan(2500);

    // Nada se borró ni se dañó, y nadie contaminó los objetos del servidor
    const tablasDespues = await e.sql<{ n: number }>('SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = DATABASE()');
    expect(tablasDespues[0].n).toBe(tablasAntes[0].n);
    expect((await e.sql<{ n: number }>('SELECT COUNT(*) AS n FROM productos'))[0].n).toBeGreaterThan(0);
    expect(({} as Record<string, unknown>).polucion).toBeUndefined();
    expect((Object.prototype as Record<string, unknown>).polucion).toBeUndefined();
    const integridad = await pedir('admin', 'get', '/api/sistema/integridad');
    expect(integridad.body.errores).toEqual([]);
  }, 900_000);

  it('el inicio de sesión resiste las mismas cargas (nunca entra, nunca falla con 500)', async () => {
    const fallas: string[] = [];
    let i = 0;
    for (const p of [...CARGAS_TEXTO, ...CARGAS_TIPO]) {
      for (const cuerpo of [{ usuario: p, clave: p }, { usuario: 'admin', clave: p }, { usuario: p, clave: CLAVES.admin }]) {
        const ini = performance.now();
        // Cada intento desde una IP de documentación distinta: aquí no se prueba el bloqueo (eso está en sesion.test.ts)
        const r = await e.http().post('/api/sesion').set('X-Forwarded-For', `198.51.100.${(i++ % 250) + 1}`).send({ ...cuerpo, ...POLUCION });
        revisarRespuesta(r, performance.now() - ini, `POST /sesion ${JSON.stringify(cuerpo).slice(0, 60)}`, fallas);
        if (r.status === 200) fallas.push(`POST /sesion entró con ${JSON.stringify(cuerpo).slice(0, 60)}`);
      }
    }
    expect(fallas).toEqual([]);
  }, 120_000);

  it('XSS guardado: la API devuelve el texto tal cual y siempre como JSON (la interfaz lo muestra como texto)', async () => {
    const nombre = '<img src=x onerror=alert(1)><script>alert(2)</script>';
    expectOk(await pedir('admin', 'post', '/api/productos', { codigo: 'XSS1', nombre, unidad: 'Unidades', grupo: 'General', stockMin: 0 }), 201);
    const r = await pedir('admin', 'get', '/api/productos/XSS1');
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toMatch(/application\/json/);
    expect(r.text).toContain(nombre);
  });

  it('fórmulas en el CSV: se neutralizan con una comilla antes de llegar a Excel', async () => {
    expectOk(await pedir('admin', 'post', '/api/productos', { codigo: 'CSV1', nombre: '=HYPERLINK("http://ejemplo.invalid","clic")', unidad: 'Unidades', grupo: '+suma', stockMin: 0 }), 201);
    const r = await pedir('admin', 'get', '/api/stock/exportacion');
    expect(r.status).toBe(200);
    expect(r.text).toContain(`"'=HYPERLINK(""http://ejemplo.invalid"",""clic"")"`);
    expect(r.text).toContain(`"'+suma"`);
    expect(r.text).not.toMatch(/(^|,)"?=HYPERLINK/m);
  });

  it('los respaldos no dejan salir de su carpeta (../), ni siquiera al operador', async () => {
    for (const archivo of ['../../../.env', '..%2F..%2F..%2F.env', '....//....//.env', 'respaldo_2026-01-01_00-00-00.json.gz/../../.env', '%00.json.gz']) {
      const r = await pedir('plataforma', 'get', '/api/respaldos/' + encodeURIComponent(archivo));
      expect([400, 404], archivo).toContain(r.status);
      expect(r.text).not.toMatch(/DB_APP_CLAVE|TOTP_CLAVE|DB_MIGRADOR/);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe('A04 · Asignación masiva: campos que nadie debe poder fijar', () => {
  it('un administrador no crea usuarios PLATAFORMA ni de otra empresa, ni con los dos pasos «activos»', async () => {
    const r1 = await pedir('admin', 'post', '/api/usuarios', { usuario: 'masivo.uno', nombre: 'Masivo uno', rol: 'PLATAFORMA', clave: 'ClaveMasiva#2026' });
    expect(r1.status).toBe(400);
    expectOk(await pedir('admin', 'post', '/api/usuarios', {
      usuario: 'masivo.dos', nombre: 'Masivo dos', rol: 'CONSULTA', clave: 'ClaveMasiva#2026',
      idEmpresa: idEmpresaB, id_empresa: idEmpresaB, totpActivo: true, totp_activo: 1, id_usuario: 1, idUsuario: 1
    }), 201);
    const [u] = await e.sql<{ id_empresa: number; id_rol: number; totp_activo: number; id_usuario: number }>(
      "SELECT id_empresa, id_rol, totp_activo, id_usuario FROM usuarios WHERE usuario = 'masivo.dos'");
    expect(u).toMatchObject({ id_empresa: 1, id_rol: 3, totp_activo: 0 });
    expect(u.id_usuario).not.toBe(1);
    const r3 = await pedir('admin', 'put', '/api/usuarios/masivo.dos', { nombre: 'Masivo dos', rol: 'PLATAFORMA', activo: true });
    expect(r3.status).toBe(400);
  });

  it('un producto nuevo queda siempre en la empresa de quien lo crea', async () => {
    expectOk(await pedir('admin', 'post', '/api/productos', {
      codigo: 'MASIVO1', nombre: 'Producto masivo', unidad: 'Unidades', grupo: 'General', stockMin: 0,
      id_empresa: idEmpresaB, idEmpresa: idEmpresaB, id_producto: 1, idProducto: 1
    }), 201);
    const [p] = await e.sql<{ id_empresa: number; id_producto: number }>("SELECT id_empresa, id_producto FROM productos WHERE codigo = 'MASIVO1'");
    expect(p.id_empresa).toBe(1);
    expect(p.id_producto).not.toBe(1);
    expect((await e.sql("SELECT 1 FROM productos WHERE codigo = 'MASIVO1' AND id_empresa = ?", [idEmpresaB])).length).toBe(0);
  });

  it('BODEGA y CONSULTA no se suben el rol', async () => {
    for (const u of ['bodega1', 'ver1']) {
      expect((await pedir(u, 'put', `/api/usuarios/${u}`, { nombre: 'Yo mismo', rol: 'ADMIN', activo: true })).status).toBe(403);
    }
    const [r] = await e.sql<{ id_rol: number }>("SELECT id_rol FROM usuarios WHERE usuario = 'ver1'");
    expect(r.id_rol).toBe(3);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe('A05 · Configuración', () => {
  it('otros sitios no pueden leer la API (sin CORS) y los métodos raros no responden', async () => {
    const r = await pedir('admin', 'get', '/api/stock');
    const desde = await ag.admin.get('/api/stock').set('Origin', 'https://sitio-malicioso.example');
    expect(r.status).toBe(200);
    expect(desde.headers['access-control-allow-origin']).toBeUndefined();
    expect(desde.headers['access-control-allow-credentials']).toBeUndefined();
    const previa = await e.http().options('/api/productos').set('Origin', 'https://sitio-malicioso.example').set('Access-Control-Request-Method', 'POST');
    expect(previa.headers['access-control-allow-origin']).toBeUndefined();
    const traza = await e.http().trace('/api/salud').set('X-Eco', 'valor-de-eco-secreto');
    expect(traza.status).not.toBe(200);
    expect(traza.text).not.toContain('valor-de-eco-secreto');
  });

  it('con la configuración de producción: cookie Secure y sin Swagger ni documento OpenAPI', async () => {
    const cfg = configPruebas({
      NODE_ENV: 'production', COOKIE_SEGURA: 'true', ORIGENES_PERMITIDOS: 'https://qaso.example',
      DOCUMENTACION_API: undefined as unknown as string
    });
    expect(cfg.documentacionApi).toBe(false);
    const p = crearApp(cfg);
    try {
      const r = await request(p.app).post('/api/sesion').send({ usuario: 'ver1', clave: CLAVES.ver1 });
      expect(r.status).toBe(200);
      const cookie = String(r.headers['set-cookie']?.[0] ?? '');
      expect(cookie).toMatch(new RegExp(`^${COOKIE_SESION}=`));
      for (const atributo of [/;\s*Secure/i, /;\s*HttpOnly/i, /;\s*SameSite=Strict/i, /;\s*Path=\/api/i]) expect(cookie).toMatch(atributo);
      expect((await request(p.app).get('/api/docs/')).status).toBe(404);
      expect((await request(p.app).get('/api/openapi.json')).status).toBe(404);
      // Un origen ajeno no puede hacer cambios ni siquiera con la cookie (CSRF), y el error no da detalles
      const ajeno = await request(p.app).post('/api/sesion').set('Origin', 'https://sitio-malicioso.example').send({ usuario: 'ver1', clave: CLAVES.ver1 });
      expect(ajeno.status).toBe(403);
      expect(JSON.stringify(ajeno.body)).not.toMatch(/stack|\.ts:|node_modules/);
    } finally {
      await p.deps.cerrar();
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe('A07 · Autenticación', () => {
  it('fijación de sesión: una cookie puesta antes de entrar no sirve y se reemplaza por una nueva', async () => {
    const inventada = 'A'.repeat(43);
    const r = await e.http().post('/api/sesion').set('Cookie', `${COOKIE_SESION}=${inventada}`).send({ usuario: 'ver1', clave: CLAVES.ver1 });
    expect(r.status).toBe(200);
    const nueva = String(r.headers['set-cookie']?.[0] ?? '').split(';')[0].split('=')[1];
    expect(nueva).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(nueva).not.toBe(inventada);
    expect((await e.http().get('/api/sesion').set('Cookie', `${COOKIE_SESION}=${inventada}`)).status).toBe(401);
  });

  // Va al final: crea su propia aplicación con argon2id de producción (y vuelve a crear la base de pruebas)
  it('no deja saber si un usuario existe por el tiempo de respuesta (argon2id y espera mínima de producción)', async () => {
    const produccion = { ARGON2_MEMORIA_KIB: '19456', ARGON2_ITERACIONES: '2', MAX_INTENTOS_LOGIN: '100' };
    const t = await crearEntorno({ cambios: { ...produccion, ESPERA_MINIMA_FALLO_MS: '300' } });
    // La misma base, sin la espera mínima: así era antes de la corrección (solo se mide, para la evidencia)
    const sinEspera = crearApp(configPruebas({ ...produccion, ESPERA_MINIMA_FALLO_MS: '0' }));
    try {
      let ip = 0;
      const medir = async (app: typeof t.app, n: number) => {
        const intento = async (usuario: string) => {
          const ini = performance.now();
          const r = await request(app).post('/api/sesion').set('X-Forwarded-For', `203.0.113.${(ip++ % 250) + 1}`).send({ usuario, clave: 'NoEsLaClave#2026' });
          return { ms: performance.now() - ini, respuesta: `${r.status} ${JSON.stringify(r.body)}` };
        };
        // Calentamiento (el primer usuario inexistente calcula el hash ficticio)
        for (let i = 0; i < 3; i++) { await intento('admin'); await intento('no.existe.' + i); }
        const existe: number[] = [], noExiste: number[] = [];
        const respuestas = new Set<string>();
        for (let i = 0; i < n; i++) {
          const a = await intento('admin');
          const b = await intento('nadie.' + i);
          existe.push(a.ms); noExiste.push(b.ms);
          respuestas.add(a.respuesta); respuestas.add(b.respuesta);
        }
        const mediana = (x: number[]) => [...x].sort((m, k) => m - k)[Math.floor(x.length / 2)];
        const me = mediana(existe), mn = mediana(noExiste);
        return { me, mn, diferencia: Math.abs(me - mn) / Math.max(me, mn), respuestas };
      };
      const antes = await medir(sinEspera.app, 25);
      const ahora = await medir(t.app, 25);
      console.info(`Inicio de sesión fallido (mediana de 25) · sin espera mínima: usuario que existe ${antes.me.toFixed(1)} ms, ` +
        `que no existe ${antes.mn.toFixed(1)} ms (${(antes.diferencia * 100).toFixed(1)} %) · con espera de 300 ms: ` +
        `${ahora.me.toFixed(1)} ms y ${ahora.mn.toFixed(1)} ms (${(ahora.diferencia * 100).toFixed(1)} %)`);
      expect(ahora.respuestas.size).toBe(1); // la misma respuesta exacta
      expect(ahora.me).toBeGreaterThanOrEqual(300);
      expect(ahora.mn).toBeGreaterThanOrEqual(300);
      expect(ahora.diferencia).toBeLessThan(0.05);
    } finally {
      await sinEspera.deps.cerrar();
      await t.cerrar();
    }
  }, 180_000);
});
