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

const captura = (p: Page, nombre: string, completa = false) => p.screenshot({ path: path.join(CAPTURAS, `busqueda_C_${nombre}.png`), fullPage: completa });
/** Va a una pantalla del menú y espera su título (así no se escribe en la caja de la pantalla anterior). */
async function ir(p: Page, menu: string, titulo = menu) {
  await irA(p, menu);
  await expect(p.getByRole('heading', { level: 1, name: titulo })).toBeVisible();
}
const caja = (p: Page) => p.getByLabel('Buscar', { exact: true });
const masFiltros = (p: Page) => p.getByRole('button', { name: /^Más filtros/ });
const resultado = (p: Page) => p.locator('.resultado-lista');
const filas = (p: Page, tabla: string) => p.locator(`#${tabla} tbody tr`);
const numeros = async (p: Page, tabla: string, atributo: string) => p.locator(`#${tabla} tbody tr`).evaluateAll((fs, a) => fs.map((f) => f.getAttribute(a)), atributo);

/** Fechas del mes pasado según la fecha de hoy en Bogotá: AAAA-MM-DD y DD/MM/AAAA. */
function mesPasado() {
  const [a, m] = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Bogota' }).format(new Date()).split('-').map(Number);
  const inicio = new Date(a, m - 2, 1), fin = new Date(a, m - 1, 0);
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const legible = (s: string) => s.split('-').reverse().join('/');
  return { desde: iso(inicio), hasta: iso(fin), texto: `Del ${legible(iso(inicio))} al ${legible(iso(fin))}` };
}

/**
 * Datos de esta prueba, creados con la API desde la sesión del administrador:
 * - 21 proveedores más (23 en total: más de 20, así el proveedor se elige escribiendo);
 * - OC-000001 Andina con guantes (enviada y con la recepción R-000001, factura FV-4521), OC-000002 Norte con cinta,
 *   OC-000003 Cafetera con tornillos; R-000002 compra directa a Ñandú (remisión REM-77);
 * - 8 traslados a la bodega norte: el T-000003 lleva los guantes («Para la obra del centro»);
 * - el conteo CF-000001 en la bodega norte («Cierre de diciembre»).
 */
async function prepararDatos(p: Page) {
  const errores = await p.evaluate(async () => {
    const json = { 'Content-Type': 'application/json', Accept: 'application/json' };
    const malos: string[] = [];
    const post = async (ruta: string, cuerpo: unknown) => {
      const r = await fetch('/api' + ruta, { method: 'POST', headers: json, body: JSON.stringify(cuerpo) });
      if (!r.ok) malos.push(`${ruta}: ${r.status} ${(await r.text()).slice(0, 200)}`);
    };
    const nombres = ['Papelería Ñandú (prueba)', 'Distribuidora Cafetera (prueba)', 'Aceros del Pacífico (prueba)',
      ...Array.from({ length: 18 }, (_, i) => `Proveedor de prueba ${i + 1}`)];
    for (const nombre of nombres) await post('/proveedores', { nombre });
    const lista = (await (await fetch('/api/proveedores', { headers: json })).json() as { proveedores: { id: number; nombre: string }[] }).proveedores;
    const id = (inicio: string) => lista.find((x) => x.nombre.startsWith(inicio))!.id;
    await post('/ordenes-compra', { proveedor: id('Distribuidora Andina'), bodega: 'PRINCIPAL', observaciones: 'Pedido urgente', lineas: [{ codigo: 'P004', cantidad: 5, costo: 4800 }] });
    await post('/ordenes-compra', { proveedor: id('Suministros del Norte'), bodega: 'PRINCIPAL', lineas: [{ codigo: 'P002', cantidad: 10, costo: 1200 }] });
    await post('/ordenes-compra', { proveedor: id('Distribuidora Cafetera'), bodega: 'PRINCIPAL', lineas: [{ codigo: 'P001', cantidad: 20, costo: 300 }] });
    await post('/ordenes-compra/OC-000001/envio', {});
    await post('/recepciones', { orden: 'OC-000001', documento: 'FV-4521', lineas: [{ codigo: 'P004', cantidad: 2 }] });
    await post('/recepciones', { proveedor: id('Papelería Ñandú'), bodega: 'PRINCIPAL', documento: 'REM-77', lineas: [{ codigo: 'P002', cantidad: 3, costo: 1200 }] });
    const hoy = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Bogota' }).format(new Date());
    const productos = ['P001', 'P003', 'P004', 'P001', 'P003', 'P002', 'P001', 'P003'];
    for (const [i, codigo] of productos.entries()) {
      await post('/traslados', { origen: 'PRINCIPAL', destino: 'NORTE', fecha: hoy, observaciones: i === 2 ? 'Para la obra del centro' : '',
        lineas: [{ codigo, cantidad: i === 2 ? 2 : 1 }] });
    }
    await post('/conteos', { bodega: 'NORTE', observaciones: 'Cierre de diciembre' });
    return malos;
  });
  expect(errores).toEqual([]);
}

