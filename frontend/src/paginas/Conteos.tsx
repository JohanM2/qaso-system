// Conteo físico con escáner: se abre el conteo de una bodega, se escanean los productos
// (cada lectura suma 1; también se escribe la cantidad) y un ADMIN lo aplica: cada diferencia con el
// stock queda como ajuste con motivo «Conteo físico». Conteo a ciegas: mientras está abierto, solo el
// ADMIN ve el stock del sistema y las diferencias.
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { api } from '../api/cliente';
import { invalidarInventario } from '../api/consultas';
import type { Conteo, DetalleConteo, EstadoConteo, LineaConteo } from '../api/tipos';
import { TODAS, useBodega } from '../bodega/BodegaActual';
import { BarraLista, CajaBuscar, ResultadoLista, useFiltrosDireccion } from '../busqueda/Filtros';
import { useAvisos } from '../componentes/Avisos';
import { Cargando, Mensaje, textoError } from '../componentes/Mensaje';
import { Bloque, Campo, Pagina } from '../componentes/Pagina';
import { SelectorProducto } from '../componentes/SelectorProducto';
import { Ventana } from '../componentes/Ventana';
import { Escaner } from '../escaner/Escaner';
import { fmtNum } from '../util/formato';

export const ESTADOS_CONTEO: Record<EstadoConteo, string> = { ABIERTO: 'Abierto', APLICADO: 'Aplicado', ANULADO: 'Anulado' };
const CLASE_ESTADO: Record<EstadoConteo, string> = { ABIERTO: 'estado-bajo', APLICADO: 'estado-normal', ANULADO: 'estado-inactivo' };

export function EtiquetaConteo({ estado }: { estado: EstadoConteo }) {
  return <span className={'etiqueta-estado ' + CLASE_ESTADO[estado]}>{ESTADOS_CONTEO[estado]}</span>;
}

const rutaConteo = (numero: string) => '/conteos/' + encodeURIComponent(numero);

/** Texto de una diferencia: +2, −3 o «Coincide». */
export function textoDiferencia(d: number | null): string {
  if (d === null) return '';
  if (d === 0) return 'Coincide';
  return (d > 0 ? '+' : '−') + fmtNum(Math.abs(d));
}

const FILTROS_CONTEOS = ['texto', 'estado', 'bodega'] as const;

export function Conteos() {
  const [params, setParams] = useSearchParams();
  const numero = params.get('conteo');
  const nuevo = params.get('nuevo') === '1';
  // Abrir un conteo o el formulario conserva los filtros de la lista: al volver, siguen ahí
  const ir = (cambio: Record<string, string>) => setParams((p) => {
    const n = new URLSearchParams(cambio);
    for (const k of FILTROS_CONTEOS) { const v = p.get(k); if (v !== null && !n.has(k)) n.set(k, v); }
    return n;
  }, { replace: false });

  if (numero) return <DetalleDeConteo numero={numero} alVolver={() => ir({})} />;
  return (
    <Pagina titulo="Conteo físico" guia="conteos"
      descripcion="Cuente la mercancía de una bodega con la cámara del celular o con un lector. Un administrador revisa las [[diferencias|diferencia]] y las aplica como [[ajustes|ajuste]].">
      {nuevo ? <NuevoConteo alCrear={(n) => ir({ conteo: n })} alCancelar={() => ir({})} /> : <ListaConteos alAbrir={(n) => ir({ conteo: n })} alNuevo={() => ir({ nuevo: '1' })} />}
    </Pagina>
  );
}

