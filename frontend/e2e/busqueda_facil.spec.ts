import fs from 'node:fs';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { abrir, CAPTURAS, irA, reiniciarDatos, type PaginaQaso } from './ayuda';

test.describe.configure({ mode: 'serial' });

async function revisar(p: Page, nombre: string) {
  const r = await new AxeBuilder({ page: p }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const problemas = r.violations.map((v) => `${v.id} (${v.impact}): ${v.help} → ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`);
  expect(problemas, `Problemas de accesibilidad en ${nombre}`).toEqual([]);
}

const captura = (p: Page, nombre: string, completa = false) => p.screenshot({ path: path.join(CAPTURAS, `busqueda_${nombre}.png`), fullPage: completa });
const campoProducto = (p: Page) => p.getByLabel('Producto', { exact: true });
const coinciden = (p: Page) => p.getByRole('listbox', { name: 'Productos que coinciden' });
const opcion = (p: Page, nombre: RegExp | string) => p.getByRole('option', { name: nombre });

test.beforeAll(async () => { await reiniciarDatos(); });

test.describe('un novato elige el producto por su nombre', () => {
  let bod: PaginaQaso;
  test.beforeAll(async ({ browser }) => { bod = await abrir(browser, 'bodega1'); });
  test.afterAll(async () => { await bod.context().close(); });

  test('en Movimientos escribe «guan», ve el stock de su bodega y elige con el ratón', async () => {
    await irA(bod, 'Movimientos');
    await campoProducto(bod).pressSequentially('guan');
    const lista = coinciden(bod);
    await expect(lista).toBeVisible();
    const guantes = opcion(bod, /Guantes de nitrilo/);
    await expect(guantes).toContainText('P004');
    await expect(guantes).toContainText('Cajas');
    await expect(guantes).toContainText('Hay 23');
    // Lo que coincide va resaltado
    await expect(guantes.locator('mark').first()).toHaveText('Guan');
    await expect(campoProducto(bod)).toHaveAttribute('aria-expanded', 'true');
    await captura(bod, '01_movimientos_lista');
    await revisar(bod, 'Movimientos con la lista abierta');

    await guantes.click();
    await expect(campoProducto(bod)).toHaveValue('P004');
    await expect(lista).toBeHidden();
    const elegido = bod.locator('#mov-codigo-elegido');
    await expect(elegido).toContainText('Guantes de nitrilo');
    await expect(elegido).toContainText('Hay 23 cajas en Bodega principal');
    // La confirmación queda unida al campo para el lector de pantalla
    await expect(campoProducto(bod)).toHaveAttribute('aria-describedby', /mov-codigo-elegido/);

    await bod.getByLabel('Tipo de movimiento').selectOption('SALIDA');
    await bod.getByLabel('Cantidad').fill('2');
    await bod.getByRole('button', { name: 'Guardar movimiento' }).click();
    await expect(bod.getByRole('status').filter({ hasText: 'Listo: movimiento guardado.' })).toBeVisible();
    await captura(bod, '02_movimientos_guardado');
  });

  test('con el campo vacío aparecen los usados hace poco', async () => {
    await expect(campoProducto(bod)).toHaveValue('');
    await campoProducto(bod).click();
    const recientes = bod.getByRole('listbox', { name: 'Productos usados hace poco' });
    await expect(recientes).toBeVisible();
    await expect(recientes.getByRole('option')).toHaveCount(1);
    await expect(recientes).toContainText('Guantes de nitrilo');
    await bod.keyboard.press('Escape');
    await expect(recientes).toBeHidden();
  });

  test('con el teclado: flechas y Enter; un nombre sin elegir no deja guardar', async () => {
    const campo = campoProducto(bod);
    await campo.fill('');
    await campo.pressSequentially('a');
    // Mientras llegan los resultados se ve la lista anterior: se esperan los 3 productos que tienen una «a»
    await expect(coinciden(bod).getByRole('option')).toHaveCount(3);
    // «a» está en varios productos: el formulario no se envía hasta elegir uno de la lista
    await bod.getByLabel('Cantidad').fill('1');
    await bod.getByRole('button', { name: 'Guardar movimiento' }).click();
    expect(await campo.evaluate((c: HTMLInputElement) => c.validationMessage)).toBe('Elija el producto en la lista de sugerencias.');
    // El navegador no envía un formulario con un campo inválido
    expect(await campo.evaluate((c: HTMLInputElement) => c.form?.checkValidity())).toBe(false);

    await campo.focus();
    await campo.press('ArrowDown');
    await expect(campo).toHaveAttribute('aria-activedescendant', /.+/);
    const primera = coinciden(bod).getByRole('option').first();
    await expect(primera).toHaveAttribute('aria-selected', 'true');
    const nombre = (await primera.locator('.selector-nombre').innerText()).trim();
    await campo.press('Enter');
    await expect(bod.locator('#mov-codigo-elegido')).toContainText(nombre);
    expect(await campo.evaluate((c: HTMLInputElement) => c.validationMessage)).toBe('');
    await campo.fill('');
    await bod.getByLabel('Cantidad').fill('');
  });

  test('con errores de escritura sugiere «¿Quiso decir…?»', async () => {
    const campo = campoProducto(bod);
    await campo.pressSequentially('guantez nitrilo');
    await expect(bod.locator('.selector-encabezado')).toHaveText('No encontramos «guantez nitrilo». ¿Quiso decir «guantes nitrilo»?');
    await expect(opcion(bod, /Guantes de nitrilo/)).toBeVisible();
    await captura(bod, '03_quiso_decir');
    await revisar(bod, 'Movimientos con «¿Quiso decir…?»');
    await campo.fill('');
    await campo.pressSequentially('zzzz');
    await expect(bod.locator('.selector-vacio')).toHaveText('No encontramos productos con «zzzz». Revise lo que escribió o pruebe con otra palabra.');
    await campo.fill('');
  });

  test('en Traslados el stock es el de la bodega de origen', async () => {
    await irA(bod, 'Traslados');
    await bod.getByRole('button', { name: 'Nuevo traslado' }).click();
    await bod.getByLabel('Producto 1', { exact: true }).pressSequentially('nitrilo');
    await expect(opcion(bod, /Guantes de nitrilo/)).toContainText('Hay 21'); // 23 − 2 de la salida de arriba
    await opcion(bod, /Guantes de nitrilo/).click();
    await expect(bod.getByLabel('Producto 1', { exact: true })).toHaveValue('P004');
    await bod.getByRole('button', { name: 'Cancelar' }).click();
  });

  test('en el conteo físico sugiere por nombre, pero sin mostrar el stock (conteo a ciegas)', async () => {
    await irA(bod, 'Conteo físico');
    await bod.getByRole('button', { name: 'Nuevo conteo' }).click();
    await bod.getByRole('button', { name: 'Abrir conteo' }).click();
    await expect(bod.getByRole('heading', { level: 1, name: 'Conteo CF-000001' })).toBeVisible();
    await expect(bod.getByText('Conteo a ciegas: cuente lo que hay en la bodega.')).toBeVisible();
    const campo = campoProducto(bod);
    await campo.pressSequentially('guantes');
    await expect(opcion(bod, /Guantes de nitrilo/)).toBeVisible();
    await expect(coinciden(bod).locator('.selector-stock')).toHaveCount(0);
    await expect(coinciden(bod)).not.toContainText('Hay ');
    await captura(bod, '04_conteo_ciego');
    // Enter elige (es el único) y el segundo Enter suma la lectura
    await campo.press('Enter');
    await expect(campo).toHaveValue('P004');
    await expect(bod.locator('#cf-leido-elegido')).not.toContainText('Hay ');
    // La ayuda del campo sigue unida a él junto con la confirmación
    await expect(campo).toHaveAttribute('aria-describedby', /cf-leido-ayuda/);
    await campo.press('Enter');
    await expect(campo).toHaveValue('');
    await expect(bod.getByLabel('Cantidad contada de P004')).toHaveValue('1');
    await revisar(bod, 'conteo a ciegas con la búsqueda');
  });
});

test.describe('los otros roles y pantallas', () => {
  test('ADMIN ve el stock en el conteo y filtra las órdenes de compra por producto', async ({ browser }) => {
    const admin = await abrir(browser, 'admin');
    await irA(admin, 'Conteo físico');
    await admin.locator('#tabla-conteos').getByRole('button', { name: /CF-000001/ }).click();
    await campoProducto(admin).pressSequentially('guantes');
    await expect(opcion(admin, /Guantes de nitrilo/)).toContainText('Hay 21');

    await irA(admin, 'Órdenes de compra');
    // «Con el producto» está en «Más filtros»
    await admin.getByRole('button', { name: /^Más filtros/ }).click();
    const filtro = admin.getByLabel('Con el producto');
    await filtro.pressSequentially('cinta');
    await expect(opcion(admin, /Cinta aislante/)).toBeVisible();
    // La lista (más ancha que el campo en el computador) no se sale de la pantalla
    const caja = (await admin.locator('.selector-lista').boundingBox())!;
    expect(caja.width).toBeGreaterThanOrEqual(340);
    expect(caja.x + caja.width).toBeLessThanOrEqual(1440);
    expect(await admin.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const pedido = admin.waitForRequest((r) => r.url().includes('/api/ordenes-compra') && new URL(r.url()).searchParams.get('producto') === 'P002');
    await opcion(admin, /Cinta aislante/).click();
    await pedido;
    await expect(admin.locator('#of-producto-elegido')).toContainText('Cinta aislante');
    expect(admin.errores).toEqual([]);
    await admin.context().close();
  });

  test('CONSULTA abre el kardex buscando el producto por su nombre (antes debía saber el código)', async ({ browser }) => {
    const ver = await abrir(browser, 'ver1');
    await irA(ver, 'Kardex');
    await campoProducto(ver).pressSequentially('aceite');
    await expect(opcion(ver, /Aceite/)).toContainText('Hay 8,5');
    await opcion(ver, /Aceite/).click();
    await expect(ver.locator('#kx-codigo-elegido')).toContainText('Hay 8,5 litros en todas las bodegas');
    await ver.getByRole('button', { name: 'Ver kardex' }).click();
    await expect(ver.locator('#tabla-kardex')).toBeVisible();
    // El nombre con HTML se muestra como texto (no se ejecuta)
    expect(await ver.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
    await captura(ver, '05_kardex_consulta', true);
    await revisar(ver, 'Kardex de CONSULTA');
    expect(ver.errores).toEqual([]);
    await ver.context().close();
  });

  test('en el celular la lista cabe en la pantalla y las opciones se tocan con el dedo', async ({ browser }) => {
    const p = await abrir(browser, 'bodega1', { viewport: { width: 375, height: 812 } });
    await p.getByRole('button', { name: 'Menú' }).click();
    await irA(p, 'Movimientos');
    await campoProducto(p).pressSequentially('guantes');
    const guantes = opcion(p, /Guantes de nitrilo/);
    await expect(guantes).toBeVisible();
    const caja = (await coinciden(p).boundingBox())!;
    expect(caja.x).toBeGreaterThanOrEqual(0);
    expect(caja.x + caja.width).toBeLessThanOrEqual(375);
    expect((await guantes.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await captura(p, '06_celular_lista');
    await revisar(p, 'Movimientos en el celular con la lista abierta');
    await guantes.click();
    await expect(p.locator('#mov-codigo-elegido')).toContainText('Guantes de nitrilo');
    await captura(p, '07_celular_elegido');
    expect(p.errores).toEqual([]);
    await p.context().close();
  });
});

// ---------- Medida para la tesis ----------
// Cuenta lo que hace la persona: teclas, toques (clics) y pantallas. Los segundos se estiman con el modelo KLM
// (Keystroke-Level Model, Card, Moran y Newell, 1980), con los tiempos de su tabla: K = 0,28 s por tecla al escribir
// palabras (persona que escribe 40 palabras por minuto) y 0,75 s al escribir códigos, P = 1,1 s para llevar el ratón
// a un sitio, BB = 0,2 s para hacer clic, H = 0,4 s para pasar la mano del teclado al ratón y M = 1,35 s para pensar
// el siguiente paso. A eso se le suma R: lo que la aplicación tardó en responder en esta prueba (medido).
const KLM = { K: 0.28, Kcodigo: 0.75, P: 1.1, BB: 0.2, H: 0.4, M: 1.35 } as const;

class Medida {
  teclas = 0; toques = 0; pantallas = 1; segundosPersona = 0; private inicio = 0; private persona = 0;
  constructor(readonly nombre: string) {}
  empezar() { this.inicio = performance.now(); this.persona = 0; }
  private async hacer(segundos: number, accion: () => Promise<void>) {
    const t = performance.now();
    await accion();
    this.persona += performance.now() - t;
    this.segundosPersona += segundos;
  }
  pensar() { this.segundosPersona += KLM.M; }
  mano() { this.segundosPersona += KLM.H; }
  tocar(l: Locator, pantallaNueva = false) { this.toques++; if (pantallaNueva) this.pantallas++; return this.hacer(KLM.P + KLM.BB, () => l.click()); }
  escribir(l: Locator, texto: string, codigo = false) { this.teclas += texto.length; return this.hacer(texto.length * (codigo ? KLM.Kcodigo : KLM.K), () => l.pressSequentially(texto)); }
  tecla(l: Locator, k: string) { this.teclas++; return this.hacer(KLM.K, () => l.press(k)); }
  /** R: el tiempo que la persona espera a la aplicación (total de la prueba menos lo que tardan las acciones simuladas). */
  terminar() { return { espera: Math.max(0, (performance.now() - this.inicio - this.persona) / 1000) }; }
  linea(espera: number) {
    const total = this.segundosPersona + espera;
    return `${this.nombre.padEnd(58)} ${String(this.teclas).padStart(6)} ${String(this.toques).padStart(6)} ${String(this.pantallas).padStart(9)} ${total.toFixed(1).padStart(10)}`;
  }
}

test('medida: teclas, toques y segundos para encontrar un producto, antes y después', async ({ browser }) => {
  const p = await abrir(browser, 'bodega1');
  const lineas: string[] = [];
  const menu = (texto: string) => p.getByRole('navigation', { name: 'Principal' }).getByRole('link', { name: new RegExp('^' + texto) });

  // 1. Sin saber el código. Antes: el campo solo completaba códigos, así que había que ir a «Buscar», buscar el
  //    nombre, leer el código y volver a Movimientos a escribirlo (esa pantalla sigue igual y se puede repetir hoy).
  await irA(p, 'Movimientos');
  // Se empieza con la mano en el ratón. «Buscar» pone el cursor en su campo y busca mientras se escribe (sin Enter).
  const antes = new Medida('Sin saber el código, ANTES (Buscar → leer → volver)');
  antes.empezar();
  antes.pensar();
  await antes.tocar(menu('Buscar'), true);
  antes.mano();
  await antes.escribir(p.getByLabel('Buscar por código, nombre o grupo'), 'guantes');
  await expect(p.locator('tr[data-codigo="P004"]')).toBeVisible();
  antes.pensar(); // leer el código y recordarlo
  antes.mano();
  await antes.tocar(menu('Movimientos'), true);
  await antes.tocar(campoProducto(p));
  antes.mano();
  await antes.escribir(campoProducto(p), 'P004', true);
  await expect(p.locator('#mov-codigo-elegido')).toContainText('Guantes de nitrilo');
  lineas.push(antes.linea(antes.terminar().espera));
  await campoProducto(p).fill('');

  const despues = new Medida('Sin saber el código, DESPUÉS (escribir el nombre y tocar)');
  despues.empezar();
  despues.pensar();
  await despues.tocar(campoProducto(p));
  despues.mano();
  await despues.escribir(campoProducto(p), 'guan');
  await expect(opcion(p, /Guantes de nitrilo/)).toBeVisible();
  despues.pensar(); // reconocer el producto en la lista
  despues.mano();
  await despues.tocar(opcion(p, /Guantes de nitrilo/));
  await expect(p.locator('#mov-codigo-elegido')).toContainText('Guantes de nitrilo');
  lineas.push(despues.linea(despues.terminar().espera));
  await campoProducto(p).fill('');

  await irA(p, 'Buscar');
  await p.getByLabel('Buscar por código, nombre o grupo').fill('guantez');
  await p.getByLabel('Buscar por código, nombre o grupo').press('Enter');
  await expect(p.getByText('Ningún producto coincide con «guantez».')).toBeVisible();
  lineas.push(`${'Con un error («guantez»), ANTES'.padEnd(58)} ${'Buscar no lo encontraba: había que adivinar la palabra correcta.'}`);
  await irA(p, 'Movimientos');
  const error = new Medida('Con un error («guantez»), DESPUÉS («¿Quiso decir…?»)');
  error.empezar();
  error.pensar();
  await error.tocar(campoProducto(p));
  error.mano();
  await error.escribir(campoProducto(p), 'guantez');
  await expect(p.locator('.selector-encabezado')).toContainText('¿Quiso decir «guantes»?');
  error.pensar();
  error.mano();
  await error.tocar(opcion(p, /Guantes de nitrilo/));
  await expect(p.locator('#mov-codigo-elegido')).toContainText('Guantes de nitrilo');
  lineas.push(error.linea(error.terminar().espera));
  await campoProducto(p).fill('');

  // 3. Quien ya sabe el código no pierde nada: las mismas 4 teclas que antes.
  const experto = new Medida('Sabiendo el código (P004), igual que antes');
  experto.empezar();
  experto.pensar();
  await experto.tocar(campoProducto(p));
  experto.mano();
  await experto.escribir(campoProducto(p), 'P004', true);
  await expect(p.locator('#mov-codigo-elegido')).toContainText('Guantes de nitrilo');
  lineas.push(experto.linea(experto.terminar().espera));

  expect(despues.teclas).toBeLessThan(antes.teclas);
  expect(despues.toques).toBeLessThan(antes.toques);
  expect(despues.segundosPersona).toBeLessThan(antes.segundosPersona);
  expect(experto.teclas).toBe(4);

  const modo = test.info().project.name === 'produccion' ? 'versión de producción' : 'Vite';
  const texto = [
    `Búsqueda fácil, Parte A: medida para la tesis (${new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Bogota' }).format(new Date())}, ${modo}).`,
    'Tarea: poner un producto en el formulario de Movimientos, como BODEGA, empezando en esa pantalla.',
    'Segundos = estimación KLM de la persona (Card, Moran y Newell, 1980) + la espera medida de la aplicación.',
    `Tiempos KLM: K ${KLM.K} s (palabras) y ${KLM.Kcodigo} s (códigos), P ${KLM.P} s, BB ${KLM.BB} s, H ${KLM.H} s, M ${KLM.M} s.`,
    '',
    `${'Caso'.padEnd(58)} ${'Teclas'.padStart(6)} ${'Toques'.padStart(6)} ${'Pantallas'.padStart(9)} ${'Segundos'.padStart(10)}`,
    ...lineas,
    ''
  ].join('\n');
  fs.writeFileSync(path.join(import.meta.dirname, 'resultados', `busqueda_parteA_medida_${test.info().project.name}.txt`), texto, 'utf8');
  console.log(texto);
  expect(p.errores).toEqual([]);
  await p.context().close();
});
