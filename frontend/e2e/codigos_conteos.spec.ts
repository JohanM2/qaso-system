// Códigos de barras, escáner con la cámara, etiquetas y conteo físico, de punta a punta con la API real.
// Datos de partida (servidor_e2e.ts): en PRINCIPAL P001 = 5, P002 = 0, P003 = 8,5 y P004 = 23 (Guantes de nitrilo);
// ningún producto tiene código de barras. bodega1 trabaja solo en PRINCIPAL.
//
// La cámara se simula: Chromium recibe como "cámara" un video (formato Y4M) con el código de barras
// de un producto, generado en la misma prueba. Así se prueba el escáner real (ZXing en WebAssembly)
// sin un celular. Las etiquetas se fotografían en la pantalla y se vuelven a leer con ZXing.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { chromium, expect, test, type Browser, type Page } from '@playwright/test';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';
import { abrir, CAPTURAS, celdaStock, fila, ingresar, irA, reiniciarDatos, type PaginaQaso } from './ayuda';

test.describe.configure({ mode: 'serial' });

const EAN = '7702004003508';
const RESULTADOS = path.join(import.meta.dirname, 'resultados');
let admin: PaginaQaso, bod: PaginaQaso;
const pedidosExternos: string[] = [];

test.beforeAll(async ({ browser }) => {
  await reiniciarDatos();
  admin = await abrir(browser, 'admin');
  bod = await abrir(browser, 'bodega1');
  for (const p of [admin, bod]) p.on('request', (r) => { if (!/^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(r.url()) && !r.url().startsWith('data:')) pedidosExternos.push(r.url()); });
  const wasm = fs.readFileSync(createRequire(import.meta.url).resolve('zxing-wasm/reader/zxing_reader.wasm'));
  await prepareZXingModule({ overrides: { wasmBinary: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) }, fireImmediately: true });
});
test.afterAll(async () => { await admin?.context().close(); await bod?.context().close(); });

