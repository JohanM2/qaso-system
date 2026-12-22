// Pedido sugerido y pronóstico de la demanda, contra la API real (servidor de pruebas, datos de demostración).
// Las cantidades exactas se prueban en el backend (pruebas/prediccion.test.ts); aquí se prueba el recorrido del usuario,
// que no depende del día en que se corre: P002 no tiene stock (siempre hay que pedirlo) y P004 se compró a Andina.
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { abrir, CAPTURAS, irA, reiniciarDatos, type PaginaQaso } from './ayuda';

test.describe.configure({ mode: 'serial' });

let p: PaginaQaso;
const grupo = (pg: Page, nombre: string) => pg.locator(`[data-grupo="${nombre}"]`);
const ANDINA = 'Distribuidora Andina (prueba)';

async function sinProblemasDeAccesibilidad(pg: Page, nombre: string) {
  const r = await new AxeBuilder({ page: pg }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(r.violations.map((v) => `${v.id}: ${v.help} → ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`), nombre).toEqual([]);
}

test.beforeAll(async ({ browser }) => {
  await reiniciarDatos();
  p = await abrir(browser, 'admin');
  // Una compra directa de P004 a Andina: así Andina es su proveedor habitual
  const proveedores = (await (await p.request.get('/api/proveedores')).json()).proveedores as { id: number; nombre: string }[];
  const andina = proveedores.find((x) => x.nombre === ANDINA)!.id;
  const r = await p.request.post('/api/recepciones', { data: { proveedor: andina, bodega: 'PRINCIPAL', fecha: '2026-11-10', lineas: [{ codigo: 'P004', cantidad: 10, costo: 2000 }] } });
  expect(r.status()).toBe(201);
});
test.afterAll(async () => { await p?.context().close(); });

test('el menú lleva al pedido sugerido: agrupado por proveedor, con la explicación de cada cantidad', async () => {
  await irA(p, 'Pedido sugerido');
  await expect(p.getByRole('heading', { level: 1, name: 'Pedido sugerido' })).toBeVisible();
  await expect(p.getByLabel('Nivel de servicio (%)')).toHaveValue('95');
  await expect(p.getByLabel('Revisar cada (días)', { exact: true })).toHaveValue('7');
  await expect(p.getByLabel('Resumen del pedido')).toContainText('Productos revisados4');
  // P002 nunca se ha comprado: va en «Sin proveedor habitual», con 7 días supuestos
  const sin = grupo(p, 'Sin proveedor habitual');
  await expect(sin).toContainText('Entrega en 7 días (supuesto: aún no hay órdenes recibidas ni días acordados)');
  const fila = sin.locator('tr[data-codigo="P002"]');
  await expect(fila).toBeVisible();
  await fila.getByRole('button', { name: /^Por qué \d+ de P002$/ }).click();
  const explicacion = sin.locator('.explicacion-pedido');
  await expect(explicacion.locator('li')).toHaveCount(5);
  await expect(explicacion).toContainText('Tiene');
  await expect(explicacion).toContainText('el stock mínimo del producto');
  await p.screenshot({ path: path.join(CAPTURAS, 'pedido_sugerido.png'), fullPage: true });
});

test('«todos» muestra también lo que no hace falta pedir, agrupado por su proveedor habitual', async () => {
  // La casilla refleja la dirección (?todos=true), que cambia después del clic
  const casilla = p.getByLabel('Mostrar también los productos que no necesitan pedido');
  await casilla.click();
  await expect(p).toHaveURL(/todos=true/);
  await expect(casilla).toBeChecked();
  const andina = grupo(p, ANDINA);
  await expect(andina.locator('tr[data-codigo="P004"]')).toBeVisible();
  await expect(andina).toContainText('Entrega en 7 días');
  await expect(p.locator('tr[data-codigo]')).toHaveCount(4);
  await casilla.click();
  await expect(casilla).not.toBeChecked();
});

test('los datos del cálculo se prueban sin guardarlos', async () => {
  await p.getByLabel('Nivel de servicio (%)').fill('99');
  await p.getByLabel('Revisar cada (días)', { exact: true }).fill('14');
  await p.getByRole('button', { name: 'Recalcular' }).click();
  await expect(p).toHaveURL(/nivelServicio=99/);
  await expect(p.getByText(/^Probando 99 % y revisión cada 14 días \(no se guardan\)/)).toBeVisible();
  await p.getByRole('button', { name: 'Volver a los de la empresa' }).click();
  await expect(p.getByLabel('Nivel de servicio (%)')).toHaveValue('95');
  await expect(p.getByText(/^Son los datos de la empresa\./)).toBeVisible();
  // Un valor fuera de rango muestra el error del servidor
  await p.getByLabel('Nivel de servicio (%)').fill('100');
  await p.getByRole('button', { name: 'Recalcular' }).click();
  await expect(p.locator('.mensaje-error')).toContainText('Escriba un nivel de servicio de 50 a 99,9 %');
  await p.goto('/pedido-sugerido');
});

test('ADMIN crea la orden en borrador eligiendo el proveedor y ajustando la cantidad', async () => {
  const sin = grupo(p, 'Sin proveedor habitual');
  const crear = sin.getByRole('button', { name: 'Crear orden en borrador' });
  await expect(crear).toBeDisabled();
  await sin.getByLabel('Proveedor para esta orden').selectOption({ label: ANDINA });
  // Solo P002: las demás líneas del grupo se dejan en 0
  for (const codigo of await sin.locator('tr[data-codigo]').evaluateAll((filas) => filas.map((f) => f.getAttribute('data-codigo')!))) {
    await sin.getByLabel(`Cantidad a pedir de ${codigo}`).fill(codigo === 'P002' ? '6' : '0');
  }
  await crear.click();
  // (el aviso flotante también dice que se creó; se busca el mensaje de la pantalla)
  await expect(p.locator('.mensaje-exito', { hasText: 'Órdenes creadas en borrador' })).toContainText('Órdenes creadas en borrador: OC-000001');
  // Ahora P002 tiene proveedor habitual (Andina) y avisa que ya hay 6 en un borrador
  await expect(grupo(p, ANDINA).locator('tr[data-codigo="P002"]')).toContainText('Ya hay 6 en órdenes en borrador');
  await p.getByRole('link', { name: 'Revíselas y envíelas en Órdenes de compra' }).click();
  await expect(p.getByRole('heading', { level: 1, name: 'Órdenes de compra' })).toBeVisible();
  await p.locator('tr', { hasText: 'OC-000001' }).getByRole('button', { name: /Ver/ }).first().click();
  const ventana = p.getByRole('dialog');
  await expect(ventana).toContainText('Creada desde el pedido sugerido');
  await expect(ventana).toContainText('Borrador');
  await expect(ventana).toContainText('P002');
  await ventana.getByRole('button', { name: 'Cerrar' }).first().click();
});

test('parámetros de la empresa en «Mi empresa» y días de entrega acordados del proveedor', async () => {
  await irA(p, 'Mi empresa');
  const form = p.locator('#form-reposicion');
  await form.getByLabel('Nivel de servicio (%)').fill('97,5');
  await form.getByLabel('Revisar el inventario cada (días)').fill('14');
  await form.getByRole('button', { name: 'Guardar datos del pedido' }).click();
  await expect(p.getByText('Listo: se guardaron los datos del pedido sugerido.')).toBeVisible();
  await form.getByRole('link', { name: 'Ver el pedido sugerido' }).click();
  await expect(p.getByLabel('Nivel de servicio (%)')).toHaveValue('97,5');
  await expect(p.getByLabel('Revisar cada (días)', { exact: true })).toHaveValue('14');

  await irA(p, 'Proveedores');
  await p.getByRole('button', { name: 'Editar Suministros del Norte (prueba)' }).click();
  await p.getByRole('dialog').getByLabel('Días de entrega acordados').fill('10');
  await p.getByRole('dialog').getByRole('button', { name: 'Guardar cambios' }).click();
  await expect(p.locator('tr[data-proveedor="Suministros del Norte (prueba)"] td[data-etiqueta="Días de entrega"]')).toHaveText('10');
});

test('ficha del producto: pronóstico con gráfica, su tabla y los modelos comparados', async () => {
  await p.goto('/pedido-sugerido?todos=true');
  await grupo(p, ANDINA).getByRole('button', { name: 'Ver ficha de P004' }).click();
  const ficha = p.getByRole('dialog');
  const bloque = ficha.locator('#pronostico-producto');
  await expect(bloque).toBeVisible();
  await expect(bloque.locator('.cifras-pronostico')).toContainText('Próxima semana');
  await expect(bloque.locator('#error-pronostico')).toContainText('En las últimas');
  await expect(bloque.locator('.recharts-surface')).toBeVisible();
  await bloque.scrollIntoViewIfNeeded();
  await p.screenshot({ path: path.join(CAPTURAS, 'pronostico_ficha.png') });
  await bloque.getByRole('button', { name: 'Ver como tabla' }).click();
  await expect(bloque.locator('#tabla-pronostico')).toContainText('(esta semana)');
  await bloque.getByRole('button', { name: 'Ver los modelos comparados' }).click();
  await expect(bloque.locator('#tabla-modelos tbody tr')).toHaveCount(7);
  await expect(bloque.locator('#tabla-modelos')).toContainText('(elegido)');
  await sinProblemasDeAccesibilidad(p, 'ficha con el pronóstico, su tabla y los modelos');
  await ficha.getByRole('button', { name: 'Cerrar' }).last().click();
});

test('CONSULTA ve el pedido sugerido sin costos, sin cantidades editables y sin crear órdenes', async ({ browser }) => {
  const v = await abrir(browser, 'ver1');
  await irA(v, 'Pedido sugerido');
  await expect(grupo(v, 'Sin proveedor habitual').or(grupo(v, ANDINA)).first()).toBeVisible();
  await expect(v.getByText('Valor estimado')).toHaveCount(0);
  await expect(v.getByLabel(/^Cantidad a pedir de/)).toHaveCount(0);
  await expect(v.getByRole('button', { name: /Crear/ })).toHaveCount(0);
  await expect(v.getByRole('button', { name: 'Descargar para Excel' })).toBeVisible();
  expect(v.errores).toEqual([]);
  await v.context().close();
});

test('accesibilidad del pedido sugerido (escritorio y celular) y sin errores en la página', async ({ browser }) => {
  await p.goto('/pedido-sugerido?todos=true');
  await p.locator('tr[data-codigo="P004"]').getByRole('button', { name: /^Por qué/ }).click();
  await sinProblemasDeAccesibilidad(p, 'pedido sugerido (escritorio)');
  const cel = await abrir(browser, 'admin', { viewport: { width: 390, height: 844 } });
  await cel.goto('/pedido-sugerido');
  await expect(cel.getByRole('heading', { level: 1, name: 'Pedido sugerido' })).toBeVisible();
  await expect(cel.locator('tr[data-codigo]').first()).toBeVisible();
  expect(await cel.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await sinProblemasDeAccesibilidad(cel, 'pedido sugerido (celular)');
  await cel.screenshot({ path: path.join(CAPTURAS, 'pedido_celular.png'), fullPage: true });
  expect(cel.errores).toEqual([]);
  expect(p.errores).toEqual([]);
  await cel.context().close();
});