function ListaConteos({ alAbrir, alNuevo }: { alAbrir(n: string): void; alNuevo(): void }) {
  const { registrables, bodegas } = useBodega();
  // «Buscar» y «Estado» a la vista; la bodega en «Más filtros»
  const { filtros: f, cambiar, quitar } = useFiltrosDireccion({ texto: '', estado: '', bodega: TODAS });
  const sugerencias = [f.estado && 'elija otro estado', f.bodega !== TODAS && 'elija otra bodega'].filter((x): x is string => !!x);
  const q = useQuery({
    queryKey: ['conteos', f.texto, f.estado, f.bodega],
    queryFn: async () => (await api.get<{ conteos: Conteo[] }>('/conteos', f)).conteos,
    placeholderData: keepPreviousData
  });
  return (
    <Bloque titulo="Conteos" acciones={registrables.length > 0 && <button type="button" className="boton boton-principal" onClick={alNuevo}>Nuevo conteo</button>}>
      <BarraLista hayFiltros={sugerencias.length > 0 || f.texto !== ''} alQuitar={quitar} elegidosPlegados={f.bodega !== TODAS ? 1 : 0}
        buscar={<CajaBuscar id="cf-texto" valor={f.texto} alCambiar={(texto) => cambiar({ texto })} ejemplo="Número, bodega u observaciones"
          queBusca="Busca por el número del conteo, la bodega o las observaciones." />}
        visibles={
          <Campo etiqueta="Estado" id="cf-filtro-estado">
            <select id="cf-filtro-estado" value={f.estado} onChange={(e) => cambiar({ estado: e.target.value })}>
              <option value="">Todos</option>
              {(Object.keys(ESTADOS_CONTEO) as EstadoConteo[]).map((k) => <option key={k} value={k}>{ESTADOS_CONTEO[k]}</option>)}
            </select>
          </Campo>
        }
        plegados={
          <Campo etiqueta="Bodega" id="cf-filtro-bodega">
            <select id="cf-filtro-bodega" value={f.bodega} onChange={(e) => cambiar({ bodega: e.target.value })}>
              <option value={TODAS}>Todas las bodegas</option>
              {bodegas.map((b) => <option key={b.codigo} value={b.codigo}>{b.nombre}</option>)}
            </select>
          </Campo>
        } />
      {q.isPending ? <Cargando /> : q.isError ? <Mensaje tipo="error">{textoError(q.error)}</Mensaje> : (
        <ResultadoLista cantidad={q.data.length} singular="conteo" plural="conteos" limite={200} texto={f.texto}
          sugerencias={sugerencias} queBusca="el número, la bodega o las observaciones" alQuitar={quitar}
          vacio={<Mensaje tipo="info">{registrables.length > 0 ? 'Todavía no hay conteos. Toque «Nuevo conteo» para contar la mercancía de una bodega.' : 'Todavía no hay conteos.'}</Mensaje>} />
      )}
      {!q.isPending && !q.isError && q.data.length > 0 && (
        <div className="tabla-marco" role="region" aria-label="Lista de conteos" tabIndex={0}>
          <table className="tabla tabla-apilable" id="tabla-conteos">
            <thead><tr><th scope="col">Número</th><th scope="col">Bodega</th><th scope="col">Estado</th><th scope="col">Abierto</th><th scope="col" className="num">Productos</th><th scope="col" className="num">Lecturas</th><th scope="col">Acciones</th></tr></thead>
            <tbody>
              {q.data.map((c) => (
                <tr key={c.id}>
                  <td data-etiqueta="Número" className="celda-codigo">{c.numero}</td>
                  <td data-etiqueta="Bodega">{c.bodega.nombre}</td>
                  <td data-etiqueta="Estado"><EtiquetaConteo estado={c.estado} /></td>
                  <td data-etiqueta="Abierto">{c.abierto} · {c.abiertoPor}</td>
                  <td data-etiqueta="Productos" className="num">{fmtNum(c.productos)}</td>
                  <td data-etiqueta="Lecturas" className="num">{fmtNum(c.lecturas)}</td>
                  <td data-etiqueta="Acciones">
                    <button type="button" className="boton boton-secundario boton-chico" onClick={() => alAbrir(c.numero)}>{c.puedeContar ? 'Contar' : 'Ver'}<span className="solo-lectores"> {c.numero}</span></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Bloque>
  );
}

function NuevoConteo({ alCrear, alCancelar }: { alCrear(n: string): void; alCancelar(): void }) {
  const cliente = useQueryClient();
  const avisar = useAvisos();
  const { bodega: trabajo, registrables } = useBodega();
  const [bodega, setBodega] = useState(registrables.some((b) => b.codigo === trabajo) ? trabajo : registrables[0]?.codigo ?? '');
  const [obs, setObs] = useState('');
  const [error, setError] = useState('');
  const [enviando, setEnviando] = useState(false);

  async function crear(e: FormEvent) {
    e.preventDefault();
    setEnviando(true);
    setError('');
    try {
      const r = await api.post<{ numero: string; mensaje: string }>('/conteos', { bodega, observaciones: obs.trim() });
      await cliente.invalidateQueries({ queryKey: ['conteos'] });
      avisar(r.mensaje);
      alCrear(r.numero);
    } catch (err) {
      setError(textoError(err));
      setEnviando(false);
    }
  }

  return (
    <Bloque titulo="Nuevo conteo">
      <form className="formulario" onSubmit={crear} id="form-conteo">
        <div className="rejilla">
          <Campo etiqueta="Bodega a contar" id="cf-bodega">
            <select id="cf-bodega" value={bodega} onChange={(e) => setBodega(e.target.value)} required>
              {registrables.map((b) => <option key={b.codigo} value={b.codigo}>{b.nombre}</option>)}
            </select>
          </Campo>
          <Campo etiqueta="Observaciones" id="cf-obs" ancho>
            <textarea id="cf-obs" rows={2} maxLength={250} value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Opcional: cierre de mes, estante, responsable…" />
          </Campo>
        </div>
        {error && <Mensaje tipo="error">{error}</Mensaje>}
        <div className="acciones">
          <button type="submit" className="boton boton-principal" disabled={enviando || !bodega}>Abrir conteo</button>
          <button type="button" className="boton boton-secundario" onClick={alCancelar}>Cancelar</button>
        </div>
        <p className="texto-ayuda">Mientras el conteo está abierto, la bodega sigue funcionando. Lo ideal es contar cuando no haya entradas ni salidas, porque al aplicar se compara con el stock de ese momento.</p>
      </form>
    </Bloque>
  );
}

function DetalleDeConteo({ numero, alVolver }: { numero: string; alVolver(): void }) {
  const cliente = useQueryClient();
  const avisar = useAvisos();
  const q = useQuery({ queryKey: ['conteo', numero], queryFn: async () => (await api.get<{ conteo: DetalleConteo }>(rutaConteo(numero))).conteo });
  const [escaneando, setEscaneando] = useState(false);
  const [leido, setLeido] = useState('');
  const [cantidad, setCantidad] = useState('');
  const [mensaje, setMensaje] = useState<{ tipo: 'exito' | 'error'; texto: string } | null>(null);
  const [aplicando, setAplicando] = useState(false);
  const [anulando, setAnulando] = useState(false);
  const c = q.data;
  const recargar = () => cliente.invalidateQueries({ queryKey: ['conteo', numero] });

  async function registrarLectura(valor: string, cant?: string): Promise<string> {
    const r = await api.post<{ mensaje: string }>(rutaConteo(numero) + '/lecturas', cant ? { valor, cantidad: Number(cant) } : { valor });
    await recargar();
    return r.mensaje;
  }

  async function enviarLectura(e: FormEvent) {
    e.preventDefault();
    if (!leido.trim()) return;
    try {
      setMensaje({ tipo: 'exito', texto: await registrarLectura(leido.trim(), cantidad.trim()) });
      setLeido('');
      setCantidad('');
    } catch (err) {
      setMensaje({ tipo: 'error', texto: textoError(err) });
    }
  }

  let cuerpo;
  if (q.isPending) cuerpo = <Cargando texto="Cargando conteo…" />;
  else if (q.isError) cuerpo = <Mensaje tipo="error">{textoError(q.error)}</Mensaje>;
  else if (c) {
    cuerpo = (
      <>
        <Bloque>
          <p className="ficha-datos">
            <EtiquetaConteo estado={c.estado} />
            <span>Bodega <strong>{c.bodega.nombre}</strong></span>
            <span>Abierto el {c.abierto} por <strong>{c.abiertoPor}</strong></span>
            {c.estado === 'APLICADO' && <span>Aplicado el {c.aplicado} por <strong>{c.aplicadoPor}</strong></span>}
            {c.estado === 'ANULADO' && <span>Anulado el {c.anulado} por <strong>{c.anuladoPor}</strong></span>}
          </p>
          {c.observaciones && <p><strong>Observaciones:</strong> {c.observaciones}</p>}
          {c.estado === 'ANULADO' && <Mensaje tipo="aviso">Motivo de la anulación: {c.motivoAnulacion}. El inventario no cambió.</Mensaje>}
          {c.estado === 'ABIERTO' && !c.veStock && (
            <Mensaje tipo="info">Conteo a ciegas: cuente lo que hay en la bodega. El stock del sistema y las diferencias solo los ve un administrador.</Mensaje>
          )}
          <dl className="cifras">
            <div><dt>Productos contados</dt><dd>{fmtNum(c.productos)}</dd></div>
            <div><dt>Lecturas</dt><dd>{fmtNum(c.lecturas)}</dd></div>
            {c.resumen && <div><dt>Coinciden</dt><dd>{fmtNum(c.resumen.coinciden)}</dd></div>}
            {c.resumen && <div><dt>Sobrantes</dt><dd>{fmtNum(c.resumen.sobrantes)} <small>(+{fmtNum(c.resumen.unidadesSobrantes)})</small></dd></div>}
            {c.resumen && <div><dt>Faltantes</dt><dd>{fmtNum(c.resumen.faltantes)} <small>(−{fmtNum(c.resumen.unidadesFaltantes)})</small></dd></div>}
          </dl>
        </Bloque>

        {c.puedeContar && (
          <Bloque titulo="Contar">
            <div className="acciones">
              <button type="button" className="boton boton-principal boton-grande boton-escanear" onClick={() => setEscaneando(true)}>
                <span className="icono-escanear" aria-hidden="true" />Escanear con la cámara
              </button>
            </div>
            <form className="fila-agregar" onSubmit={enviarLectura} id="form-lectura">
              <Campo etiqueta="Producto" id="cf-leido" ayuda="Escriba el nombre o el código. Con un lector USB, deje el cursor aquí: cada lectura suma 1.">
                {/* Conteo a ciegas, el stock solo se le muestra a quien ya lo ve (un administrador) */}
                <SelectorProducto id="cf-leido" valor={leido} alCambiar={setLeido} escaner={false} obligatorio={false} lector="enviar"
                  bodega={c.veStock ? c.bodega.codigo : undefined} describidoPor="cf-leido-ayuda" />
              </Campo>
              <Campo etiqueta="Cantidad (opcional)" id="cf-cantidad">
                <input id="cf-cantidad" type="number" min="0.01" step="0.01" inputMode="decimal" value={cantidad} onChange={(e) => setCantidad(e.target.value)} placeholder="1" />
              </Campo>
              <button type="submit" className="boton boton-secundario" disabled={!leido.trim()}>Sumar</button>
            </form>
            {mensaje && <Mensaje tipo={mensaje.tipo}>{mensaje.texto}</Mensaje>}
          </Bloque>
        )}

        <Bloque titulo="Productos contados">
          {c.lineas.length === 0 ? <Mensaje tipo="info">Todavía no se ha contado ningún producto.</Mensaje> : (
            <div className="tabla-marco" role="region" aria-label={`Productos del conteo ${c.numero}`} tabIndex={0}>
              <table className="tabla tabla-apilable" id="tabla-conteo">
                <thead>
                  <tr>
                    <th scope="col">Código</th><th scope="col">Producto</th><th scope="col" className="num">Contado</th><th scope="col" className="num">Lecturas</th>
                    {c.veStock && <th scope="col" className="num">{c.estado === 'ABIERTO' ? 'En sistema' : 'En sistema al aplicar'}</th>}
                    {c.veStock && <th scope="col" className="num">Diferencia</th>}
                    {c.puedeContar && <th scope="col">Acciones</th>}
                  </tr>
                </thead>
                <tbody>
                  {c.lineas.map((l) => <FilaConteo key={l.codigo} l={l} c={c} alCambiar={recargar} />)}
                </tbody>
              </table>
            </div>
          )}
        </Bloque>

        {c.estado === 'ABIERTO' && c.sinContar.length > 0 && (
          <Bloque titulo={`Con stock y sin contar (${c.sinContar.length})`}>
            <p className="texto-ayuda">Productos que según el sistema hay en {c.bodega.nombre} y aún no se han contado. Si no están, al aplicar puede tomarlos como 0.</p>
            <ul className="lista-bodegas" aria-label="Productos sin contar">
              {c.sinContar.map((s) => (
                <li key={s.codigo}><span>{s.codigo} · {s.nombre}</span>{s.enSistema !== null && <strong>{fmtNum(s.enSistema)} {s.unidad}</strong>}</li>
              ))}
            </ul>
          </Bloque>
        )}

        <div className="acciones">
          {c.puedeAplicar && <button type="button" className="boton boton-entrada" onClick={() => setAplicando(true)} disabled={c.lineas.length === 0 && c.sinContar.length === 0}>Aplicar conteo…</button>}
          {c.puedeAnular && <button type="button" className="boton boton-texto" onClick={() => setAnulando(true)}>Anular conteo</button>}
          <button type="button" className="boton boton-secundario" onClick={alVolver}>Volver a la lista</button>
        </div>

        {escaneando && (
          <Escaner titulo={`Contar ${c.bodega.nombre}`} continuo ayuda="Apunte a cada producto: cada lectura suma 1. El mismo código se vuelve a tomar después de 2 segundos."
            alLeer={(v) => registrarLectura(v)} alCerrar={() => setEscaneando(false)} />
        )}
        {aplicando && <AplicarConteo c={c} alCerrar={() => setAplicando(false)} alTerminar={async (texto) => { await invalidarInventario(cliente); await cliente.invalidateQueries({ queryKey: ['conteos'] }); await recargar(); setAplicando(false); avisar(texto); }} />}
        {anulando && <AnularConteo c={c} alCerrar={() => setAnulando(false)} alTerminar={async (texto) => { await cliente.invalidateQueries({ queryKey: ['conteos'] }); await recargar(); setAnulando(false); avisar(texto); }} />}
      </>
    );
  }
  return <Pagina titulo={c ? `Conteo ${c.numero}` : 'Conteo físico'}>{cuerpo}</Pagina>;
}

function FilaConteo({ l, c, alCambiar }: { l: LineaConteo; c: DetalleConteo; alCambiar(): Promise<unknown> }) {
  const [valor, setValor] = useState(String(l.cantidad));
  const [error, setError] = useState('');
  const ruta = rutaConteo(c.numero) + '/productos/' + encodeURIComponent(l.codigo);
  // Si otra persona (o el escáner) cambió la cantidad, se muestra la nueva
  const [visto, setVisto] = useState(l.cantidad);
  if (visto !== l.cantidad) { setVisto(l.cantidad); setValor(String(l.cantidad)); }

  async function guardar() {
    const n = Number(valor);
    if (valor.trim() === '' || !(n >= 0)) { setError('Escriba 0 o más.'); return; }
    if (n === l.cantidad) return;
    try { await api.put(ruta, { cantidad: n }); setError(''); await alCambiar(); } catch (e) { setError(textoError(e)); }
  }
  async function quitar() {
    try { await api.delete(ruta); await alCambiar(); } catch (e) { setError(textoError(e)); }
  }
  const dif = l.diferencia;
  return (
    <tr data-codigo={l.codigo}>
      <td data-etiqueta="Código" className="celda-codigo">{l.codigo}</td>
      <td data-etiqueta="Producto">{l.nombre}{!l.activo && <span className="etiqueta-estado estado-inactivo">Inactivo</span>}</td>
      <td data-etiqueta="Contado" className="num">
        {c.puedeContar ? (
          <>
            <label className="solo-lectores" htmlFor={'cf-cant-' + l.codigo}>Cantidad contada de {l.codigo}</label>
            <input id={'cf-cant-' + l.codigo} className="campo-copias" type="number" min="0" step="0.01" inputMode="decimal" value={valor}
              onChange={(e) => setValor(e.target.value)} onBlur={() => void guardar()}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void guardar(); } }} />
            {error && <small className="campo-ayuda campo-ayuda-error" role="alert">{error}</small>}
          </>
        ) : <>{fmtNum(l.cantidad)} {l.unidad}</>}
      </td>
      <td data-etiqueta="Lecturas" className="num">{fmtNum(l.lecturas)}</td>
      {c.veStock && <td data-etiqueta="En sistema" className="num">{l.enSistema === null ? '' : fmtNum(l.enSistema)}</td>}
      {c.veStock && <td data-etiqueta="Diferencia" className={'num ' + (dif === null || dif === 0 ? '' : dif > 0 ? 'texto-entrada' : 'texto-salida')}>{textoDiferencia(dif)}</td>}
      {c.puedeContar && (
        <td data-etiqueta="Acciones">
          <button type="button" className="boton boton-texto boton-chico" onClick={() => void quitar()} aria-label={`Quitar ${l.codigo} del conteo`}>Quitar</button>
        </td>
      )}
    </tr>
  );
}

function AplicarConteo({ c, alCerrar, alTerminar }: { c: DetalleConteo; alCerrar(): void; alTerminar(texto: string): Promise<void> }) {
  const [enCero, setEnCero] = useState(false);
  const [error, setError] = useState('');
  const [enviando, setEnviando] = useState(false);
  const conDiferencia = c.lineas.filter((l) => l.diferencia !== null && l.diferencia !== 0);

  async function aplicar() {
    setEnviando(true);
    setError('');
    try {
      const r = await api.post<{ mensaje: string }>(rutaConteo(c.numero) + '/aplicacion', { noContadosEnCero: enCero });
      await alTerminar(r.mensaje);
    } catch (e) {
      setError(textoError(e));
      setEnviando(false);
    }
  }

  return (
    <Ventana titulo={`Aplicar el conteo ${c.numero}`} alCerrar={alCerrar}>
      <div className="formulario">
        <p>Se compara lo contado ({c.lineas.length === 1 ? '1 producto' : `${fmtNum(c.lineas.length)} productos`}) con el stock de <strong>{c.bodega.nombre}</strong> en este momento. Cada diferencia queda como un ajuste con motivo <strong>Conteo físico</strong>.</p>
        {conDiferencia.length > 0
          ? <p>Con las cifras de ahora: {conDiferencia.length === 1 ? '1 ajuste' : `${conDiferencia.length} ajustes`} ({conDiferencia.map((l) => `${l.codigo} ${textoDiferencia(l.diferencia)}`).join(', ')}).</p>
          : <p>Con las cifras de ahora, todo lo contado coincide con el sistema.</p>}
        {c.sinContar.length > 0 && (
          <label className="casilla">
            <input type="checkbox" checked={enCero} onChange={(e) => setEnCero(e.target.checked)} />
            Tomar como 0 {c.sinContar.length === 1 ? 'el producto' : `los ${c.sinContar.length} productos`} con stock que no se contaron (se ajustan a 0)
          </label>
        )}
        <Mensaje tipo="aviso">Esta acción no se puede deshacer: los errores se corrigen con otro ajuste.</Mensaje>
        {error && <Mensaje tipo="error">{error}</Mensaje>}
        <div className="acciones">
          <button type="button" className="boton boton-entrada" onClick={() => void aplicar()} disabled={enviando} autoFocus>Aplicar conteo</button>
          <button type="button" className="boton boton-secundario" onClick={alCerrar}>Cancelar</button>
        </div>
      </div>
    </Ventana>
  );
}

function AnularConteo({ c, alCerrar, alTerminar }: { c: DetalleConteo; alCerrar(): void; alTerminar(texto: string): Promise<void> }) {
  const [motivo, setMotivo] = useState('');
  const [error, setError] = useState('');
  const [enviando, setEnviando] = useState(false);
  async function anular(e: FormEvent) {
    e.preventDefault();
    if (motivo.trim().length < 5) { setError('Explique por qué anula el conteo (al menos 5 letras).'); return; }
    setEnviando(true);
    try {
      const r = await api.post<{ mensaje: string }>(rutaConteo(c.numero) + '/anulacion', { motivo: motivo.trim() });
      await alTerminar(r.mensaje);
    } catch (err) {
      setError(textoError(err));
      setEnviando(false);
    }
  }
  return (
    <Ventana titulo={`Anular el conteo ${c.numero}`} alCerrar={alCerrar}>
      <form className="formulario" onSubmit={anular}>
        <Campo etiqueta="Motivo de la anulación" id="cf-motivo" ayuda="El stock no cambia. Escriba al menos 5 letras.">
          <textarea id="cf-motivo" rows={2} maxLength={250} value={motivo} onChange={(e) => setMotivo(e.target.value)} required autoFocus aria-describedby="cf-motivo-ayuda" />
        </Campo>
        {error && <Mensaje tipo="error">{error}</Mensaje>}
        <div className="acciones">
          <button type="submit" className="boton boton-peligro" disabled={enviando}>Confirmar anulación</button>
          <button type="button" className="boton boton-secundario" onClick={alCerrar}>Volver</button>
        </div>
      </form>
    </Ventana>
  );
}
