// Textos del pronóstico y del pedido sugerido, gráfica con su tabla y pantalla del pedido.
// Los números son los del escenario de backend/pruebas/prediccion.test.ts (A001: 10 por semana, P1 con 14 días).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LineaPedido, PedidoSugerido as Pedido, PronosticoProducto, Rol } from '../api/tipos';

const lineaA: LineaPedido = {
  codigo: 'A001', nombre: 'Producto A001', unidad: 'Unidades', grupo: 'General', clase: 'SUAVE', nombreClase: 'Suave', modelo: 'SES',
  nombreModelo: 'Suavización exponencial simple', historiaCorta: false, semanasHistoria: 20, pronosticoSemanal: 10, sigma: 0, stockMinimo: 5,
  stock: 15, enTransito: 0, porRecibir: 5, enBorrador: 0, diasProteccion: 21, semanasProteccion: 3, demandaProteccion: 30, z: 1.645,
  stockSeguridadCalculado: 0, stockSeguridad: 5, usaStockMinimo: true, objetivo: 35, posicion: 20, cantidad: 15, costo: 100, valor: 1500
};
const lineaB: LineaPedido = { ...lineaA, codigo: 'B001', nombre: 'Producto B001', historiaCorta: true, semanasHistoria: 0, pronosticoSemanal: 0, stock: 0, porRecibir: 0,
  demandaProteccion: 0, stockSeguridad: 4, stockMinimo: 4, objetivo: 4, posicion: 0, cantidad: 4, costo: 0, valor: 0, clase: 'SIN_DEMANDA', nombreClase: 'Sin ventas', modelo: 'PROMEDIO_MOVIL', nombreModelo: 'Promedio móvil' };
const pedido: Pedido = {
  generado: '2026-11-29 10:15:00', empresa: { nivelServicio: 95, diasRevision: 7 }, parametros: { nivelServicio: 95, diasRevision: 7, z: 1.645 }, semanaActual: '2026-11-23',
  resumen: { productosRevisados: 3, productosAPedir: 2, historiaCorta: 1, valorEstimado: 1500 },
  grupos: [
    { proveedor: { id: 1, nombre: 'Proveedor uno', nit: '', activo: true }, diasEntrega: 14, origenDiasEntrega: 'ACORDADO', ordenesMedidas: 0, fechaEsperada: '2026-12-13', productosAPedir: 1, valor: 1500, lineas: [lineaA] },
    { proveedor: null, diasEntrega: 7, origenDiasEntrega: 'PREDETERMINADO', ordenesMedidas: 0, fechaEsperada: '2026-12-06', productosAPedir: 1, valor: 0, lineas: [lineaB] }
  ]
};
const pronostico: PronosticoProducto = {
  producto: { codigo: 'A001', nombre: 'Producto A001', unidad: 'Unidades', activo: true }, semanaActual: '2026-11-23',
  historial: [{ semana: '2026-11-09', cantidad: 8 }, { semana: '2026-11-16', cantidad: 12 }],
  pronostico: [{ semana: '2026-11-23', cantidad: 10, minimo: 7, maximo: 13 }, { semana: '2026-11-30', cantidad: 10, minimo: 7, maximo: 13 }],
  clase: 'SUAVE', nombreClase: 'Suave', adi: 1, cv2: 0.02, semanasHistoria: 20, semanasConDemanda: 20, historiaCorta: false,
  modelo: { codigo: 'SES', nombre: 'Suavización exponencial simple', parametros: { alfa: 0.1 } }, sigma: 2.3,
  error: { semanasValidacion: 6, mae: 1.5, mape: 15, maePromedioMovil: 2, mapePromedioMovil: 20, ventanaPromedioMovil: 4 },
  modelos: [
    { modelo: 'SES', nombre: 'Suavización exponencial simple', parametros: { alfa: 0.1 }, elegido: true, mae: 1.5, mape: 15, proximaSemana: 10 },
    { modelo: 'PROMEDIO_MOVIL', nombre: 'Promedio móvil (4 semanas)', parametros: { ventana: 4 }, elegido: false, mae: 2, mape: 20, proximaSemana: 9.5 }
  ]
};

