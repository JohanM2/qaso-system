// Panel: aviso de alertas al entrar, cifras de hoy, indicadores del período con su comparación,
// gráficas y la lista de productos en alerta.
import { lazy, Suspense } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useInvalidarInventario, usePanel, useResumen, useStock } from '../api/consultas';
import { EtiquetaEstado } from '../componentes/EtiquetaEstado';
import { Cargando, Mensaje, textoError } from '../componentes/Mensaje';
import { Bloque, Campo, Pagina } from '../componentes/Pagina';
import { claseEstado, enAlerta, estadoDe, fechaIso, fmtNum } from '../util/formato';
import { TODAS, useBodega } from '../bodega/BodegaActual';
import { gruposIndicadores, PERIODOS, textoRango } from '../panel/indicadores';
import { Tarjeta } from '../panel/Tarjeta';
import { PrimerosPasos } from '../ayuda/PrimerosPasos';
import { Termino } from '../ayuda/Termino';

// Las gráficas (Recharts) se descargan aparte, para que entrar a la aplicación siga siendo rápido
const GraficasPanel = lazy(() => import('../panel/Graficas').then((m) => ({ default: m.GraficasPanel })));

const esFecha = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);

/** Período elegido, guardado en la dirección (?periodo=90 o ?periodo=rango&desde=…&hasta=…) para poder compartirlo. */
function usePeriodo() {
  const [params, setParams] = useSearchParams();
  const pedido = params.get('periodo') ?? '';
  const periodo = PERIODOS.some((p) => p.valor === pedido) ? pedido : '30';
  const desde = params.get('desde') ?? '', hasta = params.get('hasta') ?? '';
  const error = periodo !== 'rango' ? '' : !esFecha(desde) || !esFecha(hasta) ? 'Seleccione las dos fechas del período.'
    : desde > hasta ? 'La fecha inicial no puede ser posterior a la final.' : '';
  const cambiar = (nuevo: Record<string, string>) => setParams(nuevo, { replace: true });
  return { periodo, desde, hasta, error, cambiar };
}

function IndicadoresPeriodo({ bodega, nombreBodega }: { bodega: string; nombreBodega: string }) {
  const { periodo, desde, hasta, error, cambiar } = usePeriodo();
  const consulta: Record<string, string> = periodo === 'rango' ? { bodega, desde, hasta } : { bodega, dias: periodo };
  const panel = usePanel(consulta, !error);
  const d = panel.data;

  return (
    <>
      <section className="bloque" aria-labelledby="titulo-indicadores">
        <header className="bloque-cabecera"><h2 id="titulo-indicadores">Indicadores del período</h2></header>
        <div className="bloque-cuerpo">
          <div className="panel-filtros">
            <Campo etiqueta="Período" id="panel-periodo">
              <select id="panel-periodo" value={periodo}
                onChange={(e) => cambiar(e.target.value === 'rango'
                  ? { periodo: 'rango', desde: d?.periodo.desde ?? '', hasta: d?.periodo.hasta ?? fechaIso() }
                  : { periodo: e.target.value })}>
                {PERIODOS.map((p) => <option key={p.valor} value={p.valor}>{p.texto}</option>)}
              </select>
            </Campo>
            {periodo === 'rango' && <>
              <Campo etiqueta="Desde" id="panel-desde">
                <input id="panel-desde" type="date" value={desde} max={hasta || fechaIso()} onChange={(e) => cambiar({ periodo, desde: e.target.value, hasta })} />
              </Campo>
              <Campo etiqueta="Hasta" id="panel-hasta">
                <input id="panel-hasta" type="date" value={hasta} min={desde} max={fechaIso()} onChange={(e) => cambiar({ periodo, desde, hasta: e.target.value })} />
              </Campo>
            </>}
          </div>
          <div aria-live="polite">
            {error && <Mensaje tipo="aviso">{error}</Mensaje>}
            {!error && panel.isError && <Mensaje tipo="error">{textoError(panel.error)}</Mensaje>}
            {d && !error && (
              <p className="panel-periodo" id="panel-rango">
                Del <strong>{textoRango(d.periodo.desde, d.periodo.hasta)}</strong> ({d.periodo.dias} {d.periodo.dias === 1 ? 'día' : 'días'}),
                comparado con el período anterior: {textoRango(d.periodo.anteriorDesde, d.periodo.anteriorHasta)}. Bodega: {nombreBodega}.
                {!d.verValores && ' Los valores en pesos solo los ve un administrador.'}
              </p>
            )}
          </div>
          {panel.isPending && !error ? <Cargando texto="Calculando indicadores…" /> : d && (
            <div className={'indicadores-cuerpo' + (panel.isPlaceholderData ? ' actualizando' : '')} aria-busy={panel.isFetching}>
              {gruposIndicadores(d).map((g) => (
                <section key={g.titulo} className="indicadores-grupo" aria-labelledby={`grupo-${g.titulo}`}>
                  <h3 id={`grupo-${g.titulo}`}>{g.titulo}</h3>
                  <ul className="indicadores">{g.indicadores.map((def) => <Tarjeta key={def.id} def={def} datos={d} />)}</ul>
                </section>
              ))}
            </div>
          )}
        </div>
      </section>
      {d && !error && (
        <div className={panel.isPlaceholderData ? 'actualizando' : ''}>
          <Suspense fallback={<Cargando texto="Preparando gráficas…" />}><GraficasPanel d={d} /></Suspense>
        </div>
      )}
    </>
  );
}

