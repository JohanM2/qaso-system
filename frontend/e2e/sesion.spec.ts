// Ingreso, sesión expirada, verificación en dos pasos, contraseña y usuarios.
import { expect, test } from '@playwright/test';
import { abrir, CLAVES, codigoTotp, ingresar, irA, reiniciarDatos } from './ayuda';

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => { await reiniciarDatos(); });

test('contraseña incorrecta: mensaje claro y sigue en la pantalla de ingreso', async ({ browser }) => {
  const p = await abrir(browser);
  await p.getByLabel('Usuario').fill('admin');
  await p.getByLabel('Contraseña').fill('mala');
  await p.getByRole('button', { name: 'Ingresar' }).click();
  await expect(p.getByRole('alert')).toHaveText('Usuario o contraseña incorrectos.');
  await expect(p.getByRole('heading', { name: 'QASO SYSTEM' })).toBeVisible();
  await p.context().close();
});

test('al recargar la página la sesión se conserva; "Salir" la cierra', async ({ browser }) => {
  const p = await abrir(browser, 'ver1');
  await p.reload();
  await expect(p.getByRole('heading', { level: 1, name: 'Panel' })).toBeVisible();
  await p.getByRole('button', { name: 'Salir' }).click();
  await expect(p.getByLabel('Usuario')).toBeVisible();
  await p.reload();
  await expect(p.getByLabel('Usuario')).toBeVisible();
  await p.context().close();
});

test('si la sesión expira, vuelve al ingreso con el aviso', async ({ browser }) => {
  const p = await abrir(browser, 'ver1');
  // Primero se deja terminar la carga del Panel (ahora hace más solicitudes). Si la consulta del stock
  // sigue en curso con la sesión válida, «Actualizar stock» se une a ella (React Query no cancela una consulta
  // que todavía no tiene datos) y el 401 nunca llega. En una corrida larga y cargada esto hacía fallar la prueba.
  await p.waitForLoadState('networkidle');
  // Se reemplaza la cookie por una sesión que el servidor no reconoce (como si hubiera expirado)
  await p.context().clearCookies();
  await p.context().addCookies([{ name: 'qaso_sesion', value: 'x'.repeat(43), domain: '127.0.0.1', path: '/api', httpOnly: true, sameSite: 'Strict' }]);
  await irA(p, 'Inventario');
  // La siguiente solicitud al servidor descubre que la sesión ya no es válida
  await p.getByRole('button', { name: 'Actualizar stock' }).click();
  await expect(p.getByRole('status')).toContainText('Su sesión se cerró por seguridad. Vuelva a ingresar.');
  await expect(p.getByLabel('Usuario')).toBeVisible();
  await p.context().close();
});

