// Varias empresas. Menú por rol, empresa en el menú, revisión de los administradores de una
// empresa nueva y la pantalla de cambio obligatorio de la contraseña temporal.
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatosSesion } from '../api/tipos';
import { ROLES } from '../util/formato';

let sesion: DatosSesion;
const actualizar = vi.fn(async () => {});
const salir = vi.fn(async () => {});
const put = vi.fn();
vi.mock('../sesion/Sesion', () => ({ useSesion: () => ({ sesion, actualizar, salir, puede: (...r: string[]) => r.includes(sesion.rol) }) }));
vi.mock('../api/consultas', () => ({ useResumen: () => ({ data: { sinStock: 1, stockBajo: 2 } }) }));
vi.mock('../bodega/BodegaActual', () => ({ useBodega: () => ({ bodega: 'PRINCIPAL' }), SelectorBodega: () => <p>Selector de bodega</p> }));
vi.mock('../api/cliente', () => ({ api: { put: (...a: unknown[]) => put(...a) } }));

const { Marco, MarcoPlataforma, MENU, MENU_PLATAFORMA } = await import('../diseno/Marco');
const { revisarAdministradores } = await import('../paginas/Empresas');
const { CambioClave } = await import('../paginas/CambioClave');

const base = (cambios: Partial<DatosSesion>): DatosSesion => ({
  ok: true, usuario: 'admin', nombre: 'Administrador', rol: 'ADMIN', dosPasosActiva: false, verificacionPendiente: false,
  empresa: 'Ferretería El Tornillo', ...cambios
});
const enlaces = () => within(screen.getByRole('navigation', { name: 'Principal' })).getAllByRole('link').map((a) => a.textContent);

beforeEach(() => { vi.clearAllMocks(); });

describe('Menú según el rol', () => {
  it('el ADMIN de una empresa ve su empresa, el selector de bodega y "Mi empresa"', () => {
    sesion = base({});
    render(<MemoryRouter><Marco /></MemoryRouter>);
    expect(screen.getByText('Ferretería El Tornillo')).toBeTruthy();
    expect(screen.getByText('Selector de bodega')).toBeTruthy();
    expect(enlaces()).toContain('Mi empresa');
    expect(enlaces()).not.toContain('Empresas');
  });

  it('BODEGA no ve las pantallas de administración', () => {
    sesion = base({ usuario: 'bodega1', rol: 'BODEGA' });
    render(<MemoryRouter><Marco /></MemoryRouter>);
    expect(enlaces()).not.toContain('Mi empresa');
    expect(enlaces()).not.toContain('Usuarios');
  });

  it('el operador de la plataforma tiene su propio menú, sin bodega ni inventario', () => {
    sesion = base({ usuario: 'plataforma', nombre: 'Operador', rol: 'PLATAFORMA', empresa: '' });
    render(<MemoryRouter><MarcoPlataforma /></MemoryRouter>);
    expect(enlaces()).toEqual(['Mi cuenta', 'Empresas', 'Auditoría', 'Respaldos']);
    expect(screen.getByText('Plataforma')).toBeTruthy();
    expect(screen.getByText(ROLES.PLATAFORMA)).toBeTruthy();
    expect(screen.queryByText('Selector de bodega')).toBeNull();
  });

  it('ninguna entrada del menú de las empresas es para PLATAFORMA', () => {
    expect(MENU.every((m) => !m.roles?.includes('PLATAFORMA'))).toBe(true);
    expect(MENU_PLATAFORMA.map((m) => m.ruta)).toEqual(['/', '/auditoria', '/respaldos']);
  });
});

describe('Administradores de una empresa nueva', () => {
  const bien = [{ usuario: 'jefe.uno', nombre: 'Jefe uno', clave: 'Temporal#1' }, { usuario: 'jefa.dos', nombre: 'Jefa dos', clave: 'Temporal#2' }];
  it('acepta dos administradores válidos', () => {
    expect(revisarAdministradores(bien)).toBe('');
  });
  it('avisa con el número del administrador que tiene el problema', () => {
    expect(revisarAdministradores([bien[0], { ...bien[1], usuario: 'a' }])).toMatch(/administrador 2 debe tener de 3 a 30/);
    expect(revisarAdministradores([{ ...bien[0], nombre: ' ' }, bien[1]])).toBe('Escriba el nombre del administrador 1.');
    expect(revisarAdministradores([bien[0], { ...bien[1], clave: 'corta' }])).toMatch(/temporal del administrador 2/);
  });
  it('los usuarios deben ser distintos (sin importar mayúsculas)', () => {
    expect(revisarAdministradores([bien[0], { ...bien[1], usuario: 'JEFE.UNO' }])).toBe('Los dos administradores no pueden tener el mismo usuario. Cambie uno.');
  });
});

describe('Cambio obligatorio de la contraseña temporal', () => {
  it('pide la contraseña nueva y, al cambiarla, actualiza la sesión', async () => {
    sesion = base({ debeCambiarClave: true });
    put.mockResolvedValue({ mensaje: 'Listo: su contraseña cambió.' });
    const u = userEvent.setup();
    render(<CambioClave />);
    expect(screen.getByText(/Su contraseña es temporal/)).toBeTruthy();
    await u.type(screen.getByLabelText('Contraseña actual'), 'Temporal#2026');
    await u.type(screen.getByLabelText('Nueva contraseña'), 'Definitiva#2026');
    await u.type(screen.getByLabelText('Confirmar nueva contraseña'), 'Definitiva#2026');
    await u.click(screen.getByRole('button', { name: 'Actualizar contraseña' }));
    expect(put).toHaveBeenCalledWith('/cuenta/clave', { claveActual: 'Temporal#2026', claveNueva: 'Definitiva#2026' });
    expect(actualizar).toHaveBeenCalled();
  });

  it('permite salir sin cambiarla', async () => {
    sesion = base({ debeCambiarClave: true });
    render(<CambioClave />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Salir' }));
    expect(salir).toHaveBeenCalled();
  });
});
