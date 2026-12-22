// El buscador general «Buscar en QASO». Grupos, acciones según el rol, teclado
// (Enter, flechas, Escape), sin resultados, «¿Quiso decir…?», el operador de la plataforma y la dirección que abre
// documentos y filas.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Rol } from '../api/tipos';
import type { RespuestaBusqueda, RespuestaPlataforma } from './BuscadorGeneral';

const abrirAccion = vi.fn();
vi.mock('../producto/AccionesProducto', () => ({ useAbrirAccion: () => abrirAccion }));

const VACIA: RespuestaBusqueda = { productos: [], hayMasProductos: false, quisoDecir: null, documentos: [], proveedores: [], hayMasProveedores: false };
const BODEGA = { codigo: 'PRINCIPAL', nombre: 'Bodega principal' };

/** Imita al servidor con unos pocos datos. */
function responder(ruta: string, consulta: Record<string, string | undefined>): RespuestaBusqueda | RespuestaPlataforma {
  const t = (consulta.texto ?? '').toLowerCase();
  if (ruta === '/plataforma/busqueda') {
    return { empresas: t.includes('ferre') ? [{ id: 3, nombre: 'Ferretería La Otra', nit: '800765432-3', activo: true }] : [], hayMasEmpresas: false };
  }
  if (t === 'guantes' || t === 'gauntes') {
    return {
      ...VACIA, bodega: BODEGA, quisoDecir: t === 'gauntes' ? 'guantes' : null, hayMasProductos: true,
      productos: [
        { codigo: 'P002', codigoBarras: '', nombre: 'Guantes de nitrilo', unidad: 'Cajas', grupo: 'Suministros', stockMin: 5, activo: true, cantidad: 24 },
        { codigo: 'P020', codigoBarras: '', nombre: 'Guantes de carnaza', unidad: 'Pares', grupo: 'Seguridad', stockMin: 0, activo: false, cantidad: 0 }
      ]
    };
  }
  if (t === 'oc 12') {
    return { ...VACIA, documentos: [{ tipo: 'ORDEN', numero: 'OC-000012', estado: 'ENVIADA', fecha: '05/12/2026', detalle: 'Distribuidora Andina · Bodega principal' }] };
  }
  if (t === '3') {
    return { ...VACIA, documentos: [
      { tipo: 'RECEPCION', numero: 'R-000003', estado: 'RECIBIDA', fecha: '04/12/2026', detalle: 'Distribuidora Andina · Bodega principal · compra directa', documentoProveedor: 'FV-1' },
      { tipo: 'TRASLADO', numero: 'T-000003', estado: 'EN_TRANSITO', fecha: '03/12/2026', detalle: 'Bodega principal → Bodega norte' },
      { tipo: 'CONTEO', numero: 'CF-000003', estado: 'ABIERTO', fecha: '02/12/2026', detalle: 'Bodega norte' }
    ] };
  }
  if (t === 'andina') {
    return { ...VACIA, proveedores: [{ id: 7, nombre: 'Distribuidora Andina', nit: '900123456-8', contacto: 'Laura Gómez', activo: true }] };
  }
  if (t === 'ana') {
    return { ...VACIA, usuarios: [{ usuario: 'ana.bodega', nombre: 'Ana Pérez', rol: 'BODEGA', activo: true }], hayMasUsuarios: false };
  }
  return { ...VACIA, bodega: BODEGA };
}
const get = vi.fn(async (ruta: string, consulta: Record<string, string | undefined> = {}) => responder(ruta, consulta));
vi.mock('../api/cliente', () => ({ api: { get: (...a: unknown[]) => (get as (...x: unknown[]) => unknown)(...a) } }));

const { BuscadorGeneral, textoCantidades } = await import('./BuscadorGeneral');
const { numeroDocumento, useAbrirDesdeDireccion, useFilaElegida } = await import('./direccion');

/** Muestra la dirección actual para comprobar a dónde llevó el buscador. */
function Direccion() {
  const u = useLocation();
  return <p data-testid="direccion">{u.pathname + u.search}</p>;
}

