// Aplicación fácil para usuarios nuevos. Una empresa recién creada sigue los primeros pasos de principio a
// fin; las listas vacías dicen qué hacer; el glosario, los términos marcados y el «¿Cómo funciona?» se usan con el
// ratón, con el teclado y en el celular; los mensajes de error dicen qué hacer. Con capturas y revisión de axe.
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { abrir, CAPTURAS, ingresar, irA, reiniciarDatos, type PaginaQaso } from './ayuda';

test.describe.configure({ mode: 'serial' });

const TEMPORAL = 'Temporal#2026';
const DEFINITIVA = 'Definitiva#2026';

async function revisar(p: Page, nombre: string) {
  const r = await new AxeBuilder({ page: p }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const problemas = r.violations.map((v) => `${v.id} (${v.impact}): ${v.help} → ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`);
  expect(problemas, `Problemas de accesibilidad en ${nombre}`).toEqual([]);
}

const pasos = (p: Page) => p.locator('section.primeros-pasos');
const captura = (p: Page, nombre: string, completa = true) => p.screenshot({ path: path.join(CAPTURAS, `${nombre}.png`), fullPage: completa });

/** La burbuja abierta de un término queda completa dentro de la ventana. */
async function burbujaDentro(p: Page) {
  const burbuja = p.locator('.termino-burbuja:popover-open');
  await expect(burbuja).toBeVisible();
  const caja = (await burbuja.boundingBox())!;
  const ventana = p.viewportSize()!;
  expect(caja.x).toBeGreaterThanOrEqual(0);
  expect(caja.y).toBeGreaterThanOrEqual(0);
  expect(caja.x + caja.width).toBeLessThanOrEqual(ventana.width);
  expect(caja.y + caja.height).toBeLessThanOrEqual(ventana.height);
  return burbuja;
}

test.beforeAll(async () => { await reiniciarDatos(); });

test.describe('una empresa nueva sigue los primeros pasos', () => {
  let jefe: PaginaQaso;

  test.beforeAll(async ({ browser }) => {
    // El operador crea la empresa (por la API, ya probada en empresas.spec.ts)
    const plat = await abrir(browser, 'plataforma');
    const estado = await plat.evaluate(async (clave) => (await fetch('/api/plataforma/empresas', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nombre: 'Tienda Nueva (prueba)',
        administradores: [{ usuario: 'ana.nueva', nombre: 'Ana Nueva', clave }, { usuario: 'beto.nuevo', nombre: 'Beto Nuevo', clave }]
      })
    })).status, TEMPORAL);
    expect(estado).toBe(201);
    await plat.context().close();

    jefe = await abrir(browser);
    await ingresar(jefe, 'ana.nueva', TEMPORAL, null);
    await jefe.getByLabel('Contraseña actual').fill(TEMPORAL);
    await jefe.getByLabel('Nueva contraseña', { exact: true }).fill(DEFINITIVA);
    await jefe.getByLabel('Confirmar nueva contraseña').fill(DEFINITIVA);
    await jefe.getByRole('button', { name: 'Actualizar contraseña' }).click();
    await expect(jefe.getByRole('heading', { level: 1, name: 'Panel' })).toBeVisible();
  });
  test.afterAll(async () => { await jefe?.context().close(); });

  test('el Panel muestra los primeros pasos, sin nada hecho todavía', async () => {
    await expect(pasos(jefe)).toBeVisible();
    await expect(pasos(jefe)).toHaveAttribute('data-primeros-pasos', '0/4');
    await expect(pasos(jefe).getByRole('heading', { name: 'Primeros pasos' })).toBeVisible();
    await expect(pasos(jefe).getByRole('progressbar')).toHaveAttribute('aria-valuetext', '0 de 4 pasos listos');
    await expect(pasos(jefe).locator('li strong')).toHaveText([
      'Complete los datos de su empresa', 'Cree su primer producto', 'Registre la primera entrada', 'Mire cómo quedó el inventario'
    ]);
    // El primer paso pendiente tiene el botón principal
    await expect(pasos(jefe).locator('li.paso-siguiente').getByRole('link')).toHaveText('Ir a Mi empresa');
    await captura(jefe, '01_primeros_pasos', false);
    await revisar(jefe, 'Panel con los primeros pasos');
    expect(jefe.errores).toEqual([]);
  });

  test('las listas vacías dicen qué hacer y llevan al lugar indicado', async () => {
    await irA(jefe, 'Inventario');
    const vacio = jefe.getByRole('status').filter({ hasText: 'Todavía no hay productos' });
    await expect(vacio).toContainText('Cree el primero para empezar a llevar el inventario.');
    await captura(jefe, '02_inventario_vacio', false);
    await irA(jefe, 'Proveedores');
    await expect(jefe.getByText('Todavía no hay proveedores. Agregue el primero en «Nuevo proveedor»')).toBeVisible();
    await irA(jefe, 'Traslados');
    await expect(jefe.getByText(/primero debe haber al menos dos bodegas/)).toBeVisible();
    await irA(jefe, 'Pedido sugerido');
    await expect(jefe.getByText(/Todavía no hay productos con salidas/)).toBeVisible();
    await irA(jefe, 'Inventario');
    await vacio.getByRole('link', { name: 'Crear producto' }).click();
    await expect(jefe.getByRole('heading', { level: 1, name: 'Nuevo producto' })).toBeVisible();
  });

  test('crea el producto, registra su entrada y mira el inventario', async () => {
    // Hasta que llegan las unidades y los grupos, el navegador no deja enviar el formulario (campos obligatorios)
    await expect(jefe.getByLabel('Unidad de medida')).toHaveValue('Unidades');
    await jefe.getByLabel('Código', { exact: true }).fill('T001');
    await jefe.getByLabel('Nombre').fill('Tornillo de prueba');
    await jefe.getByLabel('Stock mínimo', { exact: true }).fill('5');
    await jefe.getByRole('button', { name: 'Registrar producto' }).click();
    const listo = jefe.getByRole('status').filter({ hasText: 'Listo: producto creado.' });
    await expect(listo).toBeVisible();
    await listo.getByRole('link', { name: 'Registrar su entrada' }).click();

    await expect(jefe.getByRole('heading', { level: 1, name: 'Movimientos' })).toBeVisible();
    await jefe.getByLabel('Producto', { exact: true }).fill('T001');
    await jefe.getByLabel('Cantidad').fill('12');
    await jefe.getByRole('button', { name: 'Guardar movimiento' }).click();
    const guardado = jefe.getByRole('status').filter({ hasText: 'Listo: movimiento guardado.' });
    await expect(guardado).toBeVisible();
    await guardado.getByRole('link', { name: 'Ver inventario' }).click();
    await expect(jefe.locator('tr[data-codigo="T001"] td.celda-stock')).toHaveText('12');

    await irA(jefe, 'Panel');
    await expect(pasos(jefe)).toHaveAttribute('data-primeros-pasos', '3/4');
    await expect(pasos(jefe).locator('li.paso-hecho strong')).toHaveText(['Cree su primer producto', 'Registre la primera entrada', 'Mire cómo quedó el inventario']);
    await captura(jefe, '03_primeros_pasos_avance', false);
  });

  test('al completar los datos de la empresa termina; se puede cerrar y volver a abrir desde la Ayuda', async () => {
    await pasos(jefe).getByRole('link', { name: 'Ir a Mi empresa' }).click();
    await expect(jefe.getByRole('heading', { level: 1, name: 'Mi empresa' })).toBeVisible();
    await jefe.getByLabel('Teléfono').fill('601 555 1234');
    await jefe.getByRole('button', { name: 'Guardar cambios' }).click();
    await expect(jefe.getByRole('status').filter({ hasText: /Datos de la empresa actualizados|Listo/ })).toBeVisible();

    await irA(jefe, 'Panel');
    await expect(pasos(jefe)).toHaveAttribute('data-primeros-pasos', '4/4');
    await expect(pasos(jefe).getByRole('heading', { name: '¡Listo! Ya sabe lo básico' })).toBeVisible();
    await captura(jefe, '04_primeros_pasos_listos', false);
    await pasos(jefe).getByRole('button', { name: 'Cerrar' }).click();
    await expect(pasos(jefe)).toHaveCount(0);
    await jefe.reload();
    await expect(jefe.getByRole('heading', { level: 1, name: 'Panel' })).toBeVisible();
    await expect(pasos(jefe)).toHaveCount(0);

    await irA(jefe, 'Ayuda');
    await jefe.getByRole('button', { name: 'Ver los primeros pasos en el Panel' }).click();
    await expect(jefe.getByRole('heading', { level: 1, name: 'Panel' })).toBeVisible();
    await expect(pasos(jefe)).toBeVisible();
    expect(jefe.errores).toEqual([]);
  });
});

