// Varias bodegas y traslados entre bodegas, de punta a punta con la API real.
// Datos de partida (servidor_e2e.ts): todo el stock en PRINCIPAL (P001 = 5, P003 = 8,5, P004 = 23)
// y las bodegas NORTE y SUR vacías. bodega1 trabaja solo en PRINCIPAL.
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
const filaTraslado = (p: Page, numero: string) => p.locator(`tr[data-traslado="${numero}"]`);
const elegirBodega = (p: Page, codigo: string) => p.getByLabel('Bodega de trabajo').selectOption(codigo);

test.describe('Bodegas (ADMIN)', () => {
  test('lista las bodegas con la predeterminada y permite crear y editar', async () => {
    await irA(admin, 'Bodegas');
    const tabla = admin.locator('#tabla-bodegas tbody tr');
    await expect(tabla).toHaveCount(3);
    await expect(admin.locator('tr[data-bodega="PRINCIPAL"]')).toContainText('(predeterminada)');
    await expect(admin.locator('tr[data-bodega="PRINCIPAL"]')).toContainText('bodega1');
    await expect(admin.locator('tr[data-bodega="PRINCIPAL"]').getByRole('button', { name: /Desactivar/ })).toHaveCount(0);

    await admin.getByLabel('Código de la bodega').fill('oeste');
    await admin.getByLabel('Nombre de la bodega').fill('Bodega oeste');
    await admin.getByRole('button', { name: 'Crear bodega' }).click();
    await expect(aviso(admin)).toContainText('Listo: bodega creada.');
    await expect(tabla).toHaveCount(4);

    await admin.getByLabel('Código de la bodega').fill('NORTE');
    await admin.getByLabel('Nombre de la bodega').fill('Repetida');
    await admin.getByRole('button', { name: 'Crear bodega' }).click();
    await expect(admin.getByRole('alert')).toHaveText('Ya hay una bodega con ese código. Use otro.');

    await admin.getByRole('button', { name: 'Editar OESTE' }).click();
    const v = admin.getByRole('dialog', { name: 'Editar bodega OESTE' });
    await expect(v.getByLabel('Código (no se puede cambiar)')).toBeDisabled();
    await v.getByLabel('Dirección').fill('Carrera 80 # 30-10');
    await revisar(admin, 'editar bodega');
    await v.getByRole('button', { name: 'Guardar cambios' }).click();
    await expect(admin.locator('tr[data-bodega="OESTE"]')).toContainText('Carrera 80 # 30-10');
  });

  test('desactiva una bodega vacía y deja de aparecer en el selector', async () => {
    await admin.getByRole('button', { name: 'Desactivar OESTE' }).click();
    await admin.getByRole('dialog').getByRole('button', { name: 'Desactivar bodega' }).click();
    await expect(aviso(admin)).toContainText('Listo: la bodega quedó desactivada.');
    await expect(admin.locator('tr[data-bodega="OESTE"]')).toContainText('Inactiva');
    await expect(admin.getByLabel('Bodega de trabajo').locator('option')).toHaveText(['Todas las bodegas', 'Bodega norte', 'Bodega principal', 'Bodega sur']);
    await admin.screenshot({ path: path.join(CAPTURAS, '01_bodegas.png'), fullPage: true });
  });
});

