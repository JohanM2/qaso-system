// Tipos de las respuestas de la API (ver backend/README.md y /api/docs).

/** Roles de los usuarios de una empresa. */
export type RolEmpresa = 'ADMIN' | 'BODEGA' | 'CONSULTA';
/** PLATAFORMA es el operador del sistema; no pertenece a ninguna empresa. */
export type Rol = RolEmpresa | 'PLATAFORMA';
export type Estado = 'Inactivo' | 'Sin Stock' | 'Stock Bajo' | 'Normal';
export type TipoMovimiento = 'INGRESO' | 'SALIDA' | 'AJUSTE_POSITIVO' | 'AJUSTE_NEGATIVO' | 'TRASLADO_ENTRADA' | 'TRASLADO_SALIDA';

export interface Respuesta { ok: boolean; mensaje?: string }

export interface DatosSesion extends Respuesta {
  usuario: string;
  nombre: string;
  rol: Rol;
  dosPasosActiva: boolean;
  verificacionPendiente: boolean;
  /** Nombre de la empresa del usuario ('' para PLATAFORMA). */
  empresa?: string;
  /** Tiene una contraseña temporal y debe cambiarla antes de seguir. */
  debeCambiarClave?: boolean;
  /** Su rol exige la verificación en dos pasos (PLATAFORMA); sin ella solo puede usar su cuenta. */
  dosPasosObligatoria?: boolean;
  /** Bodegas activas donde puede registrar (vacía para CONSULTA). */
  bodegas?: BodegaCorta[];
  bodegaPredeterminada?: string;
}

export interface BodegaCorta { codigo: string; nombre: string }

export interface ProductoStock {
  codigo: string;
  /** Código de barras ('' si no tiene). */
  codigoBarras?: string;
  nombre: string;
  unidad: string;
  grupo: string;
  stockMin: number;
  cantidad: number;
  activo: boolean;
  estado?: Estado;
  /** Stock de toda la empresa (el estado se calcula con este total). */
  total?: number;
  /** Lo que viene en camino hacia la bodega (o hacia cualquiera, con TODAS). */
  enTransito?: number;
  /** Lo pedido a proveedores que aún no llega (a la bodega, o a cualquiera con TODAS). */
  porRecibir?: number;
}

export interface Resumen extends Respuesta {
  totalProductos: number;
  totalMovimientos: number;
  sinStock: number;
  stockBajo: number;
  inactivos: number;
  unidadesTotales: number;
  movimientosUltimoMes: number;
  trasladosEnTransito?: number;
  /** Órdenes de compra enviadas o parciales. */
  ordenesPorRecibir?: number;
}

export interface Listas extends Respuesta { unidades: string[]; grupos: string[]; motivos: string[] }

export interface MovimientoFicha {
  fecha: string;
  tipo: TipoMovimiento;
  cantidad: number;
  saldo: number;
  usuario: string;
  observaciones: string;
  motivo: string;
  bodega?: string;
  traslado?: string;
  /** Número de la recepción de compra (R-000012). */
  recepcion?: string;
}

export interface Ficha extends Respuesta {
  producto: { codigo: string; codigoBarras?: string; nombre: string; unidad: string; grupo: string; stockMin: number; creado: string; activo: boolean };
  bodega?: string;
  stock: number;
  stockTotal?: number;
  enTransito?: number;
  porBodega?: { codigo: string; nombre: string; activo: boolean; stock: number }[];
  /** Compras pendientes de toda la empresa y el costo de la última recepción. */
  porRecibir?: number;
  ordenesAbiertas?: { numero: string; bodega: string; fechaEsperada: string; pendiente: number }[];
  ultimaCompra?: { costo: number; fecha: string; proveedor: string } | null;
  totales: { ingresos: number; salidas: number; movimientos: number };
  hoy: string;
  serie: { fecha: string; stock: number }[];
  movimientos: MovimientoFicha[];
}

export interface MovimientoHistorial {
  codigo: string;
  producto: string;
  fecha: string;
  tipo: TipoMovimiento;
  cantidad: number;
  observaciones: string;
  motivo: string;
  usuario: string;
  bodega?: string;
  traslado?: string;
  recepcion?: string;
}

export interface Analisis extends Respuesta {
  productosConMovimiento: number;
  top: { codigo: string; nombre: string; unidad: string; activo: boolean; movimientos: number; entradas: number; salidas: number }[];
  grupos: { grupo: string; productos: number; sinStock: number; stockBajo: number; normales: number }[];
}

// ---------- panel con indicadores ----------

/** Un indicador en el período elegido y en el anterior de la misma duración (null: sin base para calcularlo). */
export interface Par<T = number> { actual: T; anterior: T }
export type Agrupacion = 'dia' | 'semana' | 'mes';
export type ClaseAbc = 'A' | 'B' | 'C';

