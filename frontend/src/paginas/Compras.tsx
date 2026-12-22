// Órdenes de compra. Flujo:
//   BORRADOR (se edita) → ENVIADA → PARCIAL → RECIBIDA
//   Se anula en BORRADOR o ENVIADA (sin mercancía recibida); una PARCIAL se cierra si el proveedor no entregará el resto.
// Solo ADMIN crea, edita, envía, anula y cierra. La mercancía la recibe ADMIN o un usuario BODEGA de esa bodega.
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api/cliente';
import { claves, invalidarInventario, useEmpresa, useProveedores } from '../api/consultas';
import type { OrdenCompra } from '../api/tipos';
import { TODAS, useBodega } from '../bodega/BodegaActual';
import { useAbrirDesdeDireccion } from '../busqueda/direccion';
import { leerPeriodo, rangoDe } from '../busqueda/fechas';
import { BarraLista, CajaBuscar, FechasRapidas, ResultadoLista, useFiltrosDireccion } from '../busqueda/Filtros';
import { SelectorBusqueda } from '../componentes/SelectorBusqueda';
import {
  EditorLineas, EtiquetaOrden, SelectorProveedor, aEnviar, leerNumeroCampo, lineaCompraNueva, revisarLineas, type LineaCompra
} from '../compras/comun';
import { useAvisos } from '../componentes/Avisos';
import { Cargando, Mensaje, textoError } from '../componentes/Mensaje';
import { Bloque, Campo, Pagina } from '../componentes/Pagina';
import { SelectorProducto } from '../componentes/SelectorProducto';
import { Ventana } from '../componentes/Ventana';
import { useSesion } from '../sesion/Sesion';
import { ESTADOS_ORDEN, fechaIso, fechaLegible, fmtNum, fmtPesos } from '../util/formato';

const obtenerOrden = async (numero: string) => (await api.get<{ orden: OrdenCompra }>('/ordenes-compra/' + encodeURIComponent(numero))).orden;

// ---------- Crear o editar una orden (BORRADOR) ----------

