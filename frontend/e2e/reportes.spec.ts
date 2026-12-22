import path from 'node:path';
import { expect, test } from '@playwright/test';
import { abrir, CAPTURAS, irA, reiniciarDatos, type PaginaQaso } from './ayuda';

test.describe.configure({ mode: 'serial' });

let p: PaginaQaso;
test.beforeAll(async ({ browser }) => {
  await reiniciarDatos();
  p = await abrir(browser, 'admin');
  // window.print se reemplaza para contar las impresiones sin abrir el diálogo del navegador
  await p.evaluate(() => { const w = window as unknown as { __impresiones: number }; w.__impresiones = 0; window.print = () => { w.__impresiones++; }; });
  await irA(p, 'Reportes');
  // Las fechas son botones de un toque; los calendarios están en «Otras fechas»
  await p.getByText('Otras fechas', { exact: true }).click();
  await p.getByLabel('Desde').fill('2026-09-01');
});
test.afterAll(async () => { await p?.context().close(); });

const impresiones = () => p.evaluate(() => (window as unknown as { __impresiones: number }).__impresiones);

test('imprimir sin reporte: avisa y no imprime', async () => {
  await p.getByRole('button', { name: 'Imprimir o guardar PDF' }).click();
  await expect(p.locator('.avisos')).toContainText('Primero genere el reporte');
  expect(await impresiones()).toBe(0);
});

test('reporte del período: 9 movimientos, del más reciente al más antiguo', async () => {
  await p.getByRole('button', { name: 'Generar reporte' }).click();
  await expect(p.locator('#contenido #tabla-historial tbody tr')).toHaveCount(9);
  await expect(p.locator('#contenido #tabla-historial tbody tr').first()).toContainText('05/11/2026');
});

test('filtro por producto: solo los 6 movimientos de Guantes', async () => {
  await p.getByLabel('Producto (código o nombre)').fill('guantes');
  await p.getByRole('button', { name: 'Generar reporte' }).click();
  await expect(p.locator('#contenido #tabla-historial tbody tr')).toHaveCount(6);
});

test('imprimir: arma el reporte con período, filtros, totales y autor', async () => {
  await p.getByRole('button', { name: 'Imprimir o guardar PDF' }).click();
  expect(await impresiones()).toBe(1);
  const area = p.locator('#area-impresion');
  await expect(area).toContainText('Período: 01/09/2026 a');
  await expect(area).toContainText('Producto: guantes');
  await expect(area).toContainText('6 movimientos (2 de entrada y 4 de salida)');
  await expect(area).toContainText('Generado por Administrador');
});

test('en impresión solo se ve el reporte, sin menú ni botones', async () => {
  await p.emulateMedia({ media: 'print' });
  await expect(p.locator('#area-impresion')).toBeVisible();
  await expect(p.locator('#raiz')).toBeHidden();
  await p.screenshot({ path: path.join(CAPTURAS, 'reporte_impresion.png'), fullPage: true });
  await p.emulateMedia({ media: 'screen' });
  await expect(p.locator('#area-impresion')).toBeHidden();
});

test('exporta el reporte a CSV', async () => {
  const [descarga] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Descargar para Excel' }).click()]);
  expect(descarga.suggestedFilename()).toMatch(/^Reporte_Movimientos_PRINCIPAL_2026-09-01_\d{4}-\d{2}-\d{2}\.csv$/);
});

test('análisis: ranking P004 (6), P001 (2), P003 (1)', async () => {
  await p.getByLabel('Producto (código o nombre)').fill('');
  await p.getByRole('button', { name: 'Generar análisis' }).click();
  const filas = p.locator('#tabla-ranking tbody tr');
  await expect(filas).toHaveCount(3);
  await expect(filas.nth(0)).toContainText('P004');
  await expect(filas.nth(0).locator('.barra-fila strong')).toHaveText('6');
  await expect(filas.nth(1)).toContainText('P001');
  await expect(filas.nth(2)).toContainText('P003');
});

test('análisis: resumen por grupo con total 4 productos (2 normales, 1 bajo, 1 sin stock)', async () => {
  await expect(p.locator('#tabla-grupos tbody tr')).toHaveCount(3);
  expect((await p.locator('#tabla-grupos tfoot tr').innerText()).replace(/\s+/g, '')).toBe('Total4211');
  expect(await p.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
});

// El respaldo completo (todas las empresas) lo hace el operador de la plataforma (empresas.spec.ts);
// el ADMIN de cada empresa exporta los datos de la suya.
test.describe('Exportación de los datos de la empresa', () => {
  test('el ADMIN descarga los datos de su empresa y no puede otra vez en el mismo minuto', async () => {
    await irA(p, 'Configuración');
    await expect(p.getByRole('button', { name: 'Crear respaldo' })).toHaveCount(0);
    const [descarga] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Descargar los datos' }).click()]);
    expect(descarga.suggestedFilename()).toMatch(/^exportacion_empresa-1_.+\.json\.gz$/);
    await expect(p.getByRole('status').filter({ hasText: 'Archivo descargado' })).toBeVisible();
    await p.getByRole('button', { name: 'Descargar los datos' }).click();
    await expect(p.getByRole('alert')).toContainText('menos de un minuto');
  });

  test('la exportación queda en la auditoría, y el ADMIN ya no hace respaldos completos', async () => {
    const r = await p.evaluate(async () => (await (await fetch('/api/auditoria?accion=Datos%20de%20la%20empresa%20exportados')).json()).filas);
    expect(r).toHaveLength(1);
    expect(r[0].usuario).toBe('admin');
    expect(await p.evaluate(async () => (await fetch('/api/respaldos', { method: 'POST' })).status)).toBe(403);
  });

  test('revisar los datos y verificar el sistema', async () => {
    await p.getByRole('button', { name: 'Revisar los datos' }).click();
    await expect(p.locator('#resultado-integridad')).toContainText('Todo cuadra: no se encontraron problemas.');
    await p.getByRole('button', { name: 'Verificar el sistema' }).click();
    await expect(p.getByRole('status').filter({ hasText: 'Todo bien: la aplicación responde' })).toBeVisible();
    expect(p.errores).toEqual([]);
  });
});

test.describe('Otros roles', () => {
  test('BODEGA no puede crear respaldos', async ({ browser }) => {
    const b = await abrir(browser, 'bodega1');
    const estado = await b.evaluate(async () => (await fetch('/api/respaldos', { method: 'POST' })).status);
    expect(estado).toBe(403);
    await b.context().close();
  });

  test('CONSULTA puede ver el análisis; fechas inválidas dan un error controlado', async ({ browser }) => {
    const c = await abrir(browser, 'ver1');
    await irA(c, 'Reportes');
    await c.getByText('Otras fechas', { exact: true }).click();
    await c.getByLabel('Desde').fill('2026-09-01');
    await c.getByRole('button', { name: 'Generar análisis' }).click();
    await expect(c.locator('#tabla-ranking')).toBeVisible();
    const malo = await c.evaluate(async () => { const r = await fetch('/api/analisis?desde=x'); return [r.status, (await r.json()).ok]; });
    expect(malo).toEqual([400, false]);
    expect(c.errores).toEqual([]);
    await c.context().close();
  });
});
