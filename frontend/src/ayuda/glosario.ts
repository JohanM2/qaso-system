export type CategoriaGlosario = 'Inventario' | 'Compras' | 'Conteo y etiquetas' | 'Pedido sugerido' | 'Panel' | 'Cuenta y administración';

export interface TerminoGlosario {
  /** Identificador para enlazarlo (/ayuda#stock-minimo) y para marcarlo en los textos ([[stock mínimo|stock-minimo]]). */
  id: string;
  termino: string;
  definicion: string;
  categoria: CategoriaGlosario;
  /** Otras palabras con las que alguien lo puede buscar. */
  sinonimos?: string[];
  /** Pantalla donde se usa, para ir desde la ayuda. */
  pantalla?: { ruta: string; texto: string };
}

export const CATEGORIAS_GLOSARIO: CategoriaGlosario[] = ['Inventario', 'Compras', 'Conteo y etiquetas', 'Pedido sugerido', 'Panel', 'Cuenta y administración'];

export const GLOSARIO: TerminoGlosario[] = [
  // Inventario
  { id: 'producto', termino: 'Producto', categoria: 'Inventario', sinonimos: ['artículo', 'referencia', 'mercancía'],
    definicion: 'Cada cosa que el negocio compra, guarda o vende. Tiene un código, un nombre, una unidad y un grupo.',
    pantalla: { ruta: '/productos/nuevo', texto: 'Nuevo producto' } },
  { id: 'codigo', termino: 'Código del producto', categoria: 'Inventario', sinonimos: ['referencia', 'SKU'],
    definicion: 'Nombre corto y único del producto en su empresa, por ejemplo P001. No se puede cambiar después de crearlo.' },
  { id: 'codigo-barras', termino: 'Código de barras', categoria: 'Inventario', sinonimos: ['EAN', 'lector', 'escáner'],
    definicion: 'Las rayas impresas en el empaque. Se leen con la cámara del celular o con un lector para encontrar el producto sin escribir.' },
  { id: 'unidad', termino: 'Unidad', categoria: 'Inventario', sinonimos: ['medida'],
    definicion: 'Cómo se cuenta el producto: unidad, caja, kilo, litro…' },
  { id: 'grupo', termino: 'Grupo', categoria: 'Inventario', sinonimos: ['categoría', 'familia', 'línea'],
    definicion: 'La familia del producto, por ejemplo Bebidas o Aseo. Sirve para ordenar y filtrar.' },
  { id: 'stock', termino: 'Stock', categoria: 'Inventario', sinonimos: ['existencias', 'saldo', 'cantidad', 'inventario'],
    definicion: 'La cantidad que hay hoy de un producto. La aplicación la calcula sola con las entradas y salidas.',
    pantalla: { ruta: '/inventario', texto: 'Inventario' } },
  { id: 'stock-minimo', termino: 'Stock mínimo', categoria: 'Inventario', sinonimos: ['mínimo', 'punto de pedido', 'alerta'],
    definicion: 'La cantidad desde la cual conviene volver a pedir. Cuando el stock llega ahí, el producto sale en las alertas.' },
  { id: 'stock-bajo', termino: 'Stock bajo', categoria: 'Inventario', sinonimos: ['alerta'],
    definicion: 'Todavía hay, pero igual o menos que el stock mínimo. Es hora de pedir.' },
  { id: 'sin-stock', termino: 'Sin stock', categoria: 'Inventario', sinonimos: ['agotado'],
    definicion: 'No queda nada del producto.' },
  { id: 'inactivo', termino: 'Inactivo', categoria: 'Inventario', sinonimos: ['desactivar', 'reactivar', 'borrar', 'eliminar'],
    definicion: 'Un producto, proveedor o bodega que ya no se usa. No se borra, para no perder su historia, y se puede reactivar.' },
  { id: 'movimiento', termino: 'Movimiento', categoria: 'Inventario', sinonimos: ['registro', 'transacción'],
    definicion: 'Cada registro que cambia el stock: una entrada, una salida, un ajuste o un traslado.',
    pantalla: { ruta: '/movimientos', texto: 'Movimientos' } },
  { id: 'entrada', termino: 'Entrada', categoria: 'Inventario', sinonimos: ['ingreso'],
    definicion: 'Mercancía que llega a una bodega, por ejemplo una compra. Suma al stock.',
    pantalla: { ruta: '/movimientos', texto: 'Movimientos' } },
  { id: 'salida', termino: 'Salida', categoria: 'Inventario', sinonimos: ['venta', 'vender', 'consumo', 'despacho'],
    definicion: 'Mercancía que sale de una bodega, por ejemplo una venta. Resta del stock.',
    pantalla: { ruta: '/movimientos', texto: 'Movimientos' } },
  { id: 'ajuste', termino: 'Ajuste', categoria: 'Inventario', sinonimos: ['corrección', 'merma', 'daño', 'vencimiento'],
    definicion: 'Corrección del stock cuando no coincide con lo que de verdad hay: por daño, vencimiento, pérdida o un conteo. Solo lo hace un administrador y siempre con un motivo.' },
  { id: 'bodega', termino: 'Bodega', categoria: 'Inventario', sinonimos: ['almacén', 'local', 'sede', 'punto de venta'],
    definicion: 'Lugar donde se guarda la mercancía: una bodega, un local o un punto de venta. Cada una tiene su propio stock.' },
  { id: 'bodega-trabajo', termino: 'Bodega de trabajo', categoria: 'Inventario',
    definicion: 'La bodega donde usted está registrando ahora. Se cambia en el menú.' },
  { id: 'traslado', termino: 'Traslado', categoria: 'Inventario', sinonimos: ['transferencia', 'mover'],
    definicion: 'Mover mercancía de una bodega a otra. Primero se envía y queda en camino; después la otra bodega la recibe.',
    pantalla: { ruta: '/traslados', texto: 'Traslados' } },
  { id: 'en-camino', termino: 'En camino', categoria: 'Inventario', sinonimos: ['en tránsito'],
    definicion: 'Mercancía de un traslado que ya salió pero que la otra bodega todavía no ha recibido.' },
  { id: 'kardex', termino: 'Kardex', categoria: 'Inventario', sinonimos: ['tarjeta de inventario', 'historial con valor', 'contador'],
    definicion: 'La historia de un producto con su valor: cada entrada y salida, en cantidad y en pesos, y lo que queda después de cada una. Es el reporte que pide el contador.',
    pantalla: { ruta: '/kardex', texto: 'Kardex' } },
  { id: 'inventario-inicial', termino: 'Cantidad inicial', categoria: 'Inventario', sinonimos: ['inventario inicial', 'importar', 'Excel', 'plantilla'],
    definicion: 'Lo que hay de un producto el día en que empieza a usar QASO SYSTEM. Entra como una entrada con su costo, así el inventario empieza con su valor.',
    pantalla: { ruta: '/productos/importar', texto: 'Importar productos' } },

  // Compras
  { id: 'proveedor', termino: 'Proveedor', categoria: 'Compras',
    definicion: 'Empresa o persona a la que se le compra la mercancía.',
    pantalla: { ruta: '/proveedores', texto: 'Proveedores' } },
  { id: 'nit', termino: 'NIT', categoria: 'Compras', sinonimos: ['dígito de verificación', 'DV', 'RUT'],
    definicion: 'Número de identificación tributaria de una empresa en Colombia. El número después del guion es el dígito de verificación.' },
  { id: 'orden-compra', termino: 'Orden de compra', categoria: 'Compras', sinonimos: ['pedido', 'OC'],
    definicion: 'El pedido que se le hace a un proveedor: qué productos, cuánto y a qué costo.',
    pantalla: { ruta: '/compras', texto: 'Órdenes de compra' } },
  { id: 'borrador', termino: 'Borrador', categoria: 'Compras',
    definicion: 'Una orden de compra que todavía se puede cambiar. Cuando se envía, ya no se edita.' },
  { id: 'recepcion', termino: 'Recepción', categoria: 'Compras', sinonimos: ['recibir', 'llegada', 'factura'],
    definicion: 'El registro de la mercancía que llegó de un proveedor. Es lo que la hace entrar al stock.',
    pantalla: { ruta: '/recepciones', texto: 'Recepciones' } },
  { id: 'recepcion-parcial', termino: 'Recepción parcial', categoria: 'Compras', sinonimos: ['parcial', 'incompleta'],
    definicion: 'Llegó solo una parte de lo pedido. La orden queda «parcial» hasta que llegue el resto o un administrador la cierre.' },
  { id: 'compra-directa', termino: 'Compra directa', categoria: 'Compras',
    definicion: 'Mercancía que se recibe sin una orden de compra.' },
  { id: 'por-recibir', termino: 'Por recibir', categoria: 'Compras', sinonimos: ['ya pedido', 'pendiente'],
    definicion: 'Lo que está pedido en órdenes de compra enviadas y todavía no ha llegado.' },
  { id: 'costo-unitario', termino: 'Costo unitario', categoria: 'Compras', sinonimos: ['precio de compra'],
    definicion: 'Lo que costó cada unidad, sin impuestos.' },
  { id: 'costo-promedio', termino: 'Costo promedio', categoria: 'Compras', sinonimos: ['promedio ponderado', 'valor del inventario', 'kardex'],
    definicion: 'El costo de cada unidad. Cambia con cada compra: mezcla lo que ya había con lo que llegó, según cuánto hay de cada uno. Lo que sale, sale a ese costo.',
    pantalla: { ruta: '/kardex', texto: 'Kardex' } },

  // Conteo y etiquetas
  { id: 'conteo-fisico', termino: 'Conteo físico', categoria: 'Conteo y etiquetas', sinonimos: ['inventario físico', 'contar'],
    definicion: 'Contar a mano la mercancía de una bodega para compararla con lo que dice la aplicación. Las diferencias se corrigen con ajustes.',
    pantalla: { ruta: '/conteos', texto: 'Conteo físico' } },
  { id: 'conteo-ciegas', termino: 'Conteo a ciegas', categoria: 'Conteo y etiquetas',
    definicion: 'Mientras se cuenta, quien cuenta no ve el stock de la aplicación, para no dejarse llevar. Solo el administrador ve las diferencias.' },
  { id: 'diferencia', termino: 'Diferencia', categoria: 'Conteo y etiquetas', sinonimos: ['faltante', 'sobrante'],
    definicion: 'Lo contado menos lo que dice la aplicación. Si es negativa, falta mercancía; si es positiva, sobra.' },
  { id: 'etiqueta', termino: 'Etiqueta', categoria: 'Conteo y etiquetas', sinonimos: ['imprimir', 'rótulo'],
    definicion: 'Papel con el código de barras y el código QR de un producto, para pegar en el estante o en el empaque.',
    pantalla: { ruta: '/etiquetas', texto: 'Etiquetas' } },
  { id: 'codigo-qr', termino: 'Código QR', categoria: 'Conteo y etiquetas', sinonimos: ['QR'],
    definicion: 'Un cuadro de puntos que lee la cámara del celular. El de la etiqueta abre la ficha del producto.' },

  // Pedido sugerido
  { id: 'pedido-sugerido', termino: 'Pedido sugerido', categoria: 'Pedido sugerido', sinonimos: ['qué pedir', 'reposición'],
    definicion: 'Lo que conviene pedir a cada proveedor y cuánto. Se calcula con el pronóstico, el stock y lo que ya viene en camino.',
    pantalla: { ruta: '/pedido-sugerido', texto: 'Pedido sugerido' } },
  { id: 'pronostico', termino: 'Pronóstico', categoria: 'Pedido sugerido', sinonimos: ['predicción', 'demanda'],
    definicion: 'Cálculo de cuánto se va a vender o gastar de un producto en las próximas semanas, según las salidas de antes.' },
  { id: 'historia-corta', termino: 'Historia corta', categoria: 'Pedido sugerido',
    definicion: 'El producto tiene menos de 8 semanas de salidas. El pronóstico usa un promedio simple y es menos seguro.' },
  { id: 'tiempo-entrega', termino: 'Tiempo de entrega', categoria: 'Pedido sugerido', sinonimos: ['días de entrega', 'demora'],
    definicion: 'Los días que tarda el proveedor en entregar desde que se le envía la orden.' },
  { id: 'nivel-servicio', termino: 'Nivel de servicio', categoria: 'Pedido sugerido',
    definicion: 'Qué tan seguido quiere tener mercancía cuando la piden. Con 95 %, de cada 100 veces que se vuelve a pedir, en 95 no se debería haber acabado antes. Más alto = más stock de seguridad.' },
  { id: 'stock-seguridad', termino: 'Stock de seguridad', categoria: 'Pedido sugerido', sinonimos: ['colchón', 'reserva'],
    definicion: 'Una cantidad extra por si se vende más de lo esperado o el proveedor se demora.' },
  { id: 'revisar-cada', termino: 'Revisar cada (días)', categoria: 'Pedido sugerido', sinonimos: ['días de revisión', 'frecuencia'],
    definicion: 'Cada cuántos días se revisa el inventario para hacer un nuevo pedido.' },

  // Panel
  { id: 'abc', termino: 'Clasificación ABC', categoria: 'Panel', sinonimos: ['ABC', 'Pareto'],
    definicion: 'Ordena los productos según el dinero que mueven sus salidas. Los A son pocos y suman el 80 % del valor; los B, el 15 % siguiente; los C, el resto. Ayuda a saber qué cuidar más.' },
  { id: 'otif', termino: 'OTIF (a tiempo y completas)', categoria: 'Panel', sinonimos: ['OTIF', 'cumplimiento'],
    definicion: 'De las órdenes de compra terminadas, cuántas llegaron completas y a tiempo. Mide qué tan cumplido es un proveedor.' },
  { id: 'rotacion', termino: 'Rotación', categoria: 'Panel',
    definicion: 'Cuántas veces se vendió y se repuso el inventario en el período. Más alta = la mercancía se mueve más rápido.' },
  { id: 'dias-inventario', termino: 'Días de inventario', categoria: 'Panel', sinonimos: ['cobertura'],
    definicion: 'Para cuántos días alcanza el inventario al ritmo de salidas del período.' },
  { id: 'por-agotarse', termino: 'Por agotarse', categoria: 'Panel',
    definicion: 'Productos a los que el stock les alcanza para menos de 7 días al ritmo actual.' },
  { id: 'mercancia-quieta', termino: 'Mercancía quieta', categoria: 'Panel', sinonimos: ['sin movimiento', 'inmovilizada'],
    definicion: 'Productos con stock que no han tenido salidas en 90 días.' },
  { id: 'mermas', termino: 'Mermas', categoria: 'Panel', sinonimos: ['pérdidas', 'daños'],
    definicion: 'Mercancía que se perdió por daño, vencimiento, pérdida o robo.' },
  { id: 'exactitud', termino: 'Exactitud del inventario', categoria: 'Panel',
    definicion: 'De los productos contados en los conteos físicos, cuántos coincidieron con lo que decía la aplicación.' },

  // Cuenta y administración
  { id: 'rol', termino: 'Rol', categoria: 'Cuenta y administración', sinonimos: ['permiso', 'administrador', 'consulta'],
    definicion: 'Lo que puede hacer cada usuario. Administrador: todo. Bodega: registra en sus bodegas. Consulta: solo mira.' },
  { id: 'dos-pasos', termino: 'Verificación en dos pasos', categoria: 'Cuenta y administración', sinonimos: ['código', 'Google Authenticator', 'seguridad'],
    definicion: 'Además de la contraseña, la aplicación pide un código de 6 números que cambia cada 30 segundos y que da una aplicación del celular. Protege la cuenta aunque alguien conozca la contraseña.',
    pantalla: { ruta: '/cuenta', texto: 'Mi cuenta' } },
  { id: 'auditoria', termino: 'Auditoría', categoria: 'Cuenta y administración', sinonimos: ['historial', 'registro de cambios'],
    definicion: 'El registro de quién hizo qué y cuándo. Nadie lo puede borrar ni cambiar.' },
  { id: 'respaldo', termino: 'Respaldo', categoria: 'Cuenta y administración', sinonimos: ['copia de seguridad', 'backup'],
    definicion: 'Una copia de los datos para recuperarlos si algo falla.' },
  { id: 'revisar-datos', termino: 'Revisar los datos', categoria: 'Cuenta y administración', sinonimos: ['integridad', 'validar'],
    definicion: 'Una revisión automática que comprueba que el stock y las compras cuadren y que la configuración esté bien.' }
];