test.beforeAll(async ({ browser }) => {
  await reiniciarDatos();
  const admin = await abrir(browser, 'admin');
  await prepararDatos(admin);
  await admin.context().close();
});

test.describe('un novato de bodega busca en las listas', () => {
  let bod: PaginaQaso;
  test.beforeAll(async ({ browser }) => { bod = await abrir(browser, 'bodega1'); });
  test.afterAll(async () => { await bod.context().close(); });

  test('Órdenes de compra: «guantes» encuentra la orden; lo buscado queda en la dirección y al volver atrás sigue ahí', async () => {
    await ir(bod, 'Órdenes de compra');
    await expect(filas(bod, 'tabla-ordenes')).toHaveCount(3);
    await expect(resultado(bod)).toHaveText('Se encontraron 3 órdenes de compra.');
    await caja(bod).pressSequentially('guantes');
    await expect(filas(bod, 'tabla-ordenes')).toHaveCount(1);
    expect(await numeros(bod, 'tabla-ordenes', 'data-orden')).toEqual(['OC-000001']);
    await expect(resultado(bod)).toHaveText('Se encontró 1 orden de compra.');
    await expect(bod).toHaveURL(/\/compras\?texto=guantes$/);
    await captura(bod, '01_guantes');
    // A otra pantalla y atrás: lo buscado no se pierde
    await ir(bod, 'Inventario');
    await expect(bod.getByRole('heading', { level: 1, name: 'Inventario' })).toBeVisible();
    await bod.goBack();
    await expect(caja(bod)).toHaveValue('guantes');
    await expect(filas(bod, 'tabla-ordenes')).toHaveCount(1);
    // El proveedor y el producto juntos, en cualquier orden; y el número de la orden
    await caja(bod).fill('tornillo cafetera');
    await expect.poll(() => numeros(bod, 'tabla-ordenes', 'data-orden')).toEqual(['OC-000003']);
    await caja(bod).fill('oc 2');
    await expect.poll(() => numeros(bod, 'tabla-ordenes', 'data-orden')).toEqual(['OC-000002']);
    await caja(bod).fill('urgente');
    await expect.poll(() => numeros(bod, 'tabla-ordenes', 'data-orden')).toEqual(['OC-000001']);
  });

  test('si no hay nada, dice qué hacer; «Más filtros» cuenta lo elegido y «Quitar filtros» deja todo como estaba', async () => {
    await caja(bod).fill('xyzqw');
    await expect(resultado(bod)).toContainText('No encontramos órdenes de compra con «xyzqw». Revise cómo lo escribió o busque por el número, el proveedor o un producto.');
    await expect(masFiltros(bod)).toHaveAttribute('aria-expanded', 'false');
    await masFiltros(bod).click();
    await expect(masFiltros(bod)).toHaveAttribute('aria-expanded', 'true');
    await bod.getByRole('group', { name: 'Fecha de la orden' }).getByText('Hoy', { exact: true }).click();
    await expect(resultado(bod)).toContainText('No encontramos órdenes de compra con «xyzqw» y estos filtros. Revise lo que escribió o elija otras fechas.');
    await expect(masFiltros(bod)).toHaveAccessibleName('Más filtros 1 elegido');
    await expect(bod).toHaveURL(/periodo=hoy/);
    await captura(bod, '02_sin_resultados');
    await revisar(bod, 'órdenes sin resultados, con «Más filtros» abierto');
    await resultado(bod).getByRole('button', { name: 'Quitar filtros' }).click();
    await expect(caja(bod)).toHaveValue('');
    await expect(filas(bod, 'tabla-ordenes')).toHaveCount(3);
    expect(new URL(bod.url()).search).toBe('');
    await expect(masFiltros(bod)).toHaveAccessibleName('Más filtros');
  });

  test('fechas con un toque: Reportes y Kardex del mes pasado; «Otras fechas» trae los calendarios', async () => {
    const mes = mesPasado();
    await ir(bod, 'Reportes');
    await expect(bod.getByRole('radio', { name: 'Últimos 30 días' })).toBeChecked();
    await expect(bod.getByLabel('Desde')).toHaveCount(0);
    await bod.getByText('Mes pasado', { exact: true }).click();
    await expect(bod.getByText(mes.texto + '.')).toBeVisible();
    await bod.getByRole('button', { name: 'Generar reporte' }).click();
    await expect(bod.locator('#contenido').getByText(/Se encontraron \d+ movimientos|No hubo movimientos/)).toBeVisible();
    for (const f of await bod.locator('#contenido #tabla-historial tbody tr td:first-child').allInnerTexts()) {
      const iso = f.trim().split('/').reverse().join('-');
      expect(iso >= mes.desde && iso <= mes.hasta, f).toBe(true);
    }
    await captura(bod, '03_reportes_mes_pasado');
    await revisar(bod, 'reportes con fechas de un toque');

    await bod.goto('/kardex?codigo=P004');
    await expect(bod.getByRole('radio', { name: 'Este mes' })).toBeChecked();
    await bod.getByText('Mes pasado', { exact: true }).click();
    await expect(bod).toHaveURL(/codigo=P004&periodo=mes-pasado/);
    await expect(bod.getByText(`${mes.texto}, en cajas, sumando todas las bodegas.`)).toBeVisible();
    await bod.getByText('Otras fechas', { exact: true }).click();
    await expect(bod.getByLabel('Desde')).toHaveValue(mes.desde);
    await expect(bod.getByLabel('Hasta')).toHaveValue(mes.hasta);
    await revisar(bod, 'kardex con «Otras fechas»');
    expect(bod.errores).toEqual([]);
  });
});

