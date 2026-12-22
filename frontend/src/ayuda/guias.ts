// «¿Cómo funciona esta pantalla?» de cada pantalla. Se muestra plegado bajo el título de la pantalla
// (componente ComoFunciona) y todas juntas en la pantalla Ayuda.
//
// Los términos del glosario se marcan así: [[texto visible|id-del-termino]]. Un paso con «roles» solo lo ven
// esos roles (por ejemplo, los ajustes, que hace solo un administrador).
import type { RolEmpresa } from '../api/tipos';

export type PasoGuia = string | { texto: string; roles: RolEmpresa[] };

export interface Guia {
  /** Nombre de la pantalla, como en el menú. */
  titulo: string;
  ruta: string;
  /** Roles que pueden abrir la pantalla (si falta, todos). */
  roles?: RolEmpresa[];
  pasos: PasoGuia[];
  consejo?: string;
}

const EDITAN: RolEmpresa[] = ['ADMIN', 'BODEGA'];
const ADMIN: RolEmpresa[] = ['ADMIN'];

export const GUIAS = {
  panel: {
    titulo: 'Panel', ruta: '/',
    pasos: [
      'Arriba están las cifras de hoy: cuántos productos hay, cuántos están [[sin stock|sin-stock]] y cuántos con [[stock bajo|stock-bajo]].',
      'En «Indicadores del período» elija cuántos días quiere ver. Cada cifra se compara con los días anteriores.',
      'Toque el botón «?» de una cifra para ver cómo se calcula.',
      'Al final, «Alertas de stock» muestra lo que hay que pedir pronto.'
    ],
    consejo: 'Las alertas suman el stock de todas las bodegas de la empresa.'
  },
  'nuevo-producto': {
    titulo: 'Nuevo producto', ruta: '/productos/nuevo', roles: EDITAN,
    pasos: [
      'Escriba un [[código|codigo]] corto y único, por ejemplo P001. Después no se puede cambiar.',
      'Escriba el nombre y elija la [[unidad|unidad]] y el [[grupo|grupo]].',
      'Ponga un [[stock mínimo|stock-minimo]] si quiere que la aplicación le avise cuando se esté acabando.',
      'Toque «Registrar producto». Empieza sin stock: registre su primera [[entrada|entrada]] en Movimientos.'
    ],
    consejo: 'Si el empaque tiene [[código de barras|codigo-barras]], escanéelo: así lo encontrará con la cámara.'
  },
  'importar-productos': {
    titulo: 'Importar productos', ruta: '/productos/importar', roles: ADMIN,
    pasos: [
      'Descargue la plantilla de Excel y escriba un producto por fila. Solo el código y el nombre son obligatorios.',
      'Si ya tiene mercancía, escriba su [[cantidad inicial|inventario-inicial]] y su [[costo unitario|costo-unitario]].',
      'Elija el archivo y toque «Revisar». Cada fila con un problema dice qué corregir.',
      'Cuando ninguna fila tenga errores, toque «Importar». Se crean todos los productos o ninguno.'
    ],
    consejo: 'También sirve el archivo «delimitado por comas» que guarda Excel. Máximo 2.000 productos por archivo.'
  },
  movimientos: {
    titulo: 'Movimientos', ruta: '/movimientos', roles: EDITAN,
    pasos: [
      'Elija la [[bodega|bodega]] y el producto: escriba parte de su nombre y tóquelo en la lista, o escanéelo.',
      'Elija el tipo: [[entrada|entrada]] si llegó mercancía o [[salida|salida]] si salió.',
      'Escriba la cantidad y la fecha, y toque «Guardar movimiento».',
      { texto: 'Si el stock no coincide con lo que de verdad hay, haga un [[ajuste|ajuste]] y elija el motivo.', roles: ADMIN }
    ],
    consejo: 'Para pasar mercancía de una bodega a otra no use entradas y salidas: use Traslados.'
  },
  inventario: {
    titulo: 'Inventario', ruta: '/inventario',
    pasos: [
      'Aquí está el [[stock|stock]] de cada producto en la bodega de trabajo. La franja de color dice su estado.',
      'Escriba en «Buscar» parte del nombre o del código para encontrar un producto, o toque «Solo alertas».',
      { texto: 'Con los botones de cada fila puede registrar una entrada o una salida sin salir de aquí.', roles: EDITAN },
      'Toque «Ver» para abrir la ficha del producto, con su historia y su gráfica.'
    ],
    consejo: 'Cambie la [[bodega de trabajo|bodega-trabajo]] en el menú para ver otra bodega, o elija «Todas las bodegas».'
  },
  reportes: {
    titulo: 'Reportes', ruta: '/reportes',
    pasos: [
      'Toque las fechas que quiere ver, por ejemplo «Mes pasado», o «Otras fechas». Si quiere, elija una bodega, un tipo o un producto.',
      'Toque «Generar reporte» para ver los movimientos de esas fechas.',
      'También lo puede descargar para Excel o imprimir.',
      '«Análisis del período» muestra los productos que más se movieron.'
    ]
  },
  kardex: {
    titulo: 'Kardex', ruta: '/kardex',
    pasos: [
      'Escriba parte del nombre del producto y tóquelo en la lista. Toque las fechas, por ejemplo «Este mes», y luego «Ver kardex».',
      'Cada fila es una entrada o una salida, con lo que quedó después. Suma todas las bodegas.',
      { texto: 'Los pesos usan el [[costo promedio|costo-promedio]]: cambia con cada compra y lo que sale, sale a ese costo.', roles: ADMIN },
      { texto: 'Descárguelo para Excel o imprímalo para su contador.', roles: EDITAN },
      { texto: 'Imprímalo o guárdelo como PDF para su contador.', roles: ['CONSULTA'] }
    ],
    consejo: 'También lo abre desde la ficha de cada producto, con el botón «Kardex».'
  },
  buscar: {
    titulo: 'Buscar', ruta: '/buscar',
    pasos: [
      'Escriba parte del código, del nombre o del grupo, o escanee el código de barras.',
      'Toque un resultado para ver su ficha.'
    ]
  },
  traslados: {
    titulo: 'Traslados', ruta: '/traslados',
    pasos: [
      'En «Nuevo traslado» elija de qué bodega sale la mercancía y a cuál llega.',
      'Agregue los productos (también con la cámara) y toque «Enviar traslado»: la mercancía sale y queda [[en camino|en-camino]].',
      'Cuando llegue, alguien de la bodega de destino toca «Recibir» y la mercancía entra a su stock.',
      'Para encontrar un traslado, escriba en «Buscar» su número, una bodega o un producto.'
    ],
    consejo: 'Si llegó menos de lo enviado, recíbalo y después haga un ajuste en la bodega de destino.'
  },
  'pedido-sugerido': {
    titulo: 'Pedido sugerido', ruta: '/pedido-sugerido',
    pasos: [
      'La aplicación calcula qué pedir con el [[pronóstico|pronostico]] de cada producto, su stock y lo que ya viene en camino.',
      'Revise las cantidades. Toque «¿Por qué?» para ver el cálculo de un producto.',
      { texto: 'Cambie lo que quiera y toque «Crear orden en borrador». Después envíela en Órdenes de compra.', roles: ADMIN }
    ],
    consejo: 'Con un [[nivel de servicio|nivel-servicio]] más alto se pide más, para que no se acabe.'
  },
  compras: {
    titulo: 'Órdenes de compra', ruta: '/compras',
    pasos: [
      { texto: 'En «Nueva orden de compra» elija el [[proveedor|proveedor]], la bodega que recibe y los productos.', roles: ADMIN },
      { texto: '«Guardar borrador» la deja lista para revisar. «Guardar y enviar» la envía de una vez.', roles: ADMIN },
      'Para encontrar una orden, escriba en «Buscar» su número, el proveedor o un producto. Ábrala para imprimirla o guardarla como PDF.',
      'Cuando llegue la mercancía, toque «Recibir». Si llega solo una parte, la orden queda [[parcial|recepcion-parcial]].'
    ],
    consejo: 'Una orden enviada ya no se puede cambiar. Si se equivocó, anúlela y haga otra.'
  },
  recepciones: {
    titulo: 'Recepciones', ruta: '/recepciones',
    pasos: [
      'Aquí está toda la mercancía que llegó de los proveedores. Para encontrar una, escriba en «Buscar» su número, la factura o un producto.',
      'Para recibir lo de una orden, vaya a Órdenes de compra y toque «Recibir».',
      'Si compró sin orden, use «Registrar compra directa».',
      'Cada [[recepción|recepcion]] suma al stock con su [[costo unitario|costo-unitario]].'
    ],
    consejo: 'Una recepción no se puede borrar. Si hubo un error, corríjalo con un ajuste.'
  },
  proveedores: {
    titulo: 'Proveedores', ruta: '/proveedores',
    pasos: [
      'Registre a quién le compra: el nombre, el [[NIT|nit]] y cómo contactarlo.',
      'Los días de entrega acordados le sirven al pedido sugerido para saber cuándo llega lo pedido.',
      'Un proveedor que ya no usa se desactiva. No se borra, para no perder sus compras.',
      'Para encontrar uno, escriba en «Buscar» su nombre, su NIT o el nombre del contacto.'
    ]
  },
  conteos: {
    titulo: 'Conteo físico', ruta: '/conteos',
    pasos: [
      'Toque «Nuevo conteo», elija la bodega y toque «Abrir conteo».',
      'Cuente cada producto: escanéelo, o escriba su nombre y tóquelo en la lista. Escriba la cantidad que ve.',
      'Es un [[conteo a ciegas|conteo-ciegas]]: mientras cuenta, no ve lo que dice la aplicación.',
      { texto: 'Al terminar, revise las [[diferencias|diferencia]] y toque «Aplicar conteo». Así se crean los ajustes.', roles: ADMIN }
    ],
    consejo: 'Varias personas pueden contar al mismo tiempo en el mismo conteo.'
  },
  etiquetas: {
    titulo: 'Etiquetas', ruta: '/etiquetas', roles: EDITAN,
    pasos: [
      'Agregue los productos: escriba su nombre y tóquelo en la lista, o use la cámara.',
      'Elija cuántas copias quiere de cada uno y el tamaño: hoja A4 o impresora térmica.',
      'Toque «Imprimir». También puede guardarlas como PDF.'
    ],
    consejo: 'El [[código QR|codigo-qr]] de la etiqueta abre la ficha del producto en el celular.'
  },
  bodegas: {
    titulo: 'Bodegas', ruta: '/bodegas', roles: ADMIN,
    pasos: [
      'Cree una bodega por cada lugar donde guarda mercancía: una bodega, un local o un punto de venta.',
      'Cada [[bodega|bodega]] tiene su propio stock. La mercancía pasa de una a otra con traslados.',
      'Para que alguien registre en una bodega, asígnesela en Usuarios.'
    ]
  },
  usuarios: {
    titulo: 'Usuarios', ruta: '/usuarios', roles: ADMIN,
    pasos: [
      'Cree una cuenta para cada persona. Nadie debe usar la cuenta de otro.',
      'Elija el [[rol|rol]]: Administrador hace todo, Bodega registra en sus bodegas y Consulta solo mira.',
      'Si alguien olvidó su contraseña, póngale una nueva aquí.',
      'Para encontrar a alguien, escriba en «Buscar» su usuario o su nombre.'
    ],
    consejo: 'Siempre debe haber por lo menos 2 administradores activos, por si uno falta.'
  },
  empresa: {
    titulo: 'Mi empresa', ruta: '/empresa', roles: ADMIN,
    pasos: [
      'Complete el nombre, el [[NIT|nit]], la dirección y el teléfono. Salen en el menú y en las órdenes de compra.',
      'Abajo están los datos del pedido sugerido: el [[nivel de servicio|nivel-servicio]] y cada cuántos días se pide.'
    ]
  },
  auditoria: {
    titulo: 'Auditoría', ruta: '/auditoria', roles: ADMIN,
    pasos: [
      'Aquí queda quién hizo qué y cuándo: ingresos, cambios, ajustes y más.',
      'Toque las fechas y escriba en «Buscar» lo que quiere ver: un usuario, una acción o un documento.',
      'En «Más filtros» puede elegir una sola acción o un solo usuario.',
      'Nadie puede borrar ni cambiar la [[auditoría|auditoria]].'
    ]
  },
  configuracion: {
    titulo: 'Configuración', ruta: '/configuracion', roles: ADMIN,
    pasos: [
      '«Revisar los datos» comprueba que el stock y las compras cuadren.',
      '«Descargar los datos» le da una copia de todo lo de su empresa, sin contraseñas.'
    ]
  },
  cuenta: {
    titulo: 'Mi cuenta', ruta: '/cuenta',
    pasos: [
      'Cambie su contraseña cuando quiera. No use la misma de otras páginas.',
      'Active la [[verificación en dos pasos|dos-pasos]] para proteger su cuenta.'
    ]
  }
} satisfies Record<string, Guia>;

export type PantallaGuia = keyof typeof GUIAS;

/** Pasos de una guía que ve un rol. */
export function pasosDe(guia: Guia, rol: string): string[] {
  return guia.pasos.flatMap((p) => typeof p === 'string' ? [p] : (p.roles as string[]).includes(rol) ? [p.texto] : []);
}

/** Guías de las pantallas que puede abrir un rol, en el orden del menú. */
export function guiasPara(rol: string): [PantallaGuia, Guia][] {
  return (Object.entries(GUIAS) as [PantallaGuia, Guia][]).filter(([, g]) => !g.roles || (g.roles as string[]).includes(rol));
}
