// Importar productos desde Excel y kardex valorizado, de principio a fin, como lo haría una
// persona: descargar la plantilla, subir un archivo con errores, corregirlo, importar, vender y ver el kardex.
// Con capturas (mejora_*.png) y revisión de axe.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { abrir, CAPTURAS, fila, irA, reiniciarDatos } from './ayuda';

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => { await reiniciarDatos(); });

async function revisar(p: Page, nombre: string) {
  const r = await new AxeBuilder({ page: p }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const problemas = r.violations.map((v) => `${v.id} (${v.impact}): ${v.help} → ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`);
  expect(problemas, `Problemas de accesibilidad en ${nombre}`).toEqual([]);
}
const captura = (p: Page, nombre: string) => p.screenshot({ path: path.join(CAPTURAS, `mejora_${nombre}.png`), fullPage: true });

const TITULOS = 'Código;Nombre;Unidad;Grupo;Stock mínimo;Código de barras;Cantidad inicial;Costo por unidad;Bodega';
/** Un CSV como lo guarda Excel en español en Windows: punto y coma, Windows-1252 y decimales con coma. */
const csv = (filas: string[]) => ({ name: 'productos.csv', mimeType: 'text/csv', buffer: Buffer.from([TITULOS, ...filas].join('\r\n') + '\r\n', 'latin1') });
const hoyBogota = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });

test('el administrador importa sus productos desde Excel, vende y revisa el kardex valorizado', async ({ browser }) => {
  const p = await abrir(browser, 'admin');
  await irA(p, 'Importar productos');
  await expect(p.getByRole('heading', { level: 1, name: 'Importar productos' })).toBeVisible();
  await expect(p.getByRole('button', { name: /^Importar/ })).toHaveCount(0);

  // 1. La plantilla se descarga; subida tal cual (solo títulos), dice qué hacer
  const [descarga] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Descargar plantilla' }).click()]);
  expect(descarga.suggestedFilename()).toBe('Plantilla_productos_QASO.xlsx');
  const plantilla = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'qaso-plantilla-')), 'Plantilla_productos_QASO.xlsx');
  await descarga.saveAs(plantilla);
  const archivo = p.getByLabel('Archivo de Excel');
  await archivo.setInputFiles(plantilla);
  await p.getByRole('button', { name: 'Revisar', exact: true }).click();
  await expect(p.getByRole('alert')).toHaveText('El archivo solo tiene los títulos. Escriba un producto por fila, desde la segunda fila.');

  // 2. Un archivo con un código que ya existe y un número mal escrito: cada fila dice qué corregir y no se puede importar
  await archivo.setInputFiles(csv(['IMP-01;Jabón líquido 1 litro;Unidades;Aseo;5;;24;8.500;', 'P001;Ya existe;;;;;;;', 'IMP-02;Detergente;;;diez;;;;']));
  await p.getByRole('button', { name: 'Revisar', exact: true }).click();
  await expect(p.getByText('2 filas tienen errores. Corríjalos en el archivo, guárdelo y vuelva a tocar «Revisar».')).toBeVisible();
  await expect(p.getByRole('checkbox', { name: 'Mostrar solo las filas con errores o avisos' })).toBeChecked();
  const tabla = p.getByRole('region', { name: 'Revisión de cada fila del archivo' });
  await expect(tabla.getByText('Ya hay un producto con el código P001. Quítelo del archivo o cámbiele el código.')).toBeVisible();
  await expect(tabla.getByText('El stock mínimo no es un número. Escríbalo solo con números, por ejemplo 10 o 2,5.')).toBeVisible();
  await expect(tabla.getByText('IMP-01')).toHaveCount(0);
  await expect(p.getByRole('button', { name: 'Importar 3 productos' })).toBeDisabled();
  await revisar(p, 'revisión con errores');
  await captura(p, 'importar_errores');

  // 3. Corregido: listo para importar, con el resumen y el valor inicial
  await archivo.setInputFiles(csv(['IMP-01;Jabón líquido 1 litro;Unidades;Aseo;5;;24;8.500;', 'IMP-02;Detergente en polvo;Kilogramos;Aseo;;;10;1.200,50;norte', 'IMP-03;Escoba;;Aseo;;;;;']));
  await p.getByRole('button', { name: 'Revisar', exact: true }).click();
  await expect(p.getByText('El archivo está listo: ninguna fila tiene errores.')).toBeVisible();
  const resumen = p.getByLabel('Resumen de la revisión');
  await expect(resumen).toContainText('Productos en el archivo3');
  await expect(resumen.getByText(/216\.005/)).toBeVisible();
  await expect(p.getByText('Se va a crear el grupo Aseo.')).toBeVisible();
  await expect(p.getByRole('checkbox', { name: 'Mostrar solo las filas con errores o avisos' })).not.toBeChecked();
  await expect(tabla.locator('tbody tr')).toHaveCount(3);
  await captura(p, 'importar_listo');

  // 4. Importar pide confirmación y crea todo
  await p.getByRole('button', { name: 'Importar 3 productos' }).click();
  const dialogo = p.getByRole('dialog', { name: '¿Importar los productos?' });
  await expect(dialogo).toContainText('Se van a crear 3 productos y 2 entradas de su cantidad inicial');
  await revisar(p, 'confirmación de la importación');
  await dialogo.getByRole('button', { name: 'Sí, importar' }).click();
  await expect(p.getByText('Listo: se crearon 3 productos; 2 con cantidad inicial.')).toBeVisible();
  await captura(p, 'importar_hecho');
  await p.getByRole('link', { name: 'Ver inventario' }).click();
  await expect(fila(p, 'IMP-01').locator('td.celda-stock')).toContainText('24');

  // 5. Se venden 5; el kardex se abre desde la ficha del producto
  const venta = await p.request.post('/api/movimientos', { data: { codigo: 'IMP-01', fecha: hoyBogota(), tipo: 'SALIDA', cantidad: 5 } });
  expect(venta.status()).toBe(201);
  await p.reload();
  await fila(p, 'IMP-01').getByRole('button', { name: 'Ver' }).click();
  await p.getByRole('dialog').getByRole('link', { name: 'Kardex' }).click();
  await expect(p.getByRole('heading', { level: 1, name: 'Kardex' })).toBeVisible();
  await expect(p).toHaveURL(/\/kardex\?codigo=IMP-01/);
  const k = p.locator('#tabla-kardex');
  await expect(k).toBeVisible();
  await expect(k.getByRole('columnheader', { name: 'Costo promedio' })).toBeVisible();
  await expect(k.locator('tbody tr').nth(1)).toContainText('Inventario inicial (importación)');
  await expect(k.locator('tbody tr').nth(1)).toContainText('204.000');
  await expect(k.locator('tbody tr').nth(2)).toContainText('42.500');
  await expect(k.locator('tfoot')).toContainText('161.500');
  await expect(p.getByLabel('Resumen del kardex')).toContainText('Valor final$ 161.500');
  await revisar(p, 'kardex con pesos');
  await captura(p, 'kardex_admin');

  // 6. Se descarga para Excel
  const [csvKardex] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Descargar para Excel' }).click()]);
  expect(csvKardex.suggestedFilename()).toMatch(/^Kardex_IMP-01_\d{4}-\d{2}-01_a_\d{4}-\d{2}-\d{2}\.csv$/);
  expect(p.errores).toEqual([]);
  await p.context().close();
});