test.describe('Enviar y recibir un traslado', () => {
  test('BODEGA envía desde su bodega un traslado con dos productos', async () => {
    await irA(bod, 'Traslados');
    await bod.getByRole('button', { name: 'Nuevo traslado' }).click();
    await expect(bod.getByLabel('Bodega de origen').locator('option')).toHaveText(['Bodega principal']);
    await expect(bod.getByLabel('Bodega de destino').locator('option')).toHaveText(['Bodega norte', 'Bodega sur']);
    await bod.getByLabel('Producto 1', { exact: true }).fill('P004');
    await bod.getByLabel('Unidades a trasladar 1', { exact: true }).fill('5');
    await expect(bod.getByText('Disponible en origen: 23 Cajas')).toBeVisible();
    await bod.getByRole('button', { name: '+ Agregar producto' }).click();
    await bod.getByLabel('Producto 2', { exact: true }).fill('P001');
    await bod.getByLabel('Unidades a trasladar 2', { exact: true }).fill('2');
    await bod.getByLabel('Observaciones del traslado').fill('Reposición de la sede norte');
    await revisar(bod, 'nuevo traslado');
    await bod.screenshot({ path: path.join(CAPTURAS, '02_nuevo_traslado.png'), fullPage: true });
    await bod.getByRole('button', { name: 'Enviar traslado' }).click();
    await expect(aviso(bod)).toContainText('Traslado T-000001 enviado. Queda en camino hasta que NORTE lo reciba.');
    await expect(filaTraslado(bod, 'T-000001')).toContainText('En camino');
    // bodega1 no trabaja en NORTE: puede verlo, pero no recibirlo
    await expect(filaTraslado(bod, 'T-000001').getByRole('button', { name: 'Recibir' })).toHaveCount(0);
  });

  test('un traslado sin stock suficiente muestra el error y no se registra', async () => {
    await bod.getByRole('button', { name: 'Nuevo traslado' }).click();
    await bod.getByLabel('Producto 1', { exact: true }).fill('P002');
    await bod.getByLabel('Unidades a trasladar 1', { exact: true }).fill('1');
    await bod.getByRole('button', { name: 'Enviar traslado' }).click();
    await expect(bod.getByRole('alert')).toHaveText('No alcanza el stock de P002 en PRINCIPAL: hay 0 y quiere enviar 1. Escriba una cantidad menor.');
    await bod.getByRole('button', { name: 'Cancelar' }).click();
    await expect(bod.locator('#tabla-traslados tbody tr')).toHaveCount(1);
  });

  test('mientras viaja, la mercancía no está en ninguna bodega y aparece "en camino"', async () => {
    await elegirBodega(admin, 'NORTE');
    await irA(admin, 'Inventario');
    await expect(admin.getByRole('heading', { level: 1, name: 'Inventario' })).toBeVisible();
    await expect(admin.locator('.pagina-descripcion')).toContainText('Bodega norte');
    await expect(celdaStock(admin, 'P004')).toHaveText('0');
    await expect(fila(admin, 'P004').locator('.celda-total')).toHaveText('18');
    await expect(fila(admin, 'P004').locator('.celda-transito')).toHaveText('5');
    await irA(admin, 'Panel');
    await expect(admin.locator('.tablero')).toContainText('Traslados en camino1');
  });

  test('ADMIN le asigna la bodega NORTE a bodega1 desde Usuarios', async () => {
    await irA(admin, 'Usuarios');
    const f = admin.locator('tr[data-usuario="bodega1"]');
    await expect(f.getByLabel('Bodega principal')).toBeChecked();
    await f.getByLabel('Bodega norte').check();
    await f.getByRole('button', { name: 'Guardar' }).click();
    await expect(admin.getByText('bodega1: Listo: se guardaron los cambios del usuario.')).toBeVisible();
  });

  test('BODEGA recibe el traslado en su nueva bodega y el stock entra al destino', async () => {
    await bod.reload();
    await irA(bod, 'Traslados');
    await filaTraslado(bod, 'T-000001').getByRole('button', { name: 'Recibir' }).click();
    const v = bod.getByRole('dialog', { name: 'Traslado T-000001' });
    await expect(v.locator('#tabla-lineas-traslado tbody tr')).toHaveCount(2);
    await expect(v).toContainText('Reposición de la sede norte');
    await revisar(bod, 'detalle del traslado');
    await bod.screenshot({ path: path.join(CAPTURAS, '03_detalle_traslado.png') });
    await v.getByRole('button', { name: 'Recibir todo en Bodega norte' }).click();
    await expect(aviso(bod)).toContainText('Traslado T-000001 recibido.');
    await expect(filaTraslado(bod, 'T-000001')).toContainText('Recibido');

    await elegirBodega(bod, 'NORTE');
    await irA(bod, 'Inventario');
    await expect(celdaStock(bod, 'P004')).toHaveText('5');
    await expect(celdaStock(bod, 'P001')).toHaveText('2');
    await expect(fila(bod, 'P004').locator('.celda-total')).toHaveText('23');
    // Ahora puede registrar en NORTE: aparecen sus botones de entrada y salida
    await expect(fila(bod, 'P004').getByRole('button', { name: '+ Entrada' })).toBeVisible();
    await bod.screenshot({ path: path.join(CAPTURAS, '04_inventario_norte.png'), fullPage: true });
  });

  test('la ficha muestra el stock de cada bodega y el historial con el número del traslado', async () => {
    await fila(bod, 'P004').getByRole('button', { name: 'Ver' }).click();
    const ficha = bod.getByRole('dialog', { name: 'P004 — Guantes de nitrilo' });
    await expect(ficha.getByRole('list', { name: 'Stock por bodega' })).toContainText('Bodega norte 5 Cajas');
    await expect(ficha.getByRole('list', { name: 'Stock por bodega' })).toContainText('Bodega principal 18 Cajas');
    await expect(ficha).toContainText('Traslado (entra) · T-000001');
    await bod.keyboard.press('Escape');
  });

  test('con todas las bodegas se ve el total y no hay botones de registro', async () => {
    await elegirBodega(bod, 'TODAS');
    await expect(celdaStock(bod, 'P004')).toHaveText('23');
    await expect(fila(bod, 'P004').getByRole('button', { name: '+ Entrada' })).toHaveCount(0);
    await elegirBodega(bod, 'PRINCIPAL');
  });
});

