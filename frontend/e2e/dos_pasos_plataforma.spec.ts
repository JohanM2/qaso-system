// La verificación en dos pasos es obligatoria para el operador de la plataforma. Un operador nuevo
// no puede usar la aplicación hasta activarla, y después no la puede desactivar desde su cuenta.
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { abrir, CAPTURAS, CLAVES, codigoTotp, reiniciarDatos } from './ayuda';

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => { await reiniciarDatos(); });
// Deja la base como nueva: el operador nuevo termina con un secreto que las demás pruebas no conocen
test.afterAll(async () => { await reiniciarDatos(); });

async function revisarAccesibilidad(p: Page, nombre: string) {
  const r = await new AxeBuilder({ page: p }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(r.violations.map((v) => `${v.id}: ${v.help}`), `Problemas de accesibilidad en ${nombre}`).toEqual([]);
}

async function ingresarOperadorNuevo(p: Page) {
  await p.getByLabel('Usuario').fill('operador.nuevo');
  await p.getByLabel('Contraseña').fill(CLAVES['operador.nuevo']);
  await p.getByRole('button', { name: 'Ingresar' }).click();
}

let secreto = '';

test('un operador sin los dos pasos solo ve la pantalla para activarlos (escritorio y celular, sin problemas de accesibilidad)', async ({ browser }) => {
  for (const [ancho, alto, sufijo] of [[1440, 900, 'escritorio'], [390, 844, 'celular']] as const) {
    const p = await abrir(browser, undefined, { viewport: { width: ancho, height: alto } });
    await ingresarOperadorNuevo(p);
    await expect(p.getByRole('heading', { name: 'Active la verificación en dos pasos' })).toBeVisible();
    await expect(p.getByText(/Es obligatoria para su rol/)).toBeVisible();
    await expect(p).toHaveTitle('Activar la verificación en dos pasos · QASO SYSTEM');
    // No hay menú ni forma de llegar a las empresas
    await expect(p.getByRole('navigation', { name: 'Principal' })).toHaveCount(0);
    await p.goto('/auditoria');
    await expect(p.getByRole('heading', { name: 'Active la verificación en dos pasos' })).toBeVisible();
    await revisarAccesibilidad(p, `activación obligatoria (${sufijo})`);
    await p.getByRole('button', { name: 'Activar verificación en dos pasos' }).click();
    await expect(p.getByRole('img', { name: /Código QR/ })).toBeVisible();
    await revisarAccesibilidad(p, `activación obligatoria con el QR (${sufijo})`);
    await p.screenshot({ path: path.join(CAPTURAS, `0${sufijo === 'escritorio' ? 1 : 2}_dos_pasos_obligatorios_${sufijo}.png`), fullPage: true });
    // «Salir» vuelve al ingreso sin activar nada
    await p.getByRole('button', { name: 'Salir' }).click();
    await expect(p.getByLabel('Usuario')).toBeVisible();
    await p.context().close();
  }
});

test('al activarlos entra a Empresas, y en Mi cuenta no se pueden desactivar', async ({ browser }) => {
  const p = await abrir(browser);
  await ingresarOperadorNuevo(p);
  await p.getByRole('button', { name: 'Activar verificación en dos pasos' }).click();
  secreto = (await p.locator('.clave-secreta').innerText()).trim();
  expect(secreto).toMatch(/^[A-Z2-7]{32}$/);
  await p.getByLabel(/Escriba el código de 6 dígitos/).fill('000000');
  await p.getByRole('button', { name: 'Confirmar y activar' }).click();
  await expect(p.getByRole('alert')).toContainText('no es correcto');
  await p.getByLabel(/Escriba el código de 6 dígitos/).fill(codigoTotp(secreto));
  await p.getByRole('button', { name: 'Confirmar y activar' }).click();
  await expect(p.getByRole('heading', { level: 1, name: 'Empresas' })).toBeVisible();

  await p.getByRole('navigation', { name: 'Principal' }).getByRole('link', { name: 'Mi cuenta' }).click();
  await expect(p.getByText('Estado: activa')).toBeVisible();
  await expect(p.getByText(/No se puede desactivar porque es obligatoria para su rol/)).toBeVisible();
  await expect(p.getByRole('button', { name: 'Desactivar verificación en dos pasos' })).toHaveCount(0);
  await p.screenshot({ path: path.join(CAPTURAS, '03_mi_cuenta_plataforma.png'), fullPage: true });
  await p.context().close();
});

test('desde entonces, cada ingreso pide el código', async ({ browser }) => {
  const p = await abrir(browser);
  await ingresarOperadorNuevo(p);
  const campo = p.getByLabel('Código de verificación');
  await expect(campo).toBeFocused();
  // El código del paso siguiente también es válido y no se usó al activar
  await campo.fill(codigoTotp(secreto, Date.now() + 30_000));
  await p.getByRole('button', { name: 'Verificar' }).click();
  await expect(p.getByRole('heading', { level: 1, name: 'Empresas' })).toBeVisible();
  await p.context().close();
});
