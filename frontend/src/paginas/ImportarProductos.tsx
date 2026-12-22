// Importar productos y su cantidad inicial desde Excel o CSV. Solo ADMIN.
// Tres pasos: descargar la plantilla, revisar el archivo (no guarda nada) e importar (todo o nada).
import { useId, useRef, useState } from 'react';
import { Link } from 'react-router';
import { api, descargarDeApi } from '../api/cliente';
import { useInvalidarInventario } from '../api/consultas';
import type { FilaImportacion, RevisionImportacion } from '../api/tipos';
import { useAvisos } from '../componentes/Avisos';
import { Cargando, Mensaje, textoError, type TipoMensaje } from '../componentes/Mensaje';
import { Bloque, Pagina } from '../componentes/Pagina';
import { Ventana } from '../componentes/Ventana';
import { fmtNum, fmtPesos } from '../util/formato';

/** El mismo límite del servidor (y de Nginx). */
export const MAX_BYTES = 1024 * 1024;
/** Filas que se muestran a la vez en la tabla de la revisión. */
const MAX_VISIBLES = 300;

/** Revisa el archivo elegido antes de enviarlo: tamaño y tipo. Devuelve el problema o null. */
export function problemaArchivo(a: { name: string; size: number }): string | null {
  const nombre = a.name.toLowerCase();
  if (nombre.endsWith('.xls')) return 'Ese archivo es de una versión antigua de Excel (.xls). Ábralo en Excel, guárdelo como «Libro de Excel (.xlsx)» y elíjalo de nuevo.';
  if (!/\.(xlsx|csv|txt)$/.test(nombre)) return 'Elija un archivo de Excel (.xlsx) o el «delimitado por comas» que guarda Excel.';
  if (a.size === 0) return 'El archivo está vacío. Elija otro.';
  if (a.size > MAX_BYTES) return 'El archivo pesa más de 1 MB. Divídalo en archivos de máximo 2.000 productos.';
  return null;
}

function Revision({ fila }: { fila: FilaImportacion }) {
  if (!fila.errores.length && !fila.avisos.length) return <span className="texto-entrada">Bien</span>;
  return (
    <ul className="lista-revision">
      {fila.errores.map((e) => <li key={e} className="revision-error">{e}</li>)}
      {fila.avisos.map((a) => <li key={a} className="revision-aviso">{a}</li>)}
    </ul>
  );
}

