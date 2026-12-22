// Reglas de texto, «Usados hace poco» y el selector de productos
// (escribir el nombre, teclado, elegir obligatorio, sin resultados, «¿Quiso decir…?», lector USB y cámara).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { guardarReciente, leerRecientes, MAX_RECIENTES } from './recientes';
import { normalizar, partesResaltadas } from './texto';

const sesion = { usuario: 'luis', rol: 'BODEGA' };
vi.mock('../sesion/Sesion', () => ({ useSesion: () => ({ sesion }) }));

const PRODUCTOS = [
  { codigo: 'P002', codigoBarras: '', nombre: 'Guantes de nitrilo', unidad: 'Cajas', grupo: 'Suministros', activo: true, cantidad: 24 },
  { codigo: 'P020', codigoBarras: '', nombre: 'Guantes de carnaza', unidad: 'Pares', grupo: 'Seguridad', activo: true, cantidad: 0 },
  { codigo: 'H100', codigoBarras: '7701234567897', nombre: 'Martillo de uña', unidad: 'Unidades', grupo: 'Herramientas', activo: true, cantidad: 3 },
  { codigo: 'JAB-01', codigoBarras: '', nombre: 'Jabón líquido', unidad: 'Litros', grupo: 'Químicos', activo: false, cantidad: 2 }
];
const BODEGA = { codigo: 'PRINCIPAL', nombre: 'Bodega principal' };

/** Imita al servidor: palabras en cualquier orden en el nombre, el código o el grupo; código de barras exacto. */
function sugerencias(texto: string) {
  const palabras = normalizar(texto).split(' ').filter(Boolean);
  const productos = PRODUCTOS.filter((p) => p.codigoBarras === texto ||
    palabras.every((w) => normalizar(`${p.nombre} ${p.codigo} ${p.grupo}`).includes(w)));
  if (productos.length === 0 && normalizar(texto) === 'gauntes') {
    return { productos: PRODUCTOS.slice(0, 2), hayMas: false, quisoDecir: 'guantes', bodega: BODEGA };
  }
  return { productos, hayMas: normalizar(texto) === 'de', quisoDecir: null, bodega: BODEGA };
}

const get = vi.fn(async (ruta: string, consulta?: Record<string, string | undefined>) => {
  if (ruta === '/productos/escaneo') {
    const p = PRODUCTOS.find((x) => x.codigoBarras === consulta?.valor || x.codigo === consulta?.valor);
    if (!p) throw new Error('No hay ningún producto con ese código.');
    return { coincidencia: 'BARRAS', producto: p };
  }
  return sugerencias(consulta?.texto ?? '');
});
vi.mock('../api/cliente', () => ({ api: { get: (...a: unknown[]) => (get as (...x: unknown[]) => unknown)(...a) } }));

const { SelectorProducto, TEXTO_ELEGIR, textoStock } = await import('../componentes/SelectorProducto');
type Opcion = Parameters<NonNullable<Parameters<typeof SelectorProducto>[0]['alElegir']>>[0];

function Prueba({ lector, inactivos, alEnviar, alElegir }: { lector?: 'resolver' | 'enviar'; inactivos?: boolean; alEnviar?(v: string): void; alElegir?(p: Opcion): void }) {
  const [v, setV] = useState('');
  return (
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <form onSubmit={(e) => { e.preventDefault(); alEnviar?.(v); }}>
        <label htmlFor="prod">Producto</label>
        <SelectorProducto id="prod" valor={v} alCambiar={setV} bodega="PRINCIPAL" lector={lector} inactivos={inactivos} alElegir={alElegir} escaner={false} />
        <button type="submit">Guardar</button>
      </form>
    </QueryClientProvider>
  );
}

const campo = () => screen.getByRole('combobox', { name: 'Producto' }) as HTMLInputElement;
const opciones = async () => within(await screen.findByRole('listbox')).getAllByRole('option');

beforeEach(() => { get.mockClear(); localStorage.clear(); });