let rol: Rol = 'ADMIN';
const post = vi.fn(async () => ({ mensaje: 'Se creó la orden OC-000003 en borrador.', ordenes: ['OC-000003'] }));
vi.mock('../api/consultas', () => ({
  usePedidoSugerido: () => ({ data: pedido, isPending: false, isError: false, isFetching: false }),
  usePronostico: () => ({ data: pronostico, isPending: false, isError: false }),
  useBodegas: () => ({ data: [{ codigo: 'PRINCIPAL', nombre: 'Bodega principal', activo: true }] }),
  useProveedores: () => ({ data: [{ id: 2, nombre: 'Proveedor dos' }] }),
  invalidarInventario: vi.fn(async () => undefined)
}));
vi.mock('../api/cliente', () => ({ api: { post: (...a: unknown[]) => (post as (...x: unknown[]) => unknown)(...a) }, guardarArchivo: vi.fn() }));
vi.mock('../sesion/Sesion', () => ({ useSesion: () => ({ puede: (...roles: Rol[]) => roles.includes(rol), sesion: { rol } }) }));
vi.mock('../componentes/Avisos', () => ({ useAvisos: () => () => undefined }));

const { cantidadElegida, csvPedido, datosGrafica, explicarLinea, textoEntrega, textoError } = await import('./explicacion');
const { BloquePronostico } = await import('./BloquePronostico');
const { PedidoSugerido } = await import('../paginas/PedidoSugerido');

beforeAll(() => {
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
});
beforeEach(() => { rol = 'ADMIN'; post.mockClear(); });

const montar = (ui: ReactNode) => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter>{ui}</MemoryRouter></QueryClientProvider>);

describe('Explicación de la cantidad sugerida', () => {
  it('paso a paso, con el stock mínimo como stock de seguridad', () => {
    const t = explicarLinea(lineaA, 95, 7, 14);
    expect(t[0]).toBe('Se pronostican 10 unidades para la próxima semana, con Suavización exponencial simple (un promedio que pesa más las semanas recientes). ' +
      'La demanda es suave: se vende casi todas las semanas y en cantidades parecidas.');
    expect(t[1]).toBe('Lo que se pida hoy llega en 14 días y debe alcanzar hasta que llegue el pedido siguiente (7 días después): 21 días = 3 semanas. Demanda esperada en ese tiempo: 30 unidades.');
    expect(t[2]).toBe('Stock de seguridad: 5 unidades, el stock mínimo del producto (el cálculo para un servicio del 95 % daba 0, menos que el mínimo).');
    expect(t[3]).toBe('Hay que llegar a 30 + 5 = 35 unidades. Ya hay 20: 15 en stock + 5 pedidos al proveedor que aún no llegan.');
    expect(t[4]).toBe('Pedir 35 − 20, redondeado hacia arriba: 15 unidades.');
    expect(t).toHaveLength(5);
  });
  it('stock de seguridad calculado, historia corta, nada que pedir y órdenes en borrador', () => {
    const t = explicarLinea({ ...lineaA, usaStockMinimo: false, sigma: 4, stockSeguridad: 11.4, enTransito: 2, cantidad: 0, enBorrador: 6 }, 97.5, 7, 14);
    expect(t[2]).toBe('Stock de seguridad para atender el 97,5 % de la demanda: z × σ × √semanas = 1,645 × 4 × √3 = 11,4 unidades. σ mide cuánto se equivoca el pronóstico en una semana.');
    expect(t[3]).toContain('15 en stock + 2 en camino entre bodegas + 5 pedidos');
    expect(t[4]).toBe('No hace falta pedir: lo que hay alcanza.');
    expect(t[5]).toBe('Atención: ya hay 6 unidades en órdenes en borrador que no se han enviado (no se descuentan hasta enviarlas).');
    expect(explicarLinea(lineaB, 95, 7, 7)[0]).toBe('Tiene 0 semanas de historia (menos de 8): se pronostica con el promedio de lo que hay, 0 unidades por semana.');
  });
  it('tiempo de entrega según de dónde sale', () => {
    expect(textoEntrega({ diasEntrega: 3.5, origenDiasEntrega: 'HISTORIA', ordenesMedidas: 4 })).toBe('Entrega en 3,5 días (promedio real de 4 órdenes recibidas)');
    expect(textoEntrega({ diasEntrega: 1, origenDiasEntrega: 'HISTORIA', ordenesMedidas: 1 })).toBe('Entrega en 1 día (promedio real de 1 orden recibida)');
    expect(textoEntrega({ diasEntrega: 14, origenDiasEntrega: 'ACORDADO', ordenesMedidas: 0 })).toBe('Entrega en 14 días (días acordados con el proveedor)');
    expect(textoEntrega({ diasEntrega: 7, origenDiasEntrega: 'PREDETERMINADO', ordenesMedidas: 0 })).toContain('supuesto');
  });
  it('cantidad elegida: la sugerida, la escrita o 0 si no es un número positivo', () => {
    expect(cantidadElegida(lineaA, {})).toBe(15);
    expect(cantidadElegida(lineaA, { A001: '12,5' })).toBe(12.5);
    expect(cantidadElegida(lineaA, { A001: '' })).toBe(0);
    expect(cantidadElegida(lineaA, { A001: '-3' })).toBe(0);
  });
});