test.describe('cada rol y cada lista', () => {
  test('ADMIN: el proveedor entre 23 se elige escribiendo, en el filtro y en la orden nueva', async ({ browser }) => {
    const admin = await abrir(browser, 'admin');
    await ir(admin, 'Órdenes de compra');
    await masFiltros(admin).click();
    // Mientras llegan los proveedores, la lista está desactivada; con 23 se vuelve un campo para escribir
    const filtro = admin.locator('input#of-proveedor');
    await expect(filtro).toHaveAttribute('role', 'combobox');
    await expect(filtro).toHaveAccessibleName('Proveedor');
    await filtro.click();
    await expect(admin.getByRole('listbox', { name: 'proveedores' }).getByRole('option')).toHaveCount(24);
    await filtro.pressSequentially('cafet');
    const opciones = admin.getByRole('listbox', { name: 'proveedores que coinciden' }).getByRole('option');
    await expect(opciones).toHaveText(['Distribuidora Cafetera (prueba)']);
    await captura(admin, '04_proveedor_escribiendo');
    await revisar(admin, 'filtro de proveedor que se busca escribiendo');
    await admin.keyboard.press('Enter');
    await expect(filtro).toHaveValue('Distribuidora Cafetera (prueba)');
    await expect.poll(() => numeros(admin, 'tabla-ordenes', 'data-orden')).toEqual(['OC-000003']);
    await expect(masFiltros(admin)).toHaveAccessibleName('Más filtros 1 elegido');

    await admin.getByRole('button', { name: 'Nueva orden de compra' }).click();
    const form = admin.locator('#form-orden');
    const proveedor = form.locator('input#oc-proveedor');
    await expect(proveedor).toHaveAccessibleName('Proveedor');
    await proveedor.pressSequentially('pacif');
    await admin.keyboard.press('Enter');
    await expect(proveedor).toHaveValue('Aceros del Pacífico (prueba)');
    await form.getByRole('button', { name: 'Cancelar' }).click();
    expect(admin.errores).toEqual([]);
    await admin.context().close();
  });

  test('CONSULTA busca recepciones por la factura, traslados por el producto y conteos por las observaciones', async ({ browser }) => {
    const ver = await abrir(browser, 'ver1');
    await ir(ver, 'Recepciones');
    await expect(filas(ver, 'tabla-recepciones')).toHaveCount(2);
    for (const [texto, esperado] of [['4521', ['R-000001']], ['oc 1', ['R-000001']], ['nandu', ['R-000002']], ['cinta', ['R-000002']]] as const) {
      await caja(ver).fill(texto);
      await expect.poll(() => numeros(ver, 'tabla-recepciones', 'data-recepcion'), texto).toEqual(esperado);
    }
    await ir(ver, 'Traslados');
    await expect(filas(ver, 'tabla-traslados')).toHaveCount(8);
    for (const [texto, esperado] of [['guantes', ['T-000003']], ['obra centro', ['T-000003']], ['t 5', ['T-000005']]] as const) {
      await caja(ver).fill(texto);
      await expect.poll(() => numeros(ver, 'tabla-traslados', 'data-traslado'), texto).toEqual(esperado);
    }
    await captura(ver, '05_traslados_guantes');
    await ir(ver, 'Conteo físico');
    await caja(ver).fill('diciembre');
    await expect(filas(ver, 'tabla-conteos')).toHaveCount(1);
    await expect(filas(ver, 'tabla-conteos')).toContainText('CF-000001');
    await caja(ver).fill('principal');
    await expect(resultado(ver)).toContainText('No encontramos conteos con «principal».');
    expect(ver.errores).toEqual([]);
    await ver.context().close();
  });

  test('ADMIN: auditoría por palabras y por un usuario elegido de la lista (exacto)', async ({ browser }) => {
    const segunda = await abrir(browser, 'admin2'); // un inicio de sesión de admin2
    await segunda.context().close();
    const admin = await abrir(browser, 'admin');
    await ir(admin, 'Auditoría');
    await expect(admin.getByRole('radio', { name: 'Últimos 30 días' })).toBeChecked();
    await caja(admin).fill('mercancia recibida');
    await expect(filas(admin, 'tabla-auditoria')).toHaveCount(2);
    for (const f of await filas(admin, 'tabla-auditoria').locator('td[data-etiqueta="Acción"]').allInnerTexts()) expect(f).toBe('Mercancía recibida');
    await caja(admin).fill('');
    await masFiltros(admin).click();
    const usuario = admin.getByLabel('Usuario', { exact: true });
    await usuario.selectOption('admin');
    await expect.poll(async () => new Set(await filas(admin, 'tabla-auditoria').locator('td[data-etiqueta="Usuario"]').allInnerTexts())).toEqual(new Set(['admin']));
    await usuario.selectOption('admin2');
    await expect.poll(async () => new Set(await filas(admin, 'tabla-auditoria').locator('td[data-etiqueta="Usuario"]').allInnerTexts())).toEqual(new Set(['admin2']));
    await captura(admin, '06_auditoria');
    await revisar(admin, 'auditoría con «Más filtros»');
    expect(admin.errores).toEqual([]);
    await admin.context().close();
  });

  test('ADMIN: la misma caja «Buscar» en Usuarios, Inventario y Proveedores', async ({ browser }) => {
    const admin = await abrir(browser, 'admin');
    await ir(admin, 'Usuarios');
    await caja(admin).fill('bodeguero');
    await expect(admin.locator('tr[data-usuario]')).toHaveCount(1);
    await expect(admin.locator('tr[data-usuario="bodega1"]')).toBeVisible();
    await expect(resultado(admin)).toHaveText('Se encontró 1 usuario.');
    await ir(admin, 'Inventario');
    await caja(admin).fill('NITRILO guantes');
    await expect(admin.locator('tr[data-codigo]')).toHaveCount(1);
    await expect(admin.locator('tr[data-codigo="P004"]')).toBeVisible();
    await ir(admin, 'Proveedores');
    await caja(admin).fill('ñandu');
    await expect(admin.locator('#tabla-proveedores tbody tr')).toHaveCount(1);
    await expect(admin.locator('#tabla-proveedores tbody tr')).toContainText('Papelería Ñandú (prueba)');
    expect(admin.errores).toEqual([]);
    await admin.context().close();
  });
});

