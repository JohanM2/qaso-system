import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { EtiquetaEstado } from './EtiquetaEstado';
import { Mensaje, textoError } from './Mensaje';
import { Ventana } from './Ventana';

describe('Ventana emergente', () => {
  function Prueba({ alCerrar }: { alCerrar(): void }) {
    const [abierta, setAbierta] = useState(false);
    return (
      <>
        <button onClick={() => setAbierta(true)}>Abrir</button>
        {abierta && (
          <Ventana titulo="Editar producto" alCerrar={() => { alCerrar(); setAbierta(false); }}>
            <input aria-label="Nombre" />
            <button>Guardar</button>
          </Ventana>
        )}
      </>
    );
  }

  it('es un diálogo con título, recibe el foco y lo atrapa con Tab', async () => {
    const u = userEvent.setup();
    render(<Prueba alCerrar={() => {}} />);
    await u.click(screen.getByText('Abrir'));
    const dialogo = screen.getByRole('dialog', { name: 'Editar producto' });
    expect(dialogo.getAttribute('aria-modal')).toBe('true');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cerrar' }));
    await u.tab(); await u.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Guardar' }));
    await u.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cerrar' }));
  });

  it('se cierra con Escape y devuelve el foco al botón que la abrió', async () => {
    const u = userEvent.setup();
    const alCerrar = vi.fn();
    render(<Prueba alCerrar={alCerrar} />);
    const abrir = screen.getByText('Abrir');
    await u.click(abrir);
    await u.keyboard('{Escape}');
    expect(alCerrar).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(abrir);
  });
});

describe('Mensajes', () => {
  it('los errores se anuncian de inmediato (role=alert) y los demás como estado', () => {
    render(<><Mensaje tipo="error">Falló</Mensaje><Mensaje tipo="exito">Listo</Mensaje></>);
    expect(screen.getByRole('alert').textContent).toBe('Falló');
    expect(screen.getByRole('status').textContent).toBe('Listo');
  });
  it('muestra la referencia del error interno para soporte', () => {
    expect(textoError({ message: 'No se pudo.', referencia: 'AB12' })).toBe('No se pudo. (referencia AB12)');
    expect(textoError(null)).toBe('No se pudo hacer. Vuelva a intentar.');
  });
  it('la etiqueta de estado lleva su clase de color', () => {
    render(<EtiquetaEstado estado="Stock Bajo" />);
    expect(screen.getByText('Stock Bajo').className).toBe('etiqueta-estado estado-bajo');
  });
});