function FormularioOrden({ orden, alTerminar }: { orden?: OrdenCompra; alTerminar(numero?: string): void }) {
  const cliente = useQueryClient();
  const avisar = useAvisos();
  const { bodega: bodegaTrabajo, bodegas } = useBodega();
  const activas = bodegas.filter((b) => b.activo);
  const [proveedor, setProveedor] = useState(orden ? String(orden.proveedor.id) : '');
  const [bodega, setBodega] = useState(orden?.bodega.codigo ?? (activas.some((b) => b.codigo === bodegaTrabajo) ? bodegaTrabajo : activas[0]?.codigo ?? ''));
  const [fecha, setFecha] = useState(orden?.fechaIso ?? fechaIso());
  const [esperada, setEsperada] = useState(orden?.fechaEsperadaIso ?? '');
  const [obs, setObs] = useState(orden?.observaciones ?? '');
  const [lineas, setLineas] = useState<LineaCompra[]>(() => orden?.lineas?.length
    ? orden.lineas.map((l) => lineaCompraNueva({ codigo: l.codigo, cantidad: String(l.cantidad), costo: String(l.costo) }))
    : [lineaCompraNueva()]);
  const [error, setError] = useState('');
  const [enviando, setEnviando] = useState(false);

  useEffect(() => { if (!bodega && activas[0]) setBodega(activas[0].codigo); }, [activas, bodega]);

  async function guardar(e: FormEvent, enviarTambien: boolean) {
    e.preventDefault();
    if (!proveedor) { setError('Elija el proveedor.'); return; }
    const problema = revisarLineas(lineas, true);
    if (problema) { setError(problema); return; }
    setError('');
    setEnviando(true);
    const datos = { proveedor: Number(proveedor), bodega, fecha, fechaEsperada: esperada, observaciones: obs.trim(), lineas: aEnviar(lineas) };
    let r: { mensaje: string; numero: string };
    try {
      r = orden
        ? await api.put<{ mensaje: string; numero: string }>('/ordenes-compra/' + orden.numero, datos)
        : await api.post<{ mensaje: string; numero: string }>('/ordenes-compra', datos);
    } catch (err) {
      setError(textoError(err));
      setEnviando(false);
      return;
    }
    let mensaje = r.mensaje;
    let tipo: 'exito' | 'error' = 'exito';
    if (enviarTambien) {
      // La orden ya quedó guardada: si el envío falla se abre el borrador (así no se crea dos veces)
      try { mensaje = (await api.post<{ mensaje: string }>(`/ordenes-compra/${r.numero}/envio`)).mensaje; }
      catch (err) { mensaje = `La orden ${r.numero} quedó en borrador, pero no se pudo enviar: ${textoError(err)}`; tipo = 'error'; }
    }
    await invalidarInventario(cliente);
    avisar(mensaje, tipo);
    alTerminar(r.numero);
  }

  return (
    <Bloque titulo={orden ? `Editar orden ${orden.numero} (borrador)` : 'Nueva orden de compra'} id="bloque-orden">
      {/* noValidate: la revisión propia (y la del servidor) da mensajes claros en lugar de los del navegador */}
      <form onSubmit={(e) => void guardar(e, false)} className="formulario" id="form-orden" noValidate>
        <div className="rejilla">
          <Campo etiqueta="Proveedor" id="oc-proveedor">
            <SelectorProveedor id="oc-proveedor" valor={proveedor} alCambiar={setProveedor} actual={orden?.proveedor} />
          </Campo>
          <Campo etiqueta="Bodega donde se recibe" id="oc-bodega">
            <select id="oc-bodega" value={bodega} onChange={(e) => setBodega(e.target.value)} required>
              {activas.map((b) => <option key={b.codigo} value={b.codigo}>{b.nombre}</option>)}
            </select>
          </Campo>
          <Campo etiqueta="Fecha de la orden" id="oc-fecha">
            <input id="oc-fecha" type="date" value={fecha} max={fechaIso()} onChange={(e) => setFecha(e.target.value)} required />
          </Campo>
          <Campo etiqueta="Fecha esperada de entrega" id="oc-esperada">
            <input id="oc-esperada" type="date" value={esperada} min={fecha} onChange={(e) => setEsperada(e.target.value)} />
          </Campo>
          <Campo etiqueta="Observaciones de la orden" id="oc-obs" ancho>
            <textarea id="oc-obs" rows={2} maxLength={250} value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Opcional: condiciones, forma de pago, contacto…" />
          </Campo>
        </div>

        <h3 className="subtitulo">Productos pedidos</h3>
        <EditorLineas lineas={lineas} alCambiar={setLineas} prefijo="oc" textoCantidad="Cantidad pedida" bodega={bodega} />
        {error && <Mensaje tipo="error">{error}</Mensaje>}
        <div className="acciones">
          <button type="submit" className="boton boton-principal" disabled={enviando}>Guardar borrador</button>
          <button type="button" className="boton boton-entrada" disabled={enviando} onClick={(e) => void guardar(e as unknown as FormEvent, true)}>Guardar y enviar</button>
          <button type="button" className="boton boton-secundario" onClick={() => alTerminar()}>Cancelar</button>
        </div>
        <p className="texto-ayuda">Un borrador se puede editar. Al enviarla, la orden ya no cambia y la bodega puede recibir su mercancía.</p>
      </form>
    </Bloque>
  );
}

// ---------- Recibir la mercancía de una orden ----------

interface LineaRecibo { codigo: string; nombre: string; unidad: string; pendiente: number; cantidad: string; costo: string }

