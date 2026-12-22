// Glosario, términos marcados, guías «¿Cómo funciona?», primeros pasos y pantalla Ayuda.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CATEGORIAS_GLOSARIO, GLOSARIO, buscarEnGlosario, terminoPorId, textoPlano } from './glosario';
import { GUIAS, guiasPara, pasosDe } from './guias';
import { empresaVacia, guardarPreferencias, leerPreferencias, pasosPara } from './primeros_pasos';
import { Termino, TextoConTerminos } from './Termino';
import { MENU } from '../diseno/Marco';

// La sesión simulada: cada prueba elige el rol
const sesionPrueba = { rol: 'ADMIN', usuario: 'admin.prueba' };
vi.mock('../sesion/Sesion', () => ({ useSesion: () => ({ sesion: sesionPrueba, puede: (...r: string[]) => r.includes(sesionPrueba.rol) }) }));

const { ComoFunciona } = await import('./ComoFunciona');
const { Ayuda } = await import('../paginas/Ayuda');
const { Campo } = await import('../componentes/Pagina');

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
function codigoFuente(dir = SRC): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const r = path.join(dir, e.name);
    if (e.isDirectory()) return codigoFuente(r);
    // Sin comentarios: en ellos hay ejemplos de marcas que no son términos de verdad
    return /\.(ts|tsx)$/.test(e.name) && !/\.test\./.test(e.name)
      ? [fs.readFileSync(r, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')] : [];
  });
}

describe('glosario', () => {
  it('cada término tiene un id y un nombre únicos, una categoría conocida y una definición que termina en punto', () => {
    expect(new Set(GLOSARIO.map((t) => t.id)).size).toBe(GLOSARIO.length);
    expect(new Set(GLOSARIO.map((t) => t.termino)).size).toBe(GLOSARIO.length);
    for (const t of GLOSARIO) {
      expect(t.id).toMatch(/^[a-z0-9-]+$/);
      expect(CATEGORIAS_GLOSARIO).toContain(t.categoria);
      expect(t.definicion, t.id).toMatch(/^\p{Lu}.*[.…]$/u);
    }
    expect(GLOSARIO.length).toBeGreaterThanOrEqual(50);
  });

  it('todos los términos que usan las pantallas existen en el glosario', () => {
    const usados = new Set<string>();
    for (const c of codigoFuente()) {
      for (const m of c.matchAll(/\[\[[^|\]]+\|([a-z0-9-]+)\]\]/g)) usados.add(m[1]);
      for (const m of c.matchAll(/termino="([a-z0-9-]+)"/g)) usados.add(m[1]);
      for (const m of c.matchAll(/<Termino id="([a-z0-9-]+)"/g)) usados.add(m[1]);
      for (const m of c.matchAll(/termino: '([a-z0-9-]+)'/g)) usados.add(m[1]);
    }
    expect(usados.size).toBeGreaterThan(25);
    expect([...usados].filter((id) => !terminoPorId(id))).toEqual([]);
  });

  it('busca sin tildes ni mayúsculas, por nombre, sinónimo o definición, con todas las palabras', () => {
    expect(buscarEnGlosario('MINIMO')[0].id).toBe('stock-minimo');
    expect(buscarEnGlosario('existencias').map((t) => t.id)).toContain('stock');
    expect(buscarEnGlosario('en transito').map((t) => t.id)).toContain('en-camino');
    expect(buscarEnGlosario('stock seguridad')[0].id).toBe('stock-seguridad');
    expect(buscarEnGlosario('palabra que no existe')).toEqual([]);
    expect(buscarEnGlosario('  ')).toHaveLength(GLOSARIO.length);
  });

  it('quita las marcas de término para el texto plano', () => {
    expect(textoPlano('El [[stock mínimo|stock-minimo]] de cada [[bodega|bodega]].')).toBe('El stock mínimo de cada bodega.');
  });
});

