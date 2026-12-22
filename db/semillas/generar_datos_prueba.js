// QASO SYSTEM · Generador de datos de prueba (todos ficticios).
//
// Simula unos 7 meses de operación de la "Empresa principal" y escribe semillas/datos_prueba.sql:
//   - 30 productos con unidades y grupos del catálogo inicial;
//   - una segunda bodega (NORTE) que recibe traslados desde la PRINCIPAL;
//   - salidas diarias con demanda variable (algunos productos con tendencia creciente);
//   - compras automáticas: cuando el stock llega al mínimo se crea una orden de compra y,
//     unos días después, su recepción con el ingreso correspondiente;
//   - algunos ajustes con los motivos permitidos.
// Agrega una segunda empresa ("Papelería La Demostración"), con sus productos y movimientos.
// La simulación usa una semilla fija: siempre produce el mismo archivo.
// El stock nunca queda negativo y stock_resultante coincide con la suma de movimientos.
//
// Uso (carpeta db/): npm run semillas:generar
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const SALIDA = path.join(__dirname, 'datos_prueba.sql');
const INICIO = '2026-05-04';
const FIN = '2026-11-27';

// Generador pseudoaleatorio con semilla (mulberry32)
function crearAzar(semilla) {
  let a = semilla >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const azar = crearAzar(20261128);
const entre = (min, max) => min + azar() * (max - min);
const entero = (min, max) => Math.floor(entre(min, max + 1));
const elegir = (lista) => lista[Math.floor(azar() * lista.length)];

// Código de barras EAN-13 de uso interno (prefijo 200-299: reservado para uso en tienda, no es de ningún fabricante)
function ean13(base12) {
  const d = base12.split('').map(Number);
  const suma = d.reduce((s, x, i) => s + x * (i % 2 === 0 ? 1 : 3), 0);
  return base12 + ((10 - (suma % 10)) % 10);
}

// [código, nombre, unidad, grupo, stock mínimo, demanda diaria media, costo unitario, tendencia]
const CATALOGO = [
  ['P001', 'Tornillo hexagonal 1/4" x 2"', 'Unidades', 'Repuestos', 300, 45, 180, 0],
  ['P002', 'Tuerca hexagonal 1/4"', 'Unidades', 'Repuestos', 300, 40, 90, 0],
  ['P003', 'Arandela plana 1/4"', 'Unidades', 'Repuestos', 400, 50, 40, 0],
  ['P004', 'Cinta aislante negra 18 mm', 'Unidades', 'Consumibles', 40, 6, 2500, 0.3],
  ['P005', 'Guantes de nitrilo talla M', 'Cajas', 'Suministros', 15, 2, 28000, 0],
  ['P006', 'Tapabocas desechable', 'Cajas', 'Suministros', 20, 3, 12000, -0.2],
  ['P007', 'Alcohol isopropílico', 'Litros', 'Químicos', 25, 3.5, 14000, 0],
  ['P008', 'Desengrasante industrial', 'Litros', 'Químicos', 30, 4, 9500, 0.2],
  ['P009', 'Lija de agua grano 220', 'Unidades', 'Consumibles', 80, 12, 1200, 0],
  ['P010', 'Disco de corte 4 1/2"', 'Unidades', 'Consumibles', 50, 7, 4800, 0.4],
  ['P011', 'Broca para metal 3/8"', 'Unidades', 'Herramientas', 20, 2, 11000, 0],
  ['P012', 'Martillo de uña 16 oz', 'Unidades', 'Herramientas', 8, 0.6, 32000, 0],
  ['P013', 'Destornillador de pala 1/4"', 'Unidades', 'Herramientas', 10, 0.8, 9000, 0],
  ['P014', 'Flexómetro 5 m', 'Unidades', 'Herramientas', 10, 0.9, 15000, 0],
  ['P015', 'Cable eléctrico calibre 12', 'Metros', 'Materia Prima', 200, 30, 2900, 0.25],
  ['P016', 'Tubo PVC 1/2"', 'Metros', 'Materia Prima', 120, 15, 3400, 0],
  ['P017', 'Lámina de acero 1 mm', 'Kilogramos', 'Materia Prima', 150, 20, 6200, 0],
  ['P018', 'Pintura esmalte blanca', 'Litros', 'Producto Terminado', 40, 5, 21000, 0.5],
  ['P019', 'Thinner', 'Litros', 'Químicos', 40, 6, 7800, 0],
  ['P020', 'Silicona transparente', 'Unidades', 'Consumibles', 30, 4, 8500, 0],
  ['P021', 'Caja de cartón 40x30x30', 'Unidades', 'Empaques', 100, 18, 1900, 0.3],
  ['P022', 'Cinta de embalaje transparente', 'Unidades', 'Empaques', 60, 9, 3600, 0.3],
  ['P023', 'Plástico de burbujas', 'Metros', 'Empaques', 80, 10, 1500, 0],
  ['P024', 'Rodamiento 6203', 'Piezas', 'Repuestos', 25, 2.5, 9800, 0],
  ['P025', 'Correa en V A-42', 'Piezas', 'Repuestos', 12, 1, 18500, 0],
  ['P026', 'Taladro percutor 1/2"', 'Unidades', 'Equipos', 3, 0.15, 285000, 0],
  ['P027', 'Pulidora angular 4 1/2"', 'Unidades', 'Equipos', 3, 0.12, 240000, 0],
  ['P028', 'Grasa multipropósito', 'Kilogramos', 'Consumibles', 20, 2, 16000, 0],
  ['P029', 'Bolsa plástica industrial', 'Paquetes', 'Empaques', 25, 3, 11500, 0],
  ['P030', 'Kit de primeros auxilios', 'Unidades', 'General', 4, 0.2, 65000, 0]
];
const DISCRETAS = new Set(['Unidades', 'Cajas', 'Piezas', 'Paquetes', 'Docenas']);
const PROVEEDORES = [
  ['900000001', 'Distribuidora Ficticia del Centro (prueba)', 'Laura Gómez', '3000000001'],
  ['900000002', 'Suministros Imaginarios S.A.S. (prueba)', 'Carlos Ruiz', '3000000002'],
  ['900000003', 'Químicos de Ejemplo Ltda. (prueba)', 'Ana Torres', '3000000003']
];
const proveedorDe = (grupo) => (grupo === 'Químicos' ? 2 : ['Empaques', 'Suministros', 'Consumibles'].includes(grupo) ? 1 : 0);
// Productos que también se venden desde la bodega NORTE
const EN_NORTE = ['P001', 'P002', 'P004', 'P009', 'P018', 'P019', 'P021', 'P022'];

// ---------- utilidades de fechas y texto ----------
const aFecha = (iso) => new Date(iso + 'T12:00:00Z');
const aIso = (d) => d.toISOString().slice(0, 10);
const sumarDias = (iso, n) => { const d = aFecha(iso); d.setUTCDate(d.getUTCDate() + n); return aIso(d); };
const esDomingo = (iso) => aFecha(iso).getUTCDay() === 0;
const habilDesde = (iso, n) => { let f = sumarDias(iso, n); while (esDomingo(f)) f = sumarDias(f, 1); return f; };
const q = (t) => (t === null || t === undefined ? 'NULL' : "'" + String(t).replace(/\\/g, '\\\\').replace(/'/g, "''") + "'");
const num = (n) => (Math.round(n * 100) / 100).toFixed(2);
const redondear = (n, discreta) => (discreta ? Math.round(n) : Math.round(n * 10) / 10);
const variable = (prefijo, texto) => '@' + prefijo + '_' + String(texto).replace(/[^A-Za-z0-9]/g, '_');

// ---------- simulación ----------
const productos = CATALOGO.map(([codigo, nombre, unidad, grupo, minimo, demanda, costo, tendencia], i) => ({
  codigo, nombre, unidad, grupo, minimo, demanda, costo, tendencia,
  discreta: DISCRETAS.has(unidad),
  barras: i % 3 === 2 ? null : ean13('2009' + String(i + 1).padStart(8, '0')),
  proveedor: proveedorDe(grupo)
}));

const stock = {};                 // stock[codigo][bodega]
const ordenes = [];               // órdenes de compra (con su estado final)
const traslados = [];
const eventos = [];               // eventos en orden cronológico
const pendiente = {};             // orden abierta por producto
let minuto = 0;
const hora = () => { minuto = (minuto + entero(3, 25)) % 600; return String(8 + Math.floor(minuto / 60)).padStart(2, '0') + ':' + String(minuto % 60).padStart(2, '0') + ':00'; };

function mover(fecha, codigo, bodega, tipo, cantidad, extra = {}) {
  const suma = ['INGRESO', 'AJUSTE_POSITIVO', 'TRASLADO_ENTRADA'].includes(tipo);
  const s = stock[codigo][bodega] || 0;
  const nuevo = Math.round((s + (suma ? cantidad : -cantidad)) * 100) / 100;
  if (nuevo < 0) throw new Error('La simulación dejó stock negativo en ' + codigo);
  stock[codigo][bodega] = nuevo;
  eventos.push({ clase: 'movimiento', fecha, hora: hora(), codigo, bodega, tipo, cantidad, resultante: nuevo, ...extra });
}

// Inventario inicial
productos.forEach((p) => {
  stock[p.codigo] = { PRINCIPAL: 0, NORTE: 0 };
  mover(INICIO, p.codigo, 'PRINCIPAL', 'INGRESO', redondear(p.minimo * entre(2, 3), p.discreta),
    { observaciones: 'Inventario inicial', costo: p.costo });
});

const diasTraslado = ['2026-05-18', '2026-07-06', '2026-08-24', '2026-10-13', '2026-11-26'];
const diasAjuste = new Set();
while (diasAjuste.size < 12) { const f = sumarDias(INICIO, entero(10, 200)); if (!esDomingo(f) && f < FIN) diasAjuste.add(f); }

let indiceDia = 0;
for (let fecha = sumarDias(INICIO, 1); fecha <= FIN; fecha = sumarDias(fecha, 1)) {
  if (esDomingo(fecha)) continue;
  indiceDia++;

  // 1. Llegan las compras programadas para hoy
  for (const p of productos) {
    const o = pendiente[p.codigo];
    if (o && o.fechaRecepcion === fecha) {
      o.estado = 'RECIBIDA';
      eventos.push({ clase: 'recepcion', fecha, orden: o });
      mover(fecha, p.codigo, 'PRINCIPAL', 'INGRESO', o.cantidad, { recepcion: o.numero, costo: o.costo });
      delete pendiente[p.codigo];
    }
  }

  // 2. Traslados de PRINCIPAL a NORTE (el último queda en tránsito)
  if (diasTraslado.includes(fecha)) {
    const t = { numero: traslados.length + 1, fecha, lineas: [], recibido: null };
    for (const codigo of EN_NORTE) {
      const p = productos.find((x) => x.codigo === codigo);
      const cant = redondear(stock[codigo].PRINCIPAL * 0.25, p.discreta);
      if (cant > 0 && stock[codigo].PRINCIPAL - cant >= p.minimo) t.lineas.push({ codigo, cantidad: cant });
    }
    if (t.lineas.length) {
      const ultimo = fecha === diasTraslado[diasTraslado.length - 1];
      t.recibido = ultimo ? null : habilDesde(fecha, entero(1, 2));
      traslados.push(t);
      eventos.push({ clase: 'traslado', fecha, traslado: t });
      t.lineas.forEach((l) => mover(fecha, l.codigo, 'PRINCIPAL', 'TRASLADO_SALIDA', l.cantidad, { traslado: t.numero }));
    }
  }
  for (const t of traslados) {
    if (t.recibido === fecha) {
      t.lineas.forEach((l) => mover(fecha, l.codigo, 'NORTE', 'TRASLADO_ENTRADA', l.cantidad, { traslado: t.numero }));
    }
  }

  // 3. Salidas del día (demanda variable con tendencia)
  for (const p of productos) {
    const factor = 1 + p.tendencia * (indiceDia / 180);
    const media = p.demanda * factor;
    for (const bodega of ['PRINCIPAL', 'NORTE']) {
      if (bodega === 'NORTE' && !EN_NORTE.includes(p.codigo)) continue;
      const mediaBodega = bodega === 'NORTE' ? media * 0.3 : media;
      // Productos de poca rotación: salen algunos días, en cantidades pequeñas
      const prob = mediaBodega >= 1 ? 0.85 : mediaBodega;
      if (azar() > prob) continue;
      let cant = redondear(Math.max(mediaBodega, 1) * entre(0.5, 1.5), p.discreta);
      cant = Math.min(cant, stock[p.codigo][bodega]);
      if (cant > 0) mover(fecha, p.codigo, bodega, 'SALIDA', cant, { observaciones: azar() < 0.15 ? 'Despacho a cliente' : null });
    }
  }

  // 4. Ajustes ocasionales con los motivos permitidos
  if (diasAjuste.has(fecha)) {
    const p = elegir(productos);
    if (azar() < 0.65 && stock[p.codigo].PRINCIPAL > 0) {
      const motivo = elegir(['Daño', 'Vencimiento', 'Pérdida o robo', 'Conteo físico']);
      const cant = Math.min(stock[p.codigo].PRINCIPAL, redondear(Math.max(p.demanda, 1) * entre(0.3, 1.2), p.discreta) || 1);
      mover(fecha, p.codigo, 'PRINCIPAL', 'AJUSTE_NEGATIVO', cant, { motivo, observaciones: motivo === 'Daño' ? 'Unidades golpeadas en el almacenamiento' : null });
    } else {
      mover(fecha, p.codigo, 'PRINCIPAL', 'AJUSTE_POSITIVO', redondear(Math.max(p.demanda, 1) * entre(0.2, 0.8), p.discreta) || 1,
        { motivo: 'Conteo físico', observaciones: 'Diferencia encontrada en el conteo mensual' });
    }
  }

  // 5. Compras: si el stock llegó al mínimo y no hay orden abierta, se pide
  for (const p of productos) {
    if (pendiente[p.codigo] || stock[p.codigo].PRINCIPAL > p.minimo) continue;
    const o = {
      numero: ordenes.length + 1, fecha, fechaEsperada: sumarDias(fecha, 7),
      fechaRecepcion: habilDesde(fecha, entero(3, 8)), estado: 'ENVIADA',
      codigo: p.codigo, proveedor: p.proveedor, costo: Math.round(p.costo * entre(0.95, 1.08)),
      cantidad: redondear(p.minimo * entre(1.8, 2.6) + p.demanda * 10, p.discreta)
    };
    ordenes.push(o);
    pendiente[p.codigo] = o;
  }
}

// Una orden en borrador para completar los estados
const borrador = { numero: ordenes.length + 1, fecha: FIN, fechaEsperada: sumarDias(FIN, 10), estado: 'BORRADOR', proveedor: 1,
  lineas: [{ codigo: 'P021', cantidad: 300, costo: 1950 }, { codigo: 'P022', cantidad: 120, costo: 3700 }] };

// ---------- escritura del SQL ----------
const L = [];
L.push('-- =====================================================================');
L.push('-- QASO SYSTEM · Datos de prueba (TODOS FICTICIOS)');
L.push('-- Generado por semillas/generar_datos_prueba.js — no editar a mano.');
L.push('-- Se carga sobre una base recién migrada: npm run semillas:cargar');
L.push('-- (o en Workbench: USE qaso_dev; y ejecutar el archivo completo).');
L.push('-- Periodo simulado: ' + INICIO + ' a ' + FIN + '.');
L.push('-- =====================================================================');
L.push('');
L.push("SET @e = 1;");
L.push("INSERT INTO usuarios (id_empresa, usuario, nombre, id_rol, activo) VALUES (@e, 'datos.prueba', 'Usuario de datos de prueba (sin acceso)', 3, FALSE);");
L.push('SET @u = LAST_INSERT_ID();');
L.push("SET @b_PRINCIPAL = (SELECT id_bodega FROM bodegas WHERE id_empresa = @e AND codigo = 'PRINCIPAL');");
L.push("INSERT INTO bodegas (id_empresa, codigo, nombre, direccion) VALUES (@e, 'NORTE', 'Bodega norte', 'Dirección ficticia de prueba');");
L.push('SET @b_NORTE = LAST_INSERT_ID();');
L.push('');
L.push('-- Proveedores');
PROVEEDORES.forEach(([nit, nombre, contacto, tel], i) => {
  L.push(`INSERT INTO proveedores (id_empresa, nit, nombre, contacto, telefono, correo) VALUES (@e, ${q(nit)}, ${q(nombre)}, ${q(contacto)}, ${q(tel)}, ${q('proveedor' + (i + 1) + '@ejemplo.test')});`);
  L.push(`SET @prv_${i} = LAST_INSERT_ID();`);
});
L.push('');
L.push('-- Productos');
productos.forEach((p) => {
  L.push(`INSERT INTO productos (id_empresa, codigo, codigo_barras, nombre, id_unidad, id_grupo, stock_minimo, creado_por, creado_en) VALUES (@e, ${q(p.codigo)}, ${q(p.barras)}, ${q(p.nombre)}, ` +
    `(SELECT id_unidad FROM unidades WHERE id_empresa = @e AND nombre = ${q(p.unidad)}), (SELECT id_grupo FROM grupos WHERE id_empresa = @e AND nombre = ${q(p.grupo)}), ${num(p.minimo)}, @u, ${q(INICIO + ' 07:30:00')});`);
  L.push(`SET ${variable('p', p.codigo)} = LAST_INSERT_ID();`);
});
L.push('');
L.push('-- Órdenes de compra (con su estado final) y su detalle');
[...ordenes, borrador].forEach((o) => {
  // Desde la migración 007, una orden fuera de BORRADOR registra quién la envió y cuándo
  const enviada = o.estado !== 'BORRADOR';
  L.push(`INSERT INTO ordenes_compra (id_empresa, numero, id_proveedor, id_bodega, fecha, fecha_esperada, estado, id_usuario, creado_en, id_usuario_envia, enviado_en) VALUES (@e, ${o.numero}, @prv_${o.proveedor}, @b_PRINCIPAL, ${q(o.fecha)}, ${q(o.fechaEsperada)}, ${q(o.estado)}, @u, ${q(o.fecha + ' 16:00:00')}, ${enviada ? '@u' : 'NULL'}, ${enviada ? q(o.fecha + ' 16:05:00') : 'NULL'});`);
  L.push(`SET @oc_${o.numero} = LAST_INSERT_ID();`);
  const lineas = o.lineas || [{ codigo: o.codigo, cantidad: o.cantidad, costo: o.costo }];
  lineas.forEach((l, k) => {
    L.push(`INSERT INTO ordenes_compra_detalle (id_empresa, id_orden, id_producto, cantidad, costo_unitario) VALUES (@e, @oc_${o.numero}, ${variable('p', l.codigo)}, ${num(l.cantidad)}, ${num(l.costo)});`);
    L.push(`SET @ocd_${o.numero}_${k} = LAST_INSERT_ID();`);
  });
});
L.push('');
L.push('-- Movimientos en orden cronológico, con traslados y recepciones');
let nMov = 0;
for (const ev of eventos) {
  if (ev.clase === 'traslado') {
    const t = ev.traslado;
    const estado = t.recibido ? 'RECIBIDO' : 'EN_TRANSITO';
    L.push(`INSERT INTO traslados (id_empresa, id_bodega_origen, id_bodega_destino, fecha, estado, observaciones, id_usuario, registrado_en, id_usuario_recibe, recibido_en) VALUES (@e, @b_PRINCIPAL, @b_NORTE, ${q(t.fecha)}, '${estado}', 'Reposición de la bodega norte', @u, ${q(t.fecha + ' 07:45:00')}, ${t.recibido ? '@u' : 'NULL'}, ${t.recibido ? q(t.recibido + ' 09:00:00') : 'NULL'});`);
    L.push(`SET @tr_${t.numero} = LAST_INSERT_ID();`);
  } else if (ev.clase === 'recepcion') {
    const o = ev.orden;
    L.push(`INSERT INTO recepciones (id_empresa, id_orden, id_proveedor, id_bodega, fecha, documento_proveedor, id_usuario, registrado_en) VALUES (@e, @oc_${o.numero}, @prv_${o.proveedor}, @b_PRINCIPAL, ${q(ev.fecha)}, ${q('FAC-' + String(1000 + o.numero))}, @u, ${q(ev.fecha + ' 07:40:00')});`);
    L.push(`SET @rec_${o.numero} = LAST_INSERT_ID();`);
    L.push(`INSERT INTO recepciones_detalle (id_empresa, id_recepcion, id_producto, id_detalle_orden, cantidad, costo_unitario) VALUES (@e, @rec_${o.numero}, ${variable('p', o.codigo)}, @ocd_${o.numero}_0, ${num(o.cantidad)}, ${num(o.costo)});`);
  } else {
    nMov++;
    L.push(`INSERT INTO movimientos (id_empresa, id_bodega, id_producto, fecha, tipo, cantidad, costo_unitario, motivo, observaciones, stock_resultante, id_traslado, id_recepcion, id_usuario, registrado_en) VALUES (` +
      `@e, @b_${ev.bodega}, ${variable('p', ev.codigo)}, ${q(ev.fecha)}, '${ev.tipo}', ${num(ev.cantidad)}, ${ev.costo !== undefined ? num(ev.costo) : 'NULL'}, ${q(ev.motivo)}, ${q(ev.observaciones)}, ` +
      `${num(ev.resultante)}, ${ev.traslado ? '@tr_' + ev.traslado : 'NULL'}, ${ev.recepcion ? '@rec_' + ev.recepcion : 'NULL'}, @u, ${q(ev.fecha + ' ' + ev.hora)});`);
  }
}
L.push('');

// ---------- Segunda empresa de demostración ----------
// Un negocio pequeño con sus propios productos, proveedor y movimientos del último mes. Usa su propio
// generador pseudoaleatorio, así los datos de la empresa principal no cambian.
const azar2 = crearAzar(20261206);
const PESOS_DIAN = [3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71];
const dv = (base) => { const r = base.split('').reverse().reduce((s, x, i) => s + Number(x) * PESOS_DIAN[i], 0) % 11; return r > 1 ? 11 - r : r; };
const NIT2 = '901000002';
// [código, nombre, unidad, grupo, stock mínimo, inicial, demanda diaria, costo]
const CATALOGO2 = [
  ['A001', 'Resma de papel carta', 'Paquetes', 'Suministros', 20, 80, 3, 18500],
  ['A002', 'Bolígrafo negro', 'Cajas', 'Suministros', 10, 40, 1.2, 9800],
  ['A003', 'Cuaderno argollado 100 hojas', 'Unidades', 'Producto Terminado', 30, 120, 4, 6500],
  ['A004', 'Carpeta plástica oficio', 'Unidades', 'Suministros', 40, 150, 5, 1200],
  ['A005', 'Tóner de impresora (genérico)', 'Unidades', 'Consumibles', 4, 12, 0.3, 95000],
  ['A006', 'Grapadora mediana', 'Unidades', 'Herramientas', 5, 15, 0.2, 21000],
  ['A007', 'Caja de archivo', 'Unidades', 'Empaques', 25, 60, 2, 3900],
  ['A008', 'Marcador borrable', 'Cajas', 'Consumibles', 8, 25, 0.6, 14500]
];
const productos2 = CATALOGO2.map(([codigo, nombre, unidad, grupo, minimo, inicial, demanda, costo]) =>
  ({ codigo, nombre, unidad, grupo, minimo, inicial, demanda, costo, stock: 0 }));
const INICIO2 = sumarDias(FIN, -30);
const movs2 = [];
productos2.forEach((p) => { p.stock = p.inicial; movs2.push({ fecha: INICIO2, p, tipo: 'INGRESO', cantidad: p.inicial, resultante: p.stock, obs: 'Inventario inicial', costo: p.costo }); });
for (let fecha = sumarDias(INICIO2, 1); fecha <= FIN; fecha = sumarDias(fecha, 1)) {
  if (esDomingo(fecha)) continue;
  for (const p of productos2) {
    if (azar2() > Math.min(0.9, p.demanda)) continue;
    const cant = Math.min(p.stock, Math.max(1, Math.round(p.demanda * (0.5 + azar2()))));
    if (cant <= 0) continue;
    p.stock -= cant;
    movs2.push({ fecha, p, tipo: 'SALIDA', cantidad: cant, resultante: p.stock, obs: null });
  }
}

L.push('-- =====================================================================');
L.push('-- Segunda empresa de demostración (también ficticia)');
L.push('-- =====================================================================');
L.push(`INSERT INTO empresas (nombre, nit, direccion, telefono, correo, creado_en) VALUES ('Papelería La Demostración (prueba)', '${NIT2}-${dv(NIT2)}', 'Dirección ficticia de prueba', '6010000002', 'contacto@papeleria.test', ${q(INICIO2 + ' 07:00:00')});`);
L.push('SET @e2 = LAST_INSERT_ID();');
L.push("INSERT INTO bodegas (id_empresa, codigo, nombre) VALUES (@e2, 'PRINCIPAL', 'Bodega principal');");
L.push('SET @b2 = LAST_INSERT_ID();');
L.push('-- Los catálogos predeterminados (los mismos de la empresa principal recién migrada)');
L.push('INSERT INTO unidades (id_empresa, nombre) SELECT @e2, nombre FROM unidades WHERE id_empresa = @e;');
L.push('INSERT INTO grupos (id_empresa, nombre) SELECT @e2, nombre FROM grupos WHERE id_empresa = @e;');
L.push("INSERT INTO usuarios (id_empresa, usuario, nombre, id_rol, activo) VALUES (@e2, 'datos.prueba2', 'Usuario de datos de prueba de la papelería (sin acceso)', 3, FALSE);");
L.push('SET @u2 = LAST_INSERT_ID();');
L.push("INSERT INTO proveedores (id_empresa, nit, nombre, contacto, telefono, correo) VALUES (@e2, NULL, 'Mayorista de Papel Ficticio (prueba)', 'Marta Díaz', '3000000004', 'ventas@mayorista.test');");
L.push('SET @prv2 = LAST_INSERT_ID();');
productos2.forEach((p) => {
  L.push(`INSERT INTO productos (id_empresa, codigo, nombre, id_unidad, id_grupo, stock_minimo, creado_por, creado_en) VALUES (@e2, ${q(p.codigo)}, ${q(p.nombre)}, ` +
    `(SELECT id_unidad FROM unidades WHERE id_empresa = @e2 AND nombre = ${q(p.unidad)}), (SELECT id_grupo FROM grupos WHERE id_empresa = @e2 AND nombre = ${q(p.grupo)}), ${num(p.minimo)}, @u2, ${q(INICIO2 + ' 07:30:00')});`);
  L.push(`SET ${variable('p2', p.codigo)} = LAST_INSERT_ID();`);
});
for (const m of movs2) {
  L.push(`INSERT INTO movimientos (id_empresa, id_bodega, id_producto, fecha, tipo, cantidad, costo_unitario, observaciones, stock_resultante, id_usuario, registrado_en) VALUES (` +
    `@e2, @b2, ${variable('p2', m.p.codigo)}, ${q(m.fecha)}, '${m.tipo}', ${num(m.cantidad)}, ${m.costo !== undefined ? num(m.costo) : 'NULL'}, ${q(m.obs)}, ${num(m.resultante)}, @u2, ${q(m.fecha + ' 10:00:00')});`);
}
// Una orden enviada (número 1 de la papelería: cada empresa numera desde 1)
const enAlerta2 = productos2.filter((p) => p.stock <= p.minimo).slice(0, 3);
const lineasOc2 = (enAlerta2.length ? enAlerta2 : productos2.slice(0, 2)).map((p) => ({ p, cantidad: p.minimo * 3, costo: p.costo }));
L.push(`INSERT INTO ordenes_compra (id_empresa, numero, id_proveedor, id_bodega, fecha, fecha_esperada, estado, id_usuario, creado_en, id_usuario_envia, enviado_en) VALUES (@e2, 1, @prv2, @b2, ${q(FIN)}, ${q(sumarDias(FIN, 5))}, 'ENVIADA', @u2, ${q(FIN + ' 15:00:00')}, @u2, ${q(FIN + ' 15:05:00')});`);
L.push('SET @oc2 = LAST_INSERT_ID();');
lineasOc2.forEach((l) => {
  L.push(`INSERT INTO ordenes_compra_detalle (id_empresa, id_orden, id_producto, cantidad, costo_unitario) VALUES (@e2, @oc2, ${variable('p2', l.p.codigo)}, ${num(l.cantidad)}, ${num(l.costo)});`);
});
L.push('');

fs.writeFileSync(SALIDA, L.join('\n'), 'utf8');
const porTipo = {};
eventos.filter((e) => e.clase === 'movimiento').forEach((e) => { porTipo[e.tipo] = (porTipo[e.tipo] || 0) + 1; });
console.log('Archivo generado: ' + path.relative(process.cwd(), SALIDA));
console.log('Productos: ' + productos.length + ' · Movimientos: ' + nMov + ' · Órdenes: ' + (ordenes.length + 1) +
  ' (abiertas: ' + ordenes.filter((o) => o.estado === 'ENVIADA').length + ') · Traslados: ' + traslados.length);
console.log('Por tipo: ' + Object.entries(porTipo).map(([k, v]) => k + ' ' + v).join(', '));
console.log('Segunda empresa: ' + productos2.length + ' productos · ' + movs2.length + ' movimientos · 1 orden enviada con ' + lineasOc2.length + ' producto(s)');
