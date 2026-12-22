// Traslados entre bodegas: lista con filtros, detalle, envío, recepción y anulación.
// Flujo de dos pasos: al enviar, la mercancía sale del origen y queda en camino (EN_TRANSITO); al recibir, entra
// al destino. Mientras está en camino, un administrador puede anularlo y la mercancía vuelve.
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { api } from '../api/cliente';
import { claves, invalidarInventario, useStock } from '../api/consultas';
import type { EstadoTraslado, Traslado } from '../api/tipos';
import { TODAS, useBodega } from '../bodega/BodegaActual';
import { numeroDocumento, useAbrirDesdeDireccion } from '../busqueda/direccion';
import { leerPeriodo, rangoDe } from '../busqueda/fechas';
import { BarraLista, CajaBuscar, FechasRapidas, ResultadoLista, useFiltrosDireccion } from '../busqueda/Filtros';
import { SelectorProducto } from '../componentes/SelectorProducto';
import { BotonEscanear } from '../escaner/BotonEscanear';
import { sumarLectura } from '../escaner/codigos';
import { useAvisos } from '../componentes/Avisos';
import { Cargando, Mensaje, textoError } from '../componentes/Mensaje';
import { Bloque, Campo, Pagina } from '../componentes/Pagina';
import { Ventana } from '../componentes/Ventana';
import { useSesion } from '../sesion/Sesion';
import { ESTADOS_TRASLADO, fechaIso, fmtNum } from '../util/formato';

const CLASE_ESTADO: Record<EstadoTraslado, string> = { EN_TRANSITO: 'estado-bajo', RECIBIDO: 'estado-normal', ANULADO: 'estado-inactivo' };

export function EtiquetaTraslado({ estado }: { estado: EstadoTraslado }) {
  return <span className={'etiqueta-estado ' + CLASE_ESTADO[estado]}>{ESTADOS_TRASLADO[estado]}</span>;
}

// ---------- Detalle: recibir o anular ----------