describe('términos marcados en las pantallas', () => {
  it('un texto con marcas muestra cada término como botón con su definición, y el resto igual', () => {
    render(<MemoryRouter><p><TextoConTerminos texto="Revise el [[stock mínimo|stock-minimo]] antes de pedir." /></p></MemoryRouter>);
    const boton = screen.getByRole('button', { name: 'stock mínimo' });
    expect(boton.getAttribute('popovertarget')).toBeTruthy();
    const burbuja = document.getElementById(boton.getAttribute('popovertarget')!)!;
    expect(burbuja.getAttribute('popover')).toBe('auto');
    expect(burbuja.textContent).toContain(terminoPorId('stock-minimo')!.definicion);
    expect(within(burbuja).getByRole('link', { name: 'Ver en la Ayuda', hidden: true }).getAttribute('href')).toBe('/ayuda#stock-minimo');
    expect(screen.getByText(/Revise el/).textContent).toMatch(/^Revise el stock mínimo.*antes de pedir\.$/);
  });

  it('el «?» de un campo dice qué término explica', () => {
    render(<MemoryRouter><Termino id="nivel-servicio" variante="icono" /></MemoryRouter>);
    expect(screen.getByRole('button', { name: '¿Qué es «Nivel de servicio»?' }).textContent).toBe('?');
  });

  it('un término que no existe muestra solo el texto', () => {
    render(<MemoryRouter><Termino id="no-existe">texto suelto</Termino></MemoryRouter>);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText('texto suelto')).toBeTruthy();
  });

  it('la ayuda de un campo queda unida al campo para los lectores de pantalla', () => {
    render(<MemoryRouter><Campo etiqueta="Stock mínimo" id="c-min" ayuda="Deje 0 si no quiere alertas." termino="stock-minimo"><input id="c-min" /></Campo></MemoryRouter>);
    expect(screen.getByLabelText('Stock mínimo').getAttribute('aria-describedby')).toBe('c-min-ayuda');
    expect(screen.getByRole('button', { name: '¿Qué es «Stock mínimo»?' })).toBeTruthy();
  });
});

describe('«¿Cómo funciona esta pantalla?»', () => {
  beforeEach(() => { sesionPrueba.rol = 'ADMIN'; });

  it('cada pantalla del menú tiene su guía, y cada guía apunta a una pantalla que existe', () => {
    const rutasGuias = Object.values(GUIAS).map((g) => g.ruta);
    const rutasMenu = MENU.map((m) => m.ruta).filter((r) => r !== '/ayuda');
    expect(rutasMenu.filter((r) => !rutasGuias.includes(r))).toEqual([]);
    expect(rutasGuias.filter((r) => !rutasMenu.includes(r) && r !== '/cuenta')).toEqual([]);
  });

  it('cada guía tiene de 2 a 4 pasos cortos para cada rol que la puede abrir', () => {
    for (const rol of ['ADMIN', 'BODEGA', 'CONSULTA']) {
      for (const [id, g] of guiasPara(rol)) {
        const pasos = pasosDe(g, rol);
        expect(pasos.length, `${id} (${rol})`).toBeGreaterThanOrEqual(2);
        expect(pasos.length, `${id} (${rol})`).toBeLessThanOrEqual(4);
        for (const p of pasos) expect(textoPlano(p).split(/\s+/).length, p).toBeLessThanOrEqual(25);
      }
    }
  });

  it('está plegada al principio y muestra los pasos del rol (el ajuste solo para un administrador)', async () => {
    const u = userEvent.setup();
    sesionPrueba.rol = 'BODEGA';
    const { unmount } = render(<MemoryRouter><ComoFunciona pantalla="movimientos" /></MemoryRouter>);
    const detalles = document.querySelector('details.como-funciona') as HTMLDetailsElement;
    expect(detalles.open).toBe(false);
    await u.click(screen.getByText('¿Cómo funciona esta pantalla?'));
    expect(detalles.open).toBe(true);
    expect(detalles.querySelectorAll('li')).toHaveLength(3);
    expect(detalles.textContent).not.toMatch(/ajuste/);
    unmount();
    sesionPrueba.rol = 'ADMIN';
    render(<MemoryRouter><ComoFunciona pantalla="movimientos" abierta /></MemoryRouter>);
    expect(document.querySelectorAll('details.como-funciona li')).toHaveLength(4);
    expect(screen.getByRole('button', { name: 'ajuste' })).toBeTruthy();
  });
});