describe('Reglas de texto de la interfaz', () => {
  it('normaliza igual que el servidor', () => {
    expect(normalizar('  Jabón   LÍQUIDO Uña ')).toBe('jabon liquido una');
  });

  it('resalta lo que coincide sin importar mayúsculas ni tildes, y en cualquier orden', () => {
    expect(partesResaltadas('Jabón líquido', 'liq JABON')).toEqual([
      { texto: 'Jabón', resaltado: true }, { texto: ' ', resaltado: false }, { texto: 'líq', resaltado: true }, { texto: 'uido', resaltado: false }]);
    expect(partesResaltadas('Martillo de uña', 'una')).toEqual([{ texto: 'Martillo de ', resaltado: false }, { texto: 'uña', resaltado: true }]);
    expect(partesResaltadas('Tornillo', '')).toEqual([{ texto: 'Tornillo', resaltado: false }]);
    expect(partesResaltadas('', 'x')).toEqual([]);
    // Las palabras que se pisan quedan en una sola marca
    expect(partesResaltadas('Guantes', 'guan antes')).toEqual([{ texto: 'Guantes', resaltado: true }]);
  });

  it('el stock se dice en palabras', () => {
    expect(textoStock(24, 'Cajas', BODEGA)).toBe('Hay 24 cajas en Bodega principal');
    expect(textoStock(0, 'Cajas', BODEGA)).toBe('No hay en Bodega principal');
    expect(textoStock(1.5, 'Litros', { codigo: 'TODAS', nombre: 'Todas las bodegas' })).toBe('Hay 1,5 litros en todas las bodegas');
    expect(textoStock(3, 'Unidades')).toBe('Hay 3 unidades');
  });
});

describe('«Usados hace poco»', () => {
  const p = (n: number) => ({ codigo: 'P' + n, nombre: 'Producto ' + n, unidad: 'Unidades', grupo: 'General' });

  it('guarda los últimos 8 de cada persona, el más reciente primero y sin repetir', () => {
    for (let i = 1; i <= 10; i++) guardarReciente('luis', p(i));
    guardarReciente('luis', p(5));
    const lista = leerRecientes('luis');
    expect(lista).toHaveLength(MAX_RECIENTES);
    expect(lista.map((x) => x.codigo)).toEqual(['P5', 'P10', 'P9', 'P8', 'P7', 'P6', 'P4', 'P3']);
    expect(leerRecientes('ana')).toEqual([]);
    expect(leerRecientes('')).toEqual([]);
  });

  it('si lo guardado está dañado, empieza de nuevo', () => {
    localStorage.setItem('qaso.recientes.luis', '{roto');
    expect(leerRecientes('luis')).toEqual([]);
    localStorage.setItem('qaso.recientes.luis', JSON.stringify([{ codigo: 1 }, p(1), 'x']));
    expect(leerRecientes('luis')).toEqual([p(1)]);
  });

  it('nunca devuelve un stock guardado (el conteo es a ciegas)', () => {
    localStorage.setItem('qaso.recientes.luis', JSON.stringify([{ ...p(1), cantidad: 24 }]));
    expect(leerRecientes('luis')).toEqual([p(1)]);
  });
});

