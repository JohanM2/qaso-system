import { expect, test } from '@playwright/test';
import { abrir, botones, celdaStock, fila, irA, reiniciarDatos, type PaginaQaso } from './ayuda';

test.describe.configure({ mode: 'serial' });

let p: PaginaQaso;
test.beforeAll(async ({ browser }) => {
  await reiniciarDatos();
  p = await abrir(browser, 'admin');
});
test.afterAll(async () => { await p?.context().close(); });

const stockDe = async (codigo: string) =>
  p.evaluate(async (c) => (await (await fetch('/api/productos/' + c)).json()).stock as number, codigo);

test('al entrar: aviso con 2 productos que requieren atención (1 sin stock y 1 bajo)', async () => {
  const aviso = p.getByRole('status').filter({ hasText: 'necesitan atención' });
  await expect(aviso).toContainText('2 productos necesitan atención');
  await expect(aviso).toContainText('1 sin stock y 1 con stock bajo');
});

test('contador rojo en el menú Inventario: 2', async () => {
  await expect(p.locator('.menu-contador')).toHaveText(/^2/);
});

test('el panel lista las alertas sin tener que pulsar nada', async () => {
  await expect(p.locator('#tabla-alertas tbody tr')).toHaveCount(2);
});

test('"Ver en inventario" abre el inventario filtrado a las 2 alertas', async () => {
  await p.getByRole('link', { name: 'Ver en inventario' }).click();
  await expect(p).toHaveURL(/\/inventario\?vista=alertas/);
  await expect(p.locator('tr[data-codigo]')).toHaveCount(2);
  await expect(p.getByRole('button', { name: 'Solo alertas' })).toHaveAttribute('aria-pressed', 'true');
});

test.describe('Ajuste con motivo desde el formulario de movimientos', () => {
  test('en Ingreso no se pide motivo; en Ajuste aparece el selector con los 7 motivos', async () => {
    await irA(p, 'Movimientos');
    await expect(p.getByLabel('Motivo del ajuste')).toHaveCount(0);
    await p.getByLabel('Tipo de movimiento').selectOption('AJUSTE_NEGATIVO');
    await expect(p.getByLabel('Motivo del ajuste').locator('option')).toHaveCount(8);
  });

  test('sin motivo el formulario no se envía', async () => {
    await p.getByLabel('Producto', { exact: true }).fill('P004');
    await p.getByLabel('Cantidad').fill('2');
    await p.getByRole('button', { name: 'Guardar movimiento' }).click();
    expect(await p.getByLabel('Motivo del ajuste').evaluate((s: HTMLSelectElement) => s.validity.valueMissing)).toBe(true);
    expect(await stockDe('P004')).toBe(23);
  });

  test('motivo "Otro" sin observaciones: pide explicación', async () => {
    await p.getByLabel('Motivo del ajuste').selectOption('Otro');
    await p.getByRole('button', { name: 'Guardar movimiento' }).click();
    await expect(p.getByRole('alert')).toContainText('explique');
  });

  test('ajuste guardado con motivo Daño (23 → 21) y el formulario vuelve a Entrada', async () => {
    await p.getByLabel('Motivo del ajuste').selectOption('Daño');
    await p.getByLabel('Observaciones').fill('Cajas aplastadas');
    await p.getByRole('button', { name: 'Guardar movimiento' }).click();
    await expect(p.getByRole('status').filter({ hasText: 'Listo: movimiento guardado.' })).toBeVisible();
    expect(await stockDe('P004')).toBe(21);
    await expect(p.getByLabel('Tipo de movimiento')).toHaveValue('INGRESO');
    await expect(p.getByLabel('Motivo del ajuste')).toHaveCount(0);
  });

  test('Ctrl+S guarda el formulario', async () => {
    await p.getByLabel('Producto', { exact: true }).fill('P003');
    await p.getByLabel('Cantidad').fill('1');
    await p.keyboard.press('Control+s');
    // Al guardar, el formulario se limpia; el stock de P003 pasa de 8,5 a 9,5
    await expect(p.getByLabel('Producto', { exact: true })).toHaveValue('');
    await expect.poll(() => stockDe('P003')).toBe(9.5);
  });
});

