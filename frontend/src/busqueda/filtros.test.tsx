// Fechas con un toque, filtros en la dirección, la caja «Buscar», «Más filtros»,
// los avisos de las listas y la lista que se busca escribiendo (proveedores y usuarios). Las fechas están calculadas a
// mano: el 7 de diciembre de 2026 es lunes.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { MemoryRouter, useLocation } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { MAX_LISTA_NORMAL, SelectorBusqueda, coincideOpcion, type OpcionLista } from '../componentes/SelectorBusqueda';
import { leerPeriodo, rangoDe, textoRango, type Periodo } from './fechas';
import { BarraLista, CajaBuscar, FechasRapidas, ResultadoLista, textoCuantos, textoSinResultados, unirConO, useFiltrosDireccion } from './Filtros';

const dia = (iso: string) => { const [a, m, d] = iso.split('-').map(Number); return new Date(a, m - 1, d, 10, 30); };

describe('Fechas con un toque', () => {
  it('cada período, contado desde hoy (la semana empieza el lunes)', () => {
    const jueves = dia('2026-12-10');
    expect(rangoDe('hoy', '', '', jueves)).toEqual({ desde: '2026-12-10', hasta: '2026-12-10' });
    expect(rangoDe('semana', '', '', jueves)).toEqual({ desde: '2026-12-07', hasta: '2026-12-10' });
    expect(rangoDe('semana', '', '', dia('2026-12-07'))).toEqual({ desde: '2026-12-07', hasta: '2026-12-07' });
    expect(rangoDe('semana', '', '', dia('2026-12-13'))).toEqual({ desde: '2026-12-07', hasta: '2026-12-13' }); // domingo
    expect(rangoDe('mes', '', '', jueves)).toEqual({ desde: '2026-12-01', hasta: '2026-12-10' });
    expect(rangoDe('mes-pasado', '', '', jueves)).toEqual({ desde: '2026-11-01', hasta: '2026-11-30' });
    expect(rangoDe('mes-pasado', '', '', dia('2026-03-31'))).toEqual({ desde: '2026-02-01', hasta: '2026-02-28' });
    expect(rangoDe('mes-pasado', '', '', dia('2026-01-10'))).toEqual({ desde: '2025-12-01', hasta: '2025-12-31' });
    expect(rangoDe('mes-pasado', '', '', dia('2028-03-05'))).toEqual({ desde: '2028-02-01', hasta: '2028-02-29' }); // año bisiesto
    // Últimos 30 días: hoy y los 29 anteriores (como el Panel)
    expect(rangoDe('30', '', '', dia('2026-12-07'))).toEqual({ desde: '2026-11-08', hasta: '2026-12-07' });
    expect(rangoDe('30', '', '', dia('2026-03-01'))).toEqual({ desde: '2026-01-31', hasta: '2026-03-01' });
    expect(rangoDe('otras', '2026-09-01', '2026-09-30', jueves)).toEqual({ desde: '2026-09-01', hasta: '2026-09-30' });
    expect(rangoDe('', 'x', 'y', jueves)).toEqual({ desde: '', hasta: '' });
  });

  it('el período de la dirección, o el predeterminado si no es uno conocido', () => {
    expect(leerPeriodo('mes-pasado', '30')).toBe('mes-pasado');
    expect(leerPeriodo('', '30')).toBe('');
    expect(leerPeriodo(null, '30')).toBe('30');
    expect(leerPeriodo('trimestre', 'mes')).toBe('mes');
  });

  it('dice qué fechas son', () => {
    expect(textoRango('2026-11-01', '2026-11-30')).toBe('Del 01/11/2026 al 30/11/2026');
    expect(textoRango('2026-12-07', '2026-12-07')).toBe('El 07/12/2026');
    expect(textoRango('2026-12-01', '')).toBe('Desde el 01/12/2026');
    expect(textoRango('', '2026-12-07')).toBe('Hasta el 07/12/2026');
    expect(textoRango('', '')).toBe('');
  });

  it('los botones: uno elegido a la vez; «Otras fechas» muestra los calendarios con las fechas que estaban', async () => {
    const cambios: unknown[] = [];
    function Prueba() {
      const [x, setX] = useState<{ periodo: Periodo; desde: string; hasta: string }>({ periodo: 'mes', desde: '', hasta: '' });
      return <FechasRapidas id="f" leyenda="Fechas" {...x} opcional alCambiar={(c) => { cambios.push(c); setX(c); }} />;
    }
    render(<Prueba />);
    const grupo = screen.getByRole('group', { name: 'Fechas' });
    expect(within(grupo).getAllByRole('radio').map((r) => r.closest('label')!.textContent))
      .toEqual(['Cualquier fecha', 'Hoy', 'Esta semana', 'Este mes', 'Mes pasado', 'Últimos 30 días', 'Otras fechas']);
    expect((screen.getByRole('radio', { name: 'Este mes' }) as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByLabelText('Desde')).toBeNull();
    await userEvent.click(screen.getByText('Mes pasado'));
    expect(cambios.at(-1)).toEqual({ periodo: 'mes-pasado', desde: '', hasta: '' });
    expect((screen.getByRole('radio', { name: 'Mes pasado' }) as HTMLInputElement).checked).toBe(true);
    expect(grupo.getAttribute('aria-describedby')).toBe('f-rango');
    const { desde, hasta } = rangoDe('mes-pasado');
    await userEvent.click(screen.getByText('Otras fechas'));
    expect(cambios.at(-1)).toEqual({ periodo: 'otras', desde, hasta });
    expect((screen.getByLabelText('Desde') as HTMLInputElement).value).toBe(desde);
    expect((screen.getByLabelText('Hasta') as HTMLInputElement).value).toBe(hasta);
    await userEvent.click(screen.getByText('Cualquier fecha'));
    expect(cambios.at(-1)).toEqual({ periodo: '', desde: '', hasta: '' });
    expect(screen.queryByText(/^Del /)).toBeNull();
  });
});

function Direccion() {
  const u = useLocation();
  return <p data-testid="direccion">{u.pathname + u.search}</p>;
}
const direccion = () => screen.getByTestId('direccion').textContent;

describe('Filtros en la dirección', () => {
  function Lista() {
    const { filtros, cambiar, quitar } = useFiltrosDireccion({ texto: '', estado: '', bodega: 'PRINCIPAL' });
    return (
      <>
        <p data-testid="filtros">{JSON.stringify(filtros)}</p>
        <button type="button" onClick={() => cambiar({ estado: 'ABIERTAS', texto: 'guantes' })}>Elegir</button>
        <button type="button" onClick={() => cambiar({ bodega: 'TODAS' })}>Todas</button>
        <button type="button" onClick={() => cambiar({ bodega: 'PRINCIPAL', estado: '' })}>Volver</button>
        <button type="button" onClick={quitar}>Quitar</button>
        <Direccion />
      </>
    );
  }

  it('lee, cambia y quita; lo predeterminado no se escribe y lo demás de la dirección se conserva', async () => {
    render(<MemoryRouter initialEntries={['/compras?orden=OC-000012&estado=PARCIAL']}><Lista /></MemoryRouter>);
    expect(JSON.parse(screen.getByTestId('filtros').textContent!)).toEqual({ texto: '', estado: 'PARCIAL', bodega: 'PRINCIPAL' });
    await userEvent.click(screen.getByText('Elegir'));
    expect(direccion()).toBe('/compras?orden=OC-000012&estado=ABIERTAS&texto=guantes');
    await userEvent.click(screen.getByText('Todas'));
    expect(direccion()).toBe('/compras?orden=OC-000012&estado=ABIERTAS&texto=guantes&bodega=TODAS');
    await userEvent.click(screen.getByText('Volver'));
    expect(direccion()).toBe('/compras?orden=OC-000012&texto=guantes');
    await userEvent.click(screen.getByText('Quitar'));
    expect(direccion()).toBe('/compras?orden=OC-000012');
  });
});

describe('La caja «Buscar»', () => {
  function Prueba({ alCambiar }: { alCambiar(v: string): void }) {
    const [v, setV] = useState('');
    return (
      <>
        <CajaBuscar id="b" valor={v} alCambiar={(x) => { alCambiar(x); setV(x); }} ejemplo="Número o proveedor" queBusca="Busca por el número o el proveedor." />
        <button type="button" onClick={() => setV('')}>Quitar filtros</button>
        <p data-testid="valor">{v}</p>
      </>
    );
  }

  it('busca 300 ms después de la última tecla; Enter busca de una vez; sin espacios de más', async () => {
    const alCambiar = vi.fn();
    render(<Prueba alCambiar={alCambiar} />);
    const caja = screen.getByLabelText('Buscar') as HTMLInputElement;
    expect(caja.type).toBe('search');
    expect(caja.placeholder).toBe('Número o proveedor');
    expect(screen.getByText('Busca por el número o el proveedor.').id).toBe(caja.getAttribute('aria-describedby'));
    await userEvent.type(caja, 'guan');
    expect(alCambiar).not.toHaveBeenCalled();
    await waitFor(() => expect(alCambiar).toHaveBeenCalledWith('guan'));
    expect(alCambiar).toHaveBeenCalledTimes(1);
    await userEvent.type(caja, 'tes  {Enter}');
    expect(alCambiar).toHaveBeenLastCalledWith('guantes');
    await new Promise((r) => setTimeout(r, 350));
    expect(alCambiar).toHaveBeenCalledTimes(2);
  });

  it('si los filtros se quitan desde afuera, la caja queda vacía', async () => {
    render(<Prueba alCambiar={() => undefined} />);
    const caja = screen.getByLabelText('Buscar') as HTMLInputElement;
    await userEvent.type(caja, 'andina{Enter}');
    expect(screen.getByTestId('valor').textContent).toBe('andina');
    await userEvent.click(screen.getByText('Quitar filtros'));
    expect(caja.value).toBe('');
  });
});

describe('«Más filtros» y «Quitar filtros»', () => {
  function Prueba() {
    const [n, setN] = useState(0);
    return (
      <>
        <BarraLista buscar={<span>caja</span>} hayFiltros={n > 0} alQuitar={() => setN(0)} elegidosPlegados={n}
          plegados={<label>Proveedor<select /></label>} />
        <button type="button" onClick={() => setN(n + 1)}>Llega un filtro</button>
      </>
    );
  }

  it('empieza plegado; se abre y se cierra; se abre solo si llega un filtro; dice cuántos hay elegidos', async () => {
    render(<Prueba />);
    const boton = screen.getByRole('button', { name: 'Más filtros' });
    const panel = document.getElementById(boton.getAttribute('aria-controls')!)!;
    expect(boton.getAttribute('aria-expanded')).toBe('false');
    expect(panel.hidden).toBe(true);
    expect(screen.queryByRole('button', { name: 'Quitar filtros' })).toBeNull();
    await userEvent.click(boton);
    expect(boton.getAttribute('aria-expanded')).toBe('true');
    expect(panel.hidden).toBe(false);
    await userEvent.click(boton);
    expect(panel.hidden).toBe(true);
    await userEvent.click(screen.getByText('Llega un filtro'));
    expect(panel.hidden).toBe(false);
    // El nombre empieza con lo que se ve («Más filtros 1»): así lo encuentra quien usa control por voz
    expect(screen.getByRole('button', { name: 'Más filtros 1 elegido' })).toBe(boton);
    expect(boton.textContent).toBe('Más filtros 1');
    await userEvent.click(screen.getByText('Llega un filtro'));
    expect(boton.getAttribute('aria-label')).toBe('Más filtros 2 elegidos');
    await userEvent.click(screen.getByRole('button', { name: 'Quitar filtros' }));
    expect(screen.getByRole('button', { name: 'Más filtros' })).toBe(boton);
  });
});

describe('Lo que dice cada lista', () => {
  it('une las sugerencias con comas y una «o»', () => {
    expect(unirConO([])).toBe('');
    expect(unirConO(['elija otras fechas'])).toBe('elija otras fechas');
    expect(unirConO(['a', 'b', 'c'])).toBe('a, b o c');
  });

  it('cuántos encontró, con el límite', () => {
    expect(textoCuantos(1, 'orden de compra', 'órdenes de compra', true)).toBe('Se encontró 1 orden de compra.');
    expect(textoCuantos(12, 'orden de compra', 'órdenes de compra', true)).toBe('Se encontraron 12 órdenes de compra.');
    expect(textoCuantos(3, 'recepción', 'recepciones', true, 500, 'por $ 30.000')).toBe('Se encontraron 3 recepciones por $ 30.000.');
    expect(textoCuantos(500, 'traslado', 'traslados', false, 500))
      .toBe('Se encontraron 500 traslados. Se ven los 500 más recientes: escriba en «Buscar» para encontrar los anteriores.');
    expect(textoCuantos(500, 'orden de compra', 'órdenes de compra', true, 500)).toContain('Se ven las 500 más recientes: escriba en «Buscar» para encontrar las anteriores.');
  });

  it('qué hacer si no encontró nada', () => {
    const q = 'el número, el proveedor o un producto';
    expect(textoSinResultados('órdenes de compra', 'xyz', [], q))
      .toBe('No encontramos órdenes de compra con «xyz». Revise cómo lo escribió o busque por el número, el proveedor o un producto.');
    expect(textoSinResultados('órdenes de compra', '', ['quite el filtro de proveedor', 'elija otras fechas'], q))
      .toBe('No hay órdenes de compra con estos filtros. Quite el filtro de proveedor o elija otras fechas.');
    expect(textoSinResultados('órdenes de compra', 'xyz', ['elija otras fechas'], q))
      .toBe('No encontramos órdenes de compra con «xyz» y estos filtros. Revise lo que escribió o elija otras fechas.');
  });

  it('el aviso va en una región que se anuncia y trae «Quitar filtros»; sin filtros, el mensaje de la lista vacía', async () => {
    const alQuitar = vi.fn();
    const props = { singular: 'traslado', plural: 'traslados', queBusca: 'el número', alQuitar, vacio: <p>Todavía no hay traslados.</p> };
    const { rerender } = render(<ResultadoLista cantidad={0} texto="disco" sugerencias={[]} {...props} />);
    const region = screen.getByRole('status');
    expect(region.textContent).toContain('No encontramos traslados con «disco».');
    await userEvent.click(within(region).getByRole('button', { name: 'Quitar filtros' }));
    expect(alQuitar).toHaveBeenCalled();
    expect(screen.queryByText('Todavía no hay traslados.')).toBeNull();
    rerender(<ResultadoLista cantidad={2} texto="disco" sugerencias={[]} {...props} />);
    expect(screen.getByRole('status').textContent).toBe('Se encontraron 2 traslados.');
    rerender(<ResultadoLista cantidad={0} texto="" sugerencias={[]} {...props} />);
    expect(screen.getByRole('status').textContent).toBe('');
    expect(screen.getByText('Todavía no hay traslados.')).toBeTruthy();
  });
});

// 12 proveedores con nombre propio y 11 más («Proveedor 13» a «Proveedor 23»): 23, más que el máximo de la lista normal
const PROVEEDORES: OpcionLista[] = [
  'Distribuidora Andina', 'Suministros del Norte', 'Papelería Ñandú', 'Ferretería La Prueba', 'Importadora Central', 'Depósito Paisa',
  'Comercializadora del Sur', 'Distribuidora Cafetera', 'Suministros Llaneros', 'Ferretería del Caribe', 'Importadora de Oriente', 'Aceros del Pacífico',
  ...Array.from({ length: 11 }, (_, i) => `Proveedor ${i + 13}`)
].map((n, i) => ({ valor: String(i + 1), texto: n, detalle: i === 0 ? 'NIT 900123456-8' : undefined, inactiva: i === 11 }));

describe('Lista que se busca escribiendo (proveedores, usuarios)', () => {
  it('compara sin tildes, en cualquier orden, y el NIT con o sin puntos', () => {
    expect(coincideOpcion(PROVEEDORES[2], 'nandu papeleria')).toBe(true);
    expect(coincideOpcion(PROVEEDORES[0], '900.123.456')).toBe(true);
    expect(coincideOpcion(PROVEEDORES[0], '900123')).toBe(true);
    expect(coincideOpcion(PROVEEDORES[0], 'andina norte')).toBe(false);
    expect(coincideOpcion(PROVEEDORES[0], '')).toBe(true);
  });

  function Prueba({ opciones, vacioElegible = true }: { opciones: OpcionLista[]; vacioElegible?: boolean }) {
    const [v, setV] = useState('');
    return (
      <>
        <label htmlFor="prov">Proveedor</label>
        <SelectorBusqueda id="prov" valor={v} alCambiar={setV} opciones={opciones} textoVacio="Todos" vacioElegible={vacioElegible} nombrePlural="proveedores" />
        <p data-testid="valor">{v}</p>
        <button type="button">Otro campo</button>
      </>
    );
  }

  it('mientras llegan las opciones, la lista está desactivada (no cambia de forma mientras alguien la usa)', () => {
    render(<SelectorBusqueda id="prov" valor="" alCambiar={() => undefined} opciones={[]} textoVacio="Todos" nombrePlural="proveedores" cargando />);
    const lista = document.getElementById('prov') as HTMLSelectElement;
    expect(lista.tagName).toBe('SELECT');
    expect(lista.disabled).toBe(true);
    expect(lista.options[0].text).toBe('Cargando proveedores…');
  });

  it(`con ${MAX_LISTA_NORMAL} o menos opciones es la lista normal (como antes)`, async () => {
    render(<Prueba opciones={PROVEEDORES.slice(0, MAX_LISTA_NORMAL)} />);
    const lista = screen.getByLabelText('Proveedor') as HTMLSelectElement;
    expect(lista.tagName).toBe('SELECT');
    expect([...lista.options].map((o) => o.text).slice(0, 2)).toEqual(['Todos', 'Distribuidora Andina · NIT 900123456-8']);
    await userEvent.selectOptions(lista, '3');
    expect(screen.getByTestId('valor').textContent).toBe('3');
  });

  it('con más, se escribe una parte del nombre y se elige; Enter elige la primera que coincide', async () => {
    render(<Prueba opciones={PROVEEDORES} />);
    const campo = screen.getByRole('combobox', { name: 'Proveedor' }) as HTMLInputElement;
    expect(campo.placeholder).toBe('Todos');
    await userEvent.click(campo);
    // Sin escribir: «Todos» y los 23, y un aviso para el lector de pantalla
    expect(within(screen.getByRole('listbox')).getAllByRole('option')).toHaveLength(24);
    expect(screen.getByText('23 proveedores. Escriba para buscar o use las flechas.')).toBeTruthy();
    await userEvent.type(campo, 'ferreteria');
    const opciones = within(screen.getByRole('listbox')).getAllByRole('option');
    expect(opciones.map((o) => o.textContent)).toEqual(['Ferretería La Prueba', 'Ferretería del Caribe']);
    expect(opciones[0].querySelector('mark')!.textContent).toBe('Ferretería');
    await userEvent.keyboard('{ArrowDown}{ArrowDown}');
    expect(campo.getAttribute('aria-activedescendant')).toBe(opciones[1].id);
    await userEvent.keyboard('{Enter}');
    expect(screen.getByTestId('valor').textContent).toBe('10');
    expect(campo.value).toBe('Ferretería del Caribe');
    expect(screen.queryByRole('listbox')).toBeNull();
    await userEvent.clear(campo);
    await userEvent.type(campo, '900.123{Enter}');
    expect(screen.getByTestId('valor').textContent).toBe('1');
    expect(campo.value).toBe('Distribuidora Andina');
  });

  it('marca los inactivos, dice si no encuentra nada y Escape deja lo que estaba elegido', async () => {
    render(<Prueba opciones={PROVEEDORES} />);
    const campo = screen.getByRole('combobox', { name: 'Proveedor' }) as HTMLInputElement;
    await userEvent.type(campo, 'pacifico');
    expect(within(screen.getByRole('listbox')).getByText('Inactivo')).toBeTruthy();
    await userEvent.keyboard('{Enter}');
    expect(campo.value).toBe('Aceros del Pacífico');
    await userEvent.clear(campo);
    await userEvent.type(campo, 'xyzqw');
    expect(screen.getByText('No encontramos proveedores con «xyzqw». Revise lo que escribió.')).toBeTruthy();
    await userEvent.keyboard('{Escape}');
    expect(campo.value).toBe('Aceros del Pacífico');
    expect(screen.getByTestId('valor').textContent).toBe('12');
  });

  it('en un filtro, «Todos» o el campo vacío quitan la elección; al salir sin elegir vuelve a lo que estaba', async () => {
    render(<Prueba opciones={PROVEEDORES} />);
    const campo = screen.getByRole('combobox', { name: 'Proveedor' }) as HTMLInputElement;
    await userEvent.type(campo, 'andina{Enter}');
    expect(screen.getByTestId('valor').textContent).toBe('1');
    await userEvent.click(campo);
    fireEvent.mouseDown(within(screen.getByRole('listbox')).getByText('Todos'));
    expect(screen.getByTestId('valor').textContent).toBe('');
    await userEvent.type(campo, 'norte{Enter}');
    expect(screen.getByTestId('valor').textContent).toBe('2');
    // Escribe algo y sale sin elegir: vuelve a lo que estaba
    await userEvent.clear(campo);
    await userEvent.type(campo, 'sur');
    await userEvent.click(screen.getByText('Otro campo'));
    await act(() => new Promise((r) => setTimeout(r, 200)));
    expect(campo.value).toBe('Suministros del Norte');
    // Borra todo y sale: queda sin elegir
    await userEvent.clear(campo);
    await userEvent.click(screen.getByText('Otro campo'));
    await act(() => new Promise((r) => setTimeout(r, 200)));
    expect(screen.getByTestId('valor').textContent).toBe('');
  });
});
