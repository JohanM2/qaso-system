// Etiquetas de productos: se eligen los productos y las copias, el formato (hoja A4 de 24 o
// etiqueta térmica de 50 × 25 mm) y se imprimen o se guardan como PDF desde el navegador.
// Se puede llegar con ?codigos=P001,P002 (desde la ficha) o con ?recepcion=R-000003 (una etiqueta por
// unidad recibida).
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSearchParams } from 'react-router';
import { api, rutaProducto } from '../api/cliente';
import { useInvalidarInventario, useStock } from '../api/consultas';
import type { ProductoStock, Recepcion } from '../api/tipos';
import { TODAS } from '../bodega/BodegaActual';
import { SelectorProducto } from '../componentes/SelectorProducto';
import { Cargando, Mensaje, textoError } from '../componentes/Mensaje';
import { Bloque, Campo, Pagina } from '../componentes/Pagina';
import { BotonEscanear } from '../escaner/BotonEscanear';
import { NOMBRE_SIMBOLOGIA, simbologia } from '../escaner/codigos';
import { Etiqueta, imagenesEtiqueta, type DatosEtiqueta, type FormatoEtiqueta } from '../etiquetas/Etiqueta';
import { useSesion } from '../sesion/Sesion';

export const MAX_COPIAS = 500;
export const MAX_ETIQUETAS = 1000;
export const POR_HOJA = 24;

interface Fila { codigo: string; copias: number }

/** Reparte las etiquetas en hojas (A4: 24 por hoja; térmica: una por "hoja"). */
export function repartirEnHojas<T>(etiquetas: T[], formato: FormatoEtiqueta): T[][] {
  const tam = formato === 'a4' ? POR_HOJA : 1;
  const hojas: T[][] = [];
  for (let i = 0; i < etiquetas.length; i += tam) hojas.push(etiquetas.slice(i, i + tam));
  return hojas;
}