test.describe('Verificación en dos pasos (opcional)', () => {
  let secreto = '';

  test('se activa desde Mi cuenta escaneando el código QR', async ({ browser }) => {
    const p = await abrir(browser, 'bodega1');
    await p.getByRole('link', { name: 'Mi cuenta' }).click();
    await expect(p.getByText('Estado: desactivada')).toBeVisible();
    await p.getByRole('button', { name: 'Activar verificación en dos pasos' }).click();
    await expect(p.getByRole('img', { name: /Código QR/ })).toBeVisible();
    secreto = (await p.locator('.clave-secreta').innerText()).trim();
    expect(secreto).toMatch(/^[A-Z2-7]{32}$/);
    await p.getByLabel(/Escriba el código de 6 dígitos/).fill('000000');
    await p.getByRole('button', { name: 'Confirmar y activar' }).click();
    await expect(p.getByRole('alert')).toContainText('no es correcto');
    await p.getByLabel(/Escriba el código de 6 dígitos/).fill(codigoTotp(secreto));
    await p.getByRole('button', { name: 'Confirmar y activar' }).click();
    await expect(p.getByText('Estado: activa')).toBeVisible();
    await p.context().close();
  });

  test('al ingresar pide el código; uno incorrecto se rechaza y el correcto abre la aplicación', async ({ browser }) => {
    const p = await abrir(browser);
    await p.getByLabel('Usuario').fill('bodega1');
    await p.getByLabel('Contraseña').fill(CLAVES.bodega1);
    await p.getByRole('button', { name: 'Ingresar' }).click();
    const campo = p.getByLabel('Código de verificación');
    await expect(campo).toBeFocused();
    await campo.fill('123456');
    await p.getByRole('button', { name: 'Verificar' }).click();
    await expect(p.getByRole('alert')).toHaveText('El código no es correcto. Escriba el que muestra ahora la aplicación de su celular.');
    // El código del paso siguiente también es válido (el reloj del celular puede ir adelantado) y no se usó antes
    await campo.fill(codigoTotp(secreto, Date.now() + 30_000));
    await p.getByRole('button', { name: 'Verificar' }).click();
    await expect(p.getByRole('heading', { level: 1, name: 'Panel' })).toBeVisible();
    await p.context().close();
  });

  test('un administrador la restablece desde Usuarios (celular perdido)', async ({ browser }) => {
    const a = await abrir(browser, 'admin');
    await irA(a, 'Usuarios');
    const filaBodega = a.locator('tr[data-usuario="bodega1"]');
    await filaBodega.getByRole('button', { name: 'Activa: restablecer' }).click();
    await expect(a.getByRole('status').filter({ hasText: 'se quitó la verificación en dos pasos' })).toBeVisible();
    await expect(filaBodega).toContainText('No');
    await a.context().close();
    const b = await abrir(browser, 'bodega1'); // ingresa sin pedir código
    await b.context().close();
  });
});

test.describe('Contraseña y usuarios', () => {
  test('cambiar la contraseña propia: valida la confirmación y luego la cambia', async ({ browser }) => {
    const p = await abrir(browser, 'ver1');
    await p.getByRole('link', { name: 'Mi cuenta' }).click();
    await p.getByLabel('Contraseña actual').fill(CLAVES.ver1);
    await p.getByLabel('Nueva contraseña', { exact: true }).fill('NuevaClave#2026');
    await p.getByLabel('Confirmar nueva contraseña').fill('OtraCosa#2026');
    await p.getByRole('button', { name: 'Actualizar contraseña' }).click();
    await expect(p.getByRole('alert')).toContainText('La confirmación no coincide');
    await p.getByLabel('Confirmar nueva contraseña').fill('NuevaClave#2026');
    await p.getByRole('button', { name: 'Actualizar contraseña' }).click();
    await expect(p.getByRole('status').filter({ hasText: 'Listo: su contraseña cambió.' })).toBeVisible();
    await p.context().close();
    CLAVES.ver1 = 'NuevaClave#2026';
    const otra = await abrir(browser, 'ver1');
    await otra.context().close();
  });

  test('ADMIN crea un usuario, que luego puede entrar', async ({ browser }) => {
    const a = await abrir(browser, 'admin');
    await irA(a, 'Usuarios');
    await a.getByLabel('Usuario', { exact: true }).fill('ana.perez');
    await a.getByLabel('Nombre completo').fill('Ana Pérez');
    await a.getByLabel('Rol', { exact: true }).selectOption('BODEGA');
    await a.getByLabel('Contraseña inicial').fill('AnaClave#2026');
    await a.getByRole('button', { name: 'Crear usuario' }).click();
    await expect(a.locator('tr[data-usuario="ana.perez"]')).toBeVisible();
    await a.context().close();
    const ana = await abrir(browser);
    await ingresar(ana, 'ana.perez', 'AnaClave#2026');
    await ana.context().close();
  });

  test('no deja quitar el último par de administradores: muestra el mensaje del servidor', async ({ browser }) => {
    const a = await abrir(browser, 'admin');
    await irA(a, 'Usuarios');
    const fila = a.locator('tr[data-usuario="admin2"]');
    await fila.getByLabel('Rol de admin2').selectOption('CONSULTA');
    await fila.getByRole('button', { name: 'Guardar' }).click();
    await expect(a.getByRole('alert')).toContainText('al menos 2 administradores activos');
    expect(a.errores).toEqual([]);
    await a.context().close();
  });
});