async function revisar(p: Page, nombre: string) {
  const r = await new AxeBuilder({ page: p }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(r.violations.map((v) => `${v.id}: ${v.help} → ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`), nombre).toEqual([]);
}
const aviso = (p: Page) => p.locator('.avisos');
const dialogo = (p: Page, titulo: string | RegExp) => p.getByRole('dialog', { name: titulo });

/** Lee con ZXing los códigos que aparecen en una captura de pantalla. */
async function leerCaptura(png: Buffer): Promise<string[]> {
  return (await readBarcodes(new Uint8Array(png), { tryHarder: true, formats: [] })).map((r) => r.text).sort();
}

test.describe('Código de barras de los productos', () => {
  test('ADMIN lo escribe al editar: el dígito de verificación se revisa antes de enviar', async () => {
    await irA(admin, 'Inventario');
    await fila(admin, 'P004').getByRole('button', { name: 'Editar' }).click();
    const v = dialogo(admin, 'Editar producto P004');
    await v.getByLabel('Código de barras', { exact: true }).fill('7702004003509');
    await expect(v.locator('#ed-barras-ayuda')).toHaveText('El último número del código de barras no cuadra con los demás. Revise que esté bien escrito o escanéelo.');
    await v.getByRole('button', { name: 'Guardar cambios' }).click();
    await expect(v.getByRole('alert')).toContainText('último número del código de barras');
    await v.getByLabel('Código de barras', { exact: true }).fill(EAN);
    await expect(v.locator('#ed-barras-ayuda')).toHaveText('Se imprime como EAN-13.');
    await v.getByRole('button', { name: 'Guardar cambios' }).click();
    await expect(v).toBeHidden();
    await fila(admin, 'P004').getByRole('button', { name: 'Ver' }).click();
    await expect(dialogo(admin, /P004/).locator('.ficha-datos')).toContainText('Código de barras ' + EAN);
    await dialogo(admin, /P004/).getByRole('button', { name: 'Cerrar', exact: true }).first().click();
  });

  test('ADMIN genera un código interno (EAN-13 con prefijo 2009) para un producto sin código', async () => {
    await fila(admin, 'P001').getByRole('button', { name: 'Editar' }).click();
    const v = dialogo(admin, 'Editar producto P001');
    await v.getByRole('button', { name: 'Generar código interno' }).click();
    await expect(v.getByLabel('Código de barras', { exact: true })).toHaveValue('2009000000018');
    await expect(v.locator('#ed-barras-ayuda')).toContainText('Ya quedó guardado.');
    await v.getByRole('button', { name: 'Cancelar' }).click();
  });

  test('con un lector USB (escribe el código y Enter) el campo pasa al código del producto sin enviar el formulario', async () => {
    await irA(bod, 'Movimientos');
    const campo = bod.getByLabel('Producto', { exact: true });
    await campo.fill(EAN);
    await campo.press('Enter');
    await expect(campo).toHaveValue('P004');
    // Debajo del campo se confirma el producto elegido
    await expect(bod.locator('#mov-codigo-elegido')).toContainText('Guantes de nitrilo');
    await expect(bod.locator('.mensaje-exito')).toHaveCount(0); // no se registró nada
  });

  test('Buscar reconoce el código de barras y la dirección del QR abre la ficha', async () => {
    await irA(admin, 'Buscar');
    await admin.getByLabel('Buscar por código, nombre o grupo').fill('2009000000018');
    await admin.getByRole('button', { name: 'Buscar', exact: true }).click();
    await expect(dialogo(admin, /^P001/)).toBeVisible();
    await admin.keyboard.press('Escape');
    await admin.goto('/productos/P004');
    await expect(dialogo(admin, 'P004 — Guantes de nitrilo')).toBeVisible();
    await admin.keyboard.press('Escape');
  });

  test('sin cámara, el escáner explica el problema y deja escribir el código (accesible)', async () => {
    await irA(bod, 'Movimientos');
    await bod.getByRole('button', { name: 'Escanear el producto con la cámara' }).click();
    const v = dialogo(bod, 'Escanear código');
    await expect(v.locator('.mensaje-aviso')).toContainText('cámara');
    await revisar(bod, 'escáner sin cámara');
    await v.getByLabel('Escribir el código').fill(EAN);
    await v.getByRole('button', { name: 'Usar código' }).click();
    await expect(v).toBeHidden();
    await expect(bod.getByLabel('Producto', { exact: true })).toHaveValue('P004');
  });
});

test.describe('Etiquetas', () => {
  let et: Page;
  test.beforeAll(async ({ browser }) => {
    // Fotos nítidas de las etiquetas: 3 píxeles por píxel CSS (unos 288 ppp, como una impresora)
    const ctx = await browser.newContext({ deviceScaleFactor: 3, viewport: { width: 1280, height: 900 }, locale: 'es-CO', timezoneId: 'America/Bogota' });
    et = await ctx.newPage();
    et.on('request', (r) => { if (!/^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(r.url()) && !r.url().startsWith('data:')) pedidosExternos.push(r.url()); });
    await et.goto('/');
    await ingresar(et, 'admin');
  });
  test.afterAll(async () => { await et?.context().close(); });

  test('vista previa en hoja A4: lo impreso se vuelve a leer (código de barras y QR)', async () => {
    const admin = et;
    await admin.goto('/etiquetas?codigos=P004,P001,P002');
    await expect(admin.getByRole('heading', { level: 1, name: 'Etiquetas' })).toBeVisible();
    await expect(admin.locator('#tabla-etiquetas tbody tr')).toHaveCount(3);
    await expect(admin.locator('#tabla-etiquetas tbody tr').nth(2)).toContainText('Sin código: se imprime el código del producto (Code 128)');
    await admin.getByLabel('Copias de P004').fill('2');
    await expect(admin.getByRole('heading', { name: 'Vista previa · 4 etiquetas en 1 hoja' })).toBeVisible();
    await expect(admin.getByRole('button', { name: 'Imprimir (4)' })).toBeEnabled();

    const primera = admin.locator('.vista-etiquetas .etiqueta').first();
    await expect(primera).toContainText('Guantes de nitrilo');
    await expect(primera).toContainText('Empresa principal');
    const leidos = await leerCaptura(await primera.screenshot({ scale: 'device' }));
    // El QR lleva la dirección desde la que se abrió la aplicación (Vite, la versión de producción o el dominio)
    const origen = test.info().project.use.baseURL ?? 'http://127.0.0.1:5174';
    expect(leidos).toEqual([`${origen}/productos/P004`, EAN].sort());
    const sinCodigo = await leerCaptura(await admin.locator('.vista-etiquetas .etiqueta[data-codigo="P002"]').screenshot({ scale: 'device' }));
    expect(sinCodigo).toEqual(['P002', `${origen}/productos/P002`].sort());

    await admin.locator('.vista-etiquetas .hoja-etiquetas').first().screenshot({ path: path.join(CAPTURAS, 'etiquetas_a4.png') });
    await revisar(admin, 'etiquetas');
    // Evidencia: el PDF que saldría al imprimir (tamaños de página definidos con @page)
    await admin.emulateMedia({ media: 'print' });
    await admin.pdf({ path: path.join(RESULTADOS, 'etiquetas_a4.pdf'), preferCSSPageSize: true, printBackground: true });
    await admin.emulateMedia({ media: 'screen' });
  });

  test('formato térmico: una etiqueta de 50 × 25 mm por página', async () => {
    const admin = et;
    await admin.getByLabel(/Impresora térmica/).check();
    await expect(admin.getByRole('heading', { name: 'Vista previa · 4 etiquetas en 4 páginas' })).toBeVisible();
    const t = admin.locator('.vista-etiquetas .etiqueta').first();
    const caja = await t.boundingBox();
    // 50 × 25 mm a 96 px por pulgada
    expect(Math.round(caja!.width)).toBe(Math.round((50 / 25.4) * 96));
    expect(Math.round(caja!.height)).toBe(Math.round((25 / 25.4) * 96));
    expect(await leerCaptura(await t.screenshot({ scale: 'device' }))).toContain(EAN);
    await admin.emulateMedia({ media: 'print' });
    await admin.pdf({ path: path.join(RESULTADOS, 'etiquetas_termica.pdf'), preferCSSPageSize: true, printBackground: true });
    await admin.emulateMedia({ media: 'screen' });
  });

  test('desde una recepción: una etiqueta por unidad recibida', async () => {
    const r = await admin.evaluate(async () => {
      const prv = (await (await fetch('/api/proveedores')).json()).proveedores[0].id;
      const res = await fetch('/api/recepciones', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ proveedor: prv, bodega: 'PRINCIPAL', lineas: [{ codigo: 'P004', cantidad: 3, costo: 1000 }] }) });
      return (await res.json()).numero as string;
    });
    await admin.goto('/etiquetas?recepcion=' + r);
    await expect(admin.getByText(`Una etiqueta por cada unidad recibida en ${r}`)).toBeVisible();
    await expect(admin.getByLabel('Copias de P004')).toHaveValue('3');
  });
});