const porId = new Map(GLOSARIO.map((t) => [t.id, t]));

export function terminoPorId(id: string): TerminoGlosario | undefined {
  return porId.get(id);
}

const sinTildes = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Busca en el término, sus sinónimos y su definición, sin importar tildes ni mayúsculas. */
export function buscarEnGlosario(texto: string): TerminoGlosario[] {
  const palabras = sinTildes(texto).split(/\s+/).filter(Boolean);
  if (!palabras.length) return GLOSARIO;
  const puntaje = (t: TerminoGlosario) => {
    const nombre = sinTildes(t.termino), otros = sinTildes((t.sinonimos ?? []).join(' ')), def = sinTildes(t.definicion);
    let total = 0;
    for (const p of palabras) {
      if (nombre.includes(p)) total += 3;
      else if (otros.includes(p)) total += 2;
      else if (def.includes(p)) total += 1;
      else return 0; // todas las palabras deben aparecer en algún lado
    }
    return total;
  };
  return GLOSARIO.map((t) => ({ t, p: puntaje(t) })).filter((x) => x.p > 0).sort((a, b) => b.p - a.p).map((x) => x.t);
}

/** Marca de término dentro de un texto: [[texto visible|id]]. */
export const PATRON_TERMINO = /\[\[([^|\]]+)\|([a-z0-9-]+)\]\]/g;

/** Texto sin las marcas de término (para títulos de pestaña, lectores y la medición de legibilidad). */
export function textoPlano(texto: string): string {
  return texto.replace(PATRON_TERMINO, '$1');
}