export function ImportarProductos() {
  const idArchivo = useId();
  const entrada = useRef<HTMLInputElement>(null);
  const invalidar = useInvalidarInventario();
  const avisar = useAvisos();
  const [archivo, setArchivo] = useState<File | null>(null);
  const [revision, setRevision] = useState<RevisionImportacion | null>(null);
  const [estado, setEstado] = useState<{ tipo: TipoMensaje; texto: string } | null>(null);
  const [ocupado, setOcupado] = useState<'' | 'revisar' | 'importar'>('');
  const [soloProblemas, setSoloProblemas] = useState(false);
  const [confirmar, setConfirmar] = useState(false);
  const [importado, setImportado] = useState(false);

  async function descargarPlantilla() {
    try { avisar('Plantilla descargada: ' + await descargarDeApi('/productos/importacion/plantilla', 'Plantilla_productos_QASO.xlsx')); }
    catch (e) { setEstado({ tipo: 'error', texto: textoError(e) }); }
  }

  function elegir(a: File | null) {
    setArchivo(a);
    setRevision(null);
    setImportado(false);
    setEstado(a ? (problemaArchivo(a) ? { tipo: 'error', texto: problemaArchivo(a)! } : null) : null);
  }

  async function revisar() {
    if (!archivo) { setEstado({ tipo: 'error', texto: 'Primero elija el archivo con los productos.' }); entrada.current?.focus(); return; }
    const problema = problemaArchivo(archivo);
    if (problema) { setEstado({ tipo: 'error', texto: problema }); return; }
    setOcupado('revisar'); setEstado(null); setRevision(null); setImportado(false);
    try {
      const r = await api.archivo<RevisionImportacion>('/productos/importacion/revision', archivo, { nombre: archivo.name });
      setRevision(r);
      setSoloProblemas(r.resumen.conErrores > 0);
    } catch (e) {
      setEstado({ tipo: 'error', texto: textoError(e) });
    } finally {
      setOcupado('');
    }
  }

  async function importar() {
    if (!archivo) return;
    setConfirmar(false);
    setOcupado('importar'); setEstado(null);
    try {
      const r = await api.archivo<{ mensaje: string }>('/productos/importacion', archivo, { nombre: archivo.name });
      setEstado({ tipo: 'exito', texto: r.mensaje });
      setImportado(true);
      await invalidar();
    } catch (e) {
      setEstado({ tipo: 'error', texto: textoError(e) });
    } finally {
      setOcupado('');
    }
  }

  const s = revision?.resumen;
  const filas = revision ? (soloProblemas ? revision.filas.filter((f) => f.errores.length || f.avisos.length) : revision.filas) : [];

  return (
    <Pagina titulo="Importar productos" guia="importar-productos"
      descripcion="Cree muchos productos de una vez desde un archivo de Excel, con su [[cantidad inicial|inventario-inicial]] y su costo.">
      <Bloque titulo="1. Descargue la plantilla">
        <p className="texto-ayuda">Es un archivo de Excel con los títulos de las columnas y una hoja de instrucciones. Escriba un producto por fila. Solo el código y el nombre son obligatorios.</p>
        <div className="acciones">
          <button type="button" className="boton boton-secundario" onClick={() => void descargarPlantilla()}>Descargar plantilla</button>
        </div>
      </Bloque>

      <Bloque titulo="2. Elija su archivo y revíselo">
        <div className="campo campo-ancho">
          <label htmlFor={idArchivo}>Archivo de Excel</label>
          <input ref={entrada} id={idArchivo} type="file" aria-describedby={idArchivo + '-ayuda'}
            accept=".xlsx,.csv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
            onChange={(e) => elegir(e.target.files?.[0] ?? null)} />
          <small id={idArchivo + '-ayuda'} className="campo-ayuda">Termina en .xlsx. También sirve el «delimitado por comas» que guarda Excel. Máximo 1 MB y 2.000 productos.</small>
        </div>
        <div className="acciones">
          <button type="button" className="boton boton-principal" onClick={() => void revisar()} disabled={ocupado !== ''}>Revisar</button>
        </div>
        <div aria-live="polite">
          {ocupado === 'revisar' && <Cargando texto="Revisando el archivo…" />}
          {estado && !revision && <Mensaje tipo={estado.tipo}>{estado.texto}</Mensaje>}
        </div>

        {revision && s && (
          <div className="revision-importacion">
            <dl className="cifras" aria-label="Resumen de la revisión">
              <div><dt>Productos en el archivo</dt><dd>{fmtNum(s.productos)}</dd></div>
              <div><dt>Filas con errores</dt><dd className={s.conErrores ? 'texto-salida' : undefined}>{fmtNum(s.conErrores)}</dd></div>
              <div><dt>Filas con avisos</dt><dd>{fmtNum(s.conAvisos)}</dd></div>
              <div><dt>Con cantidad inicial</dt><dd>{fmtNum(s.conCantidad)}</dd></div>
              <div><dt>Valor inicial</dt><dd>{fmtPesos(s.valorInicial)}</dd></div>
            </dl>
            {(s.unidadesNuevas.length > 0 || s.gruposNuevos.length > 0) && (
              <p className="texto-ayuda">
                {s.unidadesNuevas.length + s.gruposNuevos.length === 1 ? 'Se va a crear' : 'Se van a crear'}
                {s.unidadesNuevas.length > 0 && <> {s.unidadesNuevas.length === 1 ? 'la unidad' : 'las unidades'} <strong>{s.unidadesNuevas.join(', ')}</strong></>}
                {s.unidadesNuevas.length > 0 && s.gruposNuevos.length > 0 && ' y'}
                {s.gruposNuevos.length > 0 && <> {s.gruposNuevos.length === 1 ? 'el grupo' : 'los grupos'} <strong>{s.gruposNuevos.join(', ')}</strong></>}.
              </p>
            )}
            {revision.columnas.ignoradas.length > 0 && (
              <p className="texto-ayuda">Estas columnas no se usan y no se importan: {revision.columnas.ignoradas.join(', ')}.</p>
            )}
            {s.conErrores > 0
              ? <Mensaje tipo="error">{s.conErrores === 1 ? 'Una fila tiene' : `${fmtNum(s.conErrores)} filas tienen`} errores. Corríjalos en el archivo, guárdelo y vuelva a tocar «Revisar».</Mensaje>
              : <Mensaje tipo="exito">El archivo está listo: ninguna fila tiene errores.{s.sinCosto > 0 && ` ${s.sinCosto === 1 ? 'Un producto' : `${fmtNum(s.sinCosto)} productos`} con cantidad no ${s.sinCosto === 1 ? 'tiene' : 'tienen'} costo: no tendrán valor en pesos hasta su primera compra.`}</Mensaje>}

            <label className="casilla">
              <input type="checkbox" checked={soloProblemas} onChange={(e) => setSoloProblemas(e.target.checked)} />
              Mostrar solo las filas con errores o avisos
            </label>
            {filas.length === 0 ? <p className="texto-ayuda">Ninguna fila tiene errores ni avisos.</p> : (
              <div className="tabla-marco" role="region" aria-label="Revisión de cada fila del archivo" tabIndex={0}>
                <table className="tabla tabla-apilable tabla-importacion">
                  <thead>
                    <tr>
                      <th scope="col" className="num">Fila</th><th scope="col">Código</th><th scope="col">Nombre</th><th scope="col">Unidad</th><th scope="col">Grupo</th>
                      <th scope="col" className="num">Cantidad inicial</th><th scope="col" className="num">Costo por unidad</th><th scope="col">Bodega</th><th scope="col">Revisión</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filas.slice(0, MAX_VISIBLES).map((f) => (
                      <tr key={f.fila} className={f.errores.length ? 'fila-error' : f.avisos.length ? 'fila-aviso' : undefined}>
                        <td data-etiqueta="Fila" className="num">{f.fila}</td>
                        <td data-etiqueta="Código" className="celda-codigo">{f.codigo}</td>
                        <td data-etiqueta="Nombre">{f.nombre}</td>
                        <td data-etiqueta="Unidad">{f.unidad}</td>
                        <td data-etiqueta="Grupo">{f.grupo}</td>
                        <td data-etiqueta="Cantidad inicial" className="num">{f.cantidad ? fmtNum(f.cantidad) : ''}</td>
                        <td data-etiqueta="Costo por unidad" className="num">{f.costo === null ? '' : fmtPesos(f.costo)}</td>
                        <td data-etiqueta="Bodega">{f.cantidad ? f.bodega : ''}</td>
                        <td data-etiqueta="Revisión"><Revision fila={f} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {filas.length > MAX_VISIBLES && <p className="texto-ayuda">Se muestran las primeras {fmtNum(MAX_VISIBLES)} de {fmtNum(filas.length)} filas.</p>}
          </div>
        )}
      </Bloque>

      <Bloque titulo="3. Importe los productos">
        {!revision || !s ? (
          <p className="texto-ayuda">Primero revise el archivo. Si ninguna fila tiene errores, aquí lo podrá importar.</p>
        ) : importado ? (
          <Mensaje tipo="exito" accion={<Link to="/inventario" className="boton boton-chico boton-secundario">Ver inventario</Link>}>{estado?.texto}</Mensaje>
        ) : (
          <>
            <p className="texto-ayuda">Se crean todos los productos o ninguno. La cantidad inicial entra con la fecha de hoy y la nota «Inventario inicial (importación)».</p>
            <div className="acciones">
              <button type="button" className="boton boton-principal" disabled={!s.puedeImportar || ocupado !== ''} onClick={() => setConfirmar(true)}>
                Importar {s.productos === 1 ? 'un producto' : `${fmtNum(s.productos)} productos`}
              </button>
            </div>
            {ocupado === 'importar' && <Cargando texto="Importando…" />}
            {estado && revision && <Mensaje tipo={estado.tipo}>{estado.texto}</Mensaje>}
          </>
        )}
      </Bloque>

      {confirmar && s && (
        <Ventana titulo="¿Importar los productos?" alCerrar={() => setConfirmar(false)}>
          <p>Se van a crear <strong>{s.productos === 1 ? 'un producto' : `${fmtNum(s.productos)} productos`}</strong>
            {s.conCantidad > 0 && <> y {s.conCantidad === 1 ? 'la entrada' : `${fmtNum(s.conCantidad)} entradas`} de su cantidad inicial, por {fmtPesos(s.valorInicial)}</>}.</p>
          <p className="texto-ayuda">Después no se pueden borrar: un producto se desactiva y una cantidad se corrige con un ajuste.</p>
          <div className="acciones">
            <button type="button" className="boton boton-principal" onClick={() => void importar()} autoFocus>Sí, importar</button>
            <button type="button" className="boton boton-secundario" onClick={() => setConfirmar(false)}>Cancelar</button>
          </div>
        </Ventana>
      )}
    </Pagina>
  );
}