test.describe('Conteo físico', () => {
  test('BODEGA abre el conteo y cuenta a ciegas, con un lector (Enter) o escribiendo la cantidad', async () => {
    await irA(bod, 'Conteo físico');
    await bod.getByRole('button', { name: 'Nuevo conteo' }).click();
    await bod.getByLabel('Observaciones').fill('Conteo de prueba');
    await bod.getByRole('button', { name: 'Abrir conteo' }).click();
    await expect(aviso(bod)).toContainText('Conteo CF-000001 abierto en la bodega PRINCIPAL.');
    await expect(bod.getByRole('heading', { level: 1, name: 'Conteo CF-000001' })).toBeVisible();
    await expect(bod.getByText('Conteo a ciegas')).toBeVisible();

    const campo = bod.getByLabel('Producto', { exact: true });
    for (let i = 0; i < 3; i++) { await campo.fill('2009000000018'); await campo.press('Enter'); await expect(campo).toHaveValue(''); }
    await expect(bod.getByRole('status').filter({ hasText: 'P001 · Tornillo' })).toBeVisible();
    await campo.fill(EAN);
    await bod.getByLabel('Cantidad (opcional)').fill('20');
    await bod.getByRole('button', { name: 'Sumar' }).click();
    await expect(bod.locator('#tabla-conteo tr[data-codigo="P004"]')).toContainText('1'); // 1 lectura
    await expect(bod.getByLabel('Cantidad contada de P004')).toHaveValue('20');
    await expect(bod.getByLabel('Cantidad contada de P001')).toHaveValue('3');
    // Quien cuenta no ve el stock del sistema
    await expect(bod.locator('#tabla-conteo thead')).not.toContainText('En sistema');
    await expect(bod.locator('#tabla-conteo thead')).not.toContainText('Diferencia');
    await bod.screenshot({ path: path.join(CAPTURAS, 'conteo_ciego.png'), fullPage: true });
    await revisar(bod, 'conteo (BODEGA)');
  });

  test('ADMIN ve las diferencias y lo que falta por contar, y aplica el conteo', async () => {
    await irA(admin, 'Conteo físico');
    await admin.locator('#tabla-conteos').getByRole('button', { name: /CF-000001/ }).click();
    const t = admin.locator('#tabla-conteo');
    await expect(t.locator('tr[data-codigo="P001"]')).toContainText('−2');
    await expect(t.locator('tr[data-codigo="P004"]')).toContainText('−6'); // 23 + 3 recibidas = 26; se contaron 20
    await expect(admin.getByRole('list', { name: 'Productos sin contar' })).toContainText('P003');
    await admin.screenshot({ path: path.join(CAPTURAS, 'conteo_admin.png'), fullPage: true });
    await revisar(admin, 'conteo (ADMIN)');

    await admin.getByRole('button', { name: 'Aplicar conteo…' }).click();
    const v = dialogo(admin, 'Aplicar el conteo CF-000001');
    await expect(v).toContainText('2 ajustes (P001 −2, P004 −6)');
    await v.getByRole('button', { name: 'Aplicar conteo' }).click();
    await expect(aviso(admin)).toContainText('Conteo CF-000001 aplicado: se hicieron 2 ajustes (+0 / −8 unidades).');
    await expect(admin.locator('.ficha-datos')).toContainText('Aplicado');
    await irA(admin, 'Inventario');
    await expect(celdaStock(admin, 'P001')).toHaveText('3');
    await expect(celdaStock(admin, 'P004')).toHaveText('20');
  });
});

