// Reportes: historial por período (con exportación e impresión) y análisis del período.
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api/cliente';
import type { Analisis, MovimientoHistorial } from '../api/tipos';
import { useAvisos } from '../componentes/Avisos';
import { Cargando, Mensaje, textoError } from '../componentes/Mensaje';
import { Bloque, Campo, Pagina } from '../componentes/Pagina';
import { useSesion } from '../sesion/Sesion';
import { armarCsv, esEntrada, fechaIso, fechaLegible, fmtNum, textoTipo } from '../util/formato';
import { guardarArchivo } from '../api/cliente';
import { TODAS, useBodega } from '../bodega/BodegaActual';
import { rangoDe, type Periodo } from '../busqueda/fechas';
import { FechasRapidas } from '../busqueda/Filtros';

interface Filtros { desde: string; hasta: string; tipo: string; texto: string; bodega: string }
interface Historial { filas: MovimientoHistorial[]; filtros: Filtros }

function TablaHistorial({ filas }: { filas: MovimientoHistorial[] }) {
  return (
    <table className="tabla tabla-apilable" id="tabla-historial">
      <thead>
        <tr><th scope="col">Fecha</th><th scope="col">Bodega</th><th scope="col">Código</th><th scope="col">Producto</th><th scope="col">Tipo</th><th scope="col" className="num">Cantidad</th>
          <th scope="col">Motivo</th><th scope="col">Usuario</th><th scope="col">Observaciones</th></tr>
      </thead>
      <tbody>
        {filas.map((m, i) => (
          <tr key={i}>
            <td data-etiqueta="Fecha">{m.fecha}</td>
            <td data-etiqueta="Bodega">{m.bodega}</td>
            <td data-etiqueta="Código" className="celda-codigo">{m.codigo}</td>
            <td data-etiqueta="Producto">{m.producto}</td>
            <td data-etiqueta="Tipo" className={esEntrada(m.tipo) ? 'texto-entrada' : 'texto-salida'}>{textoTipo(m.tipo)}{m.traslado && <> · {m.traslado}</>}{m.recepcion && <> · {m.recepcion}</>}</td>
            <td data-etiqueta="Cantidad" className="num">{fmtNum(m.cantidad)}</td>
            <td data-etiqueta="Motivo">{m.motivo}</td>
            <td data-etiqueta="Usuario">{m.usuario}</td>
            <td data-etiqueta="Observaciones">{m.observaciones}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Versión limpia del reporte para imprimir o guardar como PDF. Solo se ve al imprimir. */
function AreaImpresion({ historial, autor }: { historial: Historial; autor: string }) {
  const { filas, filtros: f } = historial;
  const entradas = filas.filter((m) => esEntrada(m.tipo)).length;
  return createPortal(
    <div className="area-impresion" id="area-impresion">
      <h1>QASO SYSTEM — Reporte de movimientos</h1>
      <p>
        Período: <strong>{fechaLegible(f.desde)}</strong> a <strong>{fechaLegible(f.hasta)}</strong>. Bodega: {f.bodega === TODAS ? 'todas' : f.bodega}
        {f.tipo && <>. Tipo: {textoTipo(f.tipo)}</>}
        {f.texto && <>. Producto: {f.texto}</>}
      </p>
      <p>{filas.length} movimientos ({entradas} de entrada y {filas.length - entradas} de salida). Generado por {autor} el {fechaLegible(fechaIso())}.</p>
      <TablaHistorial filas={filas} />
    </div>,
    document.body
  );
}

function ResultadoAnalisis({ r, f }: { r: Analisis; f: Filtros }) {
  const maximo = r.top[0]?.movimientos ?? 1;
  const tot = r.grupos.reduce((a, g) => ({ p: a.p + g.productos, n: a.n + g.normales, b: a.b + g.stockBajo, s: a.s + g.sinStock }), { p: 0, n: 0, b: 0, s: 0 });
  return (
    <div className="analisis" id="resultado-analisis">
      <h3 className="subtitulo">Productos con más movimientos del {fechaLegible(f.desde)} al {fechaLegible(f.hasta)}</h3>
      {r.top.length === 0 ? <Mensaje tipo="aviso">No hubo movimientos en ese período.</Mensaje> : (
        <div className="tabla-marco" role="region" aria-label="Productos con más movimientos" tabIndex={0}>
          <table className="tabla" id="tabla-ranking">
            <thead><tr><th scope="col">Puesto</th><th scope="col">Código</th><th scope="col">Producto</th><th scope="col" className="col-barra">Movimientos</th><th scope="col" className="num">Entró</th><th scope="col" className="num">Salió</th></tr></thead>
            <tbody>
              {r.top.map((p, i) => (
                <tr key={p.codigo}>
                  <td>{i + 1}</td>
                  <td className="celda-codigo">{p.codigo}</td>
                  <td>{p.nombre}{!p.activo && <span className="etiqueta-estado estado-inactivo">Inactivo</span>}</td>
                  <td>
                    <div className="barra-fila">
                      <span className="barra-pista" aria-hidden="true"><span className="barra" style={{ width: `${Math.max(2, Math.round((p.movimientos / maximo) * 100))}%` }} /></span>
                      <strong>{p.movimientos}</strong>
                    </div>
                  </td>
                  <td className="num">{fmtNum(p.entradas)} {p.unidad}</td>
                  <td className="num">{fmtNum(p.salidas)} {p.unidad}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {r.productosConMovimiento > r.top.length && <p className="texto-ayuda">Se muestran los 10 primeros de {r.productosConMovimiento} productos con movimiento.</p>}

      <h3 className="subtitulo">Estado actual por grupo (productos activos)</h3>
      {r.grupos.length === 0 ? <Mensaje tipo="aviso">No hay productos activos.</Mensaje> : (
        <div className="tabla-marco" role="region" aria-label="Estado por grupo" tabIndex={0}>
          <table className="tabla" id="tabla-grupos">
            <thead><tr><th scope="col">Grupo</th><th scope="col" className="num">Productos</th><th scope="col" className="num">Normales</th><th scope="col" className="num">Stock bajo</th><th scope="col" className="num">Sin stock</th></tr></thead>
            <tbody>
              {r.grupos.map((g) => (
                <tr key={g.grupo}>
                  <td>{g.grupo}</td><td className="num">{g.productos}</td><td className="num">{g.normales}</td>
                  <td className="num">{g.stockBajo ? <span className="etiqueta-estado estado-bajo">{g.stockBajo}</span> : 0}</td>
                  <td className="num">{g.sinStock ? <span className="etiqueta-estado estado-sin">{g.sinStock}</span> : 0}</td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr><th scope="row">Total</th><td className="num">{tot.p}</td><td className="num">{tot.n}</td><td className="num">{tot.b}</td><td className="num">{tot.s}</td></tr></tfoot>
          </table>
        </div>
      )}
    </div>
  );
}

export function Reportes() {
  const { sesion } = useSesion();
  const { bodega: bodegaTrabajo, bodegas } = useBodega();
  const avisar = useAvisos();
  // Fechas con un toque; por defecto, los últimos 30 días. Con «Otras fechas», los calendarios
  const [periodo, setPeriodo] = useState<Periodo>('30');
  const [otras, setOtras] = useState({ desde: '', hasta: '' });
  const [base, setF] = useState<Omit<Filtros, 'desde' | 'hasta'>>({ tipo: '', texto: '', bodega: bodegaTrabajo });
  const f: Filtros = { ...base, ...rangoDe(periodo, otras.desde, otras.hasta) };
  useEffect(() => { setF((x) => ({ ...x, bodega: bodegaTrabajo })); }, [bodegaTrabajo]);
  const [historial, setHistorial] = useState<Historial | null>(null);
  const [cargandoH, setCargandoH] = useState(false);
  const [errorH, setErrorH] = useState('');
  const [analisis, setAnalisis] = useState<{ r: Analisis; f: Filtros } | null>(null);
  const [cargandoA, setCargandoA] = useState(false);
  const [errorA, setErrorA] = useState('');
  const cambiar = (k: keyof typeof base) => (e: { target: { value: string } }) => setF({ ...base, [k]: e.target.value });

  async function consultar(): Promise<MovimientoHistorial[] | null> {
    if (!f.desde || !f.hasta) { setErrorH('Elija la fecha de inicio y la de fin.'); return null; }
    setErrorH(''); setCargandoH(true);
    try {
      const r = await api.get<{ movimientos: MovimientoHistorial[] }>('/movimientos', { desde: f.desde, hasta: f.hasta, tipo: f.tipo, texto: f.texto.trim(), bodega: f.bodega });
      setHistorial({ filas: r.movimientos, filtros: { ...f, texto: f.texto.trim() } });
      return r.movimientos;
    } catch (e) {
      setErrorH(textoError(e));
      return null;
    } finally {
      setCargandoH(false);
    }
  }

  async function descargar() {
    const filas = await consultar();
    if (!filas) return;
    if (filas.length === 0) { setErrorH('No hubo movimientos entre esas fechas: no hay nada que descargar. Elija otras fechas.'); return; }
    const csv = armarCsv(['Fecha', 'Bodega', 'Código', 'Producto', 'Tipo', 'Traslado', 'Recepción', 'Cantidad', 'Motivo', 'Usuario', 'Observaciones'],
      filas.map((m) => [m.fecha, m.bodega, m.codigo, m.producto, m.tipo, m.traslado, m.recepcion, m.cantidad, m.motivo, m.usuario, m.observaciones]));
    guardarArchivo(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `Reporte_Movimientos_${f.bodega}_${f.desde}_${f.hasta}.csv`);
    avisar('Reporte descargado.');
  }

  function imprimir() {
    if (!historial || historial.filas.length === 0) { avisar('Primero genere el reporte para tener datos que imprimir.', 'aviso'); return; }
    window.print();
  }

  async function analizar() {
    if (!f.desde || !f.hasta) { setErrorA('Elija la fecha de inicio y la de fin.'); return; }
    setErrorA(''); setCargandoA(true);
    try { setAnalisis({ r: await api.get<Analisis>('/analisis', { desde: f.desde, hasta: f.hasta, bodega: f.bodega }), f: { ...f } }); }
    catch (e) { setErrorA(textoError(e)); }
    finally { setCargandoA(false); }
  }

  return (
    <Pagina titulo="Reportes" guia="reportes" descripcion="Todos los movimientos entre dos fechas y los productos que más se movieron.">
      <Bloque titulo="Historial de movimientos">
        <div className="rejilla">
          <FechasRapidas id="rep-fechas" leyenda="Fechas" periodo={periodo} desde={otras.desde} hasta={otras.hasta}
            alCambiar={(x) => { setPeriodo(x.periodo); setOtras({ desde: x.desde, hasta: x.hasta }); }} />
          <Campo etiqueta="Tipo" id="rep-tipo">
            <select id="rep-tipo" value={f.tipo} onChange={cambiar('tipo')}>
              <option value="">Todos los movimientos</option>
              <option value="INGRESO">Solo entradas</option>
              <option value="SALIDA">Solo salidas</option>
              <option value="AJUSTE_POSITIVO">Solo ajustes positivos</option>
              <option value="AJUSTE_NEGATIVO">Solo ajustes negativos</option>
              <option value="TRASLADO_SALIDA">Solo traslados que salen</option>
              <option value="TRASLADO_ENTRADA">Solo traslados que entran</option>
            </select>
          </Campo>
          <Campo etiqueta="Bodega" id="rep-bodega">
            <select id="rep-bodega" value={f.bodega} onChange={cambiar('bodega')}>
              <option value={TODAS}>Todas las bodegas</option>
              {bodegas.map((b) => <option key={b.codigo} value={b.codigo}>{b.nombre}{b.activo ? '' : ' (inactiva)'}</option>)}
            </select>
          </Campo>
          <Campo etiqueta="Producto (código o nombre)" id="rep-producto">
            <input id="rep-producto" value={f.texto} onChange={cambiar('texto')} maxLength={100} placeholder="Todos" autoComplete="off" />
          </Campo>
        </div>
        <div className="acciones">
          <button type="button" className="boton boton-principal" onClick={() => void consultar()}>Generar reporte</button>
          <button type="button" className="boton boton-secundario" onClick={() => void descargar()}>Descargar para Excel</button>
          <button type="button" className="boton boton-secundario" onClick={imprimir}>Imprimir o guardar PDF</button>
        </div>
        <div aria-live="polite">
          {cargandoH && <Cargando texto="Consultando movimientos…" />}
          {errorH && <Mensaje tipo="aviso">{errorH}</Mensaje>}
          {historial && !cargandoH && !errorH && (historial.filas.length === 0
            ? <Mensaje tipo="aviso">No hubo movimientos entre esas fechas. Elija otras fechas o quite los filtros.</Mensaje>
            : <><p className="texto-ayuda">Se encontraron {historial.filas.length} movimientos.</p><div className="tabla-marco" role="region" aria-label="Historial de movimientos" tabIndex={0}><TablaHistorial filas={historial.filas} /></div></>)}
        </div>
      </Bloque>

      <Bloque titulo="Análisis del período">
        <p className="texto-ayuda">Usa las fechas y la bodega elegidas arriba. Muestra los productos con más movimientos y el estado actual de cada grupo (con el total de la empresa). Con todas las bodegas no se cuentan los traslados.</p>
        <div className="acciones">
          <button type="button" className="boton boton-principal" onClick={() => void analizar()}>Generar análisis</button>
        </div>
        {cargandoA && <Cargando texto="Calculando…" />}
        {errorA && <Mensaje tipo="aviso">{errorA}</Mensaje>}
        {analisis && !cargandoA && <ResultadoAnalisis r={analisis.r} f={analisis.f} />}
      </Bloque>

      {historial && historial.filas.length > 0 && <AreaImpresion historial={historial} autor={sesion?.nombre || sesion?.usuario || ''} />}
    </Pagina>
  );
}
