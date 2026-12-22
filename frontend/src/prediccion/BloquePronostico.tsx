// Pronóstico de la demanda en la ficha del producto.
//
// Gráfica de las ventas semanales (último año) con el pronóstico de las próximas 4 semanas y su rango probable,
// el tipo de demanda, el modelo elegido y su error frente al promedio móvil. Reglas de la guía de visualización:
// un solo eje; la venta real en el gris acero de la ficha y el pronóstico en el azul de la serie 1 (validados
// para daltonismo); leyenda siempre visible; «Ver como tabla» y un resumen para lectores de pantalla.
import { useState } from 'react';
import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { usePronostico } from '../api/consultas';
import type { PronosticoProducto } from '../api/tipos';
import { Cargando, Mensaje, textoError as textoErrorApi } from '../componentes/Mensaje';
import { fechaLegible, fmtNum } from '../util/formato';
import { datosGrafica, DESCRIPCION_CLASE, DESCRIPCION_MODELO, textoError, type PuntoGrafica } from './explicacion';

const EJE = { stroke: 'var(--tinta-suave)', fontSize: 12 } as const;

function Leyenda() {
  const series = [
    { nombre: 'Venta real', color: 'var(--acero)', clase: 'leyenda-linea' },
    { nombre: 'Pronóstico', color: 'var(--serie-1)', clase: 'leyenda-linea leyenda-discontinua' },
    { nombre: 'Rango probable (80 %)', color: 'var(--rango-pronostico)', clase: '' }
  ];
  return (
    <ul className="leyenda">
      {series.map((s) => (
        <li key={s.nombre}><span className={'leyenda-muestra ' + s.clase} style={{ background: s.color }} aria-hidden="true" />{s.nombre}</li>
      ))}
    </ul>
  );
}

function Detalle({ active, payload, unidad }: { active?: boolean; payload?: { payload: PuntoGrafica }[]; unidad: string }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  const esPronostico = p.real === undefined;
  return (
    <div className="grafica-detalle">
      <strong>Semana del {fechaLegible(p.semana)}</strong>
      {p.real !== undefined && <span>Venta real: {fmtNum(p.real)} {unidad}</span>}
      {esPronostico && p.pronostico !== undefined && <span>Pronóstico: {fmtNum(p.pronostico)} {unidad}</span>}
      {esPronostico && p.rango && <span>Rango probable: {fmtNum(p.rango[0])} a {fmtNum(p.rango[1])}</span>}
    </div>
  );
}

