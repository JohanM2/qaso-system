// Varias empresas en la misma aplicación, desde la interfaz.
// El operador de la plataforma crea una empresa; su administrador entra con la contraseña temporal,
// la cambia y trabaja sin ver nada de la otra empresa; el operador la inactiva y la reactiva;
// "Mi empresa", la orden impresa a nombre de la empresa, la auditoría de la plataforma y los respaldos.
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { abrir, CAPTURAS, ingresar, irA, reiniciarDatos, type PaginaQaso } from './ayuda';

test.describe.configure({ mode: 'serial' });

const TEMPORAL = 'Temporal#2026';
const DEFINITIVA = 'Definitiva#2026';
let plat: PaginaQaso;

const aviso = (p: Page) => p.locator('.avisos');
const filaEmpresa = (p: Page, nombre: string) => p.locator(`tr[data-empresa="${nombre}"]`);
const tarjeta = (p: Page, nombre: string) => p.locator('#tarjetas-plataforma > div').filter({ hasText: nombre }).locator('dd');

test.beforeAll(async ({ browser }) => {
  await reiniciarDatos();
  plat = await abrir(browser, 'plataforma');
});
test.afterAll(async () => { await plat?.context().close(); });

test('el operador entra a Empresas, con su menú y las tarjetas de resumen', async () => {
  const menu = plat.getByRole('navigation', { name: 'Principal' });
  await expect(menu.getByRole('link')).toHaveText(['Mi cuenta', 'Empresas', 'Auditoría', 'Respaldos']);
  await expect(menu.locator('#menu-empresa')).toHaveText('Plataforma');
  await expect(plat.getByLabel('Bodega de trabajo')).toHaveCount(0);
  await expect(tarjeta(plat, 'Empresas activas')).toHaveText('1 de 1');
  await expect(tarjeta(plat, 'Usuarios activos')).toHaveText('4');
  await expect(filaEmpresa(plat, 'Empresa principal')).toContainText('Activa');
  await expect(filaEmpresa(plat, 'Empresa principal').locator('td[data-etiqueta="Administradores"]')).toHaveText('2');
});

test('no ve el inventario de ninguna empresa', async () => {
  await plat.goto('/inventario');
  await expect(plat.getByRole('heading', { level: 1, name: 'Empresas' })).toBeVisible();
  expect(await plat.evaluate(async () => (await fetch('/api/stock')).status)).toBe(403);
});

test('crea una empresa con sus 2 administradores (y avisa los errores antes de enviar)', async () => {
  await plat.getByRole('button', { name: 'Nueva empresa' }).click();
  const v = plat.getByRole('dialog', { name: 'Nueva empresa' });
  await v.getByLabel('Nombre o razón social').fill('Ferretería El Tornillo');
  await v.getByLabel('NIT', { exact: true }).fill('900.123.456');
  await v.getByLabel('Correo').fill('contacto@tornillo.test');
  for (const i of [1, 2]) {
    await v.getByLabel(`Usuario del administrador ${i}`).fill('jefe.tornillo');
    await v.getByLabel(`Nombre del administrador ${i}`).fill(`Administrador ${i} Tornillo`);
    await v.getByLabel(`Contraseña temporal ${i}`).fill(TEMPORAL);
  }
  await v.getByRole('button', { name: 'Crear empresa' }).click();
  await expect(v.getByRole('alert')).toHaveText('Los dos administradores no pueden tener el mismo usuario. Cambie uno.');
  await v.getByLabel('Usuario del administrador 2').fill('admin');
  await v.getByRole('button', { name: 'Crear empresa' }).click();
  await expect(v.getByRole('alert')).toContainText('«admin» ya existe');
  await v.getByLabel('Usuario del administrador 2').fill('jefa.tornillo');
  await plat.screenshot({ path: path.join(CAPTURAS, '01_nueva_empresa.png') });
  await v.getByRole('button', { name: 'Crear empresa' }).click();
  await expect(v).toHaveCount(0);
  await expect(aviso(plat)).toContainText('empresa «Ferretería El Tornillo» creada');
  await expect(filaEmpresa(plat, 'Ferretería El Tornillo')).toContainText('900123456-8');
  await expect(filaEmpresa(plat, 'Ferretería El Tornillo').locator('td[data-etiqueta="Último acceso"]')).toHaveText('Nunca');
  await expect(tarjeta(plat, 'Empresas activas')).toHaveText('2 de 2');
  await plat.screenshot({ path: path.join(CAPTURAS, '02_empresas.png'), fullPage: true });
});