test.describe('Ajuste por conteo físico', () => {
  test('muestra la diferencia antes de guardar y registra el ajuste (21 → 18)', async () => {
    await irA(p, 'Inventario');
    await fila(p, 'P004').getByRole('button', { name: 'Ajustar' }).click();
    const v = p.getByRole('dialog', { name: 'Ajustar stock — P004' });
    await v.getByLabel('Stock contado físicamente').fill('18');
    await expect(v.locator('[data-prueba="previa-ajuste"]')).toHaveText('Se registrará un ajuste negativo de 3 Cajas.');
    await v.getByLabel('Observaciones').fill('Conteo de noviembre');
    await v.getByRole('button', { name: 'Registrar ajuste' }).click();
    await expect(celdaStock(p, 'P004')).toHaveText('18');
  });

  test('conteo igual al sistema: avisa que no hizo falta ajustar', async () => {
    await fila(p, 'P004').getByRole('button', { name: 'Ajustar' }).click();
    await p.getByRole('dialog').getByLabel('Stock contado físicamente').fill('18');
    await p.getByRole('dialog').getByRole('button', { name: 'Registrar ajuste' }).click();
    await expect(p.locator('.avisos')).toContainText('coincide');
  });

  test('al reponer P002 el contador del menú baja a 1', async () => {
    await fila(p, 'P002').getByRole('button', { name: '+ Entrada' }).click();
    await p.getByRole('dialog').getByLabel('Cantidad a ingresar').fill('50');
    await p.getByRole('dialog').getByRole('button', { name: 'Guardar entrada' }).click();
    await expect(p.locator('.menu-contador')).toHaveText(/^1/);
  });

  test('la ficha muestra el motivo junto a la observación', async () => {
    await fila(p, 'P004').getByRole('button', { name: 'Ver' }).click();
    await expect(p.getByRole('dialog').locator('tbody tr').first()).toContainText('Conteo físico — Conteo de noviembre');
    await p.keyboard.press('Escape');
  });
});

test.describe('Auditoría', () => {
  test('muestra ajustes, inicios de sesión y conteos', async () => {
    await irA(p, 'Auditoría');
    const tabla = p.locator('#tabla-auditoria');
    await expect(tabla).toContainText('Ajuste de inventario');
    await expect(tabla).toContainText('Inicio de sesión');
    await expect(tabla).toContainText('Conteo sin diferencia');
    await expect(tabla).toContainText('Motivo: Daño · Bodega PRINCIPAL · Stock 23 → 21');
  });

  test('el filtro por acción deja solo los 2 ajustes', async () => {
    // La acción está en «Más filtros»
    await p.getByRole('button', { name: /^Más filtros/ }).click();
    await p.getByLabel('Acción').selectOption('Ajuste de inventario');
    await p.getByRole('button', { name: 'Consultar' }).click();
    await expect(p.locator('#tabla-auditoria tbody tr')).toHaveCount(2);
  });

  test('descarga la auditoría para Excel (CSV)', async () => {
    const [descarga] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Descargar para Excel' }).click()]);
    expect(descarga.suggestedFilename()).toMatch(/^Auditoria_\d{4}-\d{2}-\d{2}\.csv$/);
  });

  test('ADMIN: sin errores de JavaScript', () => {
    expect(p.errores).toEqual([]);
  });
});

test.describe('BODEGA', () => {
  test('no ve Auditoría, sí ve el contador; no tiene Ajustar; solo Ingreso y Salida; el servidor rechaza lo demás', async ({ browser }) => {
    const b = await abrir(browser, 'bodega1');
    const menu = b.getByRole('navigation', { name: 'Principal' });
    await expect(menu.getByRole('link', { name: 'Auditoría' })).toHaveCount(0);
    await expect(b.locator('.menu-contador')).toBeVisible();

    await irA(b, 'Inventario');
    await expect(fila(b, 'P001')).toBeVisible();
    expect(await botones(b, 'P001')).toBe('Ver|+ Entrada|− Salida');

    await irA(b, 'Movimientos');
    await expect(b.getByLabel('Tipo de movimiento').locator('option')).toHaveText(['Entrada (llegó mercancía)', 'Salida (salió mercancía)']);

    // Llamadas "a mano" desde la consola del navegador: el servidor las rechaza
    const respuestas = await b.evaluate(async () => {
      const auditoria = await fetch('/api/auditoria');
      const conteo = await fetch('/api/ajustes/conteo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ codigo: 'P001', stockContado: 999, motivo: 'Daño' }) });
      return [auditoria.status, (await auditoria.json()).mensaje, conteo.status];
    });
    expect(respuestas).toEqual([403, 'Su rol no tiene permiso para hacer esto. Si lo necesita, pídaselo a un administrador.', 403]);

    // Los 2 intentos quedan en la auditoría
    const denegados = await p.evaluate(async () => (await (await fetch('/api/auditoria?accion=Acceso%20denegado&usuario=bodega1')).json()).filas.length);
    expect(denegados).toBe(2);

    // Y una ruta de administrador escrita a mano en la barra de direcciones tampoco sirve
    await b.goto('/usuarios');
    await expect(b.getByRole('heading', { level: 1, name: 'Sin permiso' })).toBeVisible();
    expect(b.errores).toEqual([]);
    await b.context().close();
  });
});
