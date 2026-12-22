// Consultas compartidas (con caché de React Query) y su invalidación tras un cambio.
// Las consultas de stock reciben la bodega (un código o TODAS) y la incluyen en su clave.
import { keepPreviousData, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api } from './cliente';
import type { Bodega, DatosEmpresa, Listas, PanelDatos, PedidoSugerido, ProductoStock, PronosticoProducto, Proveedor, Resumen } from './tipos';

export const claves = {
  resumen: (bodega: string) => ['resumen', bodega] as const,
  stock: (bodega: string) => ['stock', bodega] as const,
  listas: ['listas'] as const,
  ficha: (codigo: string, bodega: string) => ['ficha', codigo, bodega] as const,
  busqueda: (texto: string, bodega: string) => ['busqueda', texto, bodega] as const,
  usuarios: ['usuarios'] as const,
  respaldos: ['respaldos'] as const,
  bodegas: ['bodegas'] as const,
  traslados: (filtros: Record<string, string>) => ['traslados', filtros] as const,
  traslado: (id: number) => ['traslado', id] as const,
  proveedores: (filtros: Record<string, string>) => ['proveedores', filtros] as const,
  ordenes: (filtros: Record<string, string>) => ['ordenes', filtros] as const,
  orden: (numero: string) => ['orden', numero] as const,
  recepciones: (filtros: Record<string, string>) => ['recepciones', filtros] as const,
  recepcion: (numero: string) => ['recepcion', numero] as const,
  empresa: ['empresa'] as const,
  empresas: ['empresas'] as const,
  panel: (consulta: Record<string, string>) => ['panel', consulta] as const,
  pronostico: (codigo: string) => ['pronostico', codigo] as const,
  pedido: (consulta: Record<string, string>) => ['pedido', consulta] as const,
  kardex: (codigo: string, desde: string, hasta: string) => ['kardex', codigo, desde, hasta] as const
};

/** Pronóstico de la demanda semanal de un producto. */
export const usePronostico = (codigo: string) =>
  useQuery({ queryKey: claves.pronostico(codigo), queryFn: () => api.get<PronosticoProducto>('/prediccion/productos/' + encodeURIComponent(codigo)), staleTime: 60_000 });

/** Pedido sugerido. Mientras se recalcula con otros parámetros se sigue mostrando el anterior. */
export const usePedidoSugerido = (consulta: Record<string, string>) =>
  useQuery({
    queryKey: claves.pedido(consulta),
    queryFn: () => api.get<PedidoSugerido>('/pedido-sugerido', consulta),
    placeholderData: keepPreviousData,
    staleTime: 30_000
  });

/**
 * Indicadores y gráficas del panel. Mientras llega un período nuevo se sigue mostrando el anterior
 * (placeholderData), así la pantalla no salta ni parpadea.
 */
export const usePanel = (consulta: Record<string, string>, activo = true) =>
  useQuery({
    queryKey: claves.panel(consulta),
    queryFn: () => api.get<PanelDatos>('/panel', consulta),
    enabled: activo,
    placeholderData: keepPreviousData,
    staleTime: 30_000
  });

/** Datos de la empresa del usuario (encabezado del menú y documentos impresos). No aplica al rol PLATAFORMA. */
export const useEmpresa = (activo = true) =>
  useQuery({ queryKey: claves.empresa, queryFn: async () => (await api.get<{ empresa: DatosEmpresa }>('/empresa')).empresa, enabled: activo, staleTime: 60_000 });

/** Proveedores (con «activos», solo los que pueden recibir órdenes: para los formularios). */
export const useProveedores = (filtros: { texto?: string; activos?: 'true' } = {}) =>
  useQuery({
    queryKey: claves.proveedores(filtros as Record<string, string>),
    queryFn: async () => (await api.get<{ proveedores: Proveedor[] }>('/proveedores', filtros)).proveedores,
    staleTime: 15_000
  });

export const useResumen = (bodega: string, activo = true) =>
  useQuery({ queryKey: claves.resumen(bodega), queryFn: () => api.get<Resumen>('/resumen', { bodega }), enabled: activo });

export const useStock = (bodega: string) =>
  useQuery({ queryKey: claves.stock(bodega), queryFn: async () => (await api.get<{ productos: ProductoStock[] }>('/stock', { bodega })).productos });

export const useListas = () =>
  useQuery({ queryKey: claves.listas, queryFn: () => api.get<Listas>('/listas'), staleTime: 60_000 });

export const useBodegas = (activo = true) =>
  useQuery({ queryKey: claves.bodegas, queryFn: async () => (await api.get<{ bodegas: Bodega[]; predeterminada: string }>('/bodegas')).bodegas, enabled: activo, staleTime: 30_000 });

/** Después de registrar o cambiar productos, movimientos, traslados o compras, todo lo que muestra stock se recarga. */
export function invalidarInventario(cliente: QueryClient): Promise<void> {
  return Promise.all(['stock', 'resumen', 'ficha', 'busqueda', 'listas', 'bodegas', 'traslados', 'traslado',
    'proveedores', 'ordenes', 'orden', 'recepciones', 'recepcion', 'conteos', 'conteo', 'panel', 'pronostico', 'pedido', 'kardex']
    .map((k) => cliente.invalidateQueries({ queryKey: [k] }))).then(() => undefined);
}

export const useInvalidarInventario = () => {
  const cliente = useQueryClient();
  return () => invalidarInventario(cliente);
};