test('BODEGA y CONSULTA ven el kardex solo en cantidades y no pueden importar', async ({ browser }) => {
  for (const usuario of ['bodega1', 'ver1']) {
    const p = await abrir(browser, usuario);
    const menu = p.getByRole('navigation', { name: 'Principal' });
    await expect(menu.getByRole('link', { name: 'Importar productos' })).toHaveCount(0);
    await expect(menu.getByRole('link', { name: 'Kardex' })).toBeVisible();
    await p.goto('/productos/importar');
    await expect(p.getByRole('heading', { level: 1, name: 'Sin permiso' })).toBeVisible();

    await p.goto('/kardex');
    await expect(p.getByText('Escriba el nombre o el código de un producto, elíjalo y toque «Ver kardex».')).toBeVisible();
    await p.getByLabel('Producto', { exact: true }).fill('IMP-01');
    await p.getByRole('button', { name: 'Ver kardex' }).click();
    const k = p.locator('#tabla-kardex');
    await expect(k).toBeVisible();
    await expect(k).not.toContainText('$');
    await expect(k.getByRole('columnheader', { name: 'Saldo (Unidades)' })).toBeVisible();
    await expect(p.getByLabel('Resumen del kardex')).not.toContainText('Valor');
    await expect(p.getByRole('button', { name: 'Descargar para Excel' })).toHaveCount(usuario === 'bodega1' ? 1 : 0);
    await revisar(p, 'kardex de ' + usuario);
    if (usuario === 'ver1') await captura(p, 'kardex_consulta');
    expect(p.errores).toEqual([]);
    await p.context().close();
  }
});

test('celular: la importación y el kardex caben en la pantalla', async ({ browser }) => {
  const p = await abrir(browser, 'admin', { viewport: { width: 390, height: 844 } });
  await p.goto('/kardex?codigo=IMP-01');
  await expect(p.locator('#tabla-kardex')).toBeVisible();
  expect(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await revisar(p, 'kardex en el celular');
  await captura(p, 'celular_kardex');
  await p.goto('/productos/importar');
  await p.getByLabel('Archivo de Excel').setInputFiles(csv(['CEL-1;Producto del celular;;;;;3;100;', 'P002;Repetido;;;;;;;']));
  await p.getByRole('button', { name: 'Revisar', exact: true }).click();
  await expect(p.getByText('Una fila tiene errores.', { exact: false })).toBeVisible();
  expect(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await revisar(p, 'importación en el celular');
  await captura(p, 'celular_importar');
  await p.context().close();
});