function DetalleTraslado({ id, alCerrar }: { id: number; alCerrar(): void }) {
  const cliente = useQueryClient();
  const avisar = useAvisos();
  const q = useQuery({ queryKey: claves.traslado(id), queryFn: async () => (await api.get<{ traslado: Traslado }>('/traslados/' + id)).traslado });
  const [anulando, setAnulando] = useState(false);
  const [motivo, setMotivo] = useState('');
  const [error, setError] = useState('');
  const [enviando, setEnviando] = useState(false);
  const t = q.data;

  async function ejecutar(fn: () => Promise<{ mensaje: string }>) {
    setError('');
    setEnviando(true);
    try {
      const r = await fn();
      await invalidarInventario(cliente);
      alCerrar();
      avisar(r.mensaje);
    } catch (e) {
      setError(textoError(e));
      setEnviando(false);
    }
  }
  const recibir = () => void ejecutar(() => api.post(`/traslados/${id}/recepcion`));
  function anular(e: FormEvent) {
    e.preventDefault();
    if (motivo.trim().length < 5) { setError('Explique por qué anula el traslado (al menos 5 letras).'); return; }
    void ejecutar(() => api.post(`/traslados/${id}/anulacion`, { motivo: motivo.trim() }));
  }

  let cuerpo;
  if (q.isPending) cuerpo = <Cargando texto="Cargando traslado…" />;
  else if (q.isError) cuerpo = <Mensaje tipo="error">{textoError(q.error)}</Mensaje>;
  else if (t) {
    cuerpo = (
      <div className="ficha">
        <p className="ficha-datos">
          <EtiquetaTraslado estado={t.estado} />
          <span>De <strong>{t.origen.nombre}</strong> a <strong>{t.destino.nombre}</strong></span>
          <span>Fecha de envío <strong>{t.fecha}</strong></span>
        </p>
        <dl className="cifras">
          <div><dt>Enviado por</dt><dd className="dd-texto">{t.enviadoPor}</dd></div>
          {t.estado === 'RECIBIDO' && <div><dt>Recibido por</dt><dd className="dd-texto">{t.recibidoPor} · {t.recibido}</dd></div>}
          {t.estado === 'ANULADO' && <div><dt>Anulado por</dt><dd className="dd-texto">{t.anuladoPor} · {t.anulado}</dd></div>}
          <div><dt>Productos</dt><dd>{fmtNum(t.productos)}</dd></div>
          <div><dt>Unidades</dt><dd>{fmtNum(t.unidades)}</dd></div>
        </dl>
        {t.observaciones && <p><strong>Observaciones:</strong> {t.observaciones}</p>}
        {t.estado === 'ANULADO' && <Mensaje tipo="aviso">Motivo de la anulación: {t.motivoAnulacion}. La mercancía volvió a {t.origen.nombre}.</Mensaje>}

        <div className="tabla-marco" role="region" aria-label={`Productos del traslado ${t.numero}`} tabIndex={0}>
          <table className="tabla" id="tabla-lineas-traslado">
            <thead><tr><th scope="col">Código</th><th scope="col">Producto</th><th scope="col" className="num">Cantidad</th></tr></thead>
            <tbody>
              {(t.lineas ?? []).map((l) => (
                <tr key={l.codigo}><td className="celda-codigo">{l.codigo}</td><td>{l.nombre}</td><td className="num">{fmtNum(l.cantidad)} {l.unidad}</td></tr>
              ))}
            </tbody>
          </table>
        </div>

        {t.estado === 'EN_TRANSITO' && !t.puedeRecibir && !t.puedeAnular && (
          <p className="texto-ayuda">Lo recibe un usuario asignado a {t.destino.nombre} o un administrador.</p>
        )}
        {anulando && (
          <form onSubmit={anular} className="formulario">
            <Campo etiqueta="Motivo de la anulación" id="tr-motivo" ayuda="La mercancía vuelve a la bodega de origen. Escriba al menos 5 letras.">
              <textarea id="tr-motivo" rows={2} maxLength={250} value={motivo} onChange={(e) => setMotivo(e.target.value)} required autoFocus aria-describedby="tr-motivo-ayuda" />
            </Campo>
            <div className="acciones">
              <button type="submit" className="boton boton-peligro" disabled={enviando}>Confirmar anulación</button>
              <button type="button" className="boton boton-secundario" onClick={() => { setAnulando(false); setError(''); }}>Volver</button>
            </div>
          </form>
        )}
        {error && <Mensaje tipo="error">{error}</Mensaje>}
        {!anulando && (
          <div className="acciones">
            {t.puedeRecibir && <button type="button" className="boton boton-entrada" onClick={recibir} disabled={enviando}>Recibir todo en {t.destino.nombre}</button>}
            {t.puedeAnular && <button type="button" className="boton boton-texto" onClick={() => setAnulando(true)}>Anular traslado</button>}
            <button type="button" className="boton boton-secundario" onClick={alCerrar}>Cerrar</button>
          </div>
        )}
        {t.puedeRecibir && !anulando && (
          <p className="texto-ayuda">Se recibe todo lo enviado. Si llegó menos, registre después un ajuste en el destino.</p>
        )}
      </div>
    );
  }
  return <Ventana titulo={t ? `Traslado ${t.numero}` : 'Traslado'} alCerrar={alCerrar} ancha>{cuerpo}</Ventana>;
}

// ---------- Envío de un traslado ----------

interface Linea { clave: number; codigo: string; cantidad: string }
let siguienteClave = 1;
const lineaNueva = (datos: Partial<Linea> = {}): Linea => ({ clave: siguienteClave++, codigo: '', cantidad: '', ...datos });