test('el administrador nuevo debe cambiar la contraseña temporal y luego trabaja solo con su empresa', async ({ browser }) => {
  const jefe = await abrir(browser);
  await ingresar(jefe, 'jefe.tornillo', TEMPORAL, null);
  await expect(jefe.getByRole('heading', { name: 'Cambie su contraseña temporal' })).toBeVisible();
  await expect(jefe.getByText('Ferretería El Tornillo')).toBeVisible();
  await jefe.screenshot({ path: path.join(CAPTURAS, '03_cambio_clave.png') });
  // Mientras no la cambie, el servidor tampoco le deja usar nada más
  expect(await jefe.evaluate(async () => (await (await fetch('/api/stock')).json()).codigo)).toBe('CAMBIO_CLAVE_REQUERIDO');
  await jefe.getByLabel('Contraseña actual').fill(TEMPORAL);
  await jefe.getByLabel('Nueva contraseña', { exact: true }).fill(DEFINITIVA);
  await jefe.getByLabel('Confirmar nueva contraseña').fill(DEFINITIVA);
  await jefe.getByRole('button', { name: 'Actualizar contraseña' }).click();
  await expect(jefe.getByRole('heading', { level: 1, name: 'Panel' })).toBeVisible();
  await expect(jefe.locator('#menu-empresa')).toHaveText('Ferretería El Tornillo');

  // Empresa nueva: sin productos, con sus catálogos, y sin rastro de la empresa principal
  await irA(jefe, 'Inventario');
  await expect(jefe.locator('tr[data-codigo]')).toHaveCount(0);
  await irA(jefe, 'Buscar');
  await jefe.getByLabel('Buscar por código, nombre o grupo').fill('Tornillo 1/4');
  await expect(jefe.locator('tr[data-codigo]')).toHaveCount(0);
  await irA(jefe, 'Usuarios');
  await expect(jefe.locator('#contenido')).toContainText('jefa.tornillo');
  await expect(jefe.locator('#contenido')).not.toContainText('bodega1');
  await irA(jefe, 'Nuevo producto');
  // La empresa nueva ya tiene sus unidades y grupos predeterminados
  await expect(jefe.getByLabel('Unidad de medida')).toHaveValue('Unidades');
  await expect(jefe.getByLabel('Grupo', { exact: true })).toHaveValue('General');
  await jefe.getByLabel('Código', { exact: true }).fill('P001'); // Ahora también está «Código de barras»
  await jefe.getByLabel('Nombre').fill('Martillo de la ferretería');
  await jefe.getByRole('button', { name: 'Registrar producto' }).click();
  await expect(jefe.getByRole('status').filter({ hasText: 'Listo: producto creado.' })).toBeVisible();
  expect(jefe.errores).toEqual([]);
  await jefe.context().close();
});

test('la empresa principal no ve nada de la nueva, aunque use los mismos códigos', async ({ browser }) => {
  const admin = await abrir(browser, 'admin');
  await expect(admin.locator('#menu-empresa')).toHaveText('Empresa principal');
  const p001 = await admin.evaluate(async () => (await (await fetch('/api/productos/P001')).json()).producto.nombre);
  expect(p001).toBe('Tornillo 1/4"');
  await irA(admin, 'Auditoría');
  await admin.getByRole('button', { name: 'Consultar' }).click();
  await expect(admin.locator('#tabla-auditoria')).not.toContainText('jefe.tornillo');
  await admin.context().close();
});

test('Mi empresa: el ADMIN cambia los datos y la orden impresa sale a nombre de la empresa', async ({ browser }) => {
  const admin = await abrir(browser, 'admin');
  await irA(admin, 'Mi empresa');
  await admin.getByLabel('Nombre o razón social').fill('Distribuidora Principal S.A.S.');
  await admin.getByLabel('NIT', { exact: true }).fill('800200300');
  await admin.getByLabel('Teléfono').fill('601 555 0000');
  await admin.getByRole('button', { name: 'Guardar cambios' }).click();
  await expect(aviso(admin)).toContainText('Datos de la empresa actualizados');
  await expect(admin.locator('#menu-empresa')).toHaveText('Distribuidora Principal S.A.S.');
  await expect(admin.getByLabel('NIT', { exact: true })).toHaveValue('800200300-5');
  await admin.screenshot({ path: path.join(CAPTURAS, '04_mi_empresa.png'), fullPage: true });

  // Una orden en borrador, abierta para imprimir
  const numero = await admin.evaluate(async () => {
    const prv = (await (await fetch('/api/proveedores')).json()).proveedores[0].id;
    const r = await fetch('/api/ordenes-compra', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ proveedor: prv, bodega: 'PRINCIPAL', lineas: [{ codigo: 'P001', cantidad: 3, costo: 1000 }] }) });
    return (await r.json()).numero as string;
  });
  await irA(admin, 'Órdenes de compra');
  await admin.locator(`tr[data-orden="${numero}"]`).getByRole('button', { name: /^Ver/ }).click();
  await admin.emulateMedia({ media: 'print' });
  await expect(admin.locator('#impresion-orden h1')).toHaveText(`Distribuidora Principal S.A.S. — Orden de compra ${numero}`);
  await expect(admin.locator('#impresion-orden .impresion-empresa')).toHaveText('NIT 800200300-5 · 601 555 0000');
  await admin.emulateMedia({ media: 'screen' });

  // Los otros roles no tienen "Mi empresa" en el menú, pero ven el nombre de su empresa
  const ver = await abrir(browser, 'ver1');
  await expect(ver.getByRole('navigation', { name: 'Principal' }).getByRole('link', { name: 'Mi empresa' })).toHaveCount(0);
  await expect(ver.locator('#menu-empresa')).toHaveText('Distribuidora Principal S.A.S.');
  await ver.context().close();
  await admin.context().close();
});