test.describe('glosario, términos y «¿Cómo funciona?»', () => {
  let p: PaginaQaso;
  test.beforeAll(async ({ browser }) => { p = await abrir(browser, 'admin'); });
  test.afterAll(async () => { await p?.context().close(); });

  test('una empresa que ya trabaja no ve los primeros pasos', async () => {
    await expect(p.getByRole('heading', { level: 1, name: 'Panel' })).toBeVisible();
    await expect(pasos(p)).toHaveCount(0);
  });

  test('«¿Cómo funciona esta pantalla?» empieza plegado y se abre con el teclado', async () => {
    await irA(p, 'Movimientos');
    const guia = p.locator('details[data-guia="movimientos"]');
    await expect(guia).not.toHaveAttribute('open', '');
    // Al cambiar de pantalla, Marco.tsx lleva el foco al título en el siguiente cuadro: se espera a que pase (si no,
    // a veces le quitaba el foco al «summary» justo antes del Enter; se vio con la versión de producción)
    await expect(p.locator('#titulo-pagina')).toBeFocused();
    await guia.locator('summary').focus();
    await p.keyboard.press('Enter');
    await expect(guia).toHaveAttribute('open', '');
    await expect(guia.locator('li')).toHaveCount(4);
    await expect(guia).toContainText('Si el stock no coincide con lo que de verdad hay, haga un ajuste');
    await captura(p, '05_como_funciona', false);
    await revisar(p, 'Movimientos con la guía abierta');
  });

  test('un término marcado muestra su significado y lleva a la Ayuda', async () => {
    const termino = p.locator('.pagina-descripcion').getByRole('button', { name: 'bodega' });
    await termino.click();
    const burbuja = await burbujaDentro(p);
    await expect(burbuja).toContainText('Lugar donde se guarda la mercancía');
    await captura(p, '06_termino_burbuja', false);
    await revisar(p, 'burbuja de un término abierta');
    // Escape la cierra y el foco sigue en el término
    await p.keyboard.press('Escape');
    await expect(burbuja).toBeHidden();
    await termino.click();
    await p.locator('.termino-burbuja:popover-open').getByRole('link', { name: 'Ver en la Ayuda' }).click();
    await expect(p.getByRole('heading', { level: 1, name: 'Ayuda' })).toBeVisible();
    await expect(p.locator('#bodega')).toHaveClass(/resaltado/);
    await expect(p.locator('#bodega')).toBeFocused();
  });

  test('el «?» junto a un campo explica la palabra', async () => {
    await irA(p, 'Movimientos');
    await p.getByRole('button', { name: '¿Qué es «Entrada»?' }).click();
    await expect(await burbujaDentro(p)).toContainText('Mercancía que llega a una bodega');
    await p.getByLabel('Tipo de movimiento').selectOption('SALIDA');
    await expect(p.getByRole('button', { name: '¿Qué es «Salida»?' })).toBeVisible();
  });

  test('la Ayuda busca en el glosario y muestra cómo funciona cada pantalla', async () => {
    await irA(p, 'Ayuda');
    await p.getByLabel('Buscar una palabra').fill('minimo');
    await expect(p.locator('#glosario-resultado')).toContainText('encontrad');
    await expect(p.locator('.glosario-termino').first()).toContainText('Stock mínimo');
    await p.getByLabel('Buscar una palabra').fill('existencias');
    await expect(p.locator('.glosario-termino').first()).toContainText('Stock');
    await p.getByLabel('Buscar una palabra').fill('');
    await p.locator('[data-guia-ayuda="traslados"] summary').click();
    await expect(p.locator('[data-guia-ayuda="traslados"]').getByRole('link', { name: 'Ir a Traslados' })).toBeVisible();
    await captura(p, '07_ayuda');
    await revisar(p, 'Ayuda');
    expect(p.errores).toEqual([]);
  });

  test('los mensajes de error dicen qué hacer', async () => {
    await irA(p, 'Movimientos');
    await p.getByLabel('Tipo de movimiento').selectOption('SALIDA');
    await p.getByLabel('Producto', { exact: true }).fill('P004');
    await p.getByLabel('Cantidad').fill('9999');
    await p.getByRole('button', { name: 'Guardar movimiento' }).click();
    await expect(p.getByRole('alert')).toHaveText(/^No alcanza el stock: hay [\d.,]+ y quiere sacar 9999\. Escriba una cantidad menor o registre primero la entrada\.$/);
    await p.getByLabel('Producto', { exact: true }).fill('NO-EXISTE');
    await p.getByLabel('Cantidad').fill('1');
    await p.getByRole('button', { name: 'Guardar movimiento' }).click();
    await expect(p.getByRole('alert')).toContainText('No hay ningún producto con ese código. Revise el código o créelo en «Nuevo producto».');
    await captura(p, '08_mensaje_error', false);
  });
});

test.describe('en el celular', () => {
  test('los términos, la guía y la Ayuda caben en la pantalla', async ({ browser }) => {
    const p = await abrir(browser, 'admin', { viewport: { width: 375, height: 812 } });
    await p.goto('/productos/nuevo');
    await p.getByRole('button', { name: '¿Qué es «Stock mínimo»?' }).click();
    await burbujaDentro(p);
    await captura(p, '09_celular_termino', false);
    await revisar(p, 'Nuevo producto en el celular con un término abierto');
    await p.keyboard.press('Escape');
    await p.goto('/ayuda');
    await expect(p.getByRole('heading', { level: 1, name: 'Ayuda' })).toBeVisible();
    // Nada se sale de la pantalla a lo ancho
    expect(await p.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    await captura(p, '10_celular_ayuda', false);
    await revisar(p, 'Ayuda en el celular');
    expect(p.errores).toEqual([]);
    await p.context().close();
  });
});