test('en el celular: «Buscar», «Más filtros» y las fechas caben en la pantalla', async ({ browser }) => {
  const p = await abrir(browser, 'bodega1', { viewport: { width: 375, height: 812 } });
  await p.goto('/compras?periodo=mes-pasado');
  await expect(masFiltros(p)).toHaveAttribute('aria-expanded', 'true'); // llegó un filtro: se abre solo
  await expect(p.getByRole('radio', { name: 'Mes pasado' })).toBeChecked();
  expect(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  for (const r of await p.locator('.fecha-rapida').all()) expect((await r.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await caja(p).fill('guantes');
  await expect(resultado(p)).toContainText('«guantes» y estos filtros');
  await captura(p, '07_celular', true);
  await revisar(p, 'órdenes en el celular');
  expect(p.errores).toEqual([]);
  await p.context().close();
});

// ---------- Medida para la tesis ----------
// Igual que en las partes A y B: teclas y toques (clics) de la persona; los segundos se estiman con el modelo KLM
// (Card, Moran y Newell, 1980) más la espera medida de la aplicación.
const KLM = { K: 0.28, P: 1.1, BB: 0.2, H: 0.4, M: 1.35 } as const;

class Medida {
  teclas = 0; toques = 0; segundosPersona = 0; private inicio = 0; private persona = 0;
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
  tocar(l: Locator) { this.toques++; return this.hacer(KLM.P + KLM.BB, () => l.click()); }
  escribir(l: Locator, texto: string) { this.teclas += texto.length; return this.hacer(texto.length * KLM.K, () => l.pressSequentially(texto)); }
  /** Una fecha escrita en el calendario: 8 cifras (día, mes y año). */
  escribirFecha(l: Locator, iso: string) { this.teclas += 8; return this.hacer(8 * KLM.K, () => l.fill(iso)); }
  tecla(p: Page, k: string) { this.teclas++; return this.hacer(KLM.K, () => p.keyboard.press(k)); }
  terminar() { return Math.max(0, (performance.now() - this.inicio - this.persona) / 1000); }
  linea() {
    const total = this.segundosPersona + this.terminar();
    return { texto: `${this.nombre.padEnd(72)} ${String(this.teclas).padStart(6)} ${String(this.toques).padStart(6)} ${total.toFixed(1).padStart(10)}`, total };
  }
}

test('medida: fechas del mes pasado, un traslado por su producto y un proveedor entre 23, antes y después', async ({ browser }) => {
  const p = await abrir(browser, 'bodega1');
  const lineas: string[] = [];
  const totales: Record<string, number> = {};
  const anotar = (clave: string, m: Medida) => { const l = m.linea(); lineas.push(l.texto); totales[clave] = l.total; };
  const listo = async (titulo: string) => {
    await expect(p.getByRole('heading', { level: 1, name: titulo })).toBeVisible();
    await p.waitForLoadState('networkidle');
  };
  const mes = mesPasado();
  const generar = p.getByRole('button', { name: 'Generar reporte' });
  const reporte = p.locator('#contenido').getByText(/Se encontraron \d+ movimientos|No hubo movimientos/);

  // 1. Ver en Reportes los movimientos del mes pasado. Antes: escribir las dos fechas en los calendarios «Desde» y
  //    «Hasta». Hoy esos calendarios están en «Otras fechas» (ese toque no se cuenta: antes no existía).
  await p.goto('/reportes');
  await listo('Reportes');
  await p.getByText('Otras fechas', { exact: true }).click();
  const a1 = new Medida('Reportes del mes pasado: ANTES (escribir «Desde» y «Hasta»)');
  a1.empezar(); a1.pensar();
  await a1.tocar(p.getByLabel('Desde')); a1.mano();
  await a1.escribirFecha(p.getByLabel('Desde'), mes.desde);
  a1.pensar(); a1.mano(); // ¿el mes terminó el 30 o el 31?
  await a1.tocar(p.getByLabel('Hasta')); a1.mano();
  await a1.escribirFecha(p.getByLabel('Hasta'), mes.hasta);
  a1.mano();
  await a1.tocar(generar);
  await expect(reporte).toBeVisible();
  anotar('reportes_antes', a1);

  await p.goto('/reportes');
  await listo('Reportes');
  const d1 = new Medida('Reportes del mes pasado: DESPUÉS (tocar «Mes pasado»)');
  d1.empezar(); d1.pensar();
  await d1.tocar(p.getByText('Mes pasado', { exact: true }));
  await d1.tocar(generar);
  await expect(reporte).toBeVisible();
  await expect(p.getByText(mes.texto + '.')).toBeVisible();
  anotar('reportes_despues', d1);

  // 2. Encontrar el traslado que llevó los guantes (hay 8; es el sexto de la lista). Antes: abrir uno por uno hasta verlo.
  await p.goto('/traslados');
  await listo('Traslados');
  const a2 = new Medida('Traslado que llevó los guantes: ANTES (abrir uno por uno)');
  a2.empezar(); a2.pensar();
  for (const n of [8, 7, 6, 5, 4, 3]) {
    const numero = 'T-' + String(n).padStart(6, '0');
    await a2.tocar(p.locator(`tr[data-traslado="${numero}"]`).getByRole('button', { name: 'Ver', exact: true }));
    const v = p.getByRole('dialog', { name: 'Traslado ' + numero });
    await expect(v.locator('tbody tr').first()).toBeVisible();
    a2.pensar(); // leer sus productos
    if (n === 3) { await expect(v).toContainText('Guantes de nitrilo'); break; }
    await expect(v).not.toContainText('Guantes de nitrilo');
    await a2.tocar(v.getByRole('button', { name: 'Cerrar', exact: true }).first());
    await expect(v).toBeHidden();
  }
  anotar('traslado_antes', a2);
  await p.keyboard.press('Escape');

  await p.goto('/traslados');
  await listo('Traslados');
  const d2 = new Medida('Traslado que llevó los guantes: DESPUÉS («Buscar» → «guantes» → Ver)');
  d2.empezar(); d2.pensar();
  await d2.tocar(caja(p)); d2.mano();
  await d2.escribir(caja(p), 'guantes');
  await expect(filas(p, 'tabla-traslados')).toHaveCount(1);
  d2.pensar(); d2.mano();
  await d2.tocar(p.locator('tr[data-traslado="T-000003"]').getByRole('button', { name: 'Ver', exact: true }));
  await expect(p.getByRole('dialog', { name: 'Traslado T-000003' })).toContainText('Guantes de nitrilo');
  anotar('traslado_despues', d2);
  await p.keyboard.press('Escape');
  await p.context().close();

  // 3. Elegir un proveedor entre 23 en una orden nueva (ADMIN). Antes: la lista del navegador (abrir, bajar porque no
  //    caben las 23, buscar con la vista y tocar). Esa lista ya no aparece con más de 20, así que el «antes» se estima
  //    con KLM, sin espera de la aplicación (elegir en una lista no consulta al servidor).
  const admin = await abrir(browser, 'admin');
  await admin.goto('/compras');
  await expect(admin.getByRole('heading', { level: 1, name: 'Órdenes de compra' })).toBeVisible();
  await admin.getByRole('button', { name: 'Nueva orden de compra' }).click();
  const campo = admin.locator('#form-orden input#oc-proveedor');
  await expect(campo).toBeVisible();
  await admin.waitForLoadState('networkidle');
  const a3 = { teclas: 0, toques: 3, total: KLM.M + (KLM.P + KLM.BB) + KLM.P + KLM.M + (KLM.P + KLM.BB) };
  lineas.push(`${'Proveedor entre 23: ANTES (estimado: lista del navegador, bajar y tocar)'.padEnd(72)} ${String(a3.teclas).padStart(6)} ${String(a3.toques).padStart(6)} ${a3.total.toFixed(1).padStart(10)}`);
  totales.proveedor_antes = a3.total;
  const m3 = new Medida('Proveedor entre 23: DESPUÉS (escribir «pacif» → Enter)');
  m3.empezar(); m3.pensar();
  await m3.tocar(campo); m3.mano();
  await m3.escribir(campo, 'pacif');
  await expect(admin.getByRole('listbox', { name: 'proveedores que coinciden' }).getByRole('option')).toHaveCount(1);
  await m3.tecla(admin, 'Enter');
  await expect(campo).toHaveValue('Aceros del Pacífico (prueba)');
  anotar('proveedor_despues', m3);
  await admin.context().close();

  expect(d1.teclas).toBeLessThan(a1.teclas);
  expect(d1.toques).toBeLessThan(a1.toques);
  expect(d2.toques).toBeLessThan(a2.toques);
  expect(totales.reportes_despues).toBeLessThan(totales.reportes_antes);
  expect(totales.traslado_despues).toBeLessThan(totales.traslado_antes);

  const modo = test.info().project.name === 'produccion' ? 'versión de producción' : 'Vite';
  const texto = [
    `Búsqueda fácil, Parte C: medida para la tesis (${new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Bogota' }).format(new Date())}, ${modo}).`,
    'Persona: BODEGA (tareas 1 y 2) y ADMIN (tarea 3). Cada tarea empieza en su pantalla ya cargada, con la mano en el ratón.',
    'Segundos = estimación KLM de la persona (Card, Moran y Newell, 1980) + la espera medida de la aplicación.',
    `Tiempos KLM: K ${KLM.K} s, P ${KLM.P} s, BB ${KLM.BB} s, H ${KLM.H} s, M ${KLM.M} s. Una fecha en el calendario = 8 teclas.`,
    'Tarea 2: hay 8 traslados y el buscado es el sexto de la lista; con más traslados, abrir uno por uno toma más tiempo; con «Buscar», lo mismo.',
    'Tarea 3: con 20 proveedores o menos sigue la lista del navegador (ahí no se cambió nada); el «antes» con 23 es una estimación KLM.',
    '',
    `${'Tarea'.padEnd(72)} ${'Teclas'.padStart(6)} ${'Toques'.padStart(6)} ${'Segundos'.padStart(10)}`,
    ...lineas,
    ''
  ].join('\n');
  fs.writeFileSync(path.join(import.meta.dirname, 'resultados', `busqueda_parteC_medida_${test.info().project.name}.txt`), texto, 'utf8');
  console.log(texto);
});
