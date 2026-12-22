// Bodega de trabajo: elección, recuerdo por usuario y permiso para registrar.
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Bodega, DatosSesion } from '../api/tipos';
import { enAlerta, ESTADOS_TRASLADO } from '../util/formato';

const bodega = (codigo: string, nombre: string, activo = true): Bodega => ({
  codigo, nombre, direccion: '', activo, predeterminada: codigo === 'PRINCIPAL', puedeRegistrar: false,
  productosConStock: 0, unidades: 0, trasladosEnTransito: 0
});
let sesion: DatosSesion;
let bodegas: Bodega[];
vi.mock('../sesion/Sesion', () => ({ useSesion: () => ({ sesion }) }));
vi.mock('../api/consultas', () => ({ useBodegas: () => ({ data: bodegas }) }));

const { ProveedorBodega, SelectorBodega, useBodega } = await import('./BodegaActual');

function Estado() {
  const b = useBodega();
  return <p data-testid="estado">{`${b.bodega}|${b.nombre}|${b.puedeRegistrar ? 'registra' : 'solo consulta'}`}</p>;
}
const montar = () => render(<ProveedorBodega><SelectorBodega /><Estado /></ProveedorBodega>);
const estado = () => screen.getByTestId('estado').textContent;

beforeEach(() => {
  localStorage.clear();
  sesion = {
    ok: true, usuario: 'bodega1', nombre: 'Bodeguero', rol: 'BODEGA', dosPasosActiva: false, verificacionPendiente: false,
    bodegaPredeterminada: 'PRINCIPAL', bodegas: [{ codigo: 'PRINCIPAL', nombre: 'Bodega principal' }]
  };
  bodegas = [bodega('NORTE', 'Bodega norte'), bodega('PRINCIPAL', 'Bodega principal'), bodega('VIEJA', 'Bodega vieja', false)];
});
afterEach(() => { vi.restoreAllMocks(); });

describe('Bodega de trabajo', () => {
  it('empieza en la predeterminada y registra si la tiene asignada', () => {
    montar();
    expect(estado()).toBe('PRINCIPAL|Bodega principal|registra');
  });

  it('el selector ofrece todas las bodegas activas y la opción de toda la empresa', () => {
    montar();
    const opciones = [...screen.getByLabelText('Bodega de trabajo').querySelectorAll('option')].map((o) => o.textContent);
    expect(opciones).toEqual(['Todas las bodegas', 'Bodega norte', 'Bodega principal']);
  });

  it('en una bodega no asignada, o en todas, solo consulta; la elección se recuerda para el usuario', async () => {
    const u = userEvent.setup();
    const { unmount } = montar();
    await u.selectOptions(screen.getByLabelText('Bodega de trabajo'), 'NORTE');
    expect(estado()).toBe('NORTE|Bodega norte|solo consulta');
    await u.selectOptions(screen.getByLabelText('Bodega de trabajo'), 'TODAS');
    expect(estado()).toBe('TODAS|todas las bodegas|solo consulta');
    unmount();
    montar();
    expect(estado()).toBe('TODAS|todas las bodegas|solo consulta');
    expect(localStorage.getItem('qaso.bodega.bodega1')).toBe('TODAS');
  });

  it('si la bodega recordada ya no existe vuelve a la predeterminada', () => {
    localStorage.setItem('qaso.bodega.bodega1', 'BORRADA');
    montar();
    expect(estado()).toBe('PRINCIPAL|Bodega principal|registra');
  });

  it('funciona aunque el navegador no deje guardar', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('bloqueado'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('bloqueado'); });
    const u = userEvent.setup();
    montar();
    expect(estado()).toBe('PRINCIPAL|Bodega principal|registra');
    await u.selectOptions(screen.getByLabelText('Bodega de trabajo'), 'NORTE');
    expect(estado()).toBe('NORTE|Bodega norte|solo consulta');
  });
});

describe('Estado y traslados en los formatos', () => {
  it('las alertas usan el estado de la API (calculado con el total de la empresa)', () => {
    // 0 en esta bodega pero la empresa tiene de sobra: no es alerta
    expect(enAlerta({ activo: true, cantidad: 0, stockMin: 5, estado: 'Normal' })).toBe(false);
    expect(enAlerta({ activo: true, cantidad: 50, stockMin: 5, estado: 'Stock Bajo' })).toBe(true);
    expect(enAlerta({ activo: true, cantidad: 0, stockMin: 5 })).toBe(true);
  });
  it('nombra los estados de un traslado', () => {
    expect(ESTADOS_TRASLADO).toEqual({ EN_TRANSITO: 'En camino', RECIBIDO: 'Recibido', ANULADO: 'Anulado' });
  });
});
