// Piezas de las compras (revisión de líneas, valor total, pesos y estados de la orden).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { Proveedor } from '../api/tipos';
import { CLASE_ESTADO_ORDEN, ESTADOS_ORDEN, fmtPesos, valorLineas } from '../util/formato';

const proveedores: Proveedor[] = [
  { id: 1, nit: '900123456-8', nombre: 'Distribuidora Uno', contacto: '', telefono: '', correo: '', direccion: '', diasEntrega: null, activo: true, creado: '', ordenesAbiertas: 0, ultimaCompra: '' }
];
vi.mock('../api/consultas', () => ({ useProveedores: () => ({ data: proveedores, isPending: false }) }));
vi.mock('../sesion/Sesion', () => ({ useSesion: () => ({ sesion: { usuario: 'prueba' } }) }));

const { EditorLineas, EtiquetaOrden, SelectorProveedor, aEnviar, leerNumeroCampo, lineaCompraNueva, revisarLineas } = await import('./comun');
type Linea = ReturnType<typeof lineaCompraNueva>;

const conConsultas = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);

describe('Formatos de compras', () => {
  it('muestra valores en pesos colombianos', () => {
    expect(fmtPesos(125000).replace(/\s/g, ' ')).toBe('$ 125.000');
    expect(fmtPesos(1500.5).replace(/\s/g, ' ')).toBe('$ 1.500,5');
    expect(fmtPesos(undefined)).toBe('');
  });
  it('suma cantidad × costo redondeando a centavos', () => {
    expect(valorLineas([{ cantidad: 10, costo: 1500 }, { cantidad: 5.5, costo: 20000 }])).toBe(125000);
    expect(valorLineas([{ cantidad: 3, costo: 0.1 }])).toBe(0.3);
    expect(valorLineas([{ cantidad: NaN, costo: 10 }])).toBe(0);
  });
  it('nombra cada estado de la orden y le da su franja de color', () => {
    expect(Object.keys(ESTADOS_ORDEN)).toEqual(['BORRADOR', 'ENVIADA', 'PARCIAL', 'RECIBIDA', 'CERRADA', 'ANULADA']);
    expect(CLASE_ESTADO_ORDEN.PARCIAL).toBe('estado-bajo');
    expect(CLASE_ESTADO_ORDEN.RECIBIDA).toBe('estado-normal');
    render(<EtiquetaOrden estado="CERRADA" />);
    expect(screen.getByText('Cerrada').className).toBe('etiqueta-estado estado-inactivo');
  });
});

describe('Revisión de las líneas antes de enviar', () => {
  const l = (codigo: string, cantidad: string, costo: string) => lineaCompraNueva({ codigo, cantidad, costo });
  it('ignora las líneas vacías y exige al menos una', () => {
    expect(revisarLineas([l('', '', '')], true)).toBe('Agregue al menos un producto.');
    expect(revisarLineas([l('p001', '2', '100'), l('', '', '')], true)).toBe('');
  });
  it.each([
    [[l('', '2', '100')], 'A una línea le falta el producto. Elíjalo o quite esa línea.'],
    [[l('P001', '1', '1'), l('p001', '1', '1')], 'El producto P001 está dos veces. Déjelo una sola vez con la cantidad total.'],
    [[l('P001', '0', '1')], 'Escriba una cantidad mayor que 0 para P001.'],
    [[l('P001', '', '1')], 'Escriba una cantidad mayor que 0 para P001.'],
    [[l('P001', '1', '')], 'Escriba el costo de cada unidad de P001 (0 o más).'],
    [[l('P001', '1', '-5')], 'Escriba el costo de cada unidad de P001 (0 o más).']
  ])('%#: rechaza líneas inválidas', (lineas, mensaje) => {
    expect(revisarLineas(lineas, true)).toBe(mensaje);
  });
  it('el costo puede faltar cuando no es obligatorio, y un costo de 0 es válido', () => {
    expect(revisarLineas([l('P001', '1', '')], false)).toBe('');
    expect(revisarLineas([l('P001', '1', '0')], true)).toBe('');
  });
  it('prepara lo que se envía al servidor (código en mayúsculas, números)', () => {
    expect(aEnviar([l(' p001 ', '2.5', '1500'), l('P002', '1', ''), l('', '', '')])).toEqual([
      { codigo: 'P001', cantidad: 2.5, costo: 1500 }, { codigo: 'P002', cantidad: 1 }
    ]);
    expect(leerNumeroCampo(' ')).toBeNaN();
  });
});

describe('Editor de líneas', () => {
  function Prueba() {
    const [lineas, setLineas] = useState<Linea[]>([lineaCompraNueva()]);
    return <EditorLineas lineas={lineas} alCambiar={setLineas} prefijo="t" textoCantidad="Cantidad pedida" />;
  }
  it('calcula el subtotal de cada línea y el valor total', async () => {
    const u = userEvent.setup();
    conConsultas(<Prueba />);
    await u.type(screen.getByLabelText('Cantidad pedida 1'), '10');
    await u.type(screen.getByLabelText('Costo unitario 1'), '1500');
    expect(screen.getByText(/Subtotal:/).textContent?.replace(/\s/g, ' ')).toBe('Subtotal: $ 15.000');
    await u.click(screen.getByRole('button', { name: '+ Agregar producto' }));
    await u.type(screen.getByLabelText('Cantidad pedida 2'), '5.5');
    await u.type(screen.getByLabelText('Costo unitario 2'), '20000');
    expect(screen.getByText(/Valor total/).textContent?.replace(/\s/g, ' ')).toBe('Valor total: $ 125.000');
    await u.click(screen.getByRole('button', { name: 'Quitar el producto 1' }));
    expect(screen.getByText(/Valor total/).textContent?.replace(/\s/g, ' ')).toBe('Valor total: $ 110.000');
    // Quitar la única línea deja una vacía
    await u.click(screen.getByRole('button', { name: 'Quitar el producto 1' }));
    expect((screen.getByLabelText('Cantidad pedida 1') as HTMLInputElement).value).toBe('');
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
  });

  it('el selector muestra los proveedores activos y conserva uno que quedó inactivo', () => {
    render(<SelectorProveedor id="p" valor="7" alCambiar={() => {}} actual={{ id: 7, nombre: 'Proveedor viejo' }} />);
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Elija el proveedor', 'Proveedor viejo (inactivo)', 'Distribuidora Uno · NIT 900123456-8'
    ]);
  });
});
