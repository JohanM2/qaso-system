// Utilidades de las pruebas de interfaz.
import crypto from 'node:crypto';
import path from 'node:path';
import { expect, type Browser, type Page } from '@playwright/test';

/** Usuarios y contraseñas de prueba de backend/scripts/servidor_e2e.ts (solo existen en qaso_pruebas). */
export const CLAVES: Record<string, string> = {
  admin: 'ClaveAdmin#2026',
  admin2: 'ClaveAdmin2#2026',
  bodega1: 'ClaveBodega#2026',
  ver1: 'ClaveConsulta#2026',
  // Operador de la plataforma
  plataforma: 'ClavePlataforma#2026',
  // Operador recién creado, todavía sin los dos pasos
  'operador.nuevo': 'OperadorNuevo#2026'
};

/** Secreto de prueba de los dos pasos de «plataforma» (obligatorios para su rol; ver servidor_e2e.ts). */
export const SECRETO_PLATAFORMA = 'KVKFKRCPNZQUYMLXOVYDSQKJKZDTSRLD';

/** Título de la primera pantalla de cada usuario: el operador de la plataforma entra a Empresas. */
const inicioDe = (usuario: string) => (usuario === 'plataforma' ? 'Empresas' : 'Panel');

export const API_E2E = 'http://127.0.0.1:3100';
export const CAPTURAS = path.join(import.meta.dirname, 'resultados', 'capturas');

/** Deja la base de pruebas y la API como nuevas (datos de demostración). */
export async function reiniciarDatos(): Promise<void> {
  const r = await fetch(API_E2E + '/__e2e/reiniciar', { method: 'POST' });
  if (!r.ok) throw new Error('No se pudo reiniciar el servidor de pruebas: ' + r.status);
}

export interface PaginaQaso extends Page { errores: string[] }

/** Abre una página nueva (con su propio contexto) y, si se indica, inicia sesión. */
export async function abrir(browser: Browser, usuario?: string, opciones: { viewport?: { width: number; height: number } } = {}): Promise<PaginaQaso> {
  const ctx = await browser.newContext({ viewport: opciones.viewport ?? { width: 1440, height: 900 }, locale: 'es-CO', timezoneId: 'America/Bogota', acceptDownloads: true });
  const p = (await ctx.newPage()) as PaginaQaso;
  p.errores = [];
  p.on('pageerror', (e) => p.errores.push(e.message));
  // Con la versión de producción cualquier bloqueo de la política de
  // contenido (CSP) cuenta como error de la página. Con Vite no hay CSP y esto no cambia nada.
  p.on('console', (m) => { if (m.type() === 'error' && /Content Security Policy/i.test(m.text())) p.errores.push('CSP: ' + m.text()); });
  await p.goto('/');
  if (usuario) await ingresar(p, usuario);
  return p;
}

export async function ingresar(p: Page, usuario: string, clave = CLAVES[usuario], inicio: string | null = inicioDe(usuario)): Promise<void> {
  await p.getByLabel('Usuario').fill(usuario);
  await p.getByLabel('Contraseña').fill(clave);
  await p.getByRole('button', { name: 'Ingresar' }).click();
  if (usuario === 'plataforma' && clave === CLAVES.plataforma) await escribirCodigoPlataforma(p);
  if (inicio) await expect(p.getByRole('heading', { level: 1, name: inicio })).toBeVisible();
}

/** Escribe el código de dos pasos del operador «plataforma», como lo haría con su aplicación autenticadora. */
export async function escribirCodigoPlataforma(p: Page): Promise<void> {
  const campo = p.getByLabel('Código de verificación');
  await expect(campo).toBeVisible();
  // Varias pruebas entran como «plataforma» en los mismos 30 segundos: la API rechaza un código repetido
  const r = await fetch(API_E2E + '/__e2e/olvidar-codigos', { method: 'POST' });
  if (!r.ok) throw new Error('No se pudieron olvidar los códigos usados: ' + r.status);
  await campo.fill(codigoTotp(SECRETO_PLATAFORMA));
  await p.getByRole('button', { name: 'Verificar' }).click();
}

export async function irA(p: Page, texto: string): Promise<void> {
  await p.getByRole('navigation', { name: 'Principal' }).getByRole('link', { name: new RegExp('^' + texto) }).click();
}

export const fila = (p: Page, codigo: string) => p.locator(`tr[data-codigo="${codigo}"]`);

export async function botones(p: Page, codigo: string): Promise<string> {
  return (await fila(p, codigo).locator('.acciones-fila button').allInnerTexts()).map((t) => t.trim()).join('|');
}

export const celdaStock = (p: Page, codigo: string) => fila(p, codigo).locator('td.celda-stock');

/** Código TOTP de 6 dígitos (RFC 6238), igual al que mostraría la aplicación autenticadora. */
export function codigoTotp(secretoBase32: string, ms = Date.now()): string {
  const alfabeto = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0, valor = 0;
  const bytes: number[] = [];
  for (const c of secretoBase32.toUpperCase()) {
    valor = (valor << 5) | alfabeto.indexOf(c);
    bits += 5;
    if (bits >= 8) { bytes.push((valor >>> (bits - 8)) & 255); bits -= 8; }
  }
  const contador = Buffer.alloc(8);
  contador.writeBigUInt64BE(BigInt(Math.floor(ms / 30_000)));
  const h = crypto.createHmac('sha1', Buffer.from(bytes)).update(contador).digest();
  const d = h[h.length - 1] & 15;
  const n = ((h[d] & 127) << 24) | (h[d + 1] << 16) | (h[d + 2] << 8) | h[d + 3];
  return String(n % 1_000_000).padStart(6, '0');
}