test('el operador inactiva la empresa (con motivo): sus usuarios salen y no pueden entrar; al reactivarla vuelven', async ({ browser }) => {
  const jefe = await abrir(browser);
  await ingresar(jefe, 'jefe.tornillo', DEFINITIVA);

  await plat.getByRole('button', { name: 'Actualizar' }).click();
  await filaEmpresa(plat, 'Ferretería El Tornillo').getByRole('button', { name: 'Desactivar Ferretería El Tornillo' }).click();
  const v = plat.getByRole('dialog', { name: 'Desactivar empresa' });
  await v.getByRole('button', { name: 'Desactivar empresa' }).click();
  await expect(v.getByRole('alert')).toContainText('al menos 5 letras');
  await v.getByLabel('Motivo').fill('Terminó el periodo de prueba');
  await v.getByRole('button', { name: 'Desactivar empresa' }).click();
  // (también se cierra la sesión que dejó abierta la prueba anterior al cerrar el navegador sin salir)
  await expect(aviso(plat)).toContainText(/desactivada\. Se (cerró 1 sesión|cerraron 2 sesiones)/);
  await expect(filaEmpresa(plat, 'Ferretería El Tornillo')).toContainText('Inactiva');
  await expect(filaEmpresa(plat, 'Ferretería El Tornillo')).toContainText('Terminó el periodo de prueba');
  await expect(tarjeta(plat, 'Empresas inactivas')).toHaveText('1');

  // La sesión abierta del administrador ya no sirve: su siguiente consulta al servidor lo devuelve al ingreso
  await irA(jefe, 'Usuarios');
  await expect(jefe.getByRole('button', { name: 'Ingresar' })).toBeVisible();
  await ingresar(jefe, 'jefe.tornillo', DEFINITIVA, null);
  await expect(jefe.getByRole('alert')).toContainText('Usuario o contraseña incorrectos');

  await filaEmpresa(plat, 'Ferretería El Tornillo').getByRole('button', { name: 'Reactivar Ferretería El Tornillo' }).click();
  await plat.getByRole('dialog', { name: 'Reactivar empresa' }).getByRole('button', { name: 'Reactivar empresa' }).click();
  await expect(aviso(plat)).toContainText('reactivada');
  // Vuelve a entrar y queda en la pantalla donde estaba
  await ingresar(jefe, 'jefe.tornillo', DEFINITIVA, 'Usuarios');
  await jefe.context().close();
});

test('la auditoría de la plataforma muestra lo que hizo el operador en cada empresa', async () => {
  await irA(plat, 'Auditoría');
  await expect(plat.getByRole('heading', { level: 1, name: 'Auditoría de la plataforma' })).toBeVisible();
  const tabla = plat.locator('#tabla-auditoria');
  await expect(tabla).toContainText('Empresa creada');
  await expect(tabla).toContainText('Empresa inactivada');
  await expect(tabla.locator('tr').filter({ hasText: 'Empresa creada' }).locator('td[data-etiqueta="Empresa"]')).toHaveText('Ferretería El Tornillo');
  await expect(tabla).not.toContainText('Producto creado');
  await plat.screenshot({ path: path.join(CAPTURAS, '05_auditoria_plataforma.png'), fullPage: true });
});

test('el operador crea y descarga respaldos completos (uno por minuto)', async () => {
  await irA(plat, 'Respaldos');
  await plat.getByRole('button', { name: 'Crear respaldo' }).click();
  await expect(plat.getByRole('status').filter({ hasText: 'Respaldo creado' })).toBeVisible();
  await expect(plat.locator('#tabla-respaldos tbody tr')).toHaveCount(1);
  await plat.getByRole('button', { name: 'Crear respaldo' }).click();
  await expect(plat.getByRole('alert')).toContainText('menos de un minuto');
  const [descarga] = await Promise.all([plat.waitForEvent('download'), plat.locator('#tabla-respaldos').getByRole('button', { name: 'Descargar' }).click()]);
  expect(descarga.suggestedFilename()).toMatch(/^respaldo_.+\.json\.gz$/);
  expect(plat.errores).toEqual([]);
});

test('en el celular el operador también usa la pantalla de empresas', async ({ browser }) => {
  const p = await abrir(browser, 'plataforma', { viewport: { width: 390, height: 844 } });
  await expect(p.locator('tr[data-empresa]')).toHaveCount(2);
  expect(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await p.screenshot({ path: path.join(CAPTURAS, '06_empresas_celular.png'), fullPage: true });
  await p.context().close();
});
