// Recepciones de mercancía: lista con filtros, detalle y compra directa (sin orden).
// La recepción contra una orden se hace desde Órdenes de compra. Las recepciones no se anulan:
// Un error se corrige con un ajuste.
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api } from '../api/cliente';
import { claves, invalidarInventario, useProveedores } from '../api/consultas';
import type { Recepcion } from '../api/tipos';
import { TODAS, useBodega } from '../bodega/BodegaActual';
import { useAbrirDesdeDireccion } from '../busqueda/direccion';
import { leerPeriodo, rangoDe } from '../busqueda/fechas';
import { BarraLista, CajaBuscar, FechasRapidas, ResultadoLista, useFiltrosDireccion } from '../busqueda/Filtros';
import { SelectorBusqueda } from '../componentes/SelectorBusqueda';
import { EditorLineas, SelectorProveedor, aEnviar, lineaCompraNueva, revisarLineas, type LineaCompra } from '../compras/comun';
import { useAvisos } from '../componentes/Avisos';
import { Cargando, Mensaje, textoError } from '../componentes/Mensaje';
import { Bloque, Campo, Pagina } from '../componentes/Pagina';
import { Ventana } from '../componentes/Ventana';
import { useSesion } from '../sesion/Sesion';
import { fechaIso, fmtNum, fmtPesos } from '../util/formato';

