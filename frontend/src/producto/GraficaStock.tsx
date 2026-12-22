// Gráfica del stock en el tiempo (escalones: el stock cambia solo cuando hay un movimiento),
// con la línea del stock mínimo. Se puede recorrer con el teclado y tiene un resumen en texto.
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { fechaLegible, fmtNum } from '../util/formato';

interface Punto { t: number; fecha: string; stock: number }

const aMs = (iso: string) => { const [a, m, d] = iso.split('-').map(Number); return Date.UTC(a, m - 1, d); };

/** Un punto por día (el último saldo del día) y, si hace falta, uno más en "hoy". */
export function prepararSerie(serie: { fecha: string; stock: number }[], hoy: string): Punto[] {
  const porDia = new Map<string, number>();
  for (const p of serie) porDia.set(p.fecha, p.stock);
  const puntos = [...porDia].map(([fecha, stock]) => ({ t: aMs(fecha), fecha, stock }));
  const ultimo = puntos[puntos.length - 1];
  if (ultimo && ultimo.fecha < hoy) puntos.push({ t: aMs(hoy), fecha: hoy, stock: ultimo.stock });
  return puntos;
}

function Detalle({ active, payload, unidad }: { active?: boolean; payload?: { payload: Punto }[]; unidad: string }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <div className="grafica-detalle">
      <strong>{fmtNum(p.stock)} {unidad}</strong>
      <span>{fechaLegible(p.fecha)}</span>
    </div>
  );
}

export function GraficaStock({ serie, hoy, stockMin, unidad }: { serie: { fecha: string; stock: number }[]; hoy: string; stockMin: number; unidad: string }) {
  const datos = prepararSerie(serie, hoy);
  if (datos.length === 0) return <p className="texto-ayuda">Sin movimientos todavía: la gráfica aparecerá con el primer registro.</p>;
  const maximo = Math.max(stockMin, ...datos.map((d) => d.stock));
  const primero = datos[0], ultimo = datos[datos.length - 1];

  return (
    <figure className="grafica" aria-label={`Stock de ${fechaLegible(primero.fecha)} a ${fechaLegible(ultimo.fecha)}`}>
      <ResponsiveContainer width="100%" height={240}>
        <LineChart data={datos} margin={{ top: 12, right: 16, bottom: 4, left: 0 }} accessibilityLayer>
          <CartesianGrid stroke="var(--linea-suave)" vertical={false} />
          <XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} tickFormatter={(t: number) => fechaLegible(new Date(t).toISOString().slice(0, 10)).slice(0, 5)}
            stroke="var(--tinta-suave)" fontSize={12} tickMargin={6} />
          <YAxis domain={[0, Math.ceil(maximo * 1.1) || 1]} stroke="var(--tinta-suave)" fontSize={12} width={48} tickFormatter={(v: number) => fmtNum(v)} />
          {stockMin > 0 && (
            <ReferenceLine y={stockMin} stroke="var(--estado-bajo)" strokeDasharray="5 4"
              label={{ value: `Mínimo ${fmtNum(stockMin)}`, position: 'insideTopRight', fill: 'var(--estado-bajo)', fontSize: 12 }} />
          )}
          <Tooltip content={<Detalle unidad={unidad} />} cursor={{ stroke: 'var(--tinta-suave)', strokeDasharray: '3 3' }} />
          <Line type="stepAfter" dataKey="stock" stroke="var(--acero)" strokeWidth={2.5} dot={false} activeDot={{ r: 5 }} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
      <figcaption className="solo-lectores">
        El stock empezó en {fmtNum(primero.stock)} y hoy es {fmtNum(ultimo.stock)} {unidad}; el mínimo es {fmtNum(stockMin)}.
      </figcaption>
    </figure>
  );
}
