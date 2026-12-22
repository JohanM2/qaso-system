// Kardex valorizado de un producto: entradas, salidas y saldo en unidades y, para el
// ADMIN, en pesos, con el costo promedio ponderado permanente. Se abre desde el menú o desde la ficha del producto
// (/kardex?codigo=P001); el producto y las fechas quedan en la dirección.
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { useSearchParams } from 'react-router';
import { api, descargarDeApi, rutaProducto } from '../api/cliente';
import { claves, useEmpresa } from '../api/consultas';
import type { FilaKardex, Kardex as DatosKardex } from '../api/tipos';
import { Termino } from '../ayuda/Termino';
import { leerPeriodo, rangoDe, type Periodo } from '../busqueda/fechas';
import { FechasRapidas } from '../busqueda/Filtros';
import { useAvisos } from '../componentes/Avisos';
import { SelectorProducto } from '../componentes/SelectorProducto';
import { Cargando, Mensaje, textoError } from '../componentes/Mensaje';
import { Bloque, Campo, Pagina } from '../componentes/Pagina';
import { useSesion } from '../sesion/Sesion';
import { fechaIso, fechaLegible, fmtNum, fmtPesos } from '../util/formato';

export const NOMBRE_TIPO_KARDEX: Record<FilaKardex['tipo'], string> = {
  INGRESO: 'Entrada', SALIDA: 'Salida', AJUSTE_POSITIVO: 'Ajuste positivo', AJUSTE_NEGATIVO: 'Ajuste negativo'
};

/** Primer día del mes de una fecha 'AAAA-MM-DD'. */
export const inicioDeMes = (iso: string) => iso.slice(0, 8) + '01';

/** Nota de una fila (solo con pesos): por qué tiene ese costo. */
export function notaFila(f: FilaKardex): string {
  if (f.valor === null) return 'Sin costo todavía';
  if (f.saldoValorado) return 'Lo que había sin costo tomó este costo';
  if (f.entrada !== null && !f.costoPropio) return 'Entró al costo promedio';
  return '';
}

const pesos = (n: number | null | undefined) => (n === null || n === undefined ? '—' : fmtPesos(n));

export function TablaKardex({ k, id }: { k: DatosKardex; id?: string }) {
  const v = k.verValores;
  const u = k.producto.unidad;
  return (
    <table className={'tabla tabla-kardex' + (v ? ' con-valores' : '')} id={id}>
      <caption className="solo-lectores">Kardex de {k.producto.codigo} del {fechaLegible(k.periodo.desde)} al {fechaLegible(k.periodo.hasta)}</caption>
      <thead>
        {v && (
          <tr>
            <th scope="colgroup" colSpan={3}></th>
            <th scope="colgroup" colSpan={3} className="grupo-kardex">Entradas</th>
            <th scope="colgroup" colSpan={3} className="grupo-kardex">Salidas</th>
            <th scope="colgroup" colSpan={3} className="grupo-kardex">Saldo</th>
          </tr>
        )}
        <tr>
          <th scope="col">Fecha</th><th scope="col">Movimiento</th><th scope="col">Bodega</th>
          {v ? (
            <>
              <th scope="col" className="num">Cantidad</th><th scope="col" className="num">Costo unitario</th><th scope="col" className="num">Valor</th>
              <th scope="col" className="num">Cantidad</th><th scope="col" className="num">Costo unitario</th><th scope="col" className="num">Valor</th>
              <th scope="col" className="num">Cantidad</th><th scope="col" className="num">Costo promedio</th><th scope="col" className="num">Valor</th>
            </>
          ) : (
            <><th scope="col" className="num">Entrada ({u})</th><th scope="col" className="num">Salida ({u})</th><th scope="col" className="num">Saldo ({u})</th></>
          )}
        </tr>
      </thead>
      <tbody>
        <tr className="fila-saldo-inicial">
          <td>{fechaLegible(k.periodo.desde)}</td><th scope="row" colSpan={2}>Saldo inicial</th>
          {v ? <><td colSpan={6}></td><td className="num">{fmtNum(k.inicial.cantidad)}</td><td className="num">{pesos(k.inicial.costoPromedio)}</td><td className="num">{pesos(k.inicial.valor)}</td></>
            : <><td colSpan={2}></td><td className="num">{fmtNum(k.inicial.cantidad)}</td></>}
        </tr>
        {k.filas.map((f, i) => {
          const nota = v ? notaFila(f) : '';
          return (
            <tr key={i}>
              <td>{fechaLegible(f.fecha)}</td>
              <td>
                <span className={f.entrada !== null ? 'texto-entrada' : 'texto-salida'}>{NOMBRE_TIPO_KARDEX[f.tipo]}</span>
                {f.documento && <> · <span className="celda-codigo">{f.documento}</span></>}
                {f.detalle && <span className="kardex-detalle">{f.detalle}</span>}
                {nota && <span className="kardex-nota">{nota}</span>}
              </td>
              <td>{f.bodega}</td>
              {v ? (
                <>
                  <td className="num">{f.entrada !== null ? fmtNum(f.entrada) : ''}</td>
                  <td className="num">{f.entrada !== null ? pesos(f.costoUnitario) : ''}</td>
                  <td className="num">{f.entrada !== null ? pesos(f.valor) : ''}</td>
                  <td className="num">{f.salida !== null ? fmtNum(f.salida) : ''}</td>
                  <td className="num">{f.salida !== null ? pesos(f.costoUnitario) : ''}</td>
                  <td className="num">{f.salida !== null ? pesos(f.valor) : ''}</td>
                  <td className="num">{fmtNum(f.saldo)}</td>
                  <td className="num">{pesos(f.costoPromedio)}</td>
                  <td className="num">{pesos(f.valorSaldo)}</td>
                </>
              ) : (
                <><td className="num">{f.entrada !== null ? fmtNum(f.entrada) : ''}</td><td className="num">{f.salida !== null ? fmtNum(f.salida) : ''}</td><td className="num">{fmtNum(f.saldo)}</td></>
              )}
            </tr>
          );
        })}
      </tbody>
      <tfoot>
        <tr>
          <th scope="row" colSpan={3}>Totales del período</th>
          {v ? (
            <>
              <td className="num">{fmtNum(k.totales.entradas)}</td><td></td><td className="num">{pesos(k.totales.valorEntradas)}</td>
              <td className="num">{fmtNum(k.totales.salidas)}</td><td></td><td className="num">{pesos(k.totales.valorSalidas)}</td>
              <td className="num">{fmtNum(k.final.cantidad)}</td><td className="num">{pesos(k.final.costoPromedio)}</td><td className="num">{pesos(k.final.valor)}</td>
            </>
          ) : (
            <><td className="num">{fmtNum(k.totales.entradas)}</td><td className="num">{fmtNum(k.totales.salidas)}</td><td className="num">{fmtNum(k.final.cantidad)}</td></>
          )}
        </tr>
      </tfoot>
    </table>
  );
}