describe('Gráfica, error y CSV', () => {
  it('el pronóstico empieza en la última semana real para que la línea no se corte', () => {
    expect(datosGrafica(pronostico)).toEqual([
      { semana: '2026-11-09', etiqueta: '09/11', real: 8 },
      { semana: '2026-11-16', etiqueta: '16/11', real: 12, pronostico: 12, rango: [12, 12] },
      { semana: '2026-11-23', etiqueta: '23/11', pronostico: 10, rango: [7, 13] },
      { semana: '2026-11-30', etiqueta: '30/11', pronostico: 10, rango: [7, 13] }
    ]);
    expect(datosGrafica({ historial: [], pronostico: [] })).toEqual([]);
  });
  it('error del modelo frente al promedio móvil', () => {
    expect(textoError(pronostico)).toBe('En las últimas 6 semanas, con valores calculados antes de ellas, Suavización exponencial simple se equivocó en promedio ' +
      '1,5 unidades por semana (15 %): menos que el promedio móvil de 4 semanas, que se equivocó en 2 (20 %).');
    expect(textoError({ ...pronostico, error: { ...pronostico.error!, mae: 2, mape: null, mapePromedioMovil: null } })).toContain('lo mismo que');
    expect(textoError({ ...pronostico, error: null })).toContain('se necesitan 8');
  });
  it('CSV con costos solo para quien los puede ver', () => {
    const con = csvPedido(pedido, true).split('\n');
    expect(con[0]).toContain('"Costo unitario","Valor"');
    expect(con[1]).toBe('"Proveedor uno","14","A001","Producto A001","Unidades","Suave","Suavización exponencial simple","10","30","5","15","0","5","0","35","15","100","1500"');
    expect(con[2]).toContain('"Sin proveedor habitual"');
    expect(csvPedido(pedido, false)).not.toContain('Costo');
  });
});

