import fs from 'node:fs';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { abrir, CAPTURAS, irA, reiniciarDatos, type PaginaQaso } from './ayuda';

test.describe.configure({ mode: 'serial' });

async function revisar(p: Page, nombre: string) {
  const r = await new AxeBuilder({ page: p }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const problemas = r.violations.map((v) => `${v.id} (${v.impact}): ${v.help} → ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`);
  expect(problemas, `Problemas de accesibilidad en ${nombre}`).toEqual([]);
}

const captura = (p: Page, nombre: string) => p.screenshot({ path: path.join(CAPTURAS, `busqueda_B_${nombre}.png`) });
const buscador = (p: Page) => p.getByRole('dialog', { name: 'Buscar en QASO' });
const campo = (p: Page) => buscador(p).getByRole('searchbox', { name: 'Buscar en QASO' });
const grupo = (p: Page, nombre: string) => buscador(p).getByRole('region', { name: nombre });
const boton = (p: Page) => p.getByRole('navigation', { name: 'Principal' }).getByRole('button', { name: 'Buscar en QASO' });

/** 12 órdenes de compra (la 12 enviada al proveedor), creadas con la API desde la sesión del administrador. */
async function crearOrdenes(p: Page) {
  const errores = await p.evaluate(async () => {
    const json = { 'Content-Type': 'application/json', Accept: 'application/json' };
    const prov = await (await fetch('/api/proveedores', { headers: json })).json() as { proveedores: { id: number; nombre: string }[] };
    const andina = prov.proveedores.find((x) => x.nombre.startsWith('Distribuidora Andina'))!.id;
    const malos: string[] = [];
    for (let i = 1; i <= 12; i++) {
      const r = await fetch('/api/ordenes-compra', { method: 'POST', headers: json,
        body: JSON.stringify({ proveedor: andina, bodega: 'PRINCIPAL', lineas: [{ codigo: 'P002', cantidad: i, costo: 1000 }] }) });
      if (!r.ok) malos.push(`orden ${i}: ${r.status}`);
    }
    const envio = await fetch('/api/ordenes-compra/OC-000012/envio', { method: 'POST', headers: json, body: '{}' });
    if (!envio.ok) malos.push(`envío: ${envio.status}`);
    return malos;
  });
  expect(errores).toEqual([]);
}

test.beforeAll(async ({ browser }) => {
  await reiniciarDatos();
  const admin = await abrir(browser, 'admin');
  await crearOrdenes(admin);
  await admin.context().close();
});

test.describe('un novato de bodega busca sin saberse los códigos ni el menú', () => {
  let bod: PaginaQaso;
  test.beforeAll(async ({ browser }) => { bod = await abrir(browser, 'bodega1'); });
  test.afterAll(async () => { await bod.context().close(); });

  test('el botón del menú y Ctrl+K abren el buscador; Escape lo cierra y el foco vuelve', async () => {
    await expect(boton(bod)).toBeVisible();
    await expect(boton(bod)).toHaveAttribute('aria-keyshortcuts', 'Control+K');
    await boton(bod).click();
    await expect(campo(bod)).toBeFocused();
    await expect(buscador(bod)).toContainText('Un documento por su número: «oc 12», «R-3» o solo «12».');
    await captura(bod, '01_vacio');
    await revisar(bod, 'buscador vacío');
    await bod.keyboard.press('Escape');
    await expect(buscador(bod)).toBeHidden();
    await expect(boton(bod)).toBeFocused();

    // Ctrl+K desde cualquier pantalla, aunque el cursor esté en un campo
    await irA(bod, 'Movimientos');
    await bod.getByLabel('Cantidad').click();
    await bod.keyboard.press('Control+k');
    await expect(campo(bod)).toBeFocused();
    await bod.keyboard.press('Escape');
    await expect(bod.getByLabel('Cantidad')).toBeFocused();
  });

  test('«guantes»: el producto con su stock y los botones para registrar', async () => {
    await bod.keyboard.press('Control+k');
    await campo(bod).pressSequentially('guantes');
    const productos = grupo(bod, 'Productos');
    const guantes = productos.locator('[data-producto="P004"]');
    await expect(guantes).toContainText('Guantes de nitrilo');
    await expect(guantes).toContainText('Hay 23 cajas en Bodega principal');
    await expect(guantes.locator('mark').first()).toHaveText('Guantes');
    await expect(guantes.getByRole('button')).toHaveText(['Ver ficha', '+ Entrada', '− Salida', 'Kardex']);
    // El glosario y las pantallas también aparecen, después de los datos
    await expect(buscador(bod).getByRole('status')).toContainText('Encontramos 1 producto');
    await captura(bod, '02_guantes');
    await revisar(bod, 'buscador con un producto');

    // «− Salida» abre la salida rápida de ese producto, sin cambiar de pantalla
    await guantes.getByRole('button', { name: '− Salida' }).click();
    const salida = bod.getByRole('dialog', { name: 'Registrar salida — P004' });
    await expect(salida).toBeVisible();
    await expect(buscador(bod)).toBeHidden();
    await bod.keyboard.press('Escape');
    await expect(salida).toBeHidden();
  });

  test('«oc 12» y Enter abren la orden; al cerrarla el foco vuelve al buscador del menú', async () => {
    await boton(bod).click();
    await campo(bod).fill('oc 12');
    await campo(bod).press('Enter');
    const orden = bod.getByRole('dialog', { name: 'Orden de compra OC-000012' });
    await expect(orden).toBeVisible();
    await expect(orden).toContainText('Enviada');
    await expect(bod.getByRole('heading', { level: 1, name: 'Órdenes de compra' })).toBeVisible();
    // El foco queda dentro de la ventana de la orden (no en el título de la pantalla de atrás)
    await expect(orden.getByRole('button', { name: 'Cerrar', exact: true })).toBeFocused();
    // El número no se queda en la dirección: si se busca otra vez la misma orden, se abre de nuevo
    expect(new URL(bod.url()).search).toBe('');
    await captura(bod, '03_orden');
    await bod.keyboard.press('Escape');
    await expect(orden).toBeHidden();
    await expect(boton(bod)).toBeFocused();

    // Solo «3»: el 3 de cada tipo que exista (aquí, solo la orden)
    await bod.keyboard.press('Control+k');
    await campo(bod).fill('3');
    await expect(grupo(bod, 'Documentos').getByRole('button')).toHaveText([/^Orden de compra OC-000003Borrador/]);
    await bod.keyboard.press('Escape');
  });

  test('«venta»: lleva a Movimientos con la salida ya elegida', async () => {
    await irA(bod, 'Panel');
    await boton(bod).click();
    await campo(bod).pressSequentially('venta');
    const pantallas = grupo(bod, 'Pantallas');
    await expect(pantallas.getByRole('button').first()).toContainText('Registrar una salida: una venta, un despacho o un consumo');
    await expect(grupo(bod, 'Ayuda').getByRole('button').first()).toContainText('Salida');
    await expect(buscador(bod).getByRole('status')).toContainText('Encontramos');
    await captura(bod, '04_venta');
    await revisar(bod, 'buscador con pantallas y ayuda');
    // Con las flechas hasta la pantalla y Enter
    await campo(bod).press('ArrowDown');
    await expect(pantallas.getByRole('button').first()).toBeFocused();
    await bod.keyboard.press('Enter');
    await expect(bod.getByRole('heading', { level: 1, name: 'Movimientos' })).toBeFocused();
    await expect(bod.getByLabel('Tipo de movimiento')).toHaveValue('SALIDA');
  });

  test('«cambiar mi contraseña» lleva a Mi cuenta; algo que no existe dice qué hacer', async () => {
    await bod.keyboard.press('Control+k');
    await campo(bod).fill('cambiar mi contraseña');
    await expect(grupo(bod, 'Pantallas').getByRole('button').first()).toContainText('Mi cuenta');
    await campo(bod).press('Enter');
    await expect(bod.getByRole('heading', { level: 1, name: 'Mi cuenta' })).toBeVisible();

    await bod.keyboard.press('Control+k');
    await campo(bod).fill('xyzqw');
    await expect(buscador(bod)).toContainText('No encontramos nada con «xyzqw». Revise cómo lo escribió');
    await bod.keyboard.press('Escape');
    expect(bod.errores).toEqual([]);
  });
});

test.describe('cada rol ve lo suyo', () => {
  test('CONSULTA: sin entradas ni salidas; el kardex del producto con un toque', async ({ browser }) => {
    const ver = await abrir(browser, 'ver1');
    await boton(ver).click();
    await campo(ver).pressSequentially('guantes');
    const guantes = grupo(ver, 'Productos').locator('[data-producto="P004"]');
    await expect(guantes.getByRole('button')).toHaveText(['Ver ficha', 'Kardex']);
    // Tampoco las pantallas que no puede abrir
    await campo(ver).fill('venta');
    await expect(grupo(ver, 'Ayuda')).toBeVisible();
    await expect(buscador(ver).locator('[data-pantalla="/movimientos?tipo=SALIDA"]')).toHaveCount(0);
    await campo(ver).fill('guantes');
    await guantes.getByRole('button', { name: 'Kardex' }).click();
    await expect(ver.getByRole('heading', { level: 1, name: 'Kardex' })).toBeVisible();
    await expect(ver.locator('#kx-codigo-elegido')).toContainText('Guantes de nitrilo');
    expect(ver.errores).toEqual([]);
    await ver.context().close();
  });

  test('ADMIN: usuarios y proveedores; la fila elegida queda marcada', async ({ browser }) => {
    const admin = await abrir(browser, 'admin');
    await admin.keyboard.press('Control+k');
    await campo(admin).fill('bodeguero');
    const usuarios = grupo(admin, 'Usuarios');
    await expect(usuarios).toContainText('bodega1');
    await usuarios.getByRole('button').first().click();
    await expect(admin.getByRole('heading', { level: 1, name: 'Usuarios' })).toBeVisible();
    await expect(admin.locator('tr.fila-elegida')).toHaveAttribute('data-usuario', 'bodega1');
    await expect(admin.getByLabel('Nombre de bodega1')).toBeFocused();
    await captura(admin, '05_usuario_elegido');

    await admin.keyboard.press('Control+k');
    await campo(admin).fill('900.123.456');
    const proveedores = grupo(admin, 'Proveedores');
    await expect(proveedores).toContainText('Distribuidora Andina (prueba)');
    await proveedores.getByRole('button', { name: 'Ver sus órdenes' }).click();
    await expect(admin.getByLabel('Proveedor', { exact: true })).toHaveValue(/\d+/);
    await expect(admin.getByLabel('Proveedor', { exact: true }).locator('option:checked')).toHaveText('Distribuidora Andina (prueba)');
    await expect(admin.locator('#tabla-ordenes tbody tr')).toHaveCount(12);
    expect(admin.errores).toEqual([]);
    await admin.context().close();
  });

  test('BODEGA no ve usuarios en el buscador', async ({ browser }) => {
    const bod = await abrir(browser, 'bodega1');
    await bod.keyboard.press('Control+k');
    await campo(bod).fill('bodeguero');
    await expect(buscador(bod)).toContainText('No encontramos nada con «bodeguero»');
    await bod.context().close();
  });

  test('el operador de la plataforma encuentra empresas y sus pantallas, no datos de negocio', async ({ browser }) => {
    const plat = await abrir(browser, 'plataforma');
    await boton(plat).click();
    await expect(buscador(plat)).toContainText('Una empresa: su nombre o su NIT.');
    await campo(plat).fill('principal');
    const empresas = grupo(plat, 'Empresas');
    await expect(empresas.getByRole('button')).toHaveText([/^Empresa principal/]);
    await revisar(plat, 'buscador de la plataforma');
    await empresas.getByRole('button').first().click();
    await expect(plat.locator('tr.fila-elegida')).toHaveAttribute('data-empresa', 'Empresa principal');
    await plat.keyboard.press('Control+k');
    await campo(plat).fill('guantes');
    await expect(buscador(plat)).toContainText('No encontramos nada con «guantes»');
    await campo(plat).fill('copia de seguridad');
    await expect(grupo(plat, 'Pantallas').getByRole('button').first()).toContainText('Respaldos');
    await captura(plat, '06_plataforma');
    expect(plat.errores).toEqual([]);
    await plat.context().close();
  });
});

test('en el celular: la lupa de la barra abre el buscador a toda la pantalla', async ({ browser }) => {
  const p = await abrir(browser, 'bodega1', { viewport: { width: 375, height: 812 } });
  await expect(boton(p)).toBeHidden();
  await p.getByRole('banner').getByRole('button', { name: 'Buscar' }).click();
  await expect(campo(p)).toBeFocused();
  await campo(p).pressSequentially('guantes');
  const guantes = grupo(p, 'Productos').locator('[data-producto="P004"]');
  await expect(guantes).toContainText('Hay 23 cajas');
  const caja = (await buscador(p).boundingBox())!;
  expect(caja.x).toBe(0);
  expect(caja.width).toBe(375);
  expect(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  for (const b of await guantes.getByRole('button').all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(24);
  await captura(p, '07_celular');
  await revisar(p, 'buscador en el celular');
  await guantes.getByRole('button', { name: 'Ver ficha' }).click();
  await expect(p.getByRole('dialog', { name: 'P004 — Guantes de nitrilo' })).toBeVisible();
  expect(p.errores).toEqual([]);
  await p.context().close();
});

// ---------- Medida para la tesis ----------
// Igual que en la Parte A: teclas, toques (clics) y pantallas que la persona recorre; los segundos se estiman con el
// modelo KLM (Card, Moran y Newell, 1980) más la espera medida de la aplicación. El buscador es una ventana: no cuenta
// como pantalla nueva.
const KLM = { K: 0.28, P: 1.1, BB: 0.2, H: 0.4, M: 1.35 } as const;

class Medida {
  teclas = 0; toques = 0; pantallas = 1; segundosPersona = 0; private inicio = 0; private persona = 0;
  constructor(readonly nombre: string) {}
  empezar() { this.inicio = performance.now(); this.persona = 0; }
  private async hacer(segundos: number, accion: () => Promise<void>) {
    const t = performance.now();
    await accion();
    this.persona += performance.now() - t;
    this.segundosPersona += segundos;
  }
  pensar() { this.segundosPersona += KLM.M; }
  mano() { this.segundosPersona += KLM.H; }
  tocar(l: Locator, pantallaNueva = false) { this.toques++; if (pantallaNueva) this.pantallas++; return this.hacer(KLM.P + KLM.BB, () => l.click()); }
  /** Bajar con la rueda del ratón hasta algo que no se ve: un movimiento más (P). */
  bajar(l: Locator) { this.toques++; return this.hacer(KLM.P, () => l.scrollIntoViewIfNeeded()); }
  elegir(l: Locator, valor: string) { this.toques += 2; return this.hacer(2 * (KLM.P + KLM.BB), async () => { await l.selectOption(valor); }); }
  escribir(l: Locator, texto: string) { this.teclas += texto.length; return this.hacer(texto.length * KLM.K, () => l.pressSequentially(texto)); }
  tecla(p: Page, k: string, cuantas = 1) { this.teclas += cuantas; return this.hacer(cuantas * KLM.K, () => p.keyboard.press(k)); }
  terminar() { return Math.max(0, (performance.now() - this.inicio - this.persona) / 1000); }
  linea() {
    const total = this.segundosPersona + this.terminar();
    return { texto: `${this.nombre.padEnd(68)} ${String(this.teclas).padStart(6)} ${String(this.toques).padStart(6)} ${String(this.pantallas).padStart(9)} ${total.toFixed(1).padStart(10)}`, total };
  }
}

/** ¿Está el elemento dentro de lo que se ve de la pantalla? */
async function visibleSinBajar(p: Page, l: Locator): Promise<boolean> {
  const c = await l.boundingBox();
  const alto = p.viewportSize()!.height;
  return !!c && c.y >= 0 && c.y + c.height <= alto;
}

test('medida: encontrar un producto, una orden y una pantalla, antes y después', async ({ browser }) => {
  const p = await abrir(browser, 'bodega1');
  const lineas: string[] = [];
  const totales: Record<string, number> = {};
  const menu = (texto: string) => p.getByRole('navigation', { name: 'Principal' }).getByRole('link', { name: new RegExp('^' + texto) });
  const anotar = (clave: string, m: Medida) => { const l = m.linea(); lineas.push(l.texto); totales[clave] = l.total; };
  // Cada tarea empieza en el Panel ya cargado (sin consultas pendientes)
  const alPanel = async () => {
    if (new URL(p.url()).pathname !== '/') await irA(p, 'Panel');
    await expect(p.getByRole('heading', { level: 1, name: 'Panel' })).toBeVisible();
    await p.waitForLoadState('networkidle');
  };

  // 1. Abrir la ficha de un producto desde el Panel. Antes: ir a «Buscar», escribir y tocar «Ver».
  await alPanel();
  const a1 = new Medida('Producto: ANTES (menú Buscar → escribir → Ver)');
  a1.empezar(); a1.pensar();
  await a1.tocar(menu('Buscar'), true); a1.mano();
  await a1.escribir(p.getByLabel('Buscar por código, nombre o grupo'), 'guan');
  await expect(p.locator('tr[data-codigo="P004"]')).toBeVisible();
  a1.pensar(); a1.mano();
  await a1.tocar(p.locator('tr[data-codigo="P004"]').getByRole('button', { name: 'Ver', exact: true }));
  await expect(p.getByRole('dialog', { name: 'P004 — Guantes de nitrilo' })).toBeVisible();
  anotar('producto_antes', a1);
  await p.keyboard.press('Escape');

  await alPanel();
  const d1 = new Medida('Producto: DESPUÉS (Buscar en QASO → escribir → Ver ficha)');
  d1.empezar(); d1.pensar();
  await d1.tocar(boton(p)); d1.mano();
  await d1.escribir(campo(p), 'guan');
  const ver = grupo(p, 'Productos').locator('[data-producto="P004"]').getByRole('button', { name: 'Ver ficha' });
  await expect(ver).toBeVisible();
  d1.pensar(); d1.mano();
  await d1.tocar(ver);
  await expect(p.getByRole('dialog', { name: 'P004 — Guantes de nitrilo' })).toBeVisible();
  anotar('producto_despues', d1);
  await p.keyboard.press('Escape');

  // 2. Abrir la orden OC-000003 desde el Panel. Antes: ir a Órdenes de compra, buscarla en la lista y tocar «Ver».
  await alPanel();
  const a2 = new Medida('Orden OC-000003: ANTES (menú → buscar en la lista → Ver)');
  a2.empezar(); a2.pensar();
  await a2.tocar(menu('Órdenes de compra'), true);
  const verOrden = p.getByRole('button', { name: 'Ver OC-000003' });
  await expect(verOrden).toBeAttached();
  a2.pensar(); // recorrer la lista con la vista hasta encontrar el número
  if (!(await visibleSinBajar(p, verOrden))) await a2.bajar(verOrden);
  await a2.tocar(verOrden);
  await expect(p.getByRole('dialog', { name: 'Orden de compra OC-000003' })).toBeVisible();
  anotar('orden_antes', a2);
  await p.keyboard.press('Escape');

  await alPanel();
  const d2 = new Medida('Orden OC-000003: DESPUÉS (Buscar en QASO → «oc 3» → Enter)');
  d2.empezar(); d2.pensar();
  await d2.tocar(boton(p)); d2.mano();
  await d2.escribir(campo(p), 'oc 3');
  await d2.tecla(p, 'Enter');
  await expect(p.getByRole('dialog', { name: 'Orden de compra OC-000003' })).toBeVisible();
  d2.pantallas++;
  anotar('orden_despues', d2);
  await p.keyboard.press('Escape');

  await alPanel();
  const k2 = new Medida('Orden OC-000003: DESPUÉS, solo teclado (Ctrl+K → «oc 3» → Enter)');
  k2.empezar(); k2.pensar();
  await k2.tecla(p, 'Control+k', 2);
  await k2.escribir(campo(p), 'oc 3');
  await k2.tecla(p, 'Enter');
  await expect(p.getByRole('dialog', { name: 'Orden de compra OC-000003' })).toBeVisible();
  k2.pantallas++;
  anotar('orden_teclado', k2);
  await p.keyboard.press('Escape');

  // 3. Registrar una venta sin saber que es una «salida» en Movimientos. Antes: buscar «venta» en el glosario de la
  //    Ayuda, tocar «Ir a Movimientos» y elegir el tipo «Salida».
  await alPanel();
  const a3 = new Medida('Pantalla para una venta: ANTES (Ayuda → glosario → Movimientos)');
  a3.empezar(); a3.pensar();
  await a3.tocar(menu('Ayuda'), true);
  await a3.tocar(p.getByLabel('Buscar una palabra')); a3.mano();
  await a3.escribir(p.getByLabel('Buscar una palabra'), 'venta');
  const irMov = p.locator('#salida').getByRole('link', { name: 'Ir a Movimientos' });
  await expect(irMov).toBeVisible();
  a3.pensar(); a3.mano();
  await a3.tocar(irMov, true);
  await expect(p.getByRole('heading', { level: 1, name: 'Movimientos' })).toBeVisible();
  a3.pensar(); // entender que una venta es una «Salida»
  await a3.elegir(p.getByLabel('Tipo de movimiento'), 'SALIDA');
  anotar('pantalla_antes', a3);

  await alPanel();
  const d3 = new Medida('Pantalla para una venta: DESPUÉS (Buscar en QASO → «venta»)');
  d3.empezar(); d3.pensar();
  await d3.tocar(boton(p)); d3.mano();
  await d3.escribir(campo(p), 'venta');
  const destino = grupo(p, 'Pantallas').getByRole('button').first();
  await expect(destino).toContainText('Registrar una salida');
  d3.pensar(); d3.mano();
  await d3.tocar(destino, true);
  await expect(p.getByLabel('Tipo de movimiento')).toHaveValue('SALIDA');
  anotar('pantalla_despues', d3);

  expect(d1.pantallas).toBeLessThan(a1.pantallas);
  expect(d2.toques).toBeLessThan(a2.toques);
  expect(d3.toques).toBeLessThan(a3.toques);
  expect(d3.pantallas).toBeLessThan(a3.pantallas);
  expect(totales.pantalla_despues).toBeLessThan(totales.pantalla_antes);

  const modo = test.info().project.name === 'produccion' ? 'versión de producción' : 'Vite';
  const texto = [
    `Búsqueda fácil, Parte B: medida para la tesis (${new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Bogota' }).format(new Date())}, ${modo}).`,
    'Persona: BODEGA. Cada tarea empieza en el Panel, con la mano en el ratón.',
    'Segundos = estimación KLM de la persona (Card, Moran y Newell, 1980) + la espera medida de la aplicación.',
    `Tiempos KLM: K ${KLM.K} s, P ${KLM.P} s, BB ${KLM.BB} s, H ${KLM.H} s, M ${KLM.M} s. Bajar con la rueda = P. Ctrl+K = 2 teclas.`,
    'El buscador es una ventana sobre la pantalla: no cuenta como pantalla nueva. Lo que se abre desde él (Órdenes de compra, Movimientos) sí.',
    'Hay 12 órdenes de compra: con más órdenes, buscar en la lista toma más tiempo; con el buscador, lo mismo.',
    '',
    `${'Tarea'.padEnd(68)} ${'Teclas'.padStart(6)} ${'Toques'.padStart(6)} ${'Pantallas'.padStart(9)} ${'Segundos'.padStart(10)}`,
    ...lineas,
    ''
  ].join('\n');
  fs.writeFileSync(path.join(import.meta.dirname, 'resultados', `busqueda_parteB_medida_${test.info().project.name}.txt`), texto, 'utf8');
  console.log(texto);
  expect(p.errores).toEqual([]);
  await p.context().close();
});
