// Panel con indicadores y gráficas, contra la API real (servidor de pruebas, datos de demostración).
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { abrir, CAPTURAS, reiniciarDatos, type PaginaQaso } from './ayuda';

test.describe.configure({ mode: 'serial' });

const OCTUBRE = '/?periodo=rango&desde=2026-10-01&hasta=2026-10-31';
let p: PaginaQaso;

const tarjeta = (pg: Page, id: string) => pg.locator(`[data-indicador="${id}"]`);
async function sinProblemasDeAccesibilidad(pg: Page, nombre: string) {
  const r = await new AxeBuilder({ page: pg }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(r.violations.map((v) => `${v.id}: ${v.help} → ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`), nombre).toEqual([]);
}

test.beforeAll(async ({ browser }) => {
  await reiniciarDatos();
  p = await abrir(browser, 'admin');
  // Una compra directa con costo (P001: 10 × $ 1.000 el 03/10) para tener valores en pesos
  const proveedores = (await (await p.request.get('/api/proveedores')).json()).proveedores as { id: number; nombre: string }[];
  const prv = proveedores.find((x) => x.nombre.startsWith('Distribuidora Andina'))!.id;
  const r = await p.request.post('/api/recepciones', { data: { proveedor: prv, bodega: 'PRINCIPAL', fecha: '2026-10-03', lineas: [{ codigo: 'P001', cantidad: 10, costo: 1000 }] } });
  expect(r.status()).toBe(201);
});
test.afterAll(async () => { await p?.context().close(); });

test('al entrar: últimos 30 días, comparados con los 30 anteriores', async () => {
  await p.goto('/');
  await expect(p.getByRole('heading', { level: 2, name: 'Indicadores del período' })).toBeVisible();
  await expect(p.getByLabel('Período', { exact: true })).toHaveValue('30');
  await expect(p.locator('#panel-rango')).toContainText('(30 días), comparado con el período anterior');
  await expect(p.locator('.indicadores-grupo h3')).toHaveText(['Inventario', 'Movimiento', 'Proveedores']);
});

test('período personalizado: cantidades, variación frente al anterior y la dirección guarda el período', async () => {
  await p.goto(OCTUBRE);
  await expect(p.getByLabel('Período', { exact: true })).toHaveValue('rango');
  await expect(p.getByLabel('Desde')).toHaveValue('2026-10-01');
  await expect(p.locator('#panel-rango')).toContainText('01/10/2026 a 31/10/2026 (31 días), comparado con el período anterior: 31/08/2026 a 30/09/2026');
  await expect(tarjeta(p, 'entradas').locator('.indicador-valor')).toHaveText('48,5');
  // (48,5 − 40) ÷ 40 = 21,25 %
  await expect(tarjeta(p, 'entradas').locator('.indicador-variacion')).toContainText('▲ 21,3 %');
  await expect(tarjeta(p, 'salidas').locator('.indicador-valor')).toHaveText('20');
  await expect(tarjeta(p, 'salidas').locator('.indicador-variacion')).toContainText('▲ 100 %');
  await expect(tarjeta(p, 'salidas').locator('.indicador-variacion .solo-lectores')).toHaveText('Subió 100 % frente al período anterior (10).');
});

test('ADMIN ve los valores en pesos: valor del inventario al costo promedio ponderado y clasificación ABC', async () => {
  // P001 al 31/10: 10 − 5 + 10 = 15 × $ 1.000. P003 y P004 no tienen costo
  await expect(tarjeta(p, 'valor-inventario').locator('.indicador-valor')).toHaveText(/^\$\s15\.000$/);
  await expect(tarjeta(p, 'valor-inventario')).toContainText('2 productos con stock no tienen costo conocido');
  const abc = p.locator('#grafica-abc');
  await expect(abc).toContainText('1 producto con salidas no se clasificó porque no tiene costo');
  await abc.getByRole('button', { name: 'Ver como tabla' }).click();
  await expect(abc.getByRole('button', { name: 'Ver como tabla' })).toHaveAttribute('aria-pressed', 'true');
  await expect(abc.locator('#tabla-abc tbody tr')).toHaveCount(1);
  await expect(abc.locator('#tabla-abc tbody tr')).toContainText('P001');
  await expect(abc.locator('#tabla-abc tbody tr td').first()).toHaveText('A');
});

test('la fórmula de cada indicador se abre con «?»', async () => {
  const boton = p.getByRole('button', { name: 'Cómo se calcula: Exactitud del inventario' });
  await expect(p.locator('#formula-exactitud')).toBeHidden();
  await boton.click();
  await expect(boton).toHaveAttribute('aria-expanded', 'true');
  await expect(p.locator('#formula-exactitud')).toContainText('cuántos coincidieron con la aplicación');
});

test('gráficas: se dibujan y cada una tiene su tabla; las entradas se pueden ver en pesos', async () => {
  await expect(p.locator('.graficas .recharts-surface').first()).toBeVisible();
  const flujo = p.locator('#grafica-flujo');
  await expect(flujo.locator('.recharts-line')).toHaveCount(2);
  await flujo.getByRole('button', { name: 'Pesos' }).click();
  await expect(flujo).toContainText('en pesos (al costo promedio ponderado)');
  await flujo.getByRole('button', { name: 'Ver como tabla' }).click();
  await expect(flujo.locator('#tabla-flujo tbody tr')).toHaveCount(31);
  // Columnas: fecha, entradas, salidas, valor de las entradas, costo de las salidas
  const fila = (fecha: string) => flujo.locator('#tabla-flujo tbody tr', { hasText: fecha }).locator('td');
  await expect(fila('05/10/2026').nth(2)).toHaveText('5');
  await expect(fila('03/10/2026').nth(1)).toHaveText('10');
  await expect(fila('03/10/2026').nth(3)).toHaveText(/^\$\s10\.000$/);
  // La salida del 05/10 sale al costo promedio de ese día: las 10 sin costo del 01/10 tomaron el de la compra del 03/10
  await expect(fila('05/10/2026').nth(4)).toHaveText(/^\$\s5\.000$/);
  await expect(p.locator('#grafica-top')).toContainText('Productos con más salidas');
  await expect(p.locator('#grafica-grupos .leyenda')).toHaveText(/Normal.*Stock bajo.*Sin stock/);
});

test('otra bodega: solo cuenta sus movimientos', async () => {
  await p.getByLabel('Bodega de trabajo').selectOption('NORTE');
  await expect(p.locator('#panel-rango')).toContainText('Bodega: Bodega norte');
  await expect(tarjeta(p, 'entradas').locator('.indicador-valor')).toHaveText('0');
  await expect(tarjeta(p, 'valor-inventario').locator('.indicador-valor')).toHaveText(/^\$\s0$/);
  await p.getByLabel('Bodega de trabajo').selectOption('PRINCIPAL');
});

test('cambiar a un período predefinido actualiza la dirección y los indicadores', async () => {
  await p.getByLabel('Período', { exact: true }).selectOption('7');
  await expect(p).toHaveURL(/\?periodo=7$/);
  await expect(p.locator('#panel-rango')).toContainText('(7 días)');
  await p.getByLabel('Período', { exact: true }).selectOption('rango');
  await p.getByLabel('Desde').fill('2026-11-20');
  await p.getByLabel('Hasta').fill('2026-11-10');
  await expect(p.getByText('La fecha inicial no puede ser posterior a la final.')).toBeVisible();
});

test('accesibilidad y capturas del panel (escritorio y celular)', async ({ browser }) => {
  await p.goto(OCTUBRE);
  await expect(p.locator('#grafica-abc .recharts-surface')).toBeVisible();
  await sinProblemasDeAccesibilidad(p, 'panel en escritorio');
  await p.getByRole('button', { name: 'Cómo se calcula: Rotación del inventario' }).click();
  for (const id of ['grafica-top', 'grafica-grupos', 'grafica-valor']) await p.locator('#' + id).getByRole('button', { name: 'Ver como tabla' }).click();
  await sinProblemasDeAccesibilidad(p, 'panel con fórmula y tablas abiertas');
  await p.goto(OCTUBRE);
  await expect(p.locator('#grafica-abc .recharts-surface')).toBeVisible();
  await p.screenshot({ path: path.join(CAPTURAS, 'panel_escritorio.png'), fullPage: true });
  await p.locator('.indicadores-cuerpo').screenshot({ path: path.join(CAPTURAS, 'indicadores.png') });
  await p.locator('.graficas').screenshot({ path: path.join(CAPTURAS, 'graficas.png') });

  const cel = await abrir(browser, 'admin', { viewport: { width: 390, height: 844 } });
  await cel.goto(OCTUBRE);
  await expect(cel.locator('#grafica-abc .recharts-surface')).toBeVisible();
  await sinProblemasDeAccesibilidad(cel, 'panel en celular');
  expect(await cel.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'el panel no debe desbordarse a lo ancho').toBe(true);
  await cel.screenshot({ path: path.join(CAPTURAS, 'panel_celular.png'), fullPage: true });
  expect(cel.errores).toEqual([]);
  await cel.context().close();
  expect(p.errores).toEqual([]);
});

test('CONSULTA: mismos indicadores de cantidades, sin ningún valor en pesos (ni en la respuesta de la API)', async ({ browser }) => {
  const ver = await abrir(browser, 'ver1');
  const respuesta = ver.waitForResponse((r) => r.url().includes('/api/panel?') && r.url().includes('desde=2026-10-01'));
  await ver.goto(OCTUBRE);
  const cuerpo = await (await respuesta).text();
  expect(cuerpo).not.toMatch(/"valor|"abc"|costo/i);
  await expect(tarjeta(ver, 'salidas').locator('.indicador-valor')).toHaveText('20');
  await expect(ver.locator('#panel-rango')).toContainText('Los valores en pesos solo los ve un administrador.');
  await expect(tarjeta(ver, 'valor-inventario')).toHaveCount(0);
  await expect(ver.locator('#grafica-top .recharts-surface')).toBeVisible();
  await expect(ver.locator('#grafica-abc')).toHaveCount(0);
  await expect(ver.locator('#grafica-valor')).toHaveCount(0);
  await expect(ver.locator('#grafica-flujo').getByRole('button', { name: 'Pesos' })).toHaveCount(0);
  await ver.screenshot({ path: path.join(CAPTURAS, 'panel_consulta.png'), fullPage: true });
  expect(ver.errores).toEqual([]);
  await ver.context().close();
});
