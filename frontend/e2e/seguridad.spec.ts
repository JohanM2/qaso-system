import { expect, test, type Page } from '@playwright/test';
import { abrir, API_E2E, CLAVES, fila, irA, reiniciarDatos } from './ayuda';

test.describe.configure({ mode: 'serial' });

/** Cada carga marca window.__xss con un número distinto si llega a ejecutarse. */
const CARGAS = {
  producto: 'Producto <img src=x onerror="window.__xss=1"><script>window.__xss=2</script>',
  grupo: '<svg onload="window.__xss=3">',
  proveedor: 'Proveedor <img src=x onerror="window.__xss=4">',
  contacto: '"><img src=x onerror="window.__xss=5">',
  empresa: 'Empresa <img src=x onerror="window.__xss=6">',
  observacion: '<iframe srcdoc="<script>parent.__xss=7</script>"></iframe>'
};

/** Inicia sesión en la API de pruebas y devuelve una función para hacer pedidos con esa sesión. */
async function api(usuario: string) {
  const r = await fetch(API_E2E + '/api/sesion', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usuario, clave: CLAVES[usuario] })
  });
  expect(r.status).toBe(200);
  const cookie = (r.headers.get('set-cookie') ?? '').split(';')[0];
  return async (metodo: string, ruta: string, cuerpo?: unknown) => {
    const res = await fetch(API_E2E + '/api' + ruta, {
      method: metodo, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo)
    });
    if (res.status >= 300) throw new Error(`${metodo} ${ruta}: ${res.status} ${await res.text()}`);
    return res.json();
  };
}

/** Revisa que nada se haya ejecutado ni insertado como HTML hasta ahora. */
async function nadaSeEjecuto(p: Page, donde: string, dialogos: string[]) {
  expect(await p.evaluate(() => (window as unknown as { __xss?: number }).__xss), donde).toBeUndefined();
  await expect(p.locator('img[src="x"]'), donde).toHaveCount(0);
  await expect(p.locator('iframe[srcdoc]'), donde).toHaveCount(0);
  await expect(p.locator('svg[onload]'), donde).toHaveCount(0);
  expect(dialogos, donde).toEqual([]);
}

test.beforeAll(async () => {
  await reiniciarDatos();
  const admin = await api('admin');
  await admin('POST', '/productos', { codigo: 'XSS1', nombre: CARGAS.producto, unidad: 'Unidades', grupo: CARGAS.grupo, stockMin: 5 });
  await admin('POST', '/movimientos', { codigo: 'XSS1', fecha: new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' }), tipo: 'INGRESO', cantidad: 2, observaciones: CARGAS.observacion });
  await admin('POST', '/proveedores', { nombre: CARGAS.proveedor, contacto: CARGAS.contacto });
  await admin('PUT', '/empresa', { nombre: CARGAS.empresa, direccion: 'Calle 1' });
});

test('XSS guardado: los textos con código se muestran como texto y nunca se ejecutan', async ({ browser }) => {
  const p = await abrir(browser);
  const dialogos: string[] = [];
  p.on('dialog', async (d) => { dialogos.push(d.message()); await d.dismiss(); });
  await p.getByLabel('Usuario').fill('admin');
  await p.getByLabel('Contraseña').fill(CLAVES.admin);
  await p.getByRole('button', { name: 'Ingresar' }).click();
  await expect(p.getByRole('heading', { level: 1, name: 'Panel' })).toBeVisible();
  // El nombre de la empresa sale en el menú, como texto
  await expect(p.getByText(CARGAS.empresa).first()).toBeVisible();
  await nadaSeEjecuto(p, 'Panel', dialogos);

  await irA(p, 'Inventario');
  await expect(fila(p, 'XSS1')).toContainText(CARGAS.producto);
  await expect(fila(p, 'XSS1')).toContainText(CARGAS.grupo);
  await nadaSeEjecuto(p, 'Inventario', dialogos);

  // Ficha del producto (historial con la observación)
  await fila(p, 'XSS1').getByRole('button', { name: 'Ver' }).click();
  const ficha = p.getByRole('dialog');
  await expect(ficha).toContainText(CARGAS.producto);
  await expect(ficha).toContainText(CARGAS.observacion);
  await nadaSeEjecuto(p, 'Ficha del producto', dialogos);
  await p.keyboard.press('Escape');

  // Movimientos solo tiene el formulario (el historial ya se revisó en la ficha); Mi empresa, Auditoría y Etiquetas
  // también muestran los nombres guardados
  for (const [pantalla, texto] of [['Movimientos', null], ['Proveedores', CARGAS.proveedor], ['Mi empresa', null], ['Auditoría', null], ['Etiquetas', null]] as const) {
    await irA(p, pantalla);
    await expect(p.getByRole('heading', { level: 1 })).toBeVisible();
    await p.waitForLoadState('networkidle');
    if (texto) await expect(p.getByText(texto).first()).toBeVisible();
    await nadaSeEjecuto(p, pantalla, dialogos);
  }
  // Mi empresa muestra el nombre en un campo del formulario, tal cual
  await irA(p, 'Mi empresa');
  await expect(p.getByLabel('Nombre o razón social')).toHaveValue(CARGAS.empresa);
  expect(p.errores).toEqual([]);
  await p.context().close();
});