test.describe('Anular un traslado (ADMIN)', () => {
  test('la mercancía vuelve al origen y el traslado queda anulado con su motivo', async () => {
    await elegirBodega(admin, 'PRINCIPAL');
    await irA(admin, 'Traslados');
    await admin.getByRole('button', { name: 'Nuevo traslado' }).click();
    await admin.getByLabel('Bodega de destino').selectOption('SUR');
    await admin.getByLabel('Producto 1', { exact: true }).fill('P003');
    await admin.getByLabel('Unidades a trasladar 1', { exact: true }).fill('1,5'.replace(',', '.'));
    await admin.getByRole('button', { name: 'Enviar traslado' }).click();
    await expect(aviso(admin)).toContainText('Traslado T-000002 enviado.');

    await filaTraslado(admin, 'T-000002').getByRole('button', { name: 'Ver' }).click();
    const v = admin.getByRole('dialog', { name: 'Traslado T-000002' });
    await v.getByRole('button', { name: 'Anular traslado' }).click();
    await v.getByLabel('Motivo de la anulación').fill('no');
    await v.getByRole('button', { name: 'Confirmar anulación' }).click();
    await expect(v.getByRole('alert')).toHaveText('Explique por qué anula el traslado (al menos 5 letras).');
    await v.getByLabel('Motivo de la anulación').fill('Se eligió la bodega equivocada');
    await v.getByRole('button', { name: 'Confirmar anulación' }).click();
    await expect(aviso(admin)).toContainText('Traslado T-000002 anulado. La mercancía volvió a la bodega de origen.');
    await expect(filaTraslado(admin, 'T-000002')).toContainText('Anulado');

    await admin.getByLabel('Estado').selectOption('ANULADO');
    await expect(admin.locator('#tabla-traslados tbody tr')).toHaveCount(1);
    await admin.screenshot({ path: path.join(CAPTURAS, '05_traslados.png'), fullPage: true });

    await irA(admin, 'Inventario');
    await expect(celdaStock(admin, 'P003')).toHaveText('8,5');
  });

  test('la auditoría registra el envío, la recepción y la anulación', async () => {
    await irA(admin, 'Auditoría');
    // La acción está en «Más filtros»
    await admin.getByRole('button', { name: /^Más filtros/ }).click();
    for (const accion of ['Traslado enviado', 'Traslado recibido', 'Traslado anulado', 'Bodega creada']) {
      await admin.getByLabel('Acción').selectOption(accion);
      await admin.getByRole('button', { name: 'Consultar' }).click();
      await expect(admin.locator('#tabla-auditoria tbody tr').first()).toContainText(accion);
    }
  });
});

test.describe('Permisos y celular', () => {
  test('CONSULTA ve los traslados pero no envía, y no ve Bodegas en el menú', async ({ browser }) => {
    const ver = await abrir(browser, 'ver1');
    await irA(ver, 'Traslados');
    await expect(ver.locator('#tabla-traslados tbody tr')).toHaveCount(2);
    await expect(ver.getByRole('button', { name: 'Nuevo traslado' })).toHaveCount(0);
    await expect(ver.getByRole('navigation', { name: 'Principal' }).getByRole('link', { name: 'Bodegas' })).toHaveCount(0);
    await ver.goto('/bodegas');
    await expect(ver.getByRole('heading', { level: 1, name: 'Sin permiso' })).toBeVisible();
    expect(ver.errores).toEqual([]);
    await ver.context().close();
  });

  test('en Movimientos, BODEGA elige entre sus bodegas asignadas', async () => {
    await irA(bod, 'Movimientos');
    await expect(bod.getByLabel('Bodega del movimiento').locator('option')).toHaveText(['Bodega norte', 'Bodega principal']);
    await expect(bod.getByLabel('Bodega del movimiento')).toHaveValue('PRINCIPAL');
  });

  test('en el celular el formulario de traslado no se desborda y cumple accesibilidad', async ({ browser }) => {
    const m = await abrir(browser, 'admin', { viewport: { width: 390, height: 844 } });
    await m.goto('/traslados');
    await m.getByRole('button', { name: 'Nuevo traslado' }).click();
    await expect(m.getByLabel('Producto 1', { exact: true })).toBeVisible();
    expect(await m.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await revisar(m, 'traslado en el celular');
    await m.screenshot({ path: path.join(CAPTURAS, '06_traslado_celular.png'), fullPage: true });
    expect(m.errores).toEqual([]);
    await m.context().close();
  });

  test('no hubo errores de JavaScript en las sesiones', async () => {
    expect(admin.errores).toEqual([]);
    expect(bod.errores).toEqual([]);
  });
});