export function Etiquetas() {
  const { sesion } = useSesion();
  const [params] = useSearchParams();
  const stock = useStock(TODAS);
  const invalidar = useInvalidarInventario();
  const productos = useMemo(() => new Map((stock.data ?? []).map((p) => [p.codigo, p])), [stock.data]);

  const [filas, setFilas] = useState<Fila[]>([]);
  const [formato, setFormato] = useState<FormatoEtiqueta>('a4');
  const [conQr, setConQr] = useState(true);
  const [conEmpresa, setConEmpresa] = useState(true);
  const [nuevo, setNuevo] = useState('');
  const [aviso, setAviso] = useState<{ tipo: 'error' | 'exito' | 'info'; texto: string } | null>(null);
  const [cargandoOrigen, setCargandoOrigen] = useState(false);

  // Productos que llegan por la dirección (?codigos= o ?recepcion=)
  useEffect(() => {
    const codigos = (params.get('codigos') ?? '').split(',').map((c) => c.trim().toUpperCase()).filter(Boolean);
    if (codigos.length) setFilas(codigos.slice(0, 200).map((codigo) => ({ codigo, copias: 1 })));
    const recepcion = params.get('recepcion');
    if (!recepcion) return;
    setCargandoOrigen(true);
    api.get<{ recepcion: Recepcion }>('/recepciones/' + encodeURIComponent(recepcion))
      .then((r) => {
        setFilas((r.recepcion.lineas ?? []).map((l) => ({ codigo: l.codigo, copias: Math.min(MAX_COPIAS, Math.max(1, Math.ceil(l.cantidad))) })));
        setAviso({ tipo: 'info', texto: `Una etiqueta por cada unidad recibida en ${r.recepcion.numero}. Puede cambiar las copias.` });
      })
      .catch((e) => setAviso({ tipo: 'error', texto: textoError(e) }))
      .finally(() => setCargandoOrigen(false));
  }, [params]);

  function agregar(codigo: string, sumar = 1): string {
    const c = codigo.trim().toUpperCase();
    const p = productos.get(c);
    if (!p) throw new Error(`No hay ningún producto con el código ${c}. Revise el código.`);
    if (!p.activo) throw new Error(`El producto ${c} está inactivo, así que no tiene etiqueta. Actívelo de nuevo si la necesita.`);
    setFilas((fs) => {
      const i = fs.findIndex((f) => f.codigo === c);
      if (i < 0) return [...fs, { codigo: c, copias: sumar }];
      return fs.map((f, k) => (k === i ? { ...f, copias: Math.min(MAX_COPIAS, f.copias + sumar) } : f));
    });
    return `${c} · ${p.nombre}`;
  }

  async function generarCodigo(codigo: string) {
    try {
      const r = await api.post<{ mensaje: string }>(rutaProducto(codigo) + '/codigo-interno');
      setAviso({ tipo: 'exito', texto: r.mensaje });
      await invalidar();
    } catch (e) {
      setAviso({ tipo: 'error', texto: textoError(e) });
    }
  }

  const validas = filas.filter((f) => productos.has(f.codigo));
  const desconocidas = stock.data ? filas.filter((f) => !productos.has(f.codigo)) : [];
  const total = validas.reduce((s, f) => s + f.copias, 0);
  const demasiadas = total > MAX_ETIQUETAS;
  const empresa = conEmpresa ? sesion?.empresa : undefined;

  // Las imágenes se calculan una vez por producto; las copias reutilizan las mismas
  const imagenes = useMemo(() => {
    const m = new Map<string, ReturnType<typeof imagenesEtiqueta>>();
    for (const f of validas) {
      const p = productos.get(f.codigo)!;
      try { m.set(f.codigo, imagenesEtiqueta(aDatos(p), formato, conQr)); } catch { /* código que no se puede dibujar */ }
    }
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [validas.map((f) => f.codigo).join(','), productos, formato, conQr]);

  const etiquetas = demasiadas ? [] : validas.flatMap((f) => Array.from({ length: f.copias }, () => f.codigo)).filter((c) => imagenes.has(c));
  const hojas = repartirEnHojas(etiquetas, formato);
  const esAdmin = sesion?.rol === 'ADMIN';

  const hojasJsx = hojas.map((hoja, i) => (
    <div key={i} className={'hoja-etiquetas hoja-' + formato} aria-label={`Hoja ${i + 1} de ${hojas.length}`}>
      {hoja.map((codigo, k) => <Etiqueta key={k} p={aDatos(productos.get(codigo)!)} imagenes={imagenes.get(codigo)!} empresa={empresa} formato={formato} />)}
    </div>
  ));

  return (
    <Pagina titulo="Etiquetas" guia="etiquetas"
      descripcion="Etiquetas con el [[código de barras|codigo-barras]] y el [[código QR|codigo-qr]] de cada producto. Se imprimen o se guardan como PDF."
      acciones={<button type="button" className="boton boton-principal" onClick={() => window.print()} disabled={etiquetas.length === 0}>Imprimir {etiquetas.length > 0 ? `(${etiquetas.length})` : ''}</button>}>
      <Bloque titulo="Productos" acciones={
        <BotonEscanear continuo texto="Escanear productos" titulo="Agregar productos a las etiquetas" ayuda="Cada lectura agrega una copia de la etiqueta del producto."
          alProducto={(p) => agregar(p.codigo)} />
      }>
        {stock.isPending || cargandoOrigen ? <Cargando /> : (
          <>
            <form className="fila-agregar" onSubmit={(e) => {
              e.preventDefault();
              try { setAviso({ tipo: 'exito', texto: 'Agregado: ' + agregar(nuevo) }); setNuevo(''); } catch (err) { setAviso({ tipo: 'error', texto: textoError(err) }); }
            }}>
              <Campo etiqueta="Agregar producto" id="et-nuevo">
                <SelectorProducto id="et-nuevo" valor={nuevo} alCambiar={setNuevo} escaner={false} />
              </Campo>
              <button type="submit" className="boton boton-secundario" disabled={!nuevo.trim()}>Agregar</button>
            </form>
            {aviso && <Mensaje tipo={aviso.tipo}>{aviso.texto}</Mensaje>}
            {desconocidas.length > 0 && <Mensaje tipo="aviso">No existen: {desconocidas.map((f) => f.codigo).join(', ')}.</Mensaje>}
            {validas.length === 0 ? (
              <Mensaje tipo="info">Agregue productos escribiendo su nombre o su código, o escaneándolos.</Mensaje>
            ) : (
              <div className="tabla-marco" role="region" aria-label="Productos para las etiquetas" tabIndex={0}>
                <table className="tabla tabla-apilable" id="tabla-etiquetas">
                  <thead><tr><th>Código</th><th>Producto</th><th>Código de barras</th><th className="num">Copias</th><th>Acciones</th></tr></thead>
                  <tbody>
                    {validas.map((f) => {
                      const p = productos.get(f.codigo)!;
                      return (
                        <tr key={f.codigo}>
                          <td data-etiqueta="Código" className="celda-codigo">{p.codigo}</td>
                          <td data-etiqueta="Producto">{p.nombre}</td>
                          <td data-etiqueta="Código de barras">{p.codigoBarras
                            ? <>{p.codigoBarras} <span className="texto-ayuda">({NOMBRE_SIMBOLOGIA[simbologia(p.codigoBarras)]})</span></>
                            : <span className="texto-ayuda">Sin código: se imprime el código del producto (Code 128)</span>}</td>
                          <td data-etiqueta="Copias" className="num">
                            <label className="solo-lectores" htmlFor={'et-copias-' + f.codigo}>Copias de {p.codigo}</label>
                            <input id={'et-copias-' + f.codigo} className="campo-copias" type="number" min={1} max={MAX_COPIAS} step={1} value={f.copias}
                              onChange={(e) => {
                                const n = Math.min(MAX_COPIAS, Math.max(1, Math.floor(Number(e.target.value) || 1)));
                                setFilas((fs) => fs.map((x) => (x.codigo === f.codigo ? { ...x, copias: n } : x)));
                              }} />
                          </td>
                          <td data-etiqueta="Acciones">
                            <div className="acciones-fila">
                              {esAdmin && !p.codigoBarras && (
                                <button type="button" className="boton boton-secundario boton-chico" onClick={() => void generarCodigo(p.codigo)}>Generar código</button>
                              )}
                              <button type="button" className="boton boton-texto boton-chico" aria-label={`Quitar ${p.codigo}`}
                                onClick={() => setFilas((fs) => fs.filter((x) => x.codigo !== f.codigo))}>Quitar</button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </Bloque>

      <Bloque titulo="Tamaño y contenido">
        <fieldset className="opciones-formato">
          <legend className="solo-lectores">Tamaño de las etiquetas</legend>
          <label><input type="radio" name="formato" checked={formato === 'a4'} onChange={() => setFormato('a4')} /> Hoja A4 · 24 etiquetas de 70 × 37 mm (3 × 8)</label>
          <label><input type="radio" name="formato" checked={formato === 'termica'} onChange={() => setFormato('termica')} /> Impresora térmica · una etiqueta de 50 × 25 mm por página</label>
        </fieldset>
        <div className="opciones-formato">
          <label><input type="checkbox" checked={conQr} onChange={(e) => setConQr(e.target.checked)} /> Incluir QR (abre la ficha del producto)</label>
          <label><input type="checkbox" checked={conEmpresa} onChange={(e) => setConEmpresa(e.target.checked)} /> Incluir el nombre de la empresa</label>
        </div>
        {conQr && <p className="texto-ayuda">El QR lleva la dirección {window.location.origin}/productos/… Si la aplicación cambia de dirección (por ejemplo, al publicarla con dominio), vuelva a imprimir las etiquetas.</p>}
        {demasiadas && <Mensaje tipo="error">Son {total} etiquetas: el máximo por impresión es {MAX_ETIQUETAS}. Reduzca las copias.</Mensaje>}
      </Bloque>

      {etiquetas.length > 0 && (
        <Bloque titulo={`Vista previa · ${etiquetas.length} ${etiquetas.length === 1 ? 'etiqueta' : 'etiquetas'} en ${hojas.length} ${formato === 'a4' ? (hojas.length === 1 ? 'hoja' : 'hojas') : (hojas.length === 1 ? 'página' : 'páginas')}`}>
          <div className={'vista-etiquetas vista-' + formato}>{hojasJsx}</div>
        </Bloque>
      )}

      {etiquetas.length > 0 && createPortal(<div className={'area-impresion impresion-etiquetas impresion-' + formato}>{hojasJsx}</div>, document.body)}
    </Pagina>
  );
}

const aDatos = (p: ProductoStock): DatosEtiqueta => ({ codigo: p.codigo, nombre: p.nombre, unidad: p.unidad, codigoBarras: p.codigoBarras ?? '' });
