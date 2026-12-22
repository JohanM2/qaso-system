// Accesibilidad (axe, WCAG 2.1 A y AA) de cada pantalla, en escritorio y celular, y capturas de evidencia.
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { abrir, CAPTURAS, fila, reiniciarDatos } from './ayuda';

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => { await reiniciarDatos(); });

async function revisar(p: Page, nombre: string) {
  const r = await new AxeBuilder({ page: p }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const problemas = r.violations.map((v) => `${v.id} (${v.impact}): ${v.help} → ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`);
  expect(problemas, `Problemas de accesibilidad en ${nombre}`).toEqual([]);
}

const PANTALLAS: [string, string, string?][] = [
  ['Panel', '/'],
  ['Nuevo producto', '/productos/nuevo'],
  ['Movimientos', '/movimientos'],
  ['Inventario', '/inventario'],
  ['Reportes', '/reportes'],
  ['Buscar', '/buscar'],
  ['Usuarios', '/usuarios'],
  ['Auditoría', '/auditoria'],
  ['Configuración', '/configuracion'],
  ['Mi cuenta', '/cuenta'],
  ['Traslados', '/traslados'],
  ['Bodegas', '/bodegas'],
  ['Órdenes de compra', '/compras'],
  ['Recepciones', '/recepciones'],
  ['Proveedores', '/proveedores'],
  ['Mi empresa', '/empresa'],
  ['Conteo físico', '/conteos'],
  ['Etiquetas', '/etiquetas'],
  ['Importar productos', '/productos/importar'],
  ['Kardex', '/kardex?codigo=P004&desde=2026-09-01']
];

/** Pantallas del operador de la plataforma. */
const PANTALLAS_PLATAFORMA: [string, string][] = [
  ['Empresas', '/'],
  ['Auditoría de la plataforma', '/auditoria'],
  ['Respaldos', '/respaldos'],
  ['Mi cuenta', '/cuenta']
];

for (const [ancho, alto, sufijo] of [[1440, 900, 'escritorio'], [390, 844, 'celular']] as const) {
  test.describe(`Pantallas en ${sufijo}`, () => {
    test('ingreso', async ({ browser }) => {
      const p = await abrir(browser, undefined, { viewport: { width: ancho, height: alto } });
      await expect(p.getByLabel('Usuario')).toBeVisible();
      await revisar(p, 'ingreso');
      await p.screenshot({ path: path.join(CAPTURAS, `${sufijo}_00_ingreso.png`) });
      await p.context().close();
    });

    test('todas las pantallas de ADMIN', async ({ browser }) => {
      const p = await abrir(browser, 'admin', { viewport: { width: ancho, height: alto } });
      let i = 1;
      for (const [titulo, ruta] of PANTALLAS) {
        await p.goto(ruta);
        await expect(p.getByRole('heading', { level: 1, name: titulo })).toBeVisible();
        if (ruta === '/reportes') {
          await p.getByText('Otras fechas', { exact: true }).click();
          await p.getByLabel('Desde').fill('2026-09-01');
          await p.getByRole('button', { name: 'Generar reporte' }).click();
          await p.getByRole('button', { name: 'Generar análisis' }).click();
          await expect(p.locator('#tabla-ranking')).toBeVisible();
        }
        if (ruta === '/buscar') {
          await p.getByLabel('Buscar por código, nombre o grupo').fill('con');
          await expect(p.locator('tr[data-codigo]').first()).toBeVisible();
        }
        if (ruta === '/etiquetas') {
          // Con un producto, para revisar también la vista previa (no debe desbordar la pantalla del celular)
          await p.getByLabel('Agregar producto').fill('P001');
          await p.getByRole('button', { name: 'Agregar', exact: true }).click();
          await expect(p.locator('.vista-etiquetas .etiqueta')).toHaveCount(1);
        }
        if (ruta.startsWith('/kardex')) await expect(p.locator('#tabla-kardex')).toBeVisible();
        if (ruta !== '/' ) await expect(p.getByText('Cargando…')).toHaveCount(0);
        await revisar(p, titulo);
        expect(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${titulo} no debe desbordarse a lo ancho`).toBe(true);
        await p.screenshot({ path: path.join(CAPTURAS, `${sufijo}_${String(i++).padStart(2, '0')}_${ruta === '/' ? 'panel' : ruta.slice(1).split('?')[0].replace('/', '_')}.png`), fullPage: true });
      }
      expect(p.errores).toEqual([]);
      await p.context().close();
    });

    test('pantallas y ventanas del operador de la plataforma', async ({ browser }) => {
      const p = await abrir(browser, 'plataforma', { viewport: { width: ancho, height: alto } });
      let i = 40;
      for (const [titulo, ruta] of PANTALLAS_PLATAFORMA) {
        await p.goto(ruta);
        await expect(p.getByRole('heading', { level: 1, name: titulo })).toBeVisible();
        await expect(p.getByText('Cargando…')).toHaveCount(0);
        await revisar(p, titulo);
        expect(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${titulo} no debe desbordarse a lo ancho`).toBe(true);
        await p.screenshot({ path: path.join(CAPTURAS, `${sufijo}_${i++}_plataforma_${ruta === '/' ? 'empresas' : ruta.slice(1)}.png`), fullPage: true });
      }
      await p.goto('/');
      await p.getByRole('button', { name: 'Nueva empresa' }).click();
      await expect(p.getByRole('dialog', { name: 'Nueva empresa' })).toBeVisible();
      await revisar(p, 'ventana Nueva empresa');
      await p.screenshot({ path: path.join(CAPTURAS, `${sufijo}_${i++}_plataforma_nueva_empresa.png`) });
      await p.keyboard.press('Escape');
      await p.locator('tr[data-empresa="Empresa principal"]').getByRole('button', { name: 'Desactivar Empresa principal' }).click();
      await revisar(p, 'ventana Desactivar empresa');
      await p.keyboard.press('Escape');
      expect(p.errores).toEqual([]);
      await p.context().close();
    });

    test('ventanas: ficha del producto y ajuste por conteo', async ({ browser }) => {
      const p = await abrir(browser, 'admin', { viewport: { width: ancho, height: alto } });
      await p.goto('/inventario');
      await fila(p, 'P004').getByRole('button', { name: 'Ver' }).click();
      await expect(p.getByRole('dialog').locator('.grafica svg.recharts-surface')).toBeVisible();
      await revisar(p, 'ficha del producto');
      await p.screenshot({ path: path.join(CAPTURAS, `${sufijo}_20_ficha.png`) });
      await p.keyboard.press('Escape');
      await fila(p, 'P004').getByRole('button', { name: 'Ajustar' }).click();
      await p.getByRole('dialog').getByLabel('Stock contado físicamente').fill('20');
      await revisar(p, 'ajuste por conteo');
      await p.screenshot({ path: path.join(CAPTURAS, `${sufijo}_21_ajuste.png`) });
      await p.context().close();
    });
  });
}

test('celular: el menú se abre, recibe el foco, se cierra con Escape y no deja el foco escondido', async ({ browser }) => {
  const p = await abrir(browser, 'admin', { viewport: { width: 390, height: 844 } });
  const menu = p.getByRole('navigation', { name: 'Principal' });
  await expect(menu).toBeHidden();
  await p.getByRole('button', { name: 'Menú' }).click();
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Mi cuenta' })).toBeFocused();
  await p.screenshot({ path: path.join(CAPTURAS, 'celular_30_menu.png') });
  await p.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(p.getByRole('button', { name: 'Menú' })).toBeFocused();
  // Con el menú cerrado sus enlaces no se ven ni se alcanzan con Tab (visibility: hidden)
  await expect(menu.getByRole('link', { name: /^Inventario/ })).toBeHidden();
  for (let i = 0; i < 6; i++) await p.keyboard.press('Tab');
  expect(await p.evaluate(() => !!document.activeElement?.closest('#menu-principal'))).toBe(false);
  await p.context().close();
});