function RecibirOrden({ o, alTerminar, alVolver }: { o: OrdenCompra; alTerminar(): void; alVolver(): void }) {
  const cliente = useQueryClient();
  const avisar = useAvisos();
  const [lineas, setLineas] = useState<LineaRecibo[]>(() => (o.lineas ?? []).filter((l) => l.pendiente > 0)
    .map((l) => ({ codigo: l.codigo, nombre: l.nombre, unidad: l.unidad, pendiente: l.pendiente, cantidad: String(l.pendiente), costo: String(l.costo) })));
  const [fecha, setFecha] = useState(fechaIso());
  const [documento, setDocumento] = useState('');
  const [obs, setObs] = useState('');
  const [error, setError] = useState('');
  const [enviando, setEnviando] = useState(false);
  const cambiar = (codigo: string, c: Partial<LineaRecibo>) => setLineas((ls) => ls.map((l) => (l.codigo === codigo ? { ...l, ...c } : l)));

  async function registrar(e: FormEvent) {
    e.preventDefault();
    const llegan = lineas.filter((l) => l.cantidad.trim() && leerNumeroCampo(l.cantidad) !== 0);
    if (llegan.length === 0) { setError('Escriba cuánto llegó de al menos un producto.'); return; }
    for (const l of llegan) {
      const n = leerNumeroCampo(l.cantidad);
      if (!(n > 0)) { setError(`La cantidad de ${l.codigo} debe ser mayor que 0.`); return; }
      if (n > l.pendiente) { setError(`De ${l.codigo} solo faltan ${fmtNum(l.pendiente)}. No puede recibir ${fmtNum(n)}: corrija la cantidad.`); return; }
      if (!(leerNumeroCampo(l.costo) >= 0)) { setError(`Escriba el costo de cada unidad de ${l.codigo} (0 o más).`); return; }
    }
    setError('');
    setEnviando(true);
    try {
      const r = await api.post<{ mensaje: string }>('/recepciones', {
        orden: o.numero, fecha, documento: documento.trim(), observaciones: obs.trim(),
        lineas: llegan.map((l) => ({ codigo: l.codigo, cantidad: leerNumeroCampo(l.cantidad), costo: leerNumeroCampo(l.costo) }))
      });
      await invalidarInventario(cliente);
      avisar(r.mensaje);
      alTerminar();
    } catch (err) {
      setError(textoError(err));
      setEnviando(false);
    }
  }

  return (
    <form onSubmit={registrar} className="formulario" id="form-recepcion-orden">
      <p>Llega a <strong>{o.bodega.nombre}</strong>. Escriba lo que llegó de cada producto (deje 0 o vacío lo que no llegó). El costo es el de la orden; cámbielo si la factura dice otro.</p>
      <div className="rejilla">
        <Campo etiqueta="Fecha de llegada" id="ro-fecha">
          <input id="ro-fecha" type="date" value={fecha} min={o.fechaIso} max={fechaIso()} onChange={(e) => setFecha(e.target.value)} required />
        </Campo>
        <Campo etiqueta="Factura o remisión del proveedor" id="ro-doc">
          <input id="ro-doc" value={documento} onChange={(e) => setDocumento(e.target.value)} maxLength={40} placeholder="Opcional: FAC-1234" autoComplete="off" />
        </Campo>
      </div>
      <ol className="lineas-traslado">
        {lineas.map((l) => (
          <li key={l.codigo} className="linea-traslado linea-recibo" data-linea={l.codigo}>
            <div className="linea-recibo-producto">
              <strong>{l.codigo}</strong> {l.nombre}
              <div className="texto-ayuda texto-celda">Pendiente: {fmtNum(l.pendiente)} {l.unidad}</div>
            </div>
            <Campo etiqueta={`Recibido ahora de ${l.codigo}`} id={`ro-cant-${l.codigo}`}>
              {/* Sin «max»: si se pasa de lo pendiente, el mensaje propio explica cuánto falta (el del navegador no lo dice) */}
              <input id={`ro-cant-${l.codigo}`} type="number" min="0" step="0.01" inputMode="decimal" value={l.cantidad}
                onChange={(e) => cambiar(l.codigo, { cantidad: e.target.value })} />
            </Campo>
            <Campo etiqueta={`Costo unitario de ${l.codigo}`} id={`ro-costo-${l.codigo}`}>
              <input id={`ro-costo-${l.codigo}`} type="number" min="0" step="0.01" inputMode="decimal" value={l.costo}
                onChange={(e) => cambiar(l.codigo, { costo: e.target.value })} required />
            </Campo>
          </li>
        ))}
      </ol>
      <Campo etiqueta="Observaciones de la recepción" id="ro-obs" ancho>
        <textarea id="ro-obs" rows={2} maxLength={250} value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Opcional: estado de la mercancía, transportador…" />
      </Campo>
      {error && <Mensaje tipo="error">{error}</Mensaje>}
      <div className="acciones">
        <button type="submit" className="boton boton-entrada" disabled={enviando}>Registrar recepción</button>
        <button type="button" className="boton boton-secundario" onClick={alVolver}>Volver</button>
      </div>
      <p className="texto-ayuda">La mercancía entra al stock de inmediato. Una recepción no se puede deshacer: un error se corrige con un ajuste.</p>
    </form>
  );
}