describe('Selector de productos', () => {
  it('escribiendo parte del nombre muestra los productos con lo que coincide resaltado y el stock; al elegir, confirma cuál es', async () => {
    const u = userEvent.setup();
    const alElegir = vi.fn();
    render(<Prueba alElegir={alElegir} />);
    expect(campo().placeholder).toBe('Escriba parte del nombre o del código');
    await u.type(campo(), 'guantes');
    const [primera, segunda] = await opciones();
    expect(primera.textContent).toBe('Guantes de nitriloP002CajasSuministrosHay 24');
    expect(primera.querySelector('mark')?.textContent).toBe('Guantes');
    expect(segunda.textContent).toContain('No hay');
    expect(get).toHaveBeenCalledWith('/productos/sugerencias', { texto: 'guantes', bodega: 'PRINCIPAL', inactivos: undefined });
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('2 productos. Use las flechas para elegir.'));

    await u.click(primera);
    expect(campo().value).toBe('P002');
    expect(screen.queryByRole('listbox')).toBeNull();
    const confirmacion = document.getElementById('prod-elegido')!;
    expect(confirmacion.textContent).toContain('Guantes de nitrilo');
    expect(campo().getAttribute('aria-describedby')).toBe('prod-elegido');
    await waitFor(() => expect(confirmacion.textContent).toBe('Guantes de nitriloCajasHay 24 cajas en Bodega principal'));
    expect(alElegir).toHaveBeenLastCalledWith(expect.objectContaining({ codigo: 'P002' }));

    await u.clear(campo());
    expect(alElegir).toHaveBeenLastCalledWith(null);
  });

  it('con el teclado: flechas para moverse, Enter para elegir y Escape para cerrar', async () => {
    const u = userEvent.setup();
    render(<Prueba />);
    await u.type(campo(), 'guantes');
    await opciones();
    await u.keyboard('{ArrowDown}{ArrowDown}');
    expect(campo().getAttribute('aria-activedescendant')).toMatch(/-1$/);
    expect((await opciones())[1].getAttribute('aria-selected')).toBe('true');
    await u.keyboard('{ArrowUp}{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    await u.keyboard('{ArrowDown}');
    await opciones();
    await u.keyboard('{Enter}');
    expect(campo().value).toBe('P002');
  });

  it('si sale del campo y vuelve enseguida, la lista no se cierra sola', async () => {
    render(<Prueba />);
    fireEvent.focus(campo());
    fireEvent.blur(campo()); // sale del campo: la lista se cerraría en 150 ms
    fireEvent.focus(campo()); // vuelve antes y escribe de una vez (como un lector o alguien muy rápido)
    fireEvent.change(campo(), { target: { value: 'guantes' } });
    await opciones(); // los resultados llegan después de los 150 ms
    await new Promise((r) => setTimeout(r, 250));
    expect(screen.getByRole('listbox')).toBeTruthy();
  });

  it('Enter con un nombre escrito: si hay un solo producto lo elige; si hay varios, marca el primero', async () => {
    const u = userEvent.setup();
    const alEnviar = vi.fn();
    render(<Prueba alEnviar={alEnviar} />);
    await u.type(campo(), 'martillo');
    await opciones();
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('1 producto. Use las flechas para elegir.'));
    await u.keyboard('{Enter}');
    expect(campo().value).toBe('H100');
    expect(alEnviar).not.toHaveBeenCalled();

    await u.clear(campo());
    await u.type(campo(), 'guantes');
    await opciones();
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('2 productos. Use las flechas para elegir.'));
    await u.keyboard('{Enter}');
    expect((await opciones())[0].getAttribute('aria-selected')).toBe('true');
    await u.keyboard('{Enter}');
    expect(campo().value).toBe('P002');
    // Ya confirmado, el Enter envía el formulario
    await waitFor(() => expect(campo().validity.valid).toBe(true));
    await u.keyboard('{Enter}');
    expect(alEnviar).toHaveBeenCalledWith('P002');
  });

  it('si se escribe un nombre y no se elige de la lista, el formulario pide elegirlo', async () => {
    const u = userEvent.setup();
    const alEnviar = vi.fn();
    render(<Prueba alEnviar={alEnviar} />);
    await u.type(campo(), 'guantes');
    await opciones();
    await waitFor(() => expect(campo().validationMessage).toBe(TEXTO_ELEGIR));
    await u.click(screen.getByRole('button', { name: 'Guardar' }));
    expect(alEnviar).not.toHaveBeenCalled();
    // Escribir el código completo también lo confirma
    await u.clear(campo());
    await u.type(campo(), 'p020');
    await waitFor(() => expect(document.getElementById('prod-elegido')?.textContent).toContain('Guantes de carnaza'));
    expect(campo().validity.valid).toBe(true);
    await u.click(screen.getByRole('button', { name: 'Guardar' }));
    expect(alEnviar).toHaveBeenCalledWith('p020');
  });

  it('si nada coincide, lo dice (y deja que el servidor responda); si hay un error de escritura, ofrece «¿Quiso decir…?»', async () => {
    const u = userEvent.setup();
    render(<Prueba />);
    await u.type(campo(), 'xyz');
    expect(await screen.findByText('No encontramos productos con «xyz». Revise lo que escribió o pruebe con otra palabra.')).toBeTruthy();
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('No encontramos productos con «xyz».'));
    expect(campo().validity.valid).toBe(true);
    expect(campo().getAttribute('aria-expanded')).toBe('false');

    await u.clear(campo());
    await u.type(campo(), 'gauntes');
    expect(await screen.findByText('No encontramos «gauntes». ¿Quiso decir «guantes»?')).toBeTruthy();
    const [primera] = await opciones();
    expect(primera.querySelector('mark')?.textContent).toBe('Guantes');
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('No encontramos «gauntes». ¿Quiso decir «guantes»? 2 productos. Use las flechas para elegir.'));
  });

  it('avisa cuando hay más productos de los que caben', async () => {
    const u = userEvent.setup();
    render(<Prueba />);
    await u.type(campo(), 'de');
    expect(await screen.findByText('Hay más productos. Escriba otra palabra para ver menos.')).toBeTruthy();
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/^Más de \d+ productos/));
  });

  it('con el campo vacío muestra los usados hace poco de esa persona', async () => {
    const u = userEvent.setup();
    render(<Prueba />);
    await u.click(campo());
    expect(screen.queryByRole('listbox')).toBeNull();
    await u.type(campo(), 'martillo');
    await u.click((await opciones())[0]);
    await waitFor(() => expect(leerRecientes('luis').map((r) => r.codigo)).toEqual(['H100']));
    await u.clear(campo());
    expect(screen.getByText('Usados hace poco')).toBeTruthy();
    const [reciente] = await opciones();
    expect(reciente.textContent).toBe('Martillo de uñaH100UnidadesHerramientas');
    await u.click(reciente);
    expect(campo().value).toBe('H100');
  });

  it('los inactivos salen marcados solo si se piden', async () => {
    const u = userEvent.setup();
    render(<Prueba inactivos />);
    await u.type(campo(), 'jabon');
    const [o] = await opciones();
    expect(within(o).getByText('Inactivo')).toBeTruthy();
    expect(get).toHaveBeenLastCalledWith('/productos/sugerencias', { texto: 'jabon', bodega: 'PRINCIPAL', inactivos: 'true' });
  });

  it('lector USB en un formulario: el Enter cambia el código de barras por el código del producto', async () => {
    const u = userEvent.setup();
    const alEnviar = vi.fn();
    render(<Prueba alEnviar={alEnviar} />);
    await u.type(campo(), '7701234567897{Enter}');
    await waitFor(() => expect(campo().value).toBe('H100'));
    expect(get).toHaveBeenCalledWith('/productos/escaneo', { valor: '7701234567897' });
    expect(alEnviar).not.toHaveBeenCalled();
    expect(document.getElementById('prod-elegido')?.textContent).toContain('Martillo de uña');
    // Un código que no existe se avisa junto al campo
    await u.clear(campo());
    await u.type(campo(), '7709999999999{Enter}');
    expect((await screen.findByText('No hay ningún producto con ese código.')).id).toBe('prod-lector');
  });

  it('lector USB en el conteo físico: el Enter envía lo leído tal cual (el servidor lo identifica)', async () => {
    const u = userEvent.setup();
    const alEnviar = vi.fn();
    render(<Prueba lector="enviar" alEnviar={alEnviar} />);
    await u.type(campo(), '7701234567897{Enter}');
    expect(alEnviar).toHaveBeenCalledWith('7701234567897');
    expect(get).not.toHaveBeenCalledWith('/productos/escaneo', expect.anything());
    // Escrito a mano y con la lista al día, el código de barras exacto también cuenta como elegido
    alEnviar.mockClear();
    await act(async () => { await new Promise((r) => setTimeout(r, 400)); });
    await waitFor(() => expect(document.getElementById('prod-elegido')?.textContent).toContain('Martillo de uña'));
    await u.click(screen.getByRole('button', { name: 'Guardar' }));
    expect(alEnviar).toHaveBeenCalledWith('7701234567897');
  });
});