export interface PanelDatos extends Respuesta {
  bodega: string;
  periodo: { desde: string; hasta: string; dias: number; anteriorDesde: string; anteriorHasta: string; agrupacion: Agrupacion };
  /** true solo para ADMIN: entonces la respuesta trae los valores en pesos. */
  verValores: boolean;
  indicadores: {
    entradas: Par; salidas: Par; porAgotarse: Par; sinSalidas: Par; mermas: Par;
    exactitud: Par<number | null>; conteosAplicados: Par; productosContados: Par;
    ordenesTerminadas: Par; otif: Par<number | null>; lineasCompletas: Par<number | null>; diasEntrega: Par<number | null>;
  };
  mermasPorMotivo: { motivo: string; unidades: number; valor?: number }[];
  serie: { inicio: string; entradas: number; salidas: number; valorEntradas?: number; valorSalidas?: number }[];
  topSalidas: { codigo: string; nombre: string; unidad: string; activo: boolean; cantidad: number; stock: number; cobertura: number; valor?: number }[];
  grupos: { grupo: string; normales: number; stockBajo: number; sinStock: number }[];
  valores?: {
    inventario: Par; productosSinCosto: number; entradas: Par; costoSalidas: Par;
    rotacion: Par<number | null>; diasInventario: Par<number | null>; mermas: Par; sinSalidas: Par;
  };
  abc?: {
    productos: { codigo: string; nombre: string; unidad: string; cantidad: number; valor: number; porcentaje: number; acumulado: number; clase: ClaseAbc }[];
    resumen: { clase: ClaseAbc; productos: number; valor: number; porcentaje: number }[];
    sinCosto: number;
  };
  valorPorBodega?: { codigo: string; nombre: string; valor: number }[];
  valorPorGrupo?: { grupo: string; valor: number }[];
}

export interface Usuario {
  usuario: string;
  nombre: string;
  rol: RolEmpresa;
  activo: boolean;
  dosPasosActiva: boolean;
  creado: string;
  ultimoAcceso: string;
  /** Solo para BODEGA: códigos de sus bodegas asignadas. */
  bodegas?: string[];
}

export interface FilaAuditoria { fecha: string; usuario: string; rol: string; accion: string; objeto: string; detalle: string; ip: string; empresa?: string }
export interface Auditoria extends Respuesta { filas: FilaAuditoria[]; hayMas: boolean; acciones: string[] }

export interface Integridad extends Respuesta { errores: string[]; avisos: string[] }
export interface Respaldo { archivo: string; bytes: number; huella: string }

// ---------- bodegas y traslados ----------

export interface Bodega {
  codigo: string;
  nombre: string;
  direccion: string;
  activo: boolean;
  predeterminada: boolean;
  puedeRegistrar: boolean;
  productosConStock: number;
  unidades: number;
  trasladosEnTransito: number;
  /** Solo para ADMIN: usuarios BODEGA asignados. */
  usuarios?: string[];
}

export type EstadoTraslado = 'EN_TRANSITO' | 'RECIBIDO' | 'ANULADO';

export interface Traslado {
  id: number;
  numero: string;
  fecha: string;
  fechaIso: string;
  estado: EstadoTraslado;
  origen: BodegaCorta;
  destino: BodegaCorta;
  productos: number;
  unidades: number;
  observaciones: string;
  enviadoPor: string;
  registrado: string;
  recibidoPor: string;
  recibido: string;
  anuladoPor: string;
  anulado: string;
  motivoAnulacion: string;
  puedeRecibir: boolean;
  puedeAnular: boolean;
  lineas?: { codigo: string; nombre: string; unidad: string; cantidad: number }[];
}

// ---------- proveedores, órdenes de compra y recepciones ----------

export interface Proveedor {
  id: number;
  nit: string;
  nombre: string;
  contacto: string;
  telefono: string;
  correo: string;
  direccion: string;
  /** Días de entrega acordados; null si no se sabe. */
  diasEntrega: number | null;
  activo: boolean;
  creado: string;
  ordenesAbiertas: number;
  /** Fecha de la última recepción (dd/mm/aaaa) o vacío. */
  ultimaCompra: string;
}

export type EstadoOrden = 'BORRADOR' | 'ENVIADA' | 'PARCIAL' | 'RECIBIDA' | 'CERRADA' | 'ANULADA';

export interface LineaOrden {
  codigo: string;
  nombre: string;
  unidad: string;
  activo: boolean;
  cantidad: number;
  costo: number;
  subtotal: number;
  recibida: number;
  pendiente: number;
}