// ---------- Versión para imprimir ----------

function ImpresionOrden({ o, autor }: { o: OrdenCompra; autor: string }) {
  // La orden va a nombre de la empresa que compra
  const empresa = useEmpresa().data;
  return createPortal(
    <div className="area-impresion" id="impresion-orden">
      <h1>{empresa?.nombre || 'QASO SYSTEM'} — Orden de compra {o.numero}</h1>
      {empresa && (empresa.nit || empresa.direccion || empresa.telefono || empresa.correo) && (
        <p className="impresion-empresa">
          {[empresa.nit && 'NIT ' + empresa.nit, empresa.direccion, empresa.telefono, empresa.correo].filter(Boolean).join(' · ')}
        </p>
      )}
      <p>
        Proveedor: <strong>{o.proveedor.nombre}</strong>{o.proveedor.nit && <> · NIT {o.proveedor.nit}</>}<br />
        Fecha: {o.fecha}{o.fechaEsperada && <> · Entrega esperada: {o.fechaEsperada}</>} · Entregar en: {o.bodega.nombre} · Estado: {ESTADOS_ORDEN[o.estado]}
      </p>
      <table className="tabla">
        <thead><tr><th>Código</th><th>Producto</th><th className="num">Cantidad</th><th>Unidad</th><th className="num">Costo unitario</th><th className="num">Subtotal</th></tr></thead>
        <tbody>
          {(o.lineas ?? []).map((l) => (
            <tr key={l.codigo}><td>{l.codigo}</td><td>{l.nombre}</td><td className="num">{fmtNum(l.cantidad)}</td><td>{l.unidad}</td>
              <td className="num">{fmtPesos(l.costo)}</td><td className="num">{fmtPesos(l.subtotal)}</td></tr>
          ))}
        </tbody>
        <tfoot><tr><th colSpan={5} className="num">Valor total</th><th className="num">{fmtPesos(o.valor)}</th></tr></tfoot>
      </table>
      {o.observaciones && <p>Observaciones: {o.observaciones}</p>}
      <p>Elaborada por {o.creadoPor}. Impresa por {autor} el {fechaLegible(fechaIso())} con QASO SYSTEM.</p>
    </div>,
    document.body
  );
}

// ---------- Detalle: ver, recibir, anular o cerrar ----------

type Modo = 'ver' | 'recibir' | 'anular' | 'cerrar';