function DetalleRecepcion({ numero, alCerrar }: { numero: string; alCerrar(): void }) {
  const q = useQuery({ queryKey: claves.recepcion(numero), queryFn: async () => (await api.get<{ recepcion: Recepcion }>('/recepciones/' + numero)).recepcion });
  const r = q.data;
  const { puede } = useSesion();
  const puedeEtiquetar = puede('ADMIN', 'BODEGA');
  let cuerpo;
  if (q.isPending) cuerpo = <Cargando texto="Cargando recepción…" />;
  else if (q.isError) cuerpo = <Mensaje tipo="error">{textoError(q.error)}</Mensaje>;
  else if (r) {
    cuerpo = (
      <div className="ficha">
        <p className="ficha-datos">
          <span className={'etiqueta-estado ' + (r.directa ? 'estado-inactivo' : 'estado-normal')}>{r.directa ? 'Compra directa' : 'Orden ' + r.orden}</span>
          <span>Proveedor <strong>{r.proveedor.nombre}</strong></span>
          <span>Entró a <strong>{r.bodega.nombre}</strong></span>
          <span>Fecha <strong>{r.fecha}</strong></span>
        </p>
        <dl className="cifras">
          <div><dt>Valor recibido</dt><dd>{fmtPesos(r.valor)}</dd></div>
          <div><dt>Productos</dt><dd>{fmtNum(r.productos)}</dd></div>
          <div><dt>Factura o remisión</dt><dd className="dd-texto">{r.documento || '—'}</dd></div>
          <div><dt>Registrada por</dt><dd className="dd-texto">{r.registradoPor} · {r.registrado}</dd></div>
        </dl>
        {r.observaciones && <p><strong>Observaciones:</strong> {r.observaciones}</p>}
        <div className="tabla-marco" role="region" aria-label={`Productos de la recepción ${r.numero}`} tabIndex={0}>
          <table className="tabla" id="tabla-lineas-recepcion">
            <thead><tr><th scope="col">Código</th><th scope="col">Producto</th><th scope="col" className="num">Cantidad</th><th scope="col" className="num">Costo unitario</th><th scope="col" className="num">Subtotal</th></tr></thead>
            <tbody>
              {(r.lineas ?? []).map((l) => (
                <tr key={l.codigo}><td className="celda-codigo">{l.codigo}</td><td>{l.nombre}</td><td className="num">{fmtNum(l.cantidad)} {l.unidad}</td>
                  <td className="num">{fmtPesos(l.costo)}</td><td className="num">{fmtPesos(l.subtotal)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="texto-ayuda">Una recepción no se modifica ni se anula. Si hubo un error, registre un ajuste de inventario.</p>
        <div className="acciones">
          {/* Una etiqueta por cada unidad recibida */}
          {puedeEtiquetar && <Link className="boton boton-secundario" to={'/etiquetas?recepcion=' + encodeURIComponent(numero)} onClick={alCerrar}>Imprimir etiquetas</Link>}
          <button type="button" className="boton boton-secundario" onClick={alCerrar}>Cerrar</button>
        </div>
      </div>
    );
  }
  return <Ventana titulo={r ? `Recepción ${r.numero}` : 'Recepción'} alCerrar={alCerrar} ancha>{cuerpo}</Ventana>;
}

function CompraDirecta({ alTerminar }: { alTerminar(numero?: string): void }) {
  const cliente = useQueryClient();
  const avisar = useAvisos();
  const { bodega: bodegaTrabajo, registrables } = useBodega();
  const [proveedor, setProveedor] = useState('');
  const [bodega, setBodega] = useState(registrables.some((b) => b.codigo === bodegaTrabajo) ? bodegaTrabajo : registrables[0]?.codigo ?? '');
  const [fecha, setFecha] = useState(fechaIso());
  const [documento, setDocumento] = useState('');
  const [obs, setObs] = useState('');
  const [lineas, setLineas] = useState<LineaCompra[]>([lineaCompraNueva()]);
  const [error, setError] = useState('');
  const [enviando, setEnviando] = useState(false);

  async function registrar(e: FormEvent) {
    e.preventDefault();
    if (!proveedor) { setError('Elija el proveedor de la compra.'); return; }
    const problema = revisarLineas(lineas, true);
    if (problema) { setError(problema); return; }
    setError('');
    setEnviando(true);
    try {
      const r = await api.post<{ mensaje: string; numero: string }>('/recepciones', {
        proveedor: Number(proveedor), bodega, fecha, documento: documento.trim(), observaciones: obs.trim(), lineas: aEnviar(lineas)
      });
      await invalidarInventario(cliente);
      avisar(r.mensaje);
      alTerminar(r.numero);
    } catch (err) {
      setError(textoError(err));
      setEnviando(false);
    }
  }

  return (
    <Bloque titulo="Compra directa (sin orden)">
      <form onSubmit={registrar} className="formulario" id="form-compra-directa" noValidate>
        <div className="rejilla">
          <Campo etiqueta="Proveedor" id="cd-proveedor"><SelectorProveedor id="cd-proveedor" valor={proveedor} alCambiar={setProveedor} /></Campo>
          <Campo etiqueta="Bodega donde entra" id="cd-bodega">
            <select id="cd-bodega" value={bodega} onChange={(e) => setBodega(e.target.value)} required>
              {registrables.map((b) => <option key={b.codigo} value={b.codigo}>{b.nombre}</option>)}
            </select>
          </Campo>
          <Campo etiqueta="Fecha de llegada" id="cd-fecha">
            <input id="cd-fecha" type="date" value={fecha} max={fechaIso()} onChange={(e) => setFecha(e.target.value)} required />
          </Campo>
          <Campo etiqueta="Factura o remisión del proveedor" id="cd-doc">
            <input id="cd-doc" value={documento} onChange={(e) => setDocumento(e.target.value)} maxLength={40} placeholder="Opcional" autoComplete="off" />
          </Campo>
          <Campo etiqueta="Observaciones de la compra" id="cd-obs" ancho>
            <textarea id="cd-obs" rows={2} maxLength={250} value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Opcional" />
          </Campo>
        </div>
        <h3 className="subtitulo">Productos recibidos</h3>
        <EditorLineas lineas={lineas} alCambiar={setLineas} prefijo="cd" textoCantidad="Cantidad recibida" bodega={bodega} />
        {error && <Mensaje tipo="error">{error}</Mensaje>}
        <div className="acciones">
          <button type="submit" className="boton boton-entrada" disabled={enviando}>Registrar compra</button>
          <button type="button" className="boton boton-secundario" onClick={() => alTerminar()}>Cancelar</button>
        </div>
        <p className="texto-ayuda">La mercancía entra al stock de inmediato con su costo. Para mercancía pedida con una orden, recíbala desde Órdenes de compra.</p>
      </form>
    </Bloque>
  );
}

export function Recepciones() {
  const { puede } = useSesion();
  const { bodegas, registrables } = useBodega();
  const proveedores = useProveedores();
  // «Buscar» y «Origen» a la vista; proveedor, bodega y fechas en «Más filtros». Todo queda en la dirección
  const { filtros: f, cambiar, quitar } = useFiltrosDireccion({ texto: '', tipo: '', proveedor: '', bodega: TODAS, periodo: '', desde: '', hasta: '' });
  const periodo = leerPeriodo(f.periodo, '');
  const rango = rangoDe(periodo, f.desde, f.hasta);
  const consulta = { texto: f.texto, tipo: f.tipo, proveedor: f.proveedor, bodega: f.bodega, desde: rango.desde, hasta: rango.hasta };
  const sugerencias = [
    f.tipo && 'elija otro origen', f.proveedor && 'quite el filtro de proveedor', f.bodega !== TODAS && 'elija otra bodega', periodo && 'elija otras fechas'
  ].filter((x): x is string => !!x);
  const plegados = [f.proveedor, f.bodega !== TODAS, periodo].filter(Boolean).length;
  const [nueva, setNueva] = useState(false);
  const [abierta, setAbierta] = useState<string | null>(null);
  // El buscador abre una recepción (?recepcion=R-000003)
  useAbrirDesdeDireccion('recepcion', (numero) => setAbierta(numero.toUpperCase()));
  const q = useQuery({
    queryKey: claves.recepciones(consulta),
    queryFn: async () => (await api.get<{ recepciones: Recepcion[] }>('/recepciones', consulta)).recepciones,
    placeholderData: keepPreviousData
  });
  const lista = q.data ?? [];
  const puedeComprar = puede('ADMIN', 'BODEGA') && registrables.length > 0;

  return (
    <Pagina titulo="Recepciones" guia="recepciones"
      descripcion="La mercancía que llegó de los proveedores, con o sin orden de compra. Cada [[recepción|recepcion]] entra al stock con su costo."
      acciones={puedeComprar && !nueva ? <button type="button" className="boton boton-principal" onClick={() => setNueva(true)}>Registrar compra directa</button> : undefined}>
      {nueva && <CompraDirecta alTerminar={(numero) => { setNueva(false); if (numero) setAbierta(numero); }} />}

      <Bloque titulo="Recepciones registradas" acciones={<button type="button" className="boton boton-secundario boton-chico" onClick={() => void q.refetch()}>Actualizar</button>}>
        <BarraLista hayFiltros={sugerencias.length > 0 || f.texto !== ''} alQuitar={quitar} elegidosPlegados={plegados}
          buscar={<CajaBuscar id="rf-texto" valor={f.texto} alCambiar={(texto) => cambiar({ texto })} ejemplo="Número, factura, proveedor o producto"
            queBusca="Busca por el número de la recepción o de su orden, la factura o remisión del proveedor, el proveedor o un producto." />}
          visibles={
            <Campo etiqueta="Origen" id="rf-tipo">
              <select id="rf-tipo" value={f.tipo} onChange={(e) => cambiar({ tipo: e.target.value })}>
                <option value="">Todas</option>
                <option value="ORDEN">De órdenes de compra</option>
                <option value="DIRECTAS">Compras directas</option>
              </select>
            </Campo>
          }
          plegados={<>
            <Campo etiqueta="Proveedor" id="rf-proveedor">
              <SelectorBusqueda id="rf-proveedor" valor={f.proveedor} alCambiar={(proveedor) => cambiar({ proveedor })} textoVacio="Todos" vacioElegible cargando={proveedores.isPending}
                nombrePlural="proveedores" opciones={(proveedores.data ?? []).map((p) => ({ valor: String(p.id), texto: p.nombre, inactiva: !p.activo }))} />
            </Campo>
            <Campo etiqueta="Bodega" id="rf-bodega">
              <select id="rf-bodega" value={f.bodega} onChange={(e) => cambiar({ bodega: e.target.value })}>
                <option value={TODAS}>Todas las bodegas</option>
                {bodegas.map((b) => <option key={b.codigo} value={b.codigo}>{b.nombre}</option>)}
              </select>
            </Campo>
            <FechasRapidas id="rf-fechas" leyenda="Fecha de llegada" opcional periodo={periodo} desde={f.desde} hasta={f.hasta} max={fechaIso()}
              alCambiar={(x) => cambiar({ periodo: x.periodo, desde: x.desde, hasta: x.hasta })} />
          </>} />

        {q.isPending ? <Cargando texto="Cargando recepciones…" /> : q.isError ? <Mensaje tipo="error">{textoError(q.error)}</Mensaje> : (
          <ResultadoLista cantidad={lista.length} singular="recepción" plural="recepciones" femenino limite={500} texto={f.texto}
            extra={'por ' + fmtPesos(lista.reduce((s, r) => s + r.valor, 0))}
            sugerencias={sugerencias} queBusca="el número, la factura, el proveedor o un producto" alQuitar={quitar}
            vacio={<Mensaje tipo="info">Todavía no ha llegado mercancía. Las recepciones aparecen al recibir una orden de compra o al registrar una compra directa.</Mensaje>} />
        )}
        {!q.isPending && !q.isError && lista.length > 0 && (
          <>
            <div className="tabla-marco" role="region" aria-label="Recepciones registradas" tabIndex={0}>
              <table className="tabla tabla-apilable" id="tabla-recepciones">
                <caption className="solo-lectores">Recepciones registradas</caption>
                <thead>
                  <tr><th scope="col">Número</th><th scope="col">Fecha</th><th scope="col">Origen</th><th scope="col">Proveedor</th><th scope="col">Bodega</th>
                    <th scope="col">Documento</th><th scope="col" className="num">Valor</th><th scope="col">Acciones</th></tr>
                </thead>
                <tbody>
                  {lista.map((r) => (
                    <tr key={r.numero} data-recepcion={r.numero}>
                      <td data-etiqueta="Número" className="celda-codigo">{r.numero}</td>
                      <td data-etiqueta="Fecha">{r.fecha}</td>
                      <td data-etiqueta="Origen">{r.directa ? 'Compra directa' : r.orden}</td>
                      <td data-etiqueta="Proveedor">{r.proveedor.nombre}</td>
                      <td data-etiqueta="Bodega">{r.bodega.nombre}</td>
                      <td data-etiqueta="Documento">{r.documento || '—'}</td>
                      <td data-etiqueta="Valor" className="num">{fmtPesos(r.valor)}</td>
                      <td data-etiqueta="Acciones">
                        <div className="acciones-fila">
                          <button type="button" className="boton boton-chico boton-secundario" onClick={() => setAbierta(r.numero)} aria-label={`Ver ${r.numero}`}>Ver</button>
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
      {abierta && <DetalleRecepcion numero={abierta} alCerrar={() => setAbierta(null)} />}
    </Pagina>
  );
}