export interface OrdenCompra {
  numero: string;
  fecha: string;
  fechaIso: string;
  fechaEsperada: string;
  fechaEsperadaIso: string;
  estado: EstadoOrden;
  /** Escrita a mano o creada desde el pedido sugerido. */
  origen: 'MANUAL' | 'PEDIDO_SUGERIDO';
  proveedor: { id: number; nombre: string; nit: string; activo: boolean };
  bodega: BodegaCorta;
  productos: number;
  valor: number;
  unidadesPedidas: number;
  unidadesRecibidas: number;
  avance: number;
  recepciones: number;
  observaciones: string;
  creadoPor: string;
  creado: string;
  enviadoPor: string;
  enviado: string;
  cerradoPor: string;
  cerrado: string;
  motivoCierre: string;
  anuladoPor: string;
  anulado: string;
  motivoAnulacion: string;
  puedeEditar: boolean;
  puedeEnviar: boolean;
  puedeAnular: boolean;
  puedeCerrar: boolean;
  puedeRecibir: boolean;
  lineas?: LineaOrden[];
  historialRecepciones?: { numero: string; fecha: string; documento: string; registradoPor: string; unidades: number; valor: number }[];
}

export interface Recepcion {
  id: number;
  numero: string;
  fecha: string;
  fechaIso: string;
  orden: string;
  directa: boolean;
  proveedor: { id: number; nombre: string };
  bodega: BodegaCorta;
  documento: string;
  observaciones: string;
  productos: number;
  unidades: number;
  valor: number;
  registradoPor: string;
  registrado: string;
  lineas?: { codigo: string; nombre: string; unidad: string; cantidad: number; costo: number; subtotal: number }[];
}

// ---------- varias empresas ----------

/** Datos de una empresa (GET /empresa). */
export interface DatosEmpresa {
  nombre: string;
  nit: string;
  direccion: string;
  telefono: string;
  correo: string;
  creada: string;
  actualizada: string;
  /** Parámetros del pedido sugerido; solo en GET /empresa. */
  reposicion?: ParametrosReposicion;
}

/** Una empresa vista por el operador de la plataforma. */
export interface EmpresaPlataforma extends DatosEmpresa {
  id: number;
  activo: boolean;
  inactivada: string;
  motivoInactivacion: string;
  usuariosActivos: number;
  administradores: number;
  ultimoAcceso: string;
}

export interface ResumenPlataforma {
  empresas: number;
  activas: number;
  inactivas: number;
  usuariosActivos: number;
  sesionesAbiertas: number;
  ingresosFallidos24h: number;
}
// ---------- códigos de barras y conteo físico ----------

/** Producto que identificó el escáner (GET /productos/escaneo). */
export interface ProductoEscaneado { codigo: string; codigoBarras: string; nombre: string; unidad: string; grupo: string; activo: boolean }
export interface RespuestaEscaneo extends Respuesta { coincidencia: 'QR' | 'BARRAS' | 'CODIGO'; producto: ProductoEscaneado }

export type EstadoConteo = 'ABIERTO' | 'APLICADO' | 'ANULADO';

export interface Conteo {
  id: number;
  numero: string;
  estado: EstadoConteo;
  bodega: BodegaCorta;
  productos: number;
  lecturas: number;
  observaciones: string;
  abiertoPor: string;
  abierto: string;
  aplicadoPor: string;
  aplicado: string;
  anuladoPor: string;
  anulado: string;
  motivoAnulacion: string;
  puedeContar: boolean;
  puedeAplicar: boolean;
  puedeAnular: boolean;
  /** Conteo a ciegas: mientras está abierto, solo el ADMIN ve el stock del sistema. */
  veStock: boolean;
}

export interface LineaConteo {
  codigo: string;
  codigoBarras: string;
  nombre: string;
  unidad: string;
  activo: boolean;
  cantidad: number;
  lecturas: number;
  enSistema: number | null;
  diferencia: number | null;
  actualizadoPor: string;
  actualizado: string;
}

export interface DetalleConteo extends Conteo {
  lineas: LineaConteo[];
  sinContar: { codigo: string; nombre: string; unidad: string; enSistema: number | null }[];
  resumen: { coinciden: number; sobrantes: number; faltantes: number; unidadesSobrantes: number; unidadesFaltantes: number } | null;
}
// ---------- pronóstico de demanda y pedido sugerido ----------

export type ClaseDemanda = 'SUAVE' | 'ERRATICA' | 'INTERMITENTE' | 'IRREGULAR' | 'SIN_DEMANDA';
export type ModeloPronostico = 'PROMEDIO_MOVIL' | 'SES' | 'HOLT_AMORTIGUADO' | 'SBA' | 'TSB';

export interface ParametrosReposicion {
  /** Porcentaje (95 = 95 %). */
  nivelServicio: number;
  diasRevision: number;
}

