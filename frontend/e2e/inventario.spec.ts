import { expect, test } from '@playwright/test';
import { abrir, botones, celdaStock, fila, irA, reiniciarDatos, type PaginaQaso } from './ayuda';

test.describe.configure({ mode: 'serial' });

let p: PaginaQaso;
test.beforeAll(async ({ browser }) => {
  await reiniciarDatos();
  p = await abrir(browser, 'admin');
  await irA(p, 'Inventario');
  await expect(fila(p, 'P001')).toBeVisible();
});
test.afterAll(async () => { await p?.context().close(); });

test.describe('ADMIN', () => {
  test('ve las 6 acciones de cada producto', async () => {
    expect(await botones(p, 'P001')).toBe('Ver|+ Entrada|− Salida|Ajustar|Editar|Desactivar');
  });

  test('un nombre con HTML malicioso se muestra como texto y no se ejecuta', async () => {
    await expect(fila(p, 'P003')).toContainText('<img src=x onerror=');
    expect(await p.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
  });

  test('ficha: título, cifras, movimientos y gráfica con detalle al pasar el cursor', async () => {
    await fila(p, 'P004').getByRole('button', { name: 'Ver' }).click();
    const ficha = p.getByRole('dialog', { name: 'P004 — Guantes de nitrilo' });
    await expect(ficha).toBeVisible();
    expect((await ficha.locator('.cifras dd').allInnerTexts()).join(',')).toBe('23,4,60,37,6');
    await expect(ficha.locator('tbody tr')).toHaveCount(6);
    const grafica = ficha.locator('.grafica svg.recharts-surface');
    await expect(grafica).toBeVisible();
    const caja = (await grafica.boundingBox())!;
    await p.mouse.move(caja.x + caja.width * 0.45, caja.y + caja.height * 0.5);
    await expect(ficha.locator('.grafica-detalle')).toBeVisible();
    await expect(ficha.locator('.grafica-detalle')).toContainText('Cajas');
  });

  test('Escape cierra la ficha', async () => {
    await p.keyboard.press('Escape');
    await expect(p.getByRole('dialog')).toHaveCount(0);
  });

  test('editar: cambia nombre, grupo y mínimo; la tabla se actualiza y avisa', async () => {
    await fila(p, 'P001').getByRole('button', { name: 'Editar' }).click();
    const v = p.getByRole('dialog', { name: 'Editar producto P001' });
    await expect(v.getByLabel('Código (no se puede cambiar)')).toBeDisabled();
    await v.getByLabel('Nombre').fill('Tornillo 1/4" zincado');
    await v.getByLabel('Grupo').selectOption('General');
    await v.getByLabel('Stock mínimo').fill('3');
    await v.getByRole('button', { name: 'Guardar cambios' }).click();
    await expect(p.getByRole('dialog')).toHaveCount(0);
    await expect(fila(p, 'P001')).toContainText('zincado');
    await expect(fila(p, 'P001')).toContainText('General');
    await expect(fila(p, 'P001')).toHaveClass(/estado-normal/);
    await expect(p.locator('.avisos')).toContainText('Listo: se guardaron los cambios del producto.');
  });

  test('entrada rápida: P002 pasa de 0 a 30 y queda registrada con el usuario de la sesión', async () => {
    await fila(p, 'P002').getByRole('button', { name: '+ Entrada' }).click();
    const v = p.getByRole('dialog', { name: 'Registrar entrada — P002' });
    await v.getByLabel('Cantidad a ingresar').fill('30');
    await v.getByLabel('Observaciones').fill('Factura 123');
    await v.getByRole('button', { name: 'Guardar entrada' }).click();
    await expect(celdaStock(p, 'P002')).toHaveText('30');
    await fila(p, 'P002').getByRole('button', { name: 'Ver' }).click();
    const primera = p.getByRole('dialog').locator('tbody tr').first();
    await expect(primera).toContainText('Entrada');
    await expect(primera).toContainText('admin');
    await expect(primera).toContainText('Factura 123');
    await p.keyboard.press('Escape');
  });

  test('salida rápida: avisa stock insuficiente y luego registra la salida (30 → 20)', async () => {
    await fila(p, 'P002').getByRole('button', { name: '− Salida' }).click();
    const v = p.getByRole('dialog', { name: 'Registrar salida — P002' });
    await v.getByLabel('Cantidad a retirar').fill('500');
    await v.getByRole('button', { name: 'Guardar salida' }).click();
    await expect(v.getByRole('alert')).toHaveText('No alcanza: solo hay 30 en esta bodega. Escriba una cantidad menor.');
    await v.getByLabel('Cantidad a retirar').fill('10');
    await v.getByRole('button', { name: 'Guardar salida' }).click();
    await expect(celdaStock(p, 'P002')).toHaveText('20');
  });

  test('desactivar: pide confirmación, advierte el stock que queda y el producto sale de la lista', async () => {
    await fila(p, 'P004').getByRole('button', { name: 'Desactivar' }).click();
    const v = p.getByRole('dialog', { name: 'Desactivar P004' });
    await expect(v).toContainText('todavía tiene 23 Cajas en stock');
    await v.getByRole('button', { name: 'Desactivar producto' }).click();
    await expect(fila(p, 'P004')).toHaveCount(0);
  });

  test('"Mostrar inactivos": P004 aparece en gris, sin entrada ni salida', async () => {
    await p.getByLabel('Mostrar inactivos').check();
    await expect(fila(p, 'P004')).toHaveClass(/estado-inactivo/);
    expect(await botones(p, 'P004')).toBe('Ver|Editar|Reactivar');
  });

  test('las alertas no incluyen inactivos', async () => {
    await p.getByRole('button', { name: 'Solo alertas' }).click();
    await expect(p.getByRole('button', { name: 'Solo alertas' })).toHaveAttribute('aria-pressed', 'true');
    await expect(fila(p, 'P004')).toHaveCount(0);
    await p.getByRole('button', { name: 'Solo alertas' }).click();
  });

  test('reactivar: P004 vuelve a estar activo', async () => {
    await fila(p, 'P004').getByRole('button', { name: 'Reactivar' }).click();
    await p.getByRole('dialog', { name: 'Reactivar P004' }).getByRole('button', { name: 'Reactivar producto' }).click();
    await expect(fila(p, 'P004')).not.toHaveClass(/estado-inactivo/);
    await p.getByLabel('Mostrar inactivos').uncheck();
    await expect(fila(p, 'P004')).toBeVisible();
  });

  test('desde la ficha se puede abrir la salida rápida', async () => {
    await fila(p, 'P004').getByRole('button', { name: 'Ver' }).click();
    await p.getByRole('dialog').getByRole('button', { name: '− Salida' }).click();
    await expect(p.getByRole('dialog', { name: 'Registrar salida — P004' }).getByLabel('Cantidad a retirar')).toBeVisible();
    await p.keyboard.press('Escape');
  });

  test('Buscar también tiene la columna de acciones', async () => {
    await irA(p, 'Buscar');
    await p.getByLabel('Buscar por código, nombre o grupo').fill('aceite');
    await p.getByRole('button', { name: 'Buscar', exact: true }).click();
    await expect(fila(p, 'P003').locator('.acciones-fila button')).toHaveCount(6);
  });

  test('sin errores de JavaScript', () => {
    expect(p.errores).toEqual([]);
  });
});

test.describe('BODEGA y CONSULTA', () => {
  test('BODEGA: solo Ver, Entrada y Salida', async ({ browser }) => {
    const b = await abrir(browser, 'bodega1');
    await irA(b, 'Inventario');
    await expect(fila(b, 'P001')).toBeVisible();
    expect(await botones(b, 'P001')).toBe('Ver|+ Entrada|− Salida');
    expect(b.errores).toEqual([]);
    await b.context().close();
  });

  test('CONSULTA: solo Ver, y la ficha no ofrece acciones ni ejecuta el nombre malicioso', async ({ browser }) => {
    const c = await abrir(browser, 'ver1');
    await irA(c, 'Inventario');
    await expect(fila(c, 'P001')).toBeVisible();
    expect(await botones(c, 'P001')).toBe('Ver');
    await fila(c, 'P003').getByRole('button', { name: 'Ver' }).click();
    const ficha = c.getByRole('dialog');
    await expect(ficha.locator('.grafica svg.recharts-surface')).toBeVisible();
    await expect(ficha.locator('.acciones-fila button')).toHaveCount(0);
    expect(await c.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
    expect(c.errores).toEqual([]);
    await c.context().close();
  });
});

test.describe('Celular', () => {
  test('la gráfica cabe dentro de la ficha y la página no se desborda a lo ancho', async ({ browser }) => {
    const m = await abrir(browser, 'admin', { viewport: { width: 390, height: 844 } });
    await m.getByRole('button', { name: 'Menú' }).click();
    await irA(m, 'Inventario');
    await expect(fila(m, 'P004')).toBeVisible();
    expect(await m.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await fila(m, 'P004').getByRole('button', { name: 'Ver' }).click();
    const svg = m.getByRole('dialog').locator('.grafica svg.recharts-surface');
    await expect(svg).toBeVisible();
    const [s, v] = await Promise.all([svg.boundingBox(), m.getByRole('dialog').boundingBox()]);
    expect(s!.x + s!.width).toBeLessThanOrEqual(v!.x + v!.width + 1);
    await m.context().close();
  });
});