describe('primeros pasos', () => {
  const base = { productos: 0, movimientos: 0, empresaCompleta: false, inventarioVisto: false };

  it('un administrador tiene 4 pasos; bodega, 3; consulta, ninguno', () => {
    expect(pasosPara({ ...base, rol: 'ADMIN' }).map((p) => p.id)).toEqual(['empresa', 'producto', 'entrada', 'inventario']);
    expect(pasosPara({ ...base, rol: 'BODEGA' }).map((p) => p.id)).toEqual(['producto', 'entrada', 'inventario']);
    expect(pasosPara({ ...base, rol: 'CONSULTA' })).toEqual([]);
  });

  it('cada paso se marca con los datos reales', () => {
    const pasos = pasosPara({ rol: 'ADMIN', productos: 1, movimientos: 0, empresaCompleta: true, inventarioVisto: false });
    expect(pasos.map((p) => p.hecho)).toEqual([true, true, false, false]);
    expect(pasos.every((p) => p.ruta.startsWith('/') && p.boton.length > 0)).toBe(true);
  });

  it('una empresa sin productos o sin movimientos está empezando', () => {
    expect(empresaVacia(0, 0)).toBe(true);
    expect(empresaVacia(3, 0)).toBe(true);
    expect(empresaVacia(3, 10)).toBe(false);
  });

  it('las preferencias se guardan por usuario y aguantan datos dañados', () => {
    localStorage.clear();
    expect(leerPreferencias('ana')).toEqual({});
    guardarPreferencias('ana', { primerosPasos: 'activo' });
    guardarPreferencias('ana', { inventarioVisto: true });
    expect(leerPreferencias('ana')).toEqual({ primerosPasos: 'activo', inventarioVisto: true });
    expect(leerPreferencias('luis')).toEqual({});
    localStorage.setItem('qaso-ayuda:luis', '{roto');
    expect(leerPreferencias('luis')).toEqual({});
  });
});

describe('pantalla Ayuda', () => {
  beforeEach(() => { sesionPrueba.rol = 'ADMIN'; localStorage.clear(); });

  it('muestra el glosario por categorías y lo filtra al buscar', async () => {
    const u = userEvent.setup();
    render(<MemoryRouter><Ayuda /></MemoryRouter>);
    for (const c of CATEGORIAS_GLOSARIO) expect(screen.getByRole('heading', { name: c })).toBeTruthy();
    await u.type(screen.getByLabelText('Buscar una palabra'), 'traslado');
    expect(screen.getByText(/palabras? encontradas?\./).textContent).toMatch(/^\d+ palabras? encontradas?\.$/);
    expect(screen.getByText('Traslado')).toBeTruthy();
    expect(screen.queryByText('Rotación')).toBeNull();
    await u.clear(screen.getByLabelText('Buscar una palabra'));
    await u.type(screen.getByLabelText('Buscar una palabra'), 'zzzz');
    expect(screen.getByText('No encontramos «zzzz». Pruebe con otra palabra.')).toBeTruthy();
  });

  it('enciende de nuevo los primeros pasos (no para consulta)', async () => {
    const u = userEvent.setup();
    const { unmount } = render(<MemoryRouter><Ayuda /></MemoryRouter>);
    await u.click(screen.getByRole('button', { name: 'Ver los primeros pasos en el Panel' }));
    expect(leerPreferencias('admin.prueba').primerosPasos).toBe('activo');
    unmount();
    sesionPrueba.rol = 'CONSULTA';
    render(<MemoryRouter><Ayuda /></MemoryRouter>);
    expect(screen.queryByRole('button', { name: 'Ver los primeros pasos en el Panel' })).toBeNull();
    // Consulta solo ve las guías de las pantallas que puede abrir
    expect(document.querySelector('[data-guia-ayuda="usuarios"]')).toBeNull();
    expect(document.querySelector('[data-guia-ayuda="inventario"]')).not.toBeNull();
  });
});