/** GET /prediccion/productos/:codigo */
export interface PronosticoProducto {
  producto: { codigo: string; nombre: string; unidad: string; activo: boolean };
  /** Lunes de la semana actual (todavía no cuenta). */
  semanaActual: string;
  historial: { semana: string; cantidad: number }[];
  pronostico: { semana: string; cantidad: number; minimo: number; maximo: number }[];
  clase: ClaseDemanda;
  nombreClase: string;
  adi: number | null;
  cv2: number | null;
  semanasHistoria: number;
  semanasConDemanda: number;
  historiaCorta: boolean;
  modelo: { codigo: ModeloPronostico; nombre: string; parametros: Record<string, number> };
  sigma: number;
  error: { semanasValidacion: number; mae: number; mape: number | null; maePromedioMovil: number; mapePromedioMovil: number | null; ventanaPromedioMovil: number } | null;
  modelos: { modelo: ModeloPronostico; nombre: string; parametros: Record<string, number>; elegido: boolean; mae: number | null; mape: number | null; proximaSemana: number }[];
}

export interface LineaPedido {
  codigo: string;
  nombre: string;
  unidad: string;
  grupo: string;
  clase: ClaseDemanda;
  nombreClase: string;
  modelo: ModeloPronostico;
  nombreModelo: string;
  historiaCorta: boolean;
  semanasHistoria: number;
  pronosticoSemanal: number;
  sigma: number;
  stockMinimo: number;
  stock: number;
  enTransito: number;
  porRecibir: number;
  enBorrador: number;
  diasProteccion: number;
  semanasProteccion: number;
  demandaProteccion: number;
  z: number;
  stockSeguridadCalculado: number;
  stockSeguridad: number;
  usaStockMinimo: boolean;
  objetivo: number;
  posicion: number;
  cantidad: number;
  /** Solo ADMIN. */
  costo?: number;
  valor?: number;
}

export type OrigenDiasEntrega = 'HISTORIA' | 'ACORDADO' | 'PREDETERMINADO';

export interface GrupoPedido {
  proveedor: { id: number; nombre: string; nit: string; activo: boolean } | null;
  diasEntrega: number;
  origenDiasEntrega: OrigenDiasEntrega;
  ordenesMedidas: number;
  fechaEsperada: string;
  productosAPedir: number;
  valor?: number;
  lineas: LineaPedido[];
}

/** GET /pedido-sugerido */
export interface PedidoSugerido {
  generado: string;
  empresa: ParametrosReposicion;
  parametros: ParametrosReposicion & { z: number };
  semanaActual: string;
  resumen: { productosRevisados: number; productosAPedir: number; historiaCorta: number; valorEstimado?: number };
  grupos: GrupoPedido[];
}

// ---------- kardex e importación ----------

/** Saldo del kardex. Los costos y valores solo llegan al ADMIN (null: el producto todavía no tiene costo). */
export interface SaldoKardex { cantidad: number; costoPromedio?: number | null; valor?: number | null }

export interface FilaKardex {
  fecha: string;
  tipo: 'INGRESO' | 'SALIDA' | 'AJUSTE_POSITIVO' | 'AJUSTE_NEGATIVO';
  documento: string;
  detalle: string;
  bodega: string;
  entrada: number | null;
  salida: number | null;
  saldo: number;
  costoUnitario?: number | null;
  valor?: number | null;
  costoPropio?: boolean;
  saldoValorado?: boolean;
  costoPromedio?: number | null;
  valorSaldo?: number | null;
}

/** GET /productos/:codigo/kardex */
export interface Kardex extends Respuesta {
  producto: { codigo: string; nombre: string; unidad: string; grupo: string; activo: boolean };
  periodo: { desde: string; hasta: string };
  verValores: boolean;
  metodo: string;
  /** Lo que va en camino entre bodegas hoy (null si el período no termina hoy). */
  enCamino: number | null;
  inicial: SaldoKardex;
  filas: FilaKardex[];
  totales: { entradas: number; salidas: number; valorEntradas?: number; valorSalidas?: number };
  final: SaldoKardex;
  sinCosto?: boolean;
}

export interface FilaImportacion {
  fila: number;
  codigo: string;
  nombre: string;
  unidad: string;
  grupo: string;
  stockMinimo: number;
  codigoBarras: string;
  cantidad: number;
  costo: number | null;
  bodega: string;
  errores: string[];
  avisos: string[];
}

/** POST /productos/importacion/revision */
export interface RevisionImportacion extends Respuesta {
  archivo: { tipo: 'xlsx' | 'csv'; hoja: string | null };
  columnas: { reconocidas: string[]; ignoradas: string[] };
  filas: FilaImportacion[];
  resumen: {
    productos: number; conErrores: number; conAvisos: number; conCantidad: number; sinCosto: number;
    unidadesIniciales: number; valorInicial: number; unidadesNuevas: string[]; gruposNuevos: string[]; puedeImportar: boolean;
  };
}