export function GraficaPronostico({ p }: { p: PronosticoProducto }) {
  const [verTabla, setVerTabla] = useState(false);
  const datos = datosGrafica(p);
  const u = p.producto.unidad.toLowerCase();
  const total = p.pronostico.reduce((s, x) => s + x.cantidad, 0);
  const resumen = `Ventas semanales de las últimas ${p.historial.length} semanas y pronóstico de ${fmtNum(total)} ${u} en las próximas ${p.pronostico.length} semanas.`;
  return (
    <div className="pronostico-grafica">
      <div className="bloque-acciones">
        <button type="button" className="boton boton-chico boton-secundario" aria-pressed={verTabla} onClick={() => setVerTabla(!verTabla)}>Ver como tabla</button>
      </div>
      {verTabla ? (
        <div className="tabla-marco tabla-grafica" role="region" aria-label="Pronóstico de la demanda (tabla)" tabIndex={0}>
          <table className="tabla" id="tabla-pronostico">
            <thead><tr><th scope="col">Semana del</th><th scope="col" className="num">Venta real</th><th scope="col" className="num">Pronóstico</th><th scope="col" className="num">Rango probable</th></tr></thead>
            <tbody>
              {[...p.historial.map((h) => ({ semana: h.semana, real: h.cantidad as number | null, f: null as null | (typeof p.pronostico)[number] })),
                ...p.pronostico.map((f) => ({ semana: f.semana, real: null, f }))].reverse().map((x) => (
                <tr key={x.semana}>
                  <td>{fechaLegible(x.semana)}{x.f && x.semana === p.semanaActual && ' (esta semana)'}</td>
                  <td className="num">{x.real === null ? '—' : fmtNum(x.real)}</td>
                  <td className="num">{x.f ? fmtNum(x.f.cantidad) : '—'}</td>
                  <td className="num">{x.f ? `${fmtNum(x.f.minimo)} a ${fmtNum(x.f.maximo)}` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <figure className="grafica-pronostico" aria-label="Ventas semanales y pronóstico">
          <Leyenda />
          <ResponsiveContainer width="100%" height={240}>
            <ComposedChart data={datos} margin={{ top: 8, right: 16, bottom: 4, left: 0 }} accessibilityLayer>
              <CartesianGrid stroke="var(--linea-suave)" vertical={false} />
              <XAxis dataKey="etiqueta" {...EJE} tickMargin={6} minTickGap={24} />
              <YAxis {...EJE} width={48} allowDecimals={false} tickFormatter={(v: number) => fmtNum(v)} />
              <Tooltip cursor={{ stroke: 'var(--tinta-suave)', strokeDasharray: '3 3' }} content={(x) => <Detalle {...(x as unknown as { active?: boolean; payload?: { payload: PuntoGrafica }[] })} unidad={u} />} />
              <Area dataKey="rango" name="Rango probable" stroke="none" fill="var(--rango-pronostico)" fillOpacity={1} isAnimationActive={false} activeDot={false} />
              <Line dataKey="real" name="Venta real" stroke="var(--acero)" strokeWidth={2} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} connectNulls={false} />
              <Line dataKey="pronostico" name="Pronóstico" stroke="var(--serie-1)" strokeWidth={2} strokeDasharray="6 4" dot={{ r: 3 }} activeDot={{ r: 5, stroke: 'var(--superficie)', strokeWidth: 2 }} isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
          <figcaption className="solo-lectores">{resumen}</figcaption>
        </figure>
      )}
    </div>
  );
}

/** Bloque completo de la ficha: cifras, explicación y gráfica. */
export function BloquePronostico({ codigo }: { codigo: string }) {
  const q = usePronostico(codigo);
  const [detalle, setDetalle] = useState(false);
  if (q.isPending) return <Cargando texto="Calculando el pronóstico…" />;
  if (q.isError) return <Mensaje tipo="error">{textoErrorApi(q.error)}</Mensaje>;
  const p = q.data;
  const u = p.producto.unidad.toLowerCase();
  const total = p.pronostico.reduce((s, x) => s + x.cantidad, 0);
  return (
    <div className="pronostico" id="pronostico-producto">
      <dl className="cifras-pronostico">
        <div><dt>Próxima semana</dt><dd>{fmtNum(p.pronostico[0]?.cantidad ?? 0)} <small>{u}</small></dd></div>
        <div><dt>Próximas {p.pronostico.length} semanas</dt><dd>{fmtNum(Math.round(total * 100) / 100)} <small>{u}</small></dd></div>
        <div><dt>Tipo de demanda</dt><dd className="dd-texto">{p.nombreClase}</dd></div>
        <div><dt>Modelo</dt><dd className="dd-texto">{p.modelo.nombre}</dd></div>
      </dl>
      <p className="texto-ayuda">
        {p.historiaCorta
          ? `Hay ${p.semanasHistoria} ${p.semanasHistoria === 1 ? 'semana' : 'semanas'} de historia (se necesitan 8 para elegir un modelo): se usa el promedio de lo que hay.`
          : `Con ${p.semanasHistoria} semanas de historia, el producto ${DESCRIPCION_CLASE[p.clase]} (demanda ${p.nombreClase.toLowerCase()}). ` +
            `Se eligió ${p.modelo.nombre}: ${DESCRIPCION_MODELO[p.modelo.codigo]}.`}
        {' '}La semana actual no cuenta todavía porque no ha terminado.
      </p>
      <p className="texto-ayuda" id="error-pronostico">{textoError(p)}</p>
      <GraficaPronostico p={p} />
      <button type="button" className="boton-texto boton-chico" aria-expanded={detalle} aria-controls="detalle-modelos" onClick={() => setDetalle(!detalle)}>
        {detalle ? 'Ocultar los modelos comparados' : 'Ver los modelos comparados'}
      </button>
      {detalle && (
        <div id="detalle-modelos">
          <p className="texto-ayuda">
            Cada modelo pronosticó las últimas semanas con lo que se sabía antes de ellas; se elige el de menor error medio (MAE).
            {p.adi !== null && ` Intervalo medio entre ventas (ADI): ${fmtNum(p.adi)} semanas; variación de las cantidades (CV²): ${fmtNum(p.cv2)}.`}
          </p>
          <div className="tabla-marco" role="region" aria-label="Modelos comparados" tabIndex={0}>
            <table className="tabla" id="tabla-modelos">
              <thead><tr><th scope="col">Modelo</th><th scope="col">Valores del modelo</th><th scope="col" className="num">Error medio (MAE)</th><th scope="col" className="num">MAPE</th><th scope="col" className="num">Próxima semana</th></tr></thead>
              <tbody>
                {p.modelos.map((m) => (
                  <tr key={m.nombre} className={m.elegido ? 'fila-elegida' : undefined}>
                    <th scope="row">{m.nombre}{m.elegido && <strong> (elegido)</strong>}</th>
                    <td>{Object.entries(m.parametros).map(([k, v]) => `${k === 'alfa' ? 'α' : k === 'beta' ? 'β' : k === 'phi' ? 'φ' : k} ${fmtNum(v)}`).join(' · ')}</td>
                    <td className="num">{m.mae === null ? '—' : fmtNum(m.mae)}</td>
                    <td className="num">{m.mape === null ? '—' : fmtNum(m.mape) + ' %'}</td>
                    <td className="num">{fmtNum(m.proximaSemana)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