test.describe('Cámara simulada', () => {
  let navegador: Browser;
  let video: string;

  test.beforeAll(async () => {
    // 1. Dibuja el código de barras de P004 en un lienzo de 640 × 480 y lo convierte a un video Y4M (YUV 4:2:0)
    const p = admin;
    await p.goto('/etiquetas?codigos=P004');
    const src = await p.locator('.vista-etiquetas .etiqueta-barras').first().getAttribute('src');
    const planos = await p.evaluate(async (fuente) => {
      const img = new Image();
      img.src = fuente!;
      await img.decode();
      const [w, h] = [640, 480];
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const g = c.getContext('2d')!;
      g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
      const ancho = 460, alto = ancho * (img.height / img.width);
      g.drawImage(img, (w - ancho) / 2, (h - alto) / 2, ancho, alto);
      const d = g.getImageData(0, 0, w, h).data;
      const y = new Uint8Array(w * h), u = new Uint8Array((w / 2) * (h / 2)).fill(128), v = new Uint8Array((w / 2) * (h / 2)).fill(128);
      for (let i = 0; i < w * h; i++) y[i] = Math.round(0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]);
      const todo = new Uint8Array(y.length + u.length + v.length);
      todo.set(y); todo.set(u, y.length); todo.set(v, y.length + u.length);
      let s = '';
      for (let i = 0; i < todo.length; i += 0x8000) s += String.fromCharCode(...todo.subarray(i, i + 0x8000));
      return btoa(s);
    }, src);
    const cuadro = Buffer.from(planos, 'base64');
    video = path.join(RESULTADOS, 'artefactos', 'camara_ean13.y4m');
    fs.mkdirSync(path.dirname(video), { recursive: true });
    const partes = [Buffer.from('YUV4MPEG2 W640 H480 F10:1 Ip A1:1 C420jpeg\n')];
    for (let i = 0; i < 10; i++) partes.push(Buffer.from('FRAME\n'), cuadro);
    fs.writeFileSync(video, Buffer.concat(partes));
    // 2. Un Chromium que usa ese video como cámara
    navegador = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-video-capture=${video}`] });
  });
  test.afterAll(async () => { await navegador?.close(); });

  async function conCamara(usuario: string): Promise<Page> {
    // La misma dirección de la configuración (Vite o la versión de producción con sus encabezados)
    const ctx = await navegador.newContext({ baseURL: test.info().project.use.baseURL ?? 'http://127.0.0.1:5174', viewport: { width: 375, height: 812 }, locale: 'es-CO', timezoneId: 'America/Bogota', permissions: ['camera'] });
    const p = await ctx.newPage();
    p.on('request', (r) => { if (!/^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(r.url()) && !r.url().startsWith('data:')) pedidosExternos.push(r.url()); });
    await p.goto('/');
    await ingresar(p, usuario);
    return p;
  }

  test('en Movimientos, la cámara lee el EAN-13 y pone el código del producto', async () => {
    const p = await conCamara('bodega1');
    await p.getByRole('button', { name: 'Menú' }).click();
    await irA(p, 'Movimientos');
    await p.getByRole('button', { name: 'Escanear el producto con la cámara' }).click();
    const v = dialogo(p, 'Escanear código');
    // Con la versión de producción el lector es tan rápido que la ventana puede cerrarse (ya leyó el código)
    // antes de llegar aquí; por eso se espera el video activo o el resultado, y la captura se toma si alcanza.
    const video = v.locator('video[data-estado="activa"]');
    await expect(video.or(p.getByLabel('Producto', { exact: true }).and(p.locator('[value="P004"]')))).toBeVisible();
    if (await video.isVisible()) await p.screenshot({ path: path.join(CAPTURAS, 'escaner_celular.png') });
    await expect(v).toBeHidden({ timeout: 20_000 }); // se cierra solo al leer
    await expect(p.getByLabel('Producto', { exact: true })).toHaveValue('P004');
    await p.context().close();
  });

  test('en el conteo físico, la cámara suma una lectura (y no repite el mismo código enseguida)', async () => {
    const admin2 = await conCamara('admin');
    expect((await admin2.evaluate(async () => (await fetch('/api/conteos', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ bodega: 'PRINCIPAL' }) })).status))).toBe(201);
    await admin2.goto('/conteos?conteo=CF-000002');
    await admin2.getByRole('button', { name: 'Escanear con la cámara' }).click();
    const v = dialogo(admin2, 'Contar Bodega principal');
    await expect(v.getByRole('status')).toContainText('P004 · Guantes de nitrilo', { timeout: 20_000 });
    await v.getByRole('button', { name: 'Terminar' }).click();
    const lecturas = Number(await admin2.locator('#tabla-conteo tr[data-codigo="P004"] td[data-etiqueta="Lecturas"]').innerText());
    // El video repite el mismo cuadro: mientras el código no sale de la cámara, no se vuelve a contar
    expect(lecturas).toBe(1);
    await admin2.screenshot({ path: path.join(CAPTURAS, 'conteo_celular.png'), fullPage: true });
    await revisar(admin2, 'conteo en el celular');
    await admin2.context().close();
  });

  test('ninguna página pidió nada fuera de la aplicación (el .wasm del lector es propio)', async () => {
    expect(pedidosExternos).toEqual([]);
  });
});