function montar(rol: Rol, { puedeRegistrar = true } = {}) {
  const alCerrar = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/']}>
        <button type="button">Antes</button>
        <BuscadorGeneral rol={rol} bodega="PRINCIPAL" puedeRegistrar={puedeRegistrar} alCerrar={alCerrar} />
        <Direccion />
      </MemoryRouter>
    </QueryClientProvider>
  );
  return { alCerrar, campo: screen.getByRole('searchbox', { name: 'Buscar en QASO' }) };
}
const dialogo = () => screen.getByRole('dialog', { name: 'Buscar en QASO' });
const grupo = (nombre: string) => screen.findByRole('region', { name: nombre });
const direccion = () => screen.getByTestId('direccion').textContent;

beforeEach(() => { abrirAccion.mockClear(); get.mockClear(); });

describe('buscador general', () => {
  it('abre con el foco en el campo y ejemplos de qué escribir', () => {
    const { campo } = montar('BODEGA');
    expect(document.activeElement).toBe(campo);
    expect(dialogo().getAttribute('aria-modal')).toBe('true');
    expect(dialogo()!.textContent).toContain('Un documento por su número: «oc 12», «R-3» o solo «12».');
    expect(dialogo()!.textContent).toContain('«vender», «pedir mercancía»');
    expect(document.body!.classList.contains('con-ventana')).toBe(true);
  });

  it('un producto con su stock y lo que BODEGA puede hacer con él', async () => {
    const { campo, alCerrar } = montar('BODEGA');
    await userEvent.type(campo, 'guantes');
    const productos = await grupo('Productos');
    const nitrilo = productos.querySelector<HTMLElement>('[data-producto="P002"]')!;
    expect(nitrilo!.textContent).toContain('Hay 24 cajas en Bodega principal');
    expect(within(nitrilo).getAllByRole('button').map((b) => b.textContent)).toEqual(['Ver ficha', '+ Entrada', '− Salida', 'Kardex']);
    // El inactivo se marca y no tiene entrada ni salida
    const carnaza = productos.querySelector('[data-producto="P020"]')!;
    expect(carnaza!.textContent).toContain('Inactivo');
    expect(within(carnaza as HTMLElement).getAllByRole('button').map((b) => b.textContent)).toEqual(['Ver ficha', 'Kardex']);
    expect(productos!.textContent).toContain('Hay más productos: escriba una palabra más');
    // El servidor recibe la bodega de trabajo
    expect(get).toHaveBeenLastCalledWith('/busqueda', { texto: 'guantes', bodega: 'PRINCIPAL' });

    await userEvent.click(within(nitrilo).getByRole('button', { name: '− Salida' }));
    expect(alCerrar).toHaveBeenCalled();
    expect(abrirAccion).toHaveBeenCalledWith('salida', expect.objectContaining({ codigo: 'P002', nombre: 'Guantes de nitrilo', cantidad: 24, activo: true }));
  });

  it('CONSULTA (o quien no puede registrar en la bodega) solo ve la ficha y el kardex', async () => {
    const { campo } = montar('CONSULTA', { puedeRegistrar: false });
    await userEvent.type(campo, 'guantes');
    const productos = await grupo('Productos');
    expect(within(productos).queryByRole('button', { name: '+ Entrada' })).toBeNull();
    expect(within(productos).queryByRole('button', { name: '− Salida' })).toBeNull();
    await userEvent.click(within(productos).getAllByRole('button', { name: 'Kardex' })[0]);
    expect(direccion()).toBe('/kardex?codigo=P002');
  });

  it('Enter abre el primer resultado: «oc 12» abre la orden', async () => {
    const { campo, alCerrar } = montar('ADMIN');
    await userEvent.type(campo, 'oc 12{Enter}');
    await waitFor(() => expect(direccion()).toBe('/compras?orden=OC-000012'));
    expect(alCerrar).toHaveBeenCalled();
    expect(get).toHaveBeenCalledTimes(1); // una sola consulta: se espera a que termine de escribir
  });

  it('documentos de cada tipo, con su estado y a dónde llevan', async () => {
    const { campo } = montar('BODEGA');
    await userEvent.type(campo, '3');
    const docs = await grupo('Documentos');
    expect(within(docs).getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Recepción R-000003Recibida04/12/2026Distribuidora Andina · Bodega principal · compra directaFactura o remisión FV-1',
      'Traslado T-000003En camino03/12/2026Bodega principal → Bodega norte',
      'Conteo físico CF-000003Abierto02/12/2026Bodega norte'
    ]);
    await userEvent.click(within(docs).getByRole('button', { name: /^Traslado T-000003/ }));
    expect(direccion()).toBe('/traslados?traslado=T-000003');
  });

  it('flechas para recorrer, Escape para cerrar', async () => {
    const { campo, alCerrar } = montar('BODEGA');
    await userEvent.type(campo, 'guantes');
    await grupo('Productos');
    await userEvent.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(screen.getAllByRole('button', { name: 'Ver ficha' })[0]);
    await userEvent.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(screen.getAllByRole('button', { name: '+ Entrada' })[0]);
    await userEvent.keyboard('{End}');
    expect(document.activeElement?.textContent).toBe('Kardex');
    await userEvent.keyboard('{Home}{ArrowUp}');
    expect(document.activeElement).toBe(campo);
    await userEvent.keyboard('{Escape}');
    expect(alCerrar).toHaveBeenCalled();
  });

  it('el lector de pantalla oye cuántos resultados hay', async () => {
    const { campo } = montar('BODEGA');
    await userEvent.type(campo, 'guantes');
    await waitFor(() => expect(screen.getByRole('status')!.textContent).toContain('Encontramos 2 productos. Use las flechas para recorrerlos.'));
  });

  it('«¿Quiso decir…?» cuando lo escrito tiene un error', async () => {
    const { campo } = montar('BODEGA');
    await userEvent.type(campo, 'gauntes');
    const productos = await grupo('Productos');
    expect(productos!.textContent).toContain('No encontramos «gauntes»: le mostramos lo que hay con «guantes».');
    expect(productos.querySelector('mark')!.textContent).toContain('Guantes');
    await waitFor(() => expect(screen.getByRole('status')!.textContent).toContain('¿Quiso decir «guantes»?'));
  });

  it('sin resultados dice qué hacer', async () => {
    const { campo } = montar('BODEGA');
    await userEvent.type(campo, 'xyzqw');
    expect(await screen.findByText(/No encontramos nada con «xyzqw»\. Revise cómo lo escribió/)).toBeTruthy();
    await userEvent.clear(campo);
    await userEvent.type(campo, 'x');
    expect(await screen.findByText(/Escriba al menos 2 letras/)).toBeTruthy();
  });

  it('pantallas y ayuda se encuentran sin ir al servidor', async () => {
    const { campo } = montar('BODEGA');
    await userEvent.type(campo, 'vender');
    const pantallas = await grupo('Pantallas');
    expect(within(pantallas).getAllByRole('button')[0]!.textContent).toContain('MovimientosRegistrar una salida: una venta, un despacho o un consumo');
    const ayuda = await grupo('Ayuda');
    expect(within(ayuda).getByRole('button', { name: /^Salida/ })).toBeTruthy();
    await userEvent.click(within(pantallas).getAllByRole('button')[0]);
    expect(direccion()).toBe('/movimientos?tipo=SALIDA');
  });

  it('proveedores: ver sus datos o sus órdenes', async () => {
    const { campo } = montar('CONSULTA', { puedeRegistrar: false });
    await userEvent.type(campo, 'andina');
    const proveedores = await grupo('Proveedores');
    expect(proveedores!.textContent).toContain('NIT 900123456-8');
    expect(proveedores!.textContent).toContain('Laura Gómez');
    await userEvent.click(within(proveedores).getByRole('button', { name: 'Ver sus órdenes' }));
    expect(direccion()).toBe('/compras?proveedor=7');
  });

  it('usuarios: solo si el servidor los envía (ADMIN)', async () => {
    const { campo } = montar('ADMIN');
    await userEvent.type(campo, 'ana');
    const usuarios = await grupo('Usuarios');
    await userEvent.click(within(usuarios).getByRole('button', { name: /Pérez/ }));
    expect(direccion()).toBe('/usuarios?usuario=ana.bodega');
  });

  it('el operador de la plataforma busca empresas y sus pantallas, sin glosario', async () => {
    const { campo } = montar('PLATAFORMA');
    expect(dialogo()!.textContent).toContain('Una empresa: su nombre o su NIT.');
    await userEvent.type(campo, 'ferre');
    const empresas = await grupo('Empresas');
    expect(get).toHaveBeenLastCalledWith('/plataforma/busqueda', { texto: 'ferre' });
    await userEvent.click(within(empresas).getByRole('button', { name: /Ferretería La Otra/ }));
    expect(direccion()).toBe('/?empresa=3');

    await userEvent.clear(campo);
    await userEvent.type(campo, 'copia de seguridad');
    expect(within(await grupo('Pantallas')).getAllByRole('button')[0]!.textContent).toContain('Respaldos');
    expect(screen.queryByRole('region', { name: 'Ayuda' })).toBeNull();
  });

  it('cuenta los resultados en palabras', () => {
    expect(textoCantidades([[1, 'producto', 'productos']])).toBe('1 producto');
    expect(textoCantidades([[2, 'producto', 'productos'], [0, 'documento', 'documentos'], [1, 'pantalla', 'pantallas']])).toBe('2 productos y 1 pantalla');
    expect(textoCantidades([[1, 'a', 'as'], [2, 'b', 'bs'], [3, 'c', 'cs']])).toBe('1 a, 2 bs y 3 cs');
  });
});