function DetalleOrden({ numero, alCerrar, alEditar, modoInicial = 'ver' }: { numero: string; alCerrar(): void; alEditar(o: OrdenCompra): void; modoInicial?: Modo }) {
  const cliente = useQueryClient();
  const avisar = useAvisos();
  const { sesion } = useSesion();
  // staleTime 0: al abrirla siempre se consulta de nuevo, porque otro usuario pudo recibir, cerrar o anular la orden
  const q = useQuery({ queryKey: claves.orden(numero), queryFn: () => obtenerOrden(numero), staleTime: 0 });
  const [modo, setModo] = useState<Modo>(modoInicial);
  const [motivo, setMotivo] = useState('');
  const [error, setError] = useState('');
  const [enviando, setEnviando] = useState(false);
  const o = q.data;

  async function ejecutar(fn: () => Promise<{ mensaje: string }>) {
    setError('');
    setEnviando(true);
    try {
      const r = await fn();
      await invalidarInventario(cliente);
      avisar(r.mensaje);
      setEnviando(false);
      setModo('ver');
      setMotivo('');
    } catch (e) {
      setError(textoError(e));
      setEnviando(false);
    }
  }
  function conMotivo(e: FormEvent) {
    e.preventDefault();
    const accion = modo === 'anular' ? 'anulacion' : 'cierre';
    if (motivo.trim().length < 5) { setError(`Explique por qué ${modo === 'anular' ? 'anula' : 'cierra'} la orden (al menos 5 letras).`); return; }
    void ejecutar(() => api.post(`/ordenes-compra/${numero}/${accion}`, { motivo: motivo.trim() }));
  }

  let cuerpo;
  if (q.isPending) cuerpo = <Cargando texto="Cargando orden de compra…" />;
  else if (q.isError) cuerpo = <Mensaje tipo="error">{textoError(q.error)}</Mensaje>;
  else if (o && modo === 'recibir' && o.puedeRecibir) {
    cuerpo = <RecibirOrden o={o} alTerminar={() => setModo('ver')} alVolver={() => setModo('ver')} />;
  } else if (o) {
    const abierta = o.estado === 'ENVIADA' || o.estado === 'PARCIAL';
    cuerpo = (
      <div className="ficha">
        <p className="ficha-datos">
          <EtiquetaOrden estado={o.estado} />
          <span>Proveedor <strong>{o.proveedor.nombre}</strong>{o.proveedor.nit && ` (NIT ${o.proveedor.nit})`}</span>
          <span>Se recibe en <strong>{o.bodega.nombre}</strong></span>
          <span>Fecha <strong>{o.fecha}</strong></span>
          {o.fechaEsperada && <span>Entrega esperada <strong>{o.fechaEsperada}</strong></span>}
          {o.origen === 'PEDIDO_SUGERIDO' && <span className="etiqueta-origen" data-origen="pedido-sugerido">Creada desde el pedido sugerido</span>}
        </p>
        <dl className="cifras">
          <div><dt>Valor de la orden</dt><dd>{fmtPesos(o.valor)}</dd></div>
          <div><dt>Productos</dt><dd>{fmtNum(o.productos)}</dd></div>
          <div><dt>Recibido</dt><dd>{o.avance} %</dd></div>
          <div><dt>Elaborada por</dt><dd className="dd-texto">{o.creadoPor} · {o.creado}</dd></div>
          {o.enviado && <div><dt>Enviada por</dt><dd className="dd-texto">{o.enviadoPor} · {o.enviado}</dd></div>}
        </dl>
        {abierta && (
          <div className="barra-avance" role="progressbar" aria-label="Mercancía recibida" aria-valuemin={0} aria-valuemax={100} aria-valuenow={o.avance}>
            <span style={{ width: o.avance + '%' }} />
          </div>
        )}
        {o.observaciones && <p><strong>Observaciones:</strong> {o.observaciones}</p>}
        {o.estado === 'ANULADA' && <Mensaje tipo="aviso">Anulada por {o.anuladoPor} el {o.anulado}. Motivo: {o.motivoAnulacion}.</Mensaje>}
        {o.estado === 'CERRADA' && <Mensaje tipo="aviso">Cerrada por {o.cerradoPor} el {o.cerrado}. Motivo: {o.motivoCierre}. Lo que faltaba ya no se espera.</Mensaje>}

        <div className="tabla-marco" role="region" aria-label={`Productos de la orden ${o.numero}`} tabIndex={0}>
          <table className="tabla tabla-apilable" id="tabla-lineas-orden">
            <caption className="solo-lectores">Productos de la orden {o.numero}</caption>
            <thead>
              <tr><th scope="col">Código</th><th scope="col">Producto</th><th scope="col" className="num">Pedido</th><th scope="col" className="num">Recibido</th>
                <th scope="col" className="num">Pendiente</th><th scope="col" className="num">Costo unitario</th><th scope="col" className="num">Subtotal</th></tr>
            </thead>
            <tbody>
              {(o.lineas ?? []).map((l) => (
                <tr key={l.codigo} data-linea={l.codigo}>
                  <td data-etiqueta="Código" className="celda-codigo">{l.codigo}</td>
                  <td data-etiqueta="Producto">{l.nombre}{!l.activo && <span className="texto-ayuda"> (inactivo)</span>}</td>
                  <td data-etiqueta="Pedido" className="num">{fmtNum(l.cantidad)} {l.unidad}</td>
                  <td data-etiqueta="Recibido" className="num">{fmtNum(l.recibida)}</td>
                  <td data-etiqueta="Pendiente" className="num celda-pendiente">{fmtNum(l.pendiente)}</td>
                  <td data-etiqueta="Costo unitario" className="num">{fmtPesos(l.costo)}</td>
                  <td data-etiqueta="Subtotal" className="num">{fmtPesos(l.subtotal)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {(o.historialRecepciones?.length ?? 0) > 0 && (
          <>
            <h3 className="subtitulo">Recepciones de esta orden</h3>
            <ul className="lista-bodegas" aria-label="Recepciones de esta orden">
              {o.historialRecepciones!.map((r) => (
                <li key={r.numero}>
                  <span><strong>{r.numero}</strong> · {r.fecha}{r.documento && ` · ${r.documento}`} · {r.registradoPor}</span>
                  <strong>{fmtNum(r.unidades)} u. · {fmtPesos(r.valor)}</strong>
                </li>
              ))}
            </ul>
          </>
        )}

        {(modo === 'anular' || modo === 'cerrar') && (
          <form onSubmit={conMotivo} className="formulario">
            <Campo etiqueta={modo === 'anular' ? 'Motivo de la anulación' : 'Motivo del cierre'} id="oc-motivo"
              ayuda={modo === 'anular' ? 'La orden ya no sirve para recibir. Escriba al menos 5 letras.' : 'Lo que falta ya no se espera; lo recibido se queda. Escriba al menos 5 letras.'}>
              <textarea id="oc-motivo" rows={2} maxLength={250} value={motivo} onChange={(e) => setMotivo(e.target.value)} aria-required="true" autoFocus aria-describedby="oc-motivo-ayuda" />
            </Campo>
            <div className="acciones">
              <button type="submit" className="boton boton-peligro" disabled={enviando}>{modo === 'anular' ? 'Confirmar anulación' : 'Confirmar cierre'}</button>
              <button type="button" className="boton boton-secundario" onClick={() => { setModo('ver'); setError(''); }}>Volver</button>
            </div>
          </form>
        )}
        {error && <Mensaje tipo="error">{error}</Mensaje>}
        {modo === 'ver' && (
          <div className="acciones">
            {o.puedeRecibir && <button type="button" className="boton boton-entrada" onClick={() => setModo('recibir')}>Recibir mercancía</button>}
            {o.puedeEnviar && <button type="button" className="boton boton-principal" disabled={enviando}
              onClick={() => void ejecutar(() => api.post(`/ordenes-compra/${numero}/envio`))}>Enviar al proveedor</button>}
            {o.puedeEditar && <button type="button" className="boton boton-secundario" onClick={() => alEditar(o)}>Editar</button>}
            <button type="button" className="boton boton-secundario" onClick={() => window.print()}>Imprimir o guardar PDF</button>
            {o.puedeCerrar && <button type="button" className="boton boton-texto" onClick={() => setModo('cerrar')}>Cerrar orden</button>}
            {o.puedeAnular && <button type="button" className="boton boton-texto" onClick={() => setModo('anular')}>Anular orden</button>}
            <button type="button" className="boton boton-secundario" onClick={alCerrar}>Cerrar ventana</button>
          </div>
        )}
        {abierta && !o.puedeRecibir && <p className="texto-ayuda">La recibe un usuario asignado a {o.bodega.nombre} o un administrador.</p>}
        <ImpresionOrden o={o} autor={sesion?.usuario ?? ''} />
      </div>
    );
  }
  return <Ventana titulo={o ? `Orden de compra ${o.numero}` : 'Orden de compra'} alCerrar={alCerrar} ancha>{cuerpo}</Ventana>;
}

// ---------- Pantalla ----------

export function Compras() {
  const { puede } = useSesion();
  const { bodegas } = useBodega();
  const proveedores = useProveedores();
  // Los filtros quedan en la dirección (?texto=guantes&estado=ABIERTAS&periodo=mes). El buscador
  // general (parte B) y Proveedores llegan aquí con ?estado= o ?proveedor= ya elegidos.
  const { filtros: f, cambiar, quitar } = useFiltrosDireccion({
    texto: '', estado: '', proveedor: '', bodega: TODAS, producto: '', periodo: '', desde: '', hasta: ''
  });
  const periodo = leerPeriodo(f.periodo, '');
  const rango = rangoDe(periodo, f.desde, f.hasta);
  const consulta = { texto: f.texto, estado: f.estado, proveedor: f.proveedor, bodega: f.bodega, producto: f.producto, desde: rango.desde, hasta: rango.hasta };
  // Lo escrito en «Con el producto»; el filtro cambia solo cuando se elige un producto (o se borra)
  const [textoProducto, setTextoProducto] = useState(f.producto);
  const sugerencias = [
    f.estado && 'elija otro estado', f.proveedor && 'quite el filtro de proveedor', f.bodega !== TODAS && 'elija otra bodega',
    f.producto && 'quite el filtro de producto', periodo && 'elija otras fechas'
  ].filter((x): x is string => !!x);
  const plegados = [f.proveedor, f.bodega !== TODAS, f.producto, periodo].filter(Boolean).length;
  function quitarFiltros() { quitar(); setTextoProducto(''); }
  const [formulario, setFormulario] = useState<OrdenCompra | 'nueva' | null>(null);
  const [abierta, setAbierta] = useState<{ numero: string; modo?: Modo } | null>(null);
  // El buscador abre una orden (?orden=OC-000012)
  useAbrirDesdeDireccion('orden', (numero) => setAbierta({ numero: numero.toUpperCase() }));
  const q = useQuery({
    queryKey: claves.ordenes(consulta),
    queryFn: async () => (await api.get<{ ordenes: OrdenCompra[] }>('/ordenes-compra', consulta)).ordenes,
    staleTime: 0,
    placeholderData: keepPreviousData
  });
  const lista = q.data ?? [];
  const esAdmin = puede('ADMIN');

  return (
    <Pagina titulo="Órdenes de compra" guia="compras"
      descripcion="Los pedidos a los [[proveedores|proveedor]]. Cuando llega la mercancía se registra su [[recepción|recepcion]] y entra al stock."
      acciones={esAdmin && !formulario ? <button type="button" className="boton boton-principal" onClick={() => setFormulario('nueva')}>Nueva orden de compra</button> : undefined}>
      {formulario && (
        <FormularioOrden key={formulario === 'nueva' ? 'nueva' : formulario.numero} orden={formulario === 'nueva' ? undefined : formulario}
          alTerminar={(numero) => { setFormulario(null); if (numero) setAbierta({ numero }); }} />
      )}

      <Bloque titulo="Órdenes registradas" acciones={<button type="button" className="boton boton-secundario boton-chico" onClick={() => void q.refetch()}>Actualizar</button>}>
        <BarraLista hayFiltros={sugerencias.length > 0 || f.texto !== ''} alQuitar={quitarFiltros} elegidosPlegados={plegados}
          buscar={<CajaBuscar id="of-texto" valor={f.texto} alCambiar={(texto) => cambiar({ texto })} ejemplo="Número, proveedor o producto"
            queBusca="Busca por el número de la orden, el proveedor, un producto o las observaciones." />}
          visibles={
            <Campo etiqueta="Estado" id="of-estado">
              <select id="of-estado" value={f.estado} onChange={(e) => cambiar({ estado: e.target.value })}>
                <option value="">Todos</option>
                <option value="ABIERTAS">Por recibir (enviadas y parciales)</option>
                {Object.entries(ESTADOS_ORDEN).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </Campo>
          }
          plegados={<>
            <Campo etiqueta="Proveedor" id="of-proveedor">
              <SelectorBusqueda id="of-proveedor" valor={f.proveedor} alCambiar={(proveedor) => cambiar({ proveedor })} textoVacio="Todos" vacioElegible cargando={proveedores.isPending}
                nombrePlural="proveedores" opciones={(proveedores.data ?? []).map((p) => ({ valor: String(p.id), texto: p.nombre, inactiva: !p.activo }))} />
            </Campo>
            <Campo etiqueta="Bodega que recibe" id="of-bodega">
              <select id="of-bodega" value={f.bodega} onChange={(e) => cambiar({ bodega: e.target.value })}>
                <option value={TODAS}>Todas las bodegas</option>
                {bodegas.map((b) => <option key={b.codigo} value={b.codigo}>{b.nombre}</option>)}
              </select>
            </Campo>
            <Campo etiqueta="Con el producto" id="of-producto">
              <SelectorProducto id="of-producto" valor={textoProducto} alCambiar={setTextoProducto} obligatorio={false} escaner={false} inactivos
                alElegir={(p) => { if ((p?.codigo ?? '') !== f.producto) cambiar({ producto: p?.codigo ?? '' }); }} />
            </Campo>
            <FechasRapidas id="of-fechas" leyenda="Fecha de la orden" opcional periodo={periodo} desde={f.desde} hasta={f.hasta} max={fechaIso()}
              alCambiar={(x) => cambiar({ periodo: x.periodo, desde: x.desde, hasta: x.hasta })} />
          </>} />

        {q.isPending ? <Cargando texto="Cargando órdenes…" /> : q.isError ? <Mensaje tipo="error">{textoError(q.error)}</Mensaje> : (
          <ResultadoLista cantidad={lista.length} singular="orden de compra" plural="órdenes de compra" femenino limite={500} texto={f.texto}
            sugerencias={sugerencias} queBusca="el número, el proveedor o un producto" alQuitar={quitarFiltros}
            vacio={<Mensaje tipo="info">{esAdmin ? 'Todavía no hay órdenes de compra. Toque «Nueva orden de compra» para hacer la primera.' : 'Todavía no hay órdenes de compra.'}</Mensaje>} />
        )}
        {!q.isPending && !q.isError && lista.length > 0 && (
          <>
            <div className="tabla-marco" role="region" aria-label="Órdenes de compra" tabIndex={0}>
              <table className="tabla tabla-apilable" id="tabla-ordenes">
                <caption className="solo-lectores">Órdenes de compra</caption>
                <thead>
                  <tr><th scope="col">Número</th><th scope="col">Fecha</th><th scope="col">Proveedor</th><th scope="col">Bodega</th>
                    <th scope="col" className="num">Valor</th><th scope="col" className="num">Recibido</th><th scope="col">Estado</th><th scope="col">Acciones</th></tr>
                </thead>
                <tbody>
                  {lista.map((o) => (
                    <tr key={o.numero} data-orden={o.numero}>
                      <td data-etiqueta="Número" className="celda-codigo">{o.numero}</td>
                      <td data-etiqueta="Fecha">{o.fecha}{o.fechaEsperada && <div className="texto-ayuda texto-celda">Entrega: {o.fechaEsperada}</div>}</td>
                      <td data-etiqueta="Proveedor">{o.proveedor.nombre}</td>
                      <td data-etiqueta="Bodega">{o.bodega.nombre}</td>
                      <td data-etiqueta="Valor" className="num">{fmtPesos(o.valor)}</td>
                      <td data-etiqueta="Recibido" className="num">{o.estado === 'BORRADOR' || o.estado === 'ANULADA' ? '—' : o.avance + ' %'}</td>
                      <td data-etiqueta="Estado"><EtiquetaOrden estado={o.estado} /></td>
                      <td data-etiqueta="Acciones">
                        <div className="acciones-fila">
                          <button type="button" className="boton boton-chico boton-secundario" onClick={() => setAbierta({ numero: o.numero })} aria-label={`Ver ${o.numero}`}>Ver</button>
                          {o.puedeRecibir && <button type="button" className="boton boton-chico boton-entrada" onClick={() => setAbierta({ numero: o.numero, modo: 'recibir' })}
                            aria-label={`Recibir ${o.numero}`}>Recibir</button>}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Bloque>
      {abierta && <DetalleOrden key={abierta.numero} numero={abierta.numero} modoInicial={abierta.modo} alCerrar={() => setAbierta(null)}
        alEditar={(o) => { setAbierta(null); setFormulario(o); }} />}
    </Pagina>
  );
}
