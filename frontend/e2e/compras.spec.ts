// Proveedores, órdenes de compra y recepción de mercancía, de punta a punta con la API real.
// Datos de partida (servidor_e2e.ts): en PRINCIPAL P001 = 5 (mín. 5), P002 = 0 (mín. 2), P003 = 8,5, P004 = 23;
// proveedores «Distribuidora Andina (prueba)» y «Suministros del Norte (prueba)». bodega1 trabaja solo en PRINCIPAL.
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { abrir, CAPTURAS, celdaStock, fila, irA, reiniciarDatos, type PaginaQaso } from './ayuda';

test.describe.configure({ mode: 'serial' });

let admin: PaginaQaso, bod: PaginaQaso;
test.beforeAll(async ({ browser }) => {
  await reiniciarDatos();
  admin = await abrir(browser, 'admin');
  bod = await abrir(browser, 'bodega1');
});
test.afterAll(async () => { await admin?.context().close(); await bod?.context().close(); });

async function revisar(p: Page, nombre: string) {
  const r = await new AxeBuilder({ page: p }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(r.violations.map((v) => `${v.id}: ${v.help} → ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`), nombre).toEqual([]);
}
const aviso = (p: Page) => p.locator('.avisos');
const filaOrden = (p: Page, numero: string) => p.locator(`tr[data-orden="${numero}"]`);
const dialogo = (p: Page, titulo: string) => p.getByRole('dialog', { name: titulo });
/** Los espacios de los formatos de moneda (a veces no separables) se comparan como espacios normales. */
const texto = async (l: ReturnType<Page['locator']>) => (await l.innerText()).replace(/\s+/g, ' ').trim();

test.describe('Proveedores', () => {
  test('ADMIN crea un proveedor: el NIT se guarda con su dígito de verificación', async () => {
    await irA(admin, 'Proveedores');
    await expect(admin.locator('#tabla-proveedores tbody tr')).toHaveCount(2);
    await expect(admin.locator('tr[data-proveedor="Distribuidora Andina (prueba)"]')).toContainText('900123456-8');

    const form = admin.locator('#form-proveedor');
    await form.getByLabel('Nombre o razón social').fill('Ferretería La Prueba');
    await form.getByLabel('NIT', { exact: true }).fill('800.197.268-5');
    await form.getByRole('button', { name: 'Crear proveedor' }).click();
    await expect(admin.getByRole('alert')).toHaveText('El número después del guion no corresponde a ese NIT: para 800197268 debe ser 4.');
    await form.getByLabel('NIT', { exact: true }).fill('800.197.268');
    await form.getByLabel('Correo').fill('compras@laprueba.test');
    await form.getByRole('button', { name: 'Crear proveedor' }).click();
    await expect(aviso(admin)).toContainText('Listo: proveedor creado.');
    await expect(admin.locator('tr[data-proveedor="Ferretería La Prueba"]')).toContainText('800197268-4');
    await expect(form.getByLabel('Nombre o razón social')).toHaveValue('');
  });

  test('ADMIN edita un proveedor y busca por NIT', async () => {
    await admin.getByRole('button', { name: 'Editar Ferretería La Prueba' }).click();
    const v = dialogo(admin, 'Editar proveedor Ferretería La Prueba');
    await v.getByLabel('Teléfono').fill('601 555 0000 ext 2');
    await revisar(admin, 'editar proveedor');
    await v.getByRole('button', { name: 'Guardar cambios' }).click();
    await expect(aviso(admin)).toContainText('Listo: se guardaron los cambios del proveedor.');
    await expect(admin.locator('tr[data-proveedor="Ferretería La Prueba"]')).toContainText('601 555 0000 ext 2');
    // La misma caja «Buscar» de todas las listas
    await admin.getByLabel('Buscar', { exact: true }).fill('800197');
    await expect(admin.locator('#tabla-proveedores tbody tr')).toHaveCount(1);
    await admin.getByLabel('Buscar', { exact: true }).fill('');
    await expect(admin.locator('#tabla-proveedores tbody tr')).not.toHaveCount(1);
    await revisar(admin, 'proveedores');
    await admin.screenshot({ path: path.join(CAPTURAS, '01_proveedores.png'), fullPage: true });
  });

  test('BODEGA consulta los proveedores pero no los crea ni los edita', async () => {
    await irA(bod, 'Proveedores');
    await expect(bod.locator('#tabla-proveedores tbody tr')).toHaveCount(3);
    await expect(bod.locator('#form-proveedor')).toHaveCount(0);
    await expect(bod.getByRole('button', { name: /^Editar / })).toHaveCount(0);
  });
});

test.describe('Orden de compra', () => {
  test('ADMIN arma una orden con dos productos y ve el valor total', async () => {
    await irA(admin, 'Órdenes de compra');
    await expect(admin.getByText('Todavía no hay órdenes de compra. Toque «Nueva orden de compra» para hacer la primera.')).toBeVisible();
    await admin.getByRole('button', { name: 'Nueva orden de compra' }).click();
    const form = admin.locator('#form-orden');
    await form.locator('#oc-proveedor').selectOption({ label: 'Distribuidora Andina (prueba) · NIT 900123456-8' });
    await expect(form.getByLabel('Bodega donde se recibe').locator('option')).toHaveText(['Bodega norte', 'Bodega principal', 'Bodega sur']);
    await form.getByLabel('Bodega donde se recibe').selectOption('PRINCIPAL');
    await form.getByLabel('Producto 1', { exact: true }).fill('P002');
    await form.getByLabel('Cantidad pedida 1', { exact: true }).fill('10');
    await form.getByLabel('Costo unitario 1', { exact: true }).fill('28000');
    await form.getByRole('button', { name: '+ Agregar producto' }).click();
    await form.getByLabel('Producto 2', { exact: true }).fill('P001');
    await form.getByLabel('Cantidad pedida 2', { exact: true }).fill('20');
    await form.getByLabel('Costo unitario 2', { exact: true }).fill('180');
    expect(await texto(form.locator('.total-compra'))).toBe('Valor total: $ 283.600');
    await form.getByLabel('Observaciones de la orden').fill('Entregar en horario de la mañana');
    await revisar(admin, 'nueva orden');
    await admin.screenshot({ path: path.join(CAPTURAS, '02_nueva_orden.png'), fullPage: true });
    await form.getByRole('button', { name: 'Guardar borrador' }).click();
    await expect(aviso(admin)).toContainText('Listo: la orden OC-000001 quedó como borrador. Revísela y luego toque «Enviar al proveedor».');
  });

  test('el borrador se abre, se edita y se envía', async () => {
    let v = dialogo(admin, 'Orden de compra OC-000001');
    await expect(v.locator('.etiqueta-estado').first()).toHaveText('Borrador');
    await expect(v.locator('#tabla-lineas-orden tbody tr')).toHaveCount(2);
    await revisar(admin, 'detalle de la orden en borrador');
    await v.getByRole('button', { name: 'Editar' }).click();
    const form = admin.locator('#form-orden');
    await expect(admin.locator('#bloque-orden').getByRole('heading', { name: 'Editar orden OC-000001 (borrador)' })).toBeVisible();
    // Las líneas vienen ordenadas por código: P001 es la primera
    await form.getByLabel('Cantidad pedida 1', { exact: true }).fill('25');
    expect(await texto(form.locator('.total-compra'))).toBe('Valor total: $ 284.500');
    await form.getByRole('button', { name: 'Guardar borrador' }).click();
    await expect(aviso(admin)).toContainText('Listo: se guardaron los cambios de la orden OC-000001.');

    v = dialogo(admin, 'Orden de compra OC-000001');
    await expect(v.locator('tr[data-linea="P001"]')).toContainText('25');
    await v.getByRole('button', { name: 'Enviar al proveedor' }).click();
    await expect(aviso(admin)).toContainText('Orden OC-000001 enviada. Ya se puede recibir su mercancía.');
    await expect(v.locator('.etiqueta-estado').first()).toHaveText('Enviada');
    await expect(v.getByRole('button', { name: 'Editar' })).toHaveCount(0);
    await admin.screenshot({ path: path.join(CAPTURAS, '03_orden_enviada.png'), fullPage: true });

    // Versión para imprimir o guardar como PDF
    await admin.emulateMedia({ media: 'print' });
    await expect(admin.locator('#impresion-orden')).toBeVisible();
    // La orden va a nombre de la empresa que compra
    await expect(admin.locator('#impresion-orden h1')).toHaveText('Empresa principal — Orden de compra OC-000001');
    expect(await texto(admin.locator('#impresion-orden tfoot'))).toBe('Valor total $ 284.500');
    await admin.screenshot({ path: path.join(CAPTURAS, '04_orden_impresa.png'), fullPage: true });
    await admin.emulateMedia({ media: 'screen' });
    await expect(admin.locator('#impresion-orden')).toBeHidden();
    await v.getByRole('button', { name: 'Cerrar ventana' }).click();
    await expect(filaOrden(admin, 'OC-000001')).toContainText('Enviada');
  });

  test('lo pedido aparece en el panel, en las alertas y en el inventario', async () => {
    await irA(admin, 'Panel');
    await expect(admin.locator('.tablero')).toContainText('Compras por recibir1');
    await expect(admin.locator('#tabla-alertas tr', { hasText: 'P002' }).locator('.celda-por-recibir')).toHaveText('10');
    await expect(admin.locator('#tabla-alertas tr', { hasText: 'P001' }).locator('.celda-por-recibir')).toHaveText('25');
    await irA(admin, 'Inventario');
    await expect(fila(admin, 'P002').locator('.celda-por-recibir')).toHaveText('10');
    await expect(fila(admin, 'P004').locator('.celda-por-recibir')).toHaveText('—');
  });
});

test.describe('Recepción de la mercancía', () => {
  test('BODEGA recibe una parte: entra al stock y la orden queda parcial', async () => {
    await irA(bod, 'Órdenes de compra');
    await expect(bod.getByRole('button', { name: 'Nueva orden de compra' })).toHaveCount(0);
    await filaOrden(bod, 'OC-000001').getByRole('button', { name: 'Recibir OC-000001' }).click();
    const v = dialogo(bod, 'Orden de compra OC-000001');
    await expect(v.getByLabel('Recibido ahora de P002')).toHaveValue('10');
    await expect(v.getByLabel('Costo unitario de P002')).toHaveValue('28000');
    await v.getByLabel('Recibido ahora de P002').fill('4');
    await v.getByLabel('Recibido ahora de P001').fill('0');
    await v.getByLabel('Factura o remisión del proveedor').fill('FAC-1001');
    await revisar(bod, 'recibir mercancía');
    await bod.screenshot({ path: path.join(CAPTURAS, '05_recibir.png'), fullPage: true });
    await v.getByRole('button', { name: 'Registrar recepción' }).click();
    await expect(aviso(bod)).toContainText('Recepción R-000001 guardada. A la orden OC-000001 le faltan 2 productos por llegar.');
    await expect(v.locator('.etiqueta-estado').first()).toHaveText('Parcial');
    await expect(v.locator('tr[data-linea="P002"] .celda-pendiente')).toHaveText('6');
    await expect(v.getByRole('list', { name: 'Recepciones de esta orden' })).toContainText('R-000001');
    await expect(v.getByRole('button', { name: 'Cerrar orden' })).toHaveCount(0); // solo ADMIN
  });

  test('no deja recibir más de lo pendiente', async () => {
    const v = dialogo(bod, 'Orden de compra OC-000001');
    await v.getByRole('button', { name: 'Recibir mercancía' }).click();
    await v.getByLabel('Recibido ahora de P002').fill('7');
    await v.getByRole('button', { name: 'Registrar recepción' }).click();
    await expect(v.getByRole('alert')).toHaveText('De P002 solo faltan 6. No puede recibir 7: corrija la cantidad.');
    await v.getByRole('button', { name: 'Volver' }).click();
    await v.getByRole('button', { name: 'Cerrar ventana' }).click();

    await irA(bod, 'Inventario');
    await expect(celdaStock(bod, 'P002')).toHaveText('4');
    await expect(fila(bod, 'P002').locator('.celda-por-recibir')).toHaveText('6');
  });

  test('la ficha muestra el último costo, lo pendiente y la recepción en el historial', async () => {
    await fila(bod, 'P002').getByRole('button', { name: 'Ver' }).click();
    const f = bod.getByRole('dialog');
    expect(await texto(f.locator('.cifras'))).toContain('Último costo de compra $ 28.000');
    await expect(f.getByRole('list', { name: 'Órdenes de compra abiertas con este producto' })).toContainText('OC-000001');
    await expect(f.locator('table tbody tr').first()).toContainText('Entrada · R-000001');
    await bod.keyboard.press('Escape');
  });

  test('ADMIN cierra la orden parcial: lo que faltaba ya no se espera', async () => {
    await irA(admin, 'Órdenes de compra');
    await filaOrden(admin, 'OC-000001').getByRole('button', { name: 'Ver OC-000001' }).click();
    const v = dialogo(admin, 'Orden de compra OC-000001');
    await expect(v.getByRole('button', { name: 'Anular orden' })).toHaveCount(0);
    await v.getByRole('button', { name: 'Cerrar orden' }).click();
    await v.getByLabel('Motivo del cierre').fill('El proveedor no tiene más unidades');
    await v.getByRole('button', { name: 'Confirmar cierre' }).click();
    await expect(aviso(admin)).toContainText('Orden OC-000001 cerrada. Lo que faltaba ya no se espera.');
    await expect(v.locator('.etiqueta-estado').first()).toHaveText('Cerrada');
    await expect(v).toContainText('Motivo: El proveedor no tiene más unidades.');
    await v.getByRole('button', { name: 'Cerrar ventana' }).click();
    await irA(admin, 'Panel');
    await expect(admin.locator('.tablero')).toContainText('Compras por recibir0');
  });

  test('ADMIN guarda y envía en un paso, y después anula la orden', async () => {
    await irA(admin, 'Órdenes de compra');
    await admin.getByRole('button', { name: 'Nueva orden de compra' }).click();
    const form = admin.locator('#form-orden');
    await form.locator('#oc-proveedor').selectOption({ label: 'Suministros del Norte (prueba)' });
    await form.getByLabel('Bodega donde se recibe').selectOption('NORTE');
    await form.getByLabel('Producto 1', { exact: true }).fill('P004');
    await form.getByLabel('Cantidad pedida 1', { exact: true }).fill('5');
    await form.getByLabel('Costo unitario 1', { exact: true }).fill('4800');
    await form.getByRole('button', { name: 'Guardar y enviar' }).click();
    await expect(aviso(admin)).toContainText('Orden OC-000002 enviada. Ya se puede recibir su mercancía.');
    const v = dialogo(admin, 'Orden de compra OC-000002');
    await v.getByRole('button', { name: 'Anular orden' }).click();
    await v.getByRole('button', { name: 'Confirmar anulación' }).click();
    await expect(v.getByRole('alert')).toHaveText('Explique por qué anula la orden (al menos 5 letras).');
    await v.getByLabel('Motivo de la anulación').fill('Pedido duplicado por error');
    await v.getByRole('button', { name: 'Confirmar anulación' }).click();
    await expect(aviso(admin)).toContainText('Listo: la orden OC-000002 quedó anulada.');
    await expect(v.locator('.etiqueta-estado').first()).toHaveText('Anulada');
    await v.getByRole('button', { name: 'Cerrar ventana' }).click();
    await admin.getByLabel('Estado').selectOption('ANULADA');
    await expect(admin.locator('#tabla-ordenes tbody tr')).toHaveCount(1);
    await admin.getByLabel('Estado').selectOption('');
    await revisar(admin, 'lista de órdenes');
  });

  test('BODEGA no recibe una orden de una bodega que no tiene asignada', async () => {
    await irA(admin, 'Órdenes de compra');
    await admin.getByRole('button', { name: 'Nueva orden de compra' }).click();
    const form = admin.locator('#form-orden');
    await form.locator('#oc-proveedor').selectOption({ label: 'Suministros del Norte (prueba)' });
    await form.getByLabel('Bodega donde se recibe').selectOption('NORTE');
    await form.getByLabel('Producto 1', { exact: true }).fill('P003');
    await form.getByLabel('Cantidad pedida 1', { exact: true }).fill('2');
    await form.getByLabel('Costo unitario 1', { exact: true }).fill('9000');
    await form.getByRole('button', { name: 'Guardar y enviar' }).click();
    await expect(aviso(admin)).toContainText('Orden OC-000003 enviada.');
    await dialogo(admin, 'Orden de compra OC-000003').getByRole('button', { name: 'Cerrar ventana' }).click();

    await irA(bod, 'Órdenes de compra');
    await expect(filaOrden(bod, 'OC-000003')).toContainText('Enviada');
    await expect(filaOrden(bod, 'OC-000003').getByRole('button', { name: /^Recibir/ })).toHaveCount(0);
    await filaOrden(bod, 'OC-000003').getByRole('button', { name: 'Ver OC-000003' }).click();
    await expect(dialogo(bod, 'Orden de compra OC-000003')).toContainText('La recibe un usuario asignado a Bodega norte o un administrador.');
    await bod.keyboard.press('Escape');
  });
});

test.describe('Compra directa', () => {
  test('BODEGA registra una compra sin orden y queda en Recepciones', async () => {
    await irA(bod, 'Recepciones');
    await expect(bod.locator('#tabla-recepciones tbody tr')).toHaveCount(1);
    await bod.getByRole('button', { name: 'Registrar compra directa' }).click();
    const form = bod.locator('#form-compra-directa');
    await expect(form.getByLabel('Bodega donde entra').locator('option')).toHaveText(['Bodega principal']);
    await form.getByRole('button', { name: 'Registrar compra' }).click();
    await expect(form.getByRole('alert')).toHaveText('Elija el proveedor de la compra.');
    await form.locator('#cd-proveedor').selectOption({ label: 'Ferretería La Prueba · NIT 800197268-4' });
    await form.getByLabel('Producto 1', { exact: true }).fill('P003');
    await form.getByLabel('Cantidad recibida 1', { exact: true }).fill('2');
    await form.getByLabel('Costo unitario 1', { exact: true }).fill('15000');
    await form.getByLabel('Factura o remisión del proveedor').fill('REM-77');
    await revisar(bod, 'compra directa');
    await form.getByRole('button', { name: 'Registrar compra' }).click();
    await expect(aviso(bod)).toContainText('Compra directa R-000002 registrada en PRINCIPAL.');
    const v = dialogo(bod, 'Recepción R-000002');
    expect(await texto(v.locator('.cifras'))).toContain('Valor recibido $ 30.000');
    await expect(v.locator('#tabla-lineas-recepcion tbody tr')).toHaveCount(1);
    await revisar(bod, 'detalle de la recepción');
    await v.getByRole('button', { name: 'Cerrar' }).first().click();
    await expect(bod.locator('tr[data-recepcion="R-000002"]')).toContainText('Compra directa');
    await bod.getByLabel('Origen').selectOption('ORDEN');
    await expect(bod.locator('#tabla-recepciones tbody tr')).toHaveCount(1);
    await bod.getByLabel('Origen').selectOption('');
    await bod.screenshot({ path: path.join(CAPTURAS, '06_recepciones.png'), fullPage: true });
    await irA(bod, 'Inventario');
    await expect(celdaStock(bod, 'P003')).toHaveText('10,5');
  });
});

test.describe('Celular y CONSULTA', () => {
  test('en el celular las órdenes se leen sin desbordarse a lo ancho', async ({ browser }) => {
    const p = await abrir(browser, 'admin', { viewport: { width: 390, height: 844 } });
    await p.goto('/compras');
    await expect(p.getByRole('heading', { level: 1, name: 'Órdenes de compra' })).toBeVisible();
    await expect(filaOrden(p, 'OC-000001')).toBeVisible();
    expect(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await filaOrden(p, 'OC-000001').getByRole('button', { name: 'Ver OC-000001' }).click();
    await expect(dialogo(p, 'Orden de compra OC-000001')).toBeVisible();
    await revisar(p, 'orden en el celular');
    await p.screenshot({ path: path.join(CAPTURAS, '07_celular_orden.png'), fullPage: true });
    expect(p.errores).toEqual([]);
    await p.context().close();
  });

  test('CONSULTA ve órdenes y recepciones, pero no crea ni recibe', async ({ browser }) => {
    const p = await abrir(browser, 'ver1');
    await irA(p, 'Órdenes de compra');
    await expect(p.locator('#tabla-ordenes tbody tr')).toHaveCount(3);
    await expect(p.getByRole('button', { name: 'Nueva orden de compra' })).toHaveCount(0);
    await expect(p.getByRole('button', { name: /^Recibir/ })).toHaveCount(0);
    await irA(p, 'Recepciones');
    await expect(p.locator('#tabla-recepciones tbody tr')).toHaveCount(2);
    await expect(p.getByRole('button', { name: 'Registrar compra directa' })).toHaveCount(0);
    expect(p.errores).toEqual([]);
    await p.context().close();
    expect(admin.errores).toEqual([]);
    expect(bod.errores).toEqual([]);
  });
});
