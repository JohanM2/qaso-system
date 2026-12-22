// Gráficas del panel (se cargan aparte, solo cuando se abre el Panel).
//
// Reglas de diseño (guía de visualización de datos del proyecto):
// - un solo eje de valores por gráfica (nunca dos escalas); líneas de 2 px, barras de máximo 20 px;
// - leyenda siempre que hay dos o más series; el texto nunca usa el color de la serie;
// - colores validados para daltonismo con el script de la guía (azul/naranja, rampa azul para A-B-C y
//   verde/ámbar/rojo para los estados); el estado y la clase siempre llevan también su nombre;
// - cada gráfica tiene su tabla equivalente («Ver como tabla») y un resumen para lectores de pantalla.
import { useState, type ReactNode } from 'react';
import { Bar, BarChart, CartesianGrid, LabelList, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { ClaseAbc, PanelDatos } from '../api/tipos';
import { Mensaje } from '../componentes/Mensaje';
import { fmtNum, fmtPesos } from '../util/formato';
import { etiquetaCubeta, fmtPesosCorto } from './indicadores';

const EJE = { stroke: 'var(--tinta-suave)', fontSize: 12 } as const;
/** Nombres en el eje de las barras horizontales: hasta 20 caracteres en una sola línea (el nombre completo va en el recuadro y en la tabla). */
const recortar = (t: string, n = 20) => (t.length > n ? t.slice(0, n - 1) + '…' : t);
const ANCHO_NOMBRES = 156;

interface Serie { nombre: string; color: string; forma?: 'linea' | 'bloque' }

function Leyenda({ series }: { series: Serie[] }) {
  return (
    <ul className="leyenda">
      {series.map((s) => (
        <li key={s.nombre}>
          <span className={'leyenda-muestra' + (s.forma === 'linea' ? ' leyenda-linea' : '')} style={{ background: s.color }} aria-hidden="true" />
          {s.nombre}
        </li>
      ))}
    </ul>
  );
}

interface PropsDetalle { active?: boolean; label?: string | number; payload?: { name?: string; value?: number; color?: string; dataKey?: string | number; payload?: Record<string, unknown> }[] }

/** Recuadro que aparece al pasar el mouse (o el foco del teclado) por la gráfica. */
function Detalle({ active, payload, label, formato, titulo }: PropsDetalle & { formato: (v: number) => string; titulo?: (fila: Record<string, unknown>) => string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="grafica-detalle">
      <strong>{titulo ? titulo(payload[0].payload ?? {}) : String(label ?? '')}</strong>
      {payload.map((p) => (
        <span key={String(p.dataKey)}>
          <span className="leyenda-muestra" style={{ background: p.color }} aria-hidden="true" />
          {p.name}: {formato(Number(p.value ?? 0))}
        </span>
      ))}
    </div>
  );
}

/** Bloque de una gráfica con su botón «Ver como tabla». */
function Figura({ id, titulo, descripcion, resumen, grafica, tabla, acciones, ancha }: {
  id: string; titulo: string; descripcion?: ReactNode; resumen: string; grafica: ReactNode; tabla: ReactNode; acciones?: ReactNode; ancha?: boolean;
}) {
  const [verTabla, setVerTabla] = useState(false);
  return (
    <section className={'bloque bloque-grafica' + (ancha ? ' grafica-ancha' : '')} aria-labelledby={`${id}-titulo`} id={id}>
      <header className="bloque-cabecera">
        <h2 id={`${id}-titulo`}>{titulo}</h2>
        <div className="bloque-acciones">
          {acciones}
          <button type="button" className="boton boton-chico boton-secundario" aria-pressed={verTabla} onClick={() => setVerTabla(!verTabla)}>Ver como tabla</button>
        </div>
      </header>
      <div className="bloque-cuerpo">
        {descripcion && <p className="texto-ayuda">{descripcion}</p>}
        {verTabla
          ? <div className="tabla-marco tabla-grafica" role="region" aria-label={`${titulo} (tabla)`} tabIndex={0}>{tabla}</div>
          : <figure className="grafica-panel" aria-label={titulo}>{grafica}<figcaption className="solo-lectores">{resumen}</figcaption></figure>}
      </div>
    </section>
  );
}

// ---------- 1. Entradas y salidas en el tiempo ----------

function GraficaFlujo({ d }: { d: PanelDatos }) {
  const [enPesos, setEnPesos] = useState(false);
  const pesos = enPesos && d.verValores;
  const datos = d.serie.map((b) => ({
    inicio: b.inicio, etiqueta: etiquetaCubeta(b.inicio, d.periodo.agrupacion),
    entradas: pesos ? b.valorEntradas ?? 0 : b.entradas, salidas: pesos ? b.valorSalidas ?? 0 : b.salidas
  }));
  const fmt = pesos ? fmtPesos : fmtNum;
  const total = datos.reduce((s, b) => ({ e: s.e + b.entradas, s: s.s + b.salidas }), { e: 0, s: 0 });
  const por = { dia: 'día', semana: 'semana', mes: 'mes' }[d.periodo.agrupacion];
  return (
    <Figura id="grafica-flujo" ancha titulo="Entradas y salidas"
      descripcion={`Por ${por}, ${pesos ? 'en pesos (al costo promedio ponderado)' : 'en unidades'}. No incluye traslados ni ajustes.`}
      resumen={`En el período entraron ${fmt(total.e)} y salieron ${fmt(total.s)}${pesos ? '' : ' unidades'}.`}
      acciones={d.verValores && (
        <div className="segmentado" role="group" aria-label="Medir en">
          <button type="button" aria-pressed={!enPesos} onClick={() => setEnPesos(false)}>Unidades</button>
          <button type="button" aria-pressed={enPesos} onClick={() => setEnPesos(true)}>Pesos</button>
        </div>
      )}
      grafica={<>
        <Leyenda series={[{ nombre: 'Entradas', color: 'var(--serie-1)', forma: 'linea' }, { nombre: 'Salidas', color: 'var(--serie-2)', forma: 'linea' }]} />
        <ResponsiveContainer width="100%" height={260}>
          <LineChart data={datos} margin={{ top: 8, right: 16, bottom: 0, left: 0 }} accessibilityLayer>
            <CartesianGrid stroke="var(--linea-suave)" vertical={false} />
            <XAxis dataKey="etiqueta" {...EJE} tickMargin={6} minTickGap={18} />
            <YAxis {...EJE} width={pesos ? 76 : 52} allowDecimals={false} tickFormatter={(v: number) => (pesos ? fmtPesosCorto(v) : fmtNum(v))} />
            <Tooltip cursor={{ stroke: 'var(--tinta-suave)' }} content={(p) => <Detalle {...(p as unknown as PropsDetalle)} formato={fmt} />} />
            {(['entradas', 'salidas'] as const).map((k, i) => (
              <Line key={k} dataKey={k} name={k === 'entradas' ? 'Entradas' : 'Salidas'} stroke={`var(--serie-${i + 1})`} strokeWidth={2}
                dot={datos.length <= 2 ? { r: 4 } : false} activeDot={{ r: 5, stroke: 'var(--superficie)', strokeWidth: 2 }} isAnimationActive={false} />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </>}
      tabla={
        <table className="tabla" id="tabla-flujo">
          <thead><tr><th scope="col">{por[0].toUpperCase() + por.slice(1)} desde</th><th scope="col" className="num">Entradas</th><th scope="col" className="num">Salidas</th>
            {d.verValores && <><th scope="col" className="num">Valor entradas</th><th scope="col" className="num">Costo salidas</th></>}</tr></thead>
          <tbody>
            {d.serie.map((b) => (
              <tr key={b.inicio}><td>{b.inicio.split('-').reverse().join('/')}</td><td className="num">{fmtNum(b.entradas)}</td><td className="num">{fmtNum(b.salidas)}</td>
                {d.verValores && <><td className="num">{fmtPesos(b.valorEntradas ?? 0)}</td><td className="num">{fmtPesos(b.valorSalidas ?? 0)}</td></>}</tr>
            ))}
          </tbody>
        </table>
      } />
  );
}

// ---------- 2. Productos con más salidas ----------

function GraficaTop({ d }: { d: PanelDatos }) {
  const datos = d.topSalidas.map((p) => ({ ...p, etiqueta: recortar(p.nombre) }));
  return (
    <Figura id="grafica-top" titulo="Productos con más salidas"
      descripcion="Los 10 productos de los que más salió en el período, con los días que les alcanza el stock a ese ritmo."
      resumen={datos.length ? `El producto con más salidas fue ${datos[0].nombre}, con ${fmtNum(datos[0].cantidad)} ${datos[0].unidad}.` : 'No hubo salidas en el período.'}
      grafica={datos.length === 0 ? <Mensaje tipo="aviso">No hubo salidas en el período.</Mensaje> : (
        <ResponsiveContainer width="100%" height={datos.length * 34 + 16}>
          <BarChart data={datos} layout="vertical" margin={{ top: 4, right: 48, bottom: 4, left: 0 }} accessibilityLayer>
            <XAxis type="number" hide />
            <YAxis type="category" dataKey="etiqueta" {...EJE} width={ANCHO_NOMBRES} tickLine={false} axisLine={false} />
            <Tooltip cursor={{ fill: 'var(--acero-claro)' }} content={(p) => (
              <Detalle {...(p as unknown as PropsDetalle)} formato={fmtNum}
                titulo={(f) => `${f.codigo} · ${f.nombre} (${f.unidad}) · le alcanza para ${fmtNum(Number(f.cobertura))} días`} />
            )} />
            <Bar dataKey="cantidad" name="Salió" fill="var(--serie-1)" radius={[0, 4, 4, 0]} maxBarSize={20} isAnimationActive={false}>
              <LabelList dataKey="cantidad" position="right" fill="var(--tinta)" fontSize={12} formatter={(v) => fmtNum(Number(v))} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      )}
      tabla={
        <table className="tabla" id="tabla-top">
          <thead><tr><th scope="col">Código</th><th scope="col">Producto</th><th scope="col" className="num">Salió</th><th scope="col" className="num">Stock</th>
            <th scope="col" className="num">Le alcanza (días)</th>{d.verValores && <th scope="col" className="num">Costo</th>}</tr></thead>
          <tbody>
            {d.topSalidas.map((p) => (
              <tr key={p.codigo}><td className="celda-codigo">{p.codigo}</td><td>{p.nombre}</td><td className="num">{fmtNum(p.cantidad)} {p.unidad}</td>
                <td className="num">{fmtNum(p.stock)}</td><td className="num">{fmtNum(p.cobertura)}</td>{d.verValores && <td className="num">{fmtPesos(p.valor ?? 0)}</td>}</tr>
            ))}
          </tbody>
        </table>
      } />
  );
}

// ---------- 3. Clasificación ABC (solo ADMIN) ----------

const COLOR_CLASE: Record<ClaseAbc, string> = { A: 'var(--abc-a)', B: 'var(--abc-b)', C: 'var(--abc-c)' };

function GraficaAbc({ d }: { d: PanelDatos }) {
  const abc = d.abc!;
  const n = abc.productos.length;
  const curva = [{ x: 0, y: 0, nombre: '', clase: '' }, ...abc.productos.map((p, i) => ({ x: Math.round(((i + 1) / n) * 1000) / 10, y: p.acumulado, nombre: `${p.codigo} · ${p.nombre}`, clase: p.clase }))];
  const resumen = abc.resumen.map((r) => `${r.clase}: ${r.productos} productos, ${fmtNum(r.porcentaje)} % del valor`).join('; ');
  return (
    <Figura id="grafica-abc" titulo="Clasificación ABC"
      descripcion={<>Productos ordenados por el costo de sus salidas: <strong>A</strong> hasta el 80 % del valor, <strong>B</strong> hasta el 95 % y <strong>C</strong> el resto (principio de Pareto).
        {abc.sinCosto > 0 && <> {abc.sinCosto} {abc.sinCosto === 1 ? 'producto con salidas no se clasificó porque no tiene' : 'productos con salidas no se clasificaron porque no tienen'} costo.</>}</>}
      resumen={n ? `Clasificación ABC de ${n} productos. ${resumen}.` : 'No hubo salidas con costo en el período.'}
      grafica={n === 0 ? <Mensaje tipo="aviso">No hubo salidas con costo en el período.</Mensaje> : (<>
        <div className="barra-segmentada" aria-hidden="true">
          {abc.resumen.filter((r) => r.porcentaje > 0).map((r) => (
            <div key={r.clase} className={`segmento segmento-${r.clase}`} style={{ flexGrow: r.porcentaje }}>
              {r.porcentaje >= 12 && <span>{r.clase} · {fmtNum(r.porcentaje)} %</span>}
            </div>
          ))}
        </div>
        <ul className="leyenda leyenda-abc">
          {abc.resumen.map((r) => (
            <li key={r.clase}><span className="leyenda-muestra" style={{ background: COLOR_CLASE[r.clase] }} aria-hidden="true" />
              <strong>{r.clase}</strong>: {r.productos} {r.productos === 1 ? 'producto' : 'productos'} · {fmtNum(r.porcentaje)} % · {fmtPesosCorto(r.valor)}</li>
          ))}
        </ul>
        <p className="texto-ayuda texto-eje">Curva ABC: % de los productos (de mayor a menor valor) contra el % acumulado del valor de las salidas.</p>
        <ResponsiveContainer width="100%" height={230}>
          <LineChart data={curva} margin={{ top: 8, right: 16, bottom: 0, left: 0 }} accessibilityLayer>
            <CartesianGrid stroke="var(--linea-suave)" />
            <XAxis dataKey="x" type="number" domain={[0, 100]} ticks={[0, 20, 40, 60, 80, 100]} {...EJE} tickFormatter={(v: number) => `${v} %`} />
            <YAxis domain={[0, 100]} ticks={[0, 20, 40, 60, 80, 100]} {...EJE} width={48} tickFormatter={(v: number) => `${v} %`} />
            {/* Etiquetas a la izquierda: ahí la curva todavía va por debajo de las líneas y no las tapa */}
            <ReferenceLine y={80} stroke="var(--tinta-suave)" strokeDasharray="4 4" label={{ value: 'Límite A · 80 %', position: 'insideTopLeft', fill: 'var(--tinta-suave)', fontSize: 12, offset: 6 }} />
            <ReferenceLine y={95} stroke="var(--tinta-suave)" strokeDasharray="4 4" label={{ value: 'Límite B · 95 %', position: 'insideTopLeft', fill: 'var(--tinta-suave)', fontSize: 12, offset: 6 }} />
            <Tooltip content={(p) => (
              <Detalle {...(p as unknown as PropsDetalle)} formato={(v) => `${fmtNum(v)} % acumulado`}
                titulo={(f) => (f.nombre ? `${f.nombre} (clase ${f.clase}) · ${fmtNum(Number(f.x))} % de los productos` : 'Inicio')} />
            )} />
            <Line dataKey="y" name="Valor" type="linear" stroke="var(--serie-1)" strokeWidth={2} dot={n <= 30 ? { r: 3 } : false} activeDot={{ r: 5, stroke: 'var(--superficie)', strokeWidth: 2 }} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </>)}
      tabla={
        <table className="tabla" id="tabla-abc">
          <thead><tr><th scope="col">Clase</th><th scope="col">Código</th><th scope="col">Producto</th><th scope="col" className="num">Salió</th>
            <th scope="col" className="num">Costo de las salidas</th><th scope="col" className="num">% del valor</th><th scope="col" className="num">% acumulado</th></tr></thead>
          <tbody>
            {abc.productos.map((p) => (
              <tr key={p.codigo} data-clase={p.clase}><td><strong>{p.clase}</strong></td><td className="celda-codigo">{p.codigo}</td><td>{p.nombre}</td>
                <td className="num">{fmtNum(p.cantidad)} {p.unidad}</td><td className="num">{fmtPesos(p.valor)}</td><td className="num">{fmtNum(p.porcentaje)} %</td><td className="num">{fmtNum(p.acumulado)} %</td></tr>
            ))}
          </tbody>
        </table>
      } />
  );
}

// ---------- 4. Estado actual por grupo ----------

const ESTADOS = [
  { clave: 'normales', nombre: 'Normal', color: 'var(--relleno-normal)' },
  { clave: 'stockBajo', nombre: 'Stock bajo', color: 'var(--relleno-bajo)' },
  { clave: 'sinStock', nombre: 'Sin stock', color: 'var(--relleno-sin)' }
] as const;

function GraficaGrupos({ d }: { d: PanelDatos }) {
  const tot = d.grupos.reduce((s, g) => ({ n: s.n + g.normales, b: s.b + g.stockBajo, x: s.x + g.sinStock }), { n: 0, b: 0, x: 0 });
  return (
    <Figura id="grafica-grupos" titulo="Estado actual por grupo"
      descripcion="Productos activos de cada grupo según su stock de hoy en toda la empresa (como las alertas)."
      resumen={`Hoy hay ${tot.n} productos normales, ${tot.b} con stock bajo y ${tot.x} sin stock.`}
      grafica={d.grupos.length === 0 ? <Mensaje tipo="aviso">No hay productos activos.</Mensaje> : (<>
        <Leyenda series={ESTADOS.map((e) => ({ nombre: e.nombre, color: e.color }))} />
        <ResponsiveContainer width="100%" height={d.grupos.length * 34 + 40}>
          <BarChart data={d.grupos} layout="vertical" margin={{ top: 4, right: 16, bottom: 0, left: 0 }} accessibilityLayer>
            <CartesianGrid stroke="var(--linea-suave)" horizontal={false} />
            <XAxis type="number" allowDecimals={false} {...EJE} />
            <YAxis type="category" dataKey="grupo" {...EJE} width={ANCHO_NOMBRES} tickLine={false} tickFormatter={(t: string) => recortar(t)} />
            <Tooltip cursor={{ fill: 'var(--acero-claro)' }} content={(p) => <Detalle {...(p as unknown as PropsDetalle)} formato={fmtNum} />} />
            {ESTADOS.map((e) => (
              <Bar key={e.clave} dataKey={e.clave} name={e.nombre} stackId="estado" fill={e.color} stroke="var(--superficie)" strokeWidth={2} maxBarSize={20} isAnimationActive={false} />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </>)}
      tabla={
        <table className="tabla" id="tabla-grupos-panel">
          <thead><tr><th scope="col">Grupo</th><th scope="col" className="num">Normal</th><th scope="col" className="num">Stock bajo</th><th scope="col" className="num">Sin stock</th></tr></thead>
          <tbody>{d.grupos.map((g) => <tr key={g.grupo}><td>{g.grupo}</td><td className="num">{g.normales}</td><td className="num">{g.stockBajo}</td><td className="num">{g.sinStock}</td></tr>)}</tbody>
          <tfoot><tr><th scope="row">Total</th><td className="num">{tot.n}</td><td className="num">{tot.b}</td><td className="num">{tot.x}</td></tr></tfoot>
        </table>
      } />
  );
}

// ---------- 5. Valor del inventario por grupo y por bodega (solo ADMIN) ----------

function BarrasValor({ datos, titulo }: { datos: { nombre: string; valor: number }[]; titulo: string }) {
  return (
    <div className="grafica-parte">
      <h3 className="subtitulo-grafica">{titulo}</h3>
      {datos.length === 0 ? <p className="texto-ayuda">Sin inventario valorado.</p> : (
        <ResponsiveContainer width="100%" height={datos.length * 34 + 16}>
          <BarChart data={datos.map((x) => ({ ...x, etiqueta: recortar(x.nombre) }))} layout="vertical" margin={{ top: 4, right: 72, bottom: 4, left: 0 }} accessibilityLayer>
            <XAxis type="number" hide />
            <YAxis type="category" dataKey="etiqueta" {...EJE} width={ANCHO_NOMBRES} tickLine={false} axisLine={false} />
            <Tooltip cursor={{ fill: 'var(--acero-claro)' }} content={(p) => <Detalle {...(p as unknown as PropsDetalle)} formato={fmtPesos} titulo={(f) => String(f.nombre)} />} />
            <Bar dataKey="valor" name="Valor" fill="var(--serie-1)" radius={[0, 4, 4, 0]} maxBarSize={20} isAnimationActive={false}>
              <LabelList dataKey="valor" position="right" fill="var(--tinta)" fontSize={12} formatter={(v) => fmtPesosCorto(Number(v))} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      )}
    </div>
  );
}

function GraficaValor({ d }: { d: PanelDatos }) {
  const grupos = (d.valorPorGrupo ?? []).map((g) => ({ nombre: g.grupo, valor: g.valor }));
  const bodegas = (d.valorPorBodega ?? []).map((b) => ({ nombre: b.nombre, valor: b.valor }));
  // En la gráfica solo las bodegas con valor (una barra de $ 0 no se ve); las demás se nombran debajo y siguen en la tabla
  const conValor = bodegas.filter((b) => b.valor > 0);
  const vacias = bodegas.filter((b) => b.valor <= 0).map((b) => b.nombre);
  return (
    <Figura id="grafica-valor" titulo="Valor del inventario"
      descripcion={`Stock al ${d.periodo.hasta.split('-').reverse().join('/')} por su costo promedio ponderado. Por grupo, en ${d.bodega === 'TODAS' ? 'todas las bodegas' : 'la bodega elegida'}; por bodega, siempre todas.`}
      resumen={`Valor por grupo: ${grupos.map((g) => `${g.nombre} ${fmtPesos(g.valor)}`).join('; ') || 'sin datos'}.`}
      grafica={<div className="grafica-partes">
        <BarrasValor titulo="Por grupo" datos={grupos} />
        {bodegas.length > 1 && (
          <div>
            <BarrasValor titulo="Por bodega" datos={conValor} />
            {vacias.length > 0 && <p className="texto-ayuda">Sin inventario valorado: {vacias.join(', ')}.</p>}
          </div>
        )}
      </div>}
      tabla={
        <table className="tabla" id="tabla-valor">
          <thead><tr><th scope="col">Grupo o bodega</th><th scope="col" className="num">Valor</th></tr></thead>
          <tbody>
            {grupos.map((g) => <tr key={'g' + g.nombre}><td>Grupo: {g.nombre}</td><td className="num">{fmtPesos(g.valor)}</td></tr>)}
            {bodegas.map((b) => <tr key={'b' + b.nombre}><td>Bodega: {b.nombre}</td><td className="num">{fmtPesos(b.valor)}</td></tr>)}
          </tbody>
        </table>
      } />
  );
}

export function GraficasPanel({ d }: { d: PanelDatos }) {
  return (
    <div className="graficas">
      <GraficaFlujo d={d} />
      <GraficaTop d={d} />
      <GraficaGrupos d={d} />
      {d.abc && <GraficaAbc d={d} />}
      {d.valorPorGrupo && <GraficaValor d={d} />}
    </div>
  );
}