function NuevoTraslado({ alTerminar }: { alTerminar(): void }) {
  const cliente = useQueryClient();
  const avisar = useAvisos();
  const { bodega: bodegaTrabajo, bodegas, registrables } = useBodega();
  const [origen, setOrigen] = useState(registrables.some((b) => b.codigo === bodegaTrabajo) ? bodegaTrabajo : registrables[0]?.codigo ?? '');
  const destinos = bodegas.filter((b) => b.activo && b.codigo !== origen);
  const [destino, setDestino] = useState('');
  const [fecha, setFecha] = useState(fechaIso());
  const [obs, setObs] = useState('');
  const [lineas, setLineas] = useState<Linea[]>([lineaNueva()]);
  const [error, setError] = useState('');
  const [enviando, setEnviando] = useState(false);
  const stock = useStock(origen || TODAS);
  const disponible = useMemo(() => new Map((stock.data ?? []).map((p) => [p.codigo, p])), [stock.data]);

  useEffect(() => { if (!destinos.some((b) => b.codigo === destino)) setDestino(destinos[0]?.codigo ?? ''); }, [destinos, destino]);

  const cambiarLinea = (clave: number, cambio: Partial<Linea>) => setLineas((ls) => ls.map((l) => (l.clave === clave ? { ...l, ...cambio } : l)));

  async function enviar(e: FormEvent) {
    e.preventDefault();
    const llenas = lineas.filter((l) => l.codigo.trim() || l.cantidad);
    if (!origen || !destino) { setError('Elija de qué bodega sale la mercancía y a cuál llega.'); return; }
    if (llenas.length === 0) { setError('Agregue al menos un producto al traslado.'); return; }
    if (llenas.some((l) => !l.codigo.trim() || !(Number(l.cantidad) > 0))) { setError('A una línea le falta el producto o una cantidad mayor que 0. Complétela o quítela.'); return; }
    setError('');
    setEnviando(true);
    try {
      const r = await api.post<{ mensaje: string; id: number }>('/traslados', {
        origen, destino, fecha, observaciones: obs.trim(),
        lineas: llenas.map((l) => ({ codigo: l.codigo.trim().toUpperCase(), cantidad: Number(l.cantidad) }))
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
    <Bloque titulo="Nuevo traslado">
      <form onSubmit={enviar} className="formulario" id="form-traslado">
        <div className="rejilla">
          <Campo etiqueta="Bodega de origen" id="tr-origen">
            <select id="tr-origen" value={origen} onChange={(e) => setOrigen(e.target.value)} required>
              {registrables.map((b) => <option key={b.codigo} value={b.codigo}>{b.nombre}</option>)}
            </select>
          </Campo>
          <Campo etiqueta="Bodega de destino" id="tr-destino">
            <select id="tr-destino" value={destino} onChange={(e) => setDestino(e.target.value)} required>
              {destinos.length === 0 && <option value="">No hay otra bodega activa</option>}
              {destinos.map((b) => <option key={b.codigo} value={b.codigo}>{b.nombre}</option>)}
            </select>
          </Campo>
          <Campo etiqueta="Fecha de envío" id="tr-fecha">
            <input id="tr-fecha" type="date" value={fecha} max={fechaIso()} onChange={(e) => setFecha(e.target.value)} required />
          </Campo>
          <Campo etiqueta="Observaciones del traslado" id="tr-obs" ancho>
            <textarea id="tr-obs" rows={2} maxLength={250} value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Opcional: remisión, transportador, motivo…" />
          </Campo>
        </div>

        <h3 className="subtitulo">Productos</h3>
        <ol className="lineas-traslado">
          {lineas.map((l, i) => {
            const p = disponible.get(l.codigo.trim().toUpperCase());
            return (
              <li key={l.clave} className="linea-traslado" data-linea={i + 1}>
                <Campo etiqueta={`Producto ${i + 1}`} id={`tr-codigo-${l.clave}`}>
                  <SelectorProducto id={`tr-codigo-${l.clave}`} valor={l.codigo} alCambiar={(v) => cambiarLinea(l.clave, { codigo: v })} bodega={origen || undefined} />
                </Campo>
                <Campo etiqueta={`Unidades a trasladar ${i + 1}`} id={`tr-cant-${l.clave}`} ayuda={p ? `Disponible en origen: ${fmtNum(p.cantidad)} ${p.unidad}` : undefined}>
                  <input id={`tr-cant-${l.clave}`} type="number" min="0.01" step="0.01" inputMode="decimal" value={l.cantidad}
                    onChange={(e) => cambiarLinea(l.clave, { cantidad: e.target.value })} required aria-describedby={p ? `tr-cant-${l.clave}-ayuda` : undefined} />
                </Campo>
                <button type="button" className="boton boton-texto boton-chico" onClick={() => setLineas((ls) => (ls.length > 1 ? ls.filter((x) => x.clave !== l.clave) : [lineaNueva()]))}
                  aria-label={`Quitar el producto ${i + 1}`}>Quitar</button>
              </li>
            );
          })}
        </ol>
        <div className="acciones">
          <button type="button" className="boton boton-secundario boton-chico" onClick={() => setLineas((ls) => [...ls, lineaNueva()])} disabled={lineas.length >= 100}>+ Agregar producto</button>
          {/* Cada lectura agrega el producto o le suma 1 */}
          <BotonEscanear continuo texto="Escanear productos" titulo="Escanear productos del traslado" ayuda="Cada lectura agrega el producto o le suma 1 a su cantidad."
            alProducto={(p) => { const r = sumarLectura(lineas, p.codigo, lineaNueva); setLineas(r.lineas); return `${p.nombre} · ${r.mensaje}`; }} />
        </div>
        {error && <Mensaje tipo="error">{error}</Mensaje>}
        <div className="acciones">
          <button type="submit" className="boton boton-principal" disabled={enviando || destinos.length === 0}>Enviar traslado</button>
          <button type="button" className="boton boton-secundario" onClick={alTerminar}>Cancelar</button>
        </div>
        <p className="texto-ayuda">Al enviar, la mercancía sale de la bodega de origen y queda en camino hasta que la otra bodega la reciba.</p>
      </form>
    </Bloque>
  );
}

// ---------- Pantalla ----------

export function Traslados() {
  const { puede } = useSesion();
  const { bodega: bodegaTrabajo, bodegas, registrables } = useBodega();
  // «Buscar» y «Estado» a la vista; bodega y fechas en «Más filtros». Todo queda en la
  // dirección; la bodega, si no se elige otra, es la bodega de trabajo del menú (como antes)
  const { filtros: f, cambiar, quitar } = useFiltrosDireccion({ texto: '', estado: '', bodega: bodegaTrabajo, periodo: '', desde: '', hasta: '' });
  const periodo = leerPeriodo(f.periodo, '');
  const rango = rangoDe(periodo, f.desde, f.hasta);
  const consulta = { texto: f.texto, estado: f.estado, bodega: f.bodega, desde: rango.desde, hasta: rango.hasta };
  const sugerencias = [
    f.estado && 'elija otro estado', f.bodega !== bodegaTrabajo && 'elija otra bodega', periodo && 'elija otras fechas'
  ].filter((x): x is string => !!x);
  const plegados = [f.bodega !== bodegaTrabajo, periodo].filter(Boolean).length;
  const [nuevo, setNuevo] = useState(false);
  const [abierto, setAbierto] = useState<number | null>(null);
  // El buscador abre un traslado (?traslado=T-000005)
  useAbrirDesdeDireccion('traslado', (numero) => { const n = numeroDocumento(numero); if (n !== null) setAbierto(n); });
  const q = useQuery({
    queryKey: claves.traslados(consulta),
    queryFn: async () => (await api.get<{ traslados: Traslado[] }>('/traslados', consulta)).traslados,
    placeholderData: keepPreviousData
  });
  const puedeEnviar = puede('ADMIN', 'BODEGA') && registrables.length > 0 && bodegas.filter((b) => b.activo).length > 1;
  const lista = q.data ?? [];

  return (
    <Pagina titulo="Traslados" guia="traslados"
      descripcion="Mercancía que pasa de una bodega a otra. Primero se envía y queda [[en camino|en-camino]]; después la otra bodega la recibe."
      acciones={puedeEnviar && !nuevo ? <button type="button" className="boton boton-principal" onClick={() => setNuevo(true)}>Nuevo traslado</button> : undefined}>
      {nuevo && <NuevoTraslado alTerminar={() => setNuevo(false)} />}

      <Bloque titulo="Traslados registrados" acciones={<button type="button" className="boton boton-secundario boton-chico" onClick={() => void q.refetch()}>Actualizar</button>}>
        <BarraLista hayFiltros={sugerencias.length > 0 || f.texto !== ''} alQuitar={quitar} elegidosPlegados={plegados}
          buscar={<CajaBuscar id="tf-texto" valor={f.texto} alCambiar={(texto) => cambiar({ texto })} ejemplo="Número, bodega o producto"
            queBusca="Busca por el número del traslado, las bodegas, un producto o las observaciones." />}
          visibles={
            <Campo etiqueta="Estado" id="tf-estado">
              <select id="tf-estado" value={f.estado} onChange={(e) => cambiar({ estado: e.target.value })}>
                <option value="">Todos</option>
                <option value="EN_TRANSITO">En camino</option>
                <option value="RECIBIDO">Recibidos</option>
                <option value="ANULADO">Anulados</option>
              </select>
            </Campo>
          }
          plegados={<>
            <Campo etiqueta="Bodega (origen o destino)" id="tf-bodega">
              <select id="tf-bodega" value={f.bodega} onChange={(e) => cambiar({ bodega: e.target.value })}>
                <option value={TODAS}>Todas las bodegas</option>
                {bodegas.map((b) => <option key={b.codigo} value={b.codigo}>{b.nombre}</option>)}
              </select>
            </Campo>
            <FechasRapidas id="tf-fechas" leyenda="Fecha del envío" opcional periodo={periodo} desde={f.desde} hasta={f.hasta} max={fechaIso()}
              alCambiar={(x) => cambiar({ periodo: x.periodo, desde: x.desde, hasta: x.hasta })} />
          </>} />

        {q.isPending ? <Cargando texto="Cargando traslados…" /> : q.isError ? <Mensaje tipo="error">{textoError(q.error)}</Mensaje> : (
          <ResultadoLista cantidad={lista.length} singular="traslado" plural="traslados" limite={500} texto={f.texto}
            sugerencias={sugerencias} queBusca="el número, una bodega o un producto" alQuitar={quitar}
            vacio={<Mensaje tipo="info">{puedeEnviar ? 'Todavía no hay traslados. Para pasar mercancía a otra bodega, toque «Nuevo traslado».'
              : 'Todavía no hay traslados. Sirven para pasar mercancía de una bodega a otra, así que primero debe haber al menos dos bodegas.'}</Mensaje>} />
        )}
        {!q.isPending && !q.isError && lista.length > 0 && (
          <>
            <div className="tabla-marco" role="region" aria-label="Traslados registrados" tabIndex={0}>
              <table className="tabla tabla-apilable" id="tabla-traslados">
                <caption className="solo-lectores">Traslados registrados</caption>
                <thead>
                  <tr><th scope="col">Número</th><th scope="col">Fecha</th><th scope="col">Origen</th><th scope="col">Destino</th>
                    <th scope="col" className="num">Productos</th><th scope="col" className="num">Unidades</th><th scope="col">Estado</th><th scope="col">Acciones</th></tr>
                </thead>
                <tbody>
                  {lista.map((t) => (
                    <tr key={t.id} data-traslado={t.numero}>
                      <td data-etiqueta="Número" className="celda-codigo">{t.numero}</td>
                      <td data-etiqueta="Fecha">{t.fecha}</td>
                      <td data-etiqueta="Origen">{t.origen.nombre}</td>
                      <td data-etiqueta="Destino">{t.destino.nombre}</td>
                      <td data-etiqueta="Productos" className="num">{fmtNum(t.productos)}</td>
                      <td data-etiqueta="Unidades" className="num">{fmtNum(t.unidades)}</td>
                      <td data-etiqueta="Estado"><EtiquetaTraslado estado={t.estado} /></td>
                      <td data-etiqueta="Acciones">
                        <div className="acciones-fila">
                          <button type="button" className="boton boton-chico boton-secundario" onClick={() => setAbierto(t.id)}>Ver</button>
                          {t.puedeRecibir && <button type="button" className="boton boton-chico boton-entrada" onClick={() => setAbierto(t.id)}>Recibir</button>}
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
      {abierto !== null && <DetalleTraslado id={abierto} alCerrar={() => setAbierto(null)} />}
    </Pagina>
  );
}
