import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { ingresar, reiniciarDatos } from './ayuda';

test.describe.configure({ mode: 'serial' });
test.beforeEach(async () => { await reiniciarDatos(); });

async function dosPestanas(browser: Browser, sinCanal = false): Promise<{ ctx: BrowserContext; a: Page; b: Page }> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: 'es-CO', timezoneId: 'America/Bogota' });
  // Sin BroadcastChannel: así se prueba la otra defensa (el servidor responde 409 SESION_CAMBIADA)
  if (sinCanal) await ctx.addInitScript(() => { delete (window as { BroadcastChannel?: unknown }).BroadcastChannel; });
  const a = await ctx.newPage();
  await a.goto('/');
  await ingresar(a, 'admin');
  const b = await ctx.newPage();
  await b.goto('/inventario');
  await expect(b.getByRole('heading', { level: 1, name: 'Inventario' })).toBeVisible(); // misma cookie: ya está dentro
  return { ctx, a, b };
}

const nombreEnMenu = (p: Page) => p.locator('.menu-usuario-nombre');

/** Sale y entra con otra cuenta en la misma pestaña (que se queda en la ruta donde estaba). */
async function salirYEntrar(p: Page, usuario: string, nombre: string) {
  await p.getByRole('navigation', { name: 'Principal' }).getByRole('button', { name: 'Salir' }).click();
  await ingresar(p, usuario, undefined, null);
  await expect(nombreEnMenu(p)).toHaveText(nombre);
}

/** Eventos «Acceso denegado» que ve el operador de la plataforma (las pestañas desactualizadas los dejaban). */
async function denegadosDe(p: Page, usuario: string): Promise<number> {
  return p.evaluate(async (u) => {
    const r = await fetch('/api/plataforma/auditoria', { headers: { Accept: 'application/json' } });
    const filas = (await r.json()).filas as { accion: string; usuario: string }[];
    return filas.filter((f) => f.accion === 'Acceso denegado' && f.usuario === u).length;
  }, usuario);
}

test('al cambiar de usuario en una pestaña, la otra se pone al día sola y no pide datos con la sesión nueva', async ({ browser }) => {
  const { ctx, a, b } = await dosPestanas(browser);
  const prohibidas: string[] = [];
  a.on('response', (r) => { if (r.url().includes('/api/') && [403, 409].includes(r.status())) prohibidas.push(`${r.status()} ${r.url()}`); });

  // El caso del celular: en la pestaña B se sale de admin y se entra como el operador de la plataforma
  await salirYEntrar(b, 'plataforma', 'Operador de la plataforma');
  // La pestaña A, sin que nadie la toque, pasa a las pantallas del operador
  await expect(a.getByRole('heading', { level: 1, name: 'Empresas' })).toBeVisible();
  await expect(nombreEnMenu(a)).toHaveText('Operador de la plataforma');
  expect(prohibidas).toEqual([]);
  expect(await denegadosDe(b, 'plataforma')).toBe(0);
  await ctx.close();
});

test('si el aviso entre pestañas no llega, el servidor no atiende a la pestaña desactualizada (409) y esta se pone al día', async ({ browser }) => {
  const { ctx, a, b } = await dosPestanas(browser, true);
  await a.getByRole('navigation', { name: 'Principal' }).getByRole('link', { name: /^Inventario/ }).click();
  await expect(a.getByRole('heading', { level: 1, name: 'Inventario' })).toBeVisible();
  await expect(nombreEnMenu(a)).toHaveText('Administrador');

  await salirYEntrar(b, 'ver1', 'Consulta');
  // Sin el canal, A sigue mostrando al administrador hasta que pide algo
  await expect(nombreEnMenu(a)).toHaveText('Administrador');
  const cambiada = a.waitForResponse((r) => r.url().includes('/api/stock') && r.status() === 409);
  await a.getByRole('button', { name: 'Actualizar stock' }).click();
  expect((await (await cambiada).json()).codigo).toBe('SESION_CAMBIADA');
  // …y entonces se pone al día con el usuario de verdad
  await expect(nombreEnMenu(a)).toHaveText('Consulta');
  await expect(a.getByRole('heading', { level: 1, name: 'Inventario' })).toBeVisible();
  await ctx.close();
});

test('al salir en una pestaña, la otra vuelve al ingreso y explica por qué', async ({ browser }) => {
  const { ctx, a, b } = await dosPestanas(browser);
  await b.getByRole('navigation', { name: 'Principal' }).getByRole('button', { name: 'Salir' }).click();
  await expect(a.getByLabel('Usuario')).toBeVisible();
  await expect(a.getByText('Se cerró la sesión en otra pestaña de este navegador.')).toBeVisible();
  // Y si se entra en una pestaña, la otra entra también (es la misma cookie)
  await ingresar(b, 'bodega1', undefined, null);
  await expect(nombreEnMenu(b)).toHaveText('Bodeguero');
  await expect(nombreEnMenu(a)).toHaveText('Bodeguero');
  await ctx.close();
});