/** Versión para imprimir o guardar como PDF. Solo se ve al imprimir. */
function AreaImpresion({ k, autor }: { k: DatosKardex; autor: string }) {
  const empresa = useEmpresa();
  return createPortal(
    <div className="area-impresion" id="area-impresion">
      <h1>{empresa.data?.nombre ? empresa.data.nombre + ' — ' : ''}Kardex de {k.producto.codigo} · {k.producto.nombre}</h1>
      <p>
        Período: <strong>{fechaLegible(k.periodo.desde)}</strong> a <strong>{fechaLegible(k.periodo.hasta)}</strong>. Unidad: {k.producto.unidad}.
        {k.verValores && <> Método de valoración: {k.metodo.toLowerCase()}.</>} Todas las bodegas.
      </p>
      <p>Generado en QASO SYSTEM por {autor} el {fechaLegible(fechaIso())}.</p>
      <TablaKardex k={k} />
    </div>,
    document.body
  );
}

export function Kardex() {
  const { sesion, puede } = useSesion();
  const avisar = useAvisos();
  const [params, setParams] = useSearchParams();
  const hoy = fechaIso();
  const codigo = (params.get('codigo') ?? '').trim().toUpperCase();
  // Fechas con un toque (?periodo=mes-pasado). Sin período es «Este mes», como antes; una
  // dirección vieja con ?desde= o ?hasta= es «Otras fechas»
  const pDesde = params.get('desde') ?? '', pHasta = params.get('hasta') ?? '';
  const periodo = leerPeriodo(params.get('periodo'), pDesde || pHasta ? 'otras' : 'mes');
  const { desde, hasta } = periodo === 'otras' ? { desde: pDesde || inicioDeMes(hoy), hasta: pHasta || hoy } : rangoDe(periodo);
  const enDireccion = { codigo, periodo, desde: periodo === 'otras' ? desde : '', hasta: periodo === 'otras' ? hasta : '' };
  const [f, setF] = useState(enDireccion);
  const [error, setError] = useState('');
  useEffect(() => { setF(enDireccion); },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [codigo, periodo, desde, hasta]);

  /** Lleva el producto y las fechas a la dirección (así se ve el kardex y queda para volver atrás). */
  function mostrar(x: typeof f) {
    const p: Record<string, string> = { codigo: x.codigo.trim().toUpperCase() };
    if (x.periodo !== 'mes') p.periodo = x.periodo;
    if (x.periodo === 'otras') { p.desde = x.desde; p.hasta = x.hasta; }
    setParams(p);
  }

  const q = useQuery({
    queryKey: claves.kardex(codigo, desde, hasta),
    queryFn: () => api.get<DatosKardex>(rutaProducto(codigo) + '/kardex', { desde, hasta }),
    enabled: codigo !== ''
  });
  const k = q.data;

  function ver(e: FormEvent) {
    e.preventDefault();
    if (!f.codigo.trim()) { setError('Elija el producto: escriba su nombre o su código.'); return; }
    if (f.periodo === 'otras' && (!f.desde || !f.hasta)) { setError('Elija la fecha de inicio y la de fin.'); return; }
    setError('');
    mostrar(f);
  }

  /** Con un kardex a la vista, tocar otras fechas lo muestra de una vez (con «Otras fechas», al tocar «Ver kardex»). */
  function cambiarFechas(x: { periodo: Periodo; desde: string; hasta: string }) {
    const n = { ...f, ...x };
    setF(n);
    if (codigo && x.periodo !== 'otras' && f.codigo.trim().toUpperCase() === codigo) { setError(''); mostrar(n); }
  }

  async function descargar() {
    try { avisar('Kardex descargado: ' + await descargarDeApi(rutaProducto(codigo) + `/kardex/exportacion?desde=${desde}&hasta=${hasta}`, `Kardex_${codigo}.csv`)); }
    catch (err) { avisar(textoError(err), 'error'); }
  }

  return (
    <Pagina titulo="Kardex" guia="kardex"
      descripcion="La historia de un producto con su valor: cada [[entrada|entrada]] y [[salida|salida]], y lo que queda después de cada una.">
      <Bloque>
        <form onSubmit={ver} className="formulario">
          <div className="rejilla">
            <Campo etiqueta="Producto" id="kx-codigo">
              {/* Para los tres roles, con el stock de toda la empresa y también los inactivos */}
              <SelectorProducto id="kx-codigo" valor={f.codigo} alCambiar={(v) => setF((x) => ({ ...x, codigo: v }))} bodega="TODAS" inactivos />
            </Campo>
            <FechasRapidas id="kx-fechas" leyenda="Fechas" periodo={f.periodo} desde={f.desde} hasta={f.hasta} max={hoy} alCambiar={cambiarFechas} />
          </div>
          <div className="acciones">
            <button type="submit" className="boton boton-principal">Ver kardex</button>
            {k && puede('ADMIN', 'BODEGA') && <button type="button" className="boton boton-secundario" onClick={() => void descargar()}>Descargar para Excel</button>}
            {k && <button type="button" className="boton boton-secundario" onClick={() => window.print()}>Imprimir o guardar PDF</button>}
          </div>
        </form>
        {error && <Mensaje tipo="error">{error}</Mensaje>}
      </Bloque>

      {!codigo ? (
        <Mensaje tipo="info">Escriba el nombre o el código de un producto, elíjalo y toque «Ver kardex». También lo puede abrir desde la ficha de cada producto.</Mensaje>
      ) : q.isPending ? <Cargando texto="Calculando el kardex…" /> : q.isError ? <Mensaje tipo="error">{textoError(q.error)}</Mensaje> : k && (
        <Bloque titulo={`${k.producto.codigo} · ${k.producto.nombre}`}>
          <p className="texto-ayuda">
            Del {fechaLegible(k.periodo.desde)} al {fechaLegible(k.periodo.hasta)}, en {k.producto.unidad.toLowerCase()}, sumando todas las bodegas.
            {k.verValores && <> Valorado con el <Termino id="costo-promedio">costo promedio</Termino> ponderado permanente.</>}
            {!k.producto.activo && ' Este producto está inactivo.'}
          </p>
          <dl className="cifras" aria-label="Resumen del kardex">
            <div><dt>Saldo inicial</dt><dd>{fmtNum(k.inicial.cantidad)}</dd></div>
            <div><dt>Entradas</dt><dd className="texto-entrada">{fmtNum(k.totales.entradas)}</dd></div>
            <div><dt>Salidas</dt><dd className="texto-salida">{fmtNum(k.totales.salidas)}</dd></div>
            <div><dt>Saldo final</dt><dd>{fmtNum(k.final.cantidad)}</dd></div>
            {k.verValores && <div><dt>Costo promedio</dt><dd>{pesos(k.final.costoPromedio)}</dd></div>}
            {k.verValores && <div><dt>Valor final</dt><dd>{pesos(k.final.valor)}</dd></div>}
          </dl>
          {(k.enCamino ?? 0) > 0 && (
            <p className="texto-ayuda">El saldo incluye {fmtNum(k.enCamino)} {k.producto.unidad.toLowerCase()} que van <Termino id="en-camino">en camino</Termino> entre bodegas.</p>
          )}
          {k.verValores && k.sinCosto && (
            <Mensaje tipo="aviso">Algunos movimientos no tienen valor porque el producto todavía no tenía costo. Registre sus compras con su costo en Recepciones para que el kardex tenga su valor.</Mensaje>
          )}
          {k.filas.length === 0 && <Mensaje tipo="info">No hubo movimientos en estas fechas: el saldo no cambió.</Mensaje>}
          <p className="texto-ayuda aviso-deslizar">Si la pantalla es angosta, deslice la tabla hacia un lado para ver todas las columnas.</p>
          <div className="tabla-marco" role="region" aria-label="Kardex del producto" tabIndex={0}>
            <TablaKardex k={k} id="tabla-kardex" />
          </div>
          <AreaImpresion k={k} autor={sesion?.nombre || sesion?.usuario || ''} />
        </Bloque>
      )}
    </Pagina>
  );
}