export function Panel() {
  const { bodega, nombre } = useBodega();
  const invalidar = useInvalidarInventario();
  const resumen = useResumen(bodega);
  // Las alertas usan el total de la empresa; lo «ya pedido» también es de toda la empresa
  const stock = useStock(bodega);
  const todas = useStock(TODAS);
  const pedido = new Map((todas.data ?? []).map((p) => [p.codigo, p.porRecibir ?? 0]));
  const r = resumen.data;
  const alertas = (stock.data ?? []).filter((p) => p.activo && enAlerta(p)).map((p) => ({ ...p, porRecibir: pedido.get(p.codigo) ?? p.porRecibir }));
  const total = r ? r.sinStock + r.stockBajo : 0;

  return (
    <Pagina titulo="Panel" guia="panel"
      descripcion={`Cómo está el inventario de ${nombre}. Las alertas de [[stock|stock]] suman todas las bodegas.`}
      acciones={<button type="button" className="boton boton-secundario" onClick={() => void invalidar()}>Actualizar</button>}>
      {resumen.isError && <Mensaje tipo="error">{textoError(resumen.error)}</Mensaje>}
      <PrimerosPasos />
      {r && total > 0 && (
        <Mensaje tipo="aviso" accion={<Link to="/inventario?vista=alertas" className="boton boton-chico boton-aviso">Ver en inventario</Link>}>
          <strong>{total === 1 ? '1 producto necesita atención:' : `${total} productos necesitan atención:`}</strong>{' '}
          {r.sinStock} sin stock y {r.stockBajo} con stock bajo.
        </Mensaje>
      )}

      {resumen.isPending ? <Cargando /> : r && (
        <dl className="tablero" aria-label="Cifras del inventario">
          <div><dt>Productos activos</dt><dd>{fmtNum(r.totalProductos)}</dd></div>
          <div><dt>Movimientos registrados</dt><dd>{fmtNum(r.totalMovimientos)}</dd></div>
          <div className="tablero-sin"><dt>Sin stock</dt><dd>{fmtNum(r.sinStock)}</dd></div>
          <div className="tablero-bajo"><dt>Stock bajo</dt><dd>{fmtNum(r.stockBajo)}</dd></div>
          <div><dt>Movimientos del último mes</dt><dd>{fmtNum(r.movimientosUltimoMes)}</dd></div>
          <div><dt>Productos inactivos</dt><dd>{fmtNum(r.inactivos)}</dd></div>
          <div><dt>Traslados en camino</dt><dd>{(r.trasladosEnTransito ?? 0) > 0
            ? <Link to="/traslados?estado=EN_TRANSITO">{fmtNum(r.trasladosEnTransito)}</Link> : fmtNum(r.trasladosEnTransito ?? 0)}</dd></div>
          <div><dt>Compras por recibir</dt><dd>{(r.ordenesPorRecibir ?? 0) > 0
            ? <Link to="/compras?estado=ABIERTAS">{fmtNum(r.ordenesPorRecibir)}</Link> : fmtNum(r.ordenesPorRecibir ?? 0)}</dd></div>
        </dl>
      )}

      <IndicadoresPeriodo bodega={bodega} nombreBodega={nombre} />

      <Bloque titulo="Alertas de stock">
        <p className="texto-ayuda">
          Productos que llegaron a su <Termino id="stock-minimo">stock mínimo</Termino> o se acabaron. «Ya pedido» es lo que
          está en <Termino id="por-recibir">órdenes de compra por recibir</Termino>, para no pedirlo dos veces.
        </p>
        {stock.isPending ? <Cargando /> : stock.isError ? <Mensaje tipo="error">{textoError(stock.error)}</Mensaje> : alertas.length === 0 ? (
          <Mensaje tipo="exito">Ningún producto está sin stock ni con stock bajo.</Mensaje>
        ) : (
          <div className="tabla-marco" role="region" aria-label="Productos en alerta" tabIndex={0}>
            <table className="tabla tabla-apilable" id="tabla-alertas">
              <caption className="solo-lectores">Productos sin stock o con stock bajo</caption>
              <thead><tr><th scope="col">Código</th><th scope="col">Nombre</th><th scope="col" className="num">Stock total</th><th scope="col" className="num">Stock mín.</th>
                <th scope="col" className="num">Ya pedido</th><th scope="col">Estado</th></tr></thead>
              <tbody>
                {alertas.map((p) => {
                  const e = p.estado ?? estadoDe(p);
                  return (
                    <tr key={p.codigo} className={'fila-producto ' + claseEstado[e]}>
                      <td data-etiqueta="Código" className="celda-codigo">{p.codigo}</td>
                      <td data-etiqueta="Nombre">{p.nombre}</td>
                      <td data-etiqueta="Stock total" className="num">{fmtNum(p.total ?? p.cantidad)}</td>
                      <td data-etiqueta="Stock mín." className="num">{fmtNum(p.stockMin)}</td>
                      {/* Si ya hay una orden de compra en camino, se ve aquí para no pedir dos veces */}
                      <td data-etiqueta="Ya pedido" className="num celda-por-recibir">{p.porRecibir ? fmtNum(p.porRecibir) : '—'}</td>
                      <td data-etiqueta="Estado"><EtiquetaEstado estado={e} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Bloque>
    </Pagina>
  );
}