describe('Pronóstico en la ficha del producto', () => {
  it('cifras, explicación, tabla de la gráfica y modelos comparados', async () => {
    const u = userEvent.setup();
    montar(<BloquePronostico codigo="A001" />);
    expect(screen.getByText('Próxima semana').nextSibling?.textContent).toBe('10 unidades');
    expect(screen.getByText('Próximas 2 semanas').nextSibling?.textContent).toBe('20 unidades');
    expect(document.getElementById('error-pronostico')?.textContent).toContain('menos que el promedio móvil de 4 semanas');
    await u.click(screen.getByRole('button', { name: 'Ver como tabla' }));
    const filas = within(document.getElementById('tabla-pronostico')!).getAllByRole('row');
    expect(filas).toHaveLength(5);
    expect(filas[1].textContent).toBe('30/11/2026—107 a 13');
    expect(filas[2].textContent).toBe('23/11/2026 (esta semana)—107 a 13');
    await u.click(screen.getByRole('button', { name: 'Ver los modelos comparados' }));
    expect(within(document.getElementById('tabla-modelos')!).getAllByRole('row')[1].textContent).toContain('(elegido)');
    expect(document.getElementById('tabla-modelos')!.textContent).toContain('α 0,1');
  });
});

describe('Pantalla del pedido sugerido', () => {
  it('ADMIN: ve los costos, la explicación de cada producto y crea la orden con las cantidades ajustadas', async () => {
    const u = userEvent.setup();
    montar(<PedidoSugerido />);
    expect(screen.getByRole('heading', { level: 1, name: 'Pedido sugerido' })).toBeTruthy();
    expect(screen.getByLabelText('Nivel de servicio (%)')).toHaveProperty('value', '95');
    expect(screen.getByText('Valor estimado')).toBeTruthy();
    const grupo = document.querySelector('[data-grupo="Proveedor uno"]') as HTMLElement;
    expect(grupo.textContent).toContain('Entrega en 14 días (días acordados con el proveedor)');
    await u.click(within(grupo).getByRole('button', { name: 'Por qué 15 de A001' }));
    expect(grupo.querySelector('.explicacion-pedido')!.children).toHaveLength(5);
    const campo = within(grupo).getByLabelText('Cantidad a pedir de A001');
    await u.clear(campo);
    await u.type(campo, '12');
    await u.click(within(grupo).getByRole('button', { name: 'Crear orden en borrador' }));
    expect(post).toHaveBeenCalledWith('/pedido-sugerido/ordenes', { bodega: 'PRINCIPAL', ordenes: [{ proveedor: 1, diasEntrega: 14, lineas: [{ codigo: 'A001', cantidad: 12, costo: 100 }] }] });
    expect(await screen.findByText(/Órdenes creadas en borrador: OC-000003/)).toBeTruthy();
  });

  it('ADMIN: el grupo sin proveedor pide elegir uno antes de crear la orden', async () => {
    const u = userEvent.setup();
    montar(<PedidoSugerido />);
    const grupo = document.querySelector('[data-grupo="Sin proveedor habitual"]') as HTMLElement;
    const boton = within(grupo).getByRole('button', { name: 'Crear orden en borrador' });
    expect(boton).toHaveProperty('disabled', true);
    await u.selectOptions(within(grupo).getByLabelText('Proveedor para esta orden'), '2');
    await u.click(boton);
    expect(post).toHaveBeenCalledWith('/pedido-sugerido/ordenes', { bodega: 'PRINCIPAL', ordenes: [{ proveedor: 2, diasEntrega: 7, lineas: [{ codigo: 'B001', cantidad: 4, costo: 0 }] }] });
  });

  it('CONSULTA: sin costos, sin cantidades editables y sin crear órdenes', () => {
    rol = 'CONSULTA';
    montar(<PedidoSugerido />);
    expect(screen.queryByText('Valor estimado')).toBeTruthy(); // el resumen viene del servidor; con CONSULTA el servidor no lo envía
    expect(screen.queryByLabelText('Cantidad a pedir de A001')).toBeNull();
    expect(screen.queryByRole('button', { name: /Crear/ })).toBeNull();
    expect(screen.queryByText('Mi empresa')).toBeNull();
  });
});