describe('la dirección abre lo elegido', () => {
  it('lee el dato una vez, lo usa y lo quita de la dirección', async () => {
    const abiertos: string[] = [];
    function Pantalla() {
      useAbrirDesdeDireccion('orden', (n) => abiertos.push(n));
      return <Direccion />;
    }
    render(<MemoryRouter initialEntries={['/compras?estado=ABIERTAS&orden=OC-000012']}><Routes><Route path="/compras" element={<Pantalla />} /></Routes></MemoryRouter>);
    await waitFor(() => expect(direccion()).toBe('/compras?estado=ABIERTAS'));
    expect(abiertos).toEqual(['OC-000012']);
  });

  it('marca la fila elegida y le pone el foco a su primer campo', async () => {
    function Lista() {
      const elegida = useFilaElegida('usuario', 'data-usuario', true);
      return (
        <table><tbody>
          {['ana', 'luis'].map((u) => <tr key={u} data-usuario={u} className={u === elegida ? 'fila-elegida' : undefined}><td><input aria-label={`Nombre de ${u}`} /></td></tr>)}
        </tbody></table>
      );
    }
    Element.prototype.scrollIntoView = vi.fn();
    render(<MemoryRouter initialEntries={['/usuarios?usuario=luis']}><Lista /></MemoryRouter>);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Nombre de luis')));
    expect(screen.getByLabelText('Nombre de luis').closest('tr')!.classList.contains('fila-elegida')).toBe(true);
    expect(screen.getByLabelText('Nombre de ana').closest('tr')!.classList.contains('fila-elegida')).toBe(false);
  });

  it('número de un documento', () => {
    expect(numeroDocumento('T-000005')).toBe(5);
    expect(numeroDocumento('5')).toBe(5);
    expect(numeroDocumento('t5')).toBe(5);
    expect(numeroDocumento('T-0')).toBeNull();
    expect(numeroDocumento('abc')).toBeNull();
    expect(numeroDocumento('1234567890')).toBeNull();
  });
});
