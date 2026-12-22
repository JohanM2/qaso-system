// Ventanas de acción sobre un producto: entrada o salida rápida, ajuste por conteo, edición e inactivación.
import { useState, type FormEvent, type ReactNode } from 'react';
import { api, rutaProducto } from '../api/cliente';
import { useInvalidarInventario, useListas, useStock } from '../api/consultas';
import type { ProductoStock } from '../api/tipos';
import { useAvisos } from '../componentes/Avisos';
import { Mensaje, textoError } from '../componentes/Mensaje';
import { Campo } from '../componentes/Pagina';
import { Ventana } from '../componentes/Ventana';
import { fechaIso, fmtNum } from '../util/formato';
import { useBodega } from '../bodega/BodegaActual';
import { CampoCodigoBarras } from '../escaner/CampoCodigoBarras';
import { errorCodigoBarras } from '../escaner/codigos';
import { useSesion } from '../sesion/Sesion';

/** Envía el formulario, muestra el error dentro de la ventana o cierra y avisa si salió bien. */
function useEnvio(alCerrar: () => void) {
  const [error, setError] = useState('');
  const [enviando, setEnviando] = useState(false);
  const avisar = useAvisos();
  const invalidar = useInvalidarInventario();
  async function enviar(fn: () => Promise<{ mensaje?: string; sinCambio?: boolean }>) {
    setError('');
    setEnviando(true);
    try {
      const r = await fn();
      await invalidar();
      alCerrar();
      avisar(r.mensaje ?? 'Listo: se guardó.', r.sinCambio ? 'info' : 'exito');
    } catch (e) {
      setError(textoError(e));
      setEnviando(false);
    }
  }
  return { error, setError, enviando, enviar };
}

/**
 * El producto con su stock más reciente en la bodega de trabajo. La ventana puede abrirse sobre una
 * lista que todavía muestra datos en caché; cuando llega la consulta nueva, la ventana se actualiza.
 */
function useProductoActual(producto: ProductoStock): ProductoStock {
  const { bodega } = useBodega();
  const stock = useStock(bodega);
  return stock.data?.find((p) => p.codigo === producto.codigo) ?? producto;
}

function Resumen({ producto, children }: { producto: ProductoStock; children?: ReactNode }) {
  const { nombre } = useBodega();
  return (
    <p className="resumen-producto">
      <strong>{producto.nombre}</strong>
      <span>Bodega: <strong>{nombre}</strong></span>
      <span>Stock actual: <strong>{fmtNum(producto.cantidad)} {producto.unidad}</strong></span>
      {children}
    </p>
  );
}

export function MovimientoRapido({ producto: inicial, tipo, alCerrar }: { producto: ProductoStock; tipo: 'INGRESO' | 'SALIDA'; alCerrar(): void }) {
  const producto = useProductoActual(inicial);
  const esSalida = tipo === 'SALIDA';
  const [cantidad, setCantidad] = useState('');
  const [fecha, setFecha] = useState(fechaIso());
  const [obs, setObs] = useState('');
  const { bodega } = useBodega();
  const { error, setError, enviando, enviar } = useEnvio(alCerrar);

  function alEnviar(e: FormEvent) {
    e.preventDefault();
    const n = Number(cantidad);
    if (!fecha || !(n > 0)) { setError('Elija la fecha y escriba una cantidad mayor que 0.'); return; }
    if (esSalida && n > producto.cantidad) { setError(`No alcanza: solo hay ${fmtNum(producto.cantidad)} en esta bodega. Escriba una cantidad menor.`); return; }
    void enviar(() => api.post('/movimientos', { codigo: producto.codigo, tipo, fecha, cantidad: n, observaciones: obs.trim(), bodega }));
  }

  return (
    <Ventana titulo={`${esSalida ? 'Registrar salida' : 'Registrar entrada'} — ${producto.codigo}`} alCerrar={alCerrar}>
      <form onSubmit={alEnviar} className="formulario">
        <Resumen producto={producto} />
        <div className="rejilla">
          <Campo etiqueta={esSalida ? 'Cantidad a retirar' : 'Cantidad a ingresar'} id="mr-cantidad">
            <input id="mr-cantidad" type="number" min="0.01" step="0.01" inputMode="decimal" value={cantidad} onChange={(e) => setCantidad(e.target.value)} required autoFocus />
          </Campo>
          <Campo etiqueta="Fecha" id="mr-fecha">
            <input id="mr-fecha" type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} required />
          </Campo>
          <Campo etiqueta="Observaciones" id="mr-obs" ancho>
            <textarea id="mr-obs" rows={2} maxLength={250} value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Opcional: remisión, factura, destino…" />
          </Campo>
        </div>
        {error && <Mensaje tipo="error">{error}</Mensaje>}
        <div className="acciones">
          <button type="submit" className={'boton ' + (esSalida ? 'boton-salida' : 'boton-entrada')} disabled={enviando}>
            {esSalida ? 'Guardar salida' : 'Guardar entrada'}
          </button>
          <button type="button" className="boton boton-secundario" onClick={alCerrar}>Cancelar</button>
        </div>
      </form>
    </Ventana>
  );
}

/** Diferencia que se registrará en un ajuste por conteo (o null si aún no hay número). */
export function previaAjuste(enSistema: number, contadoTexto: string, unidad: string): string {
  if (contadoTexto.trim() === '') return '';
  const contado = Number(contadoTexto);
  if (Number.isNaN(contado)) return '';
  const dif = Math.round((contado - enSistema) * 100) / 100;
  if (dif === 0) return 'Coincide con el sistema: no se registrará ningún ajuste.';
  return `Se registrará un ajuste ${dif > 0 ? 'positivo' : 'negativo'} de ${fmtNum(Math.abs(dif))} ${unidad}.`;
}

export function AjusteConteo({ producto: inicial, alCerrar }: { producto: ProductoStock; alCerrar(): void }) {
  const producto = useProductoActual(inicial);
  const listas = useListas();
  const [contado, setContado] = useState('');
  const [motivo, setMotivo] = useState('Conteo físico');
  const [obs, setObs] = useState('');
  const { bodega } = useBodega();
  const { error, setError, enviando, enviar } = useEnvio(alCerrar);

  function alEnviar(e: FormEvent) {
    e.preventDefault();
    const n = Number(contado);
    if (contado.trim() === '' || Number.isNaN(n) || n < 0) { setError('Escriba cuánto contó (0 o más).'); return; }
    if (motivo === 'Otro' && obs.trim().length < 5) { setError('Si el motivo es «Otro», explique el ajuste en las observaciones.'); return; }
    void enviar(() => api.post('/ajustes/conteo', { codigo: producto.codigo, stockContado: n, motivo, observaciones: obs.trim(), bodega }));
  }

  return (
    <Ventana titulo={`Ajustar stock — ${producto.codigo}`} alCerrar={alCerrar}>
      <form onSubmit={alEnviar} className="formulario">
        <Resumen producto={producto} />
        <div className="rejilla">
          <Campo etiqueta="Stock contado físicamente" id="aj-contado">
            <input id="aj-contado" type="number" min="0" step="0.01" inputMode="decimal" value={contado} onChange={(e) => setContado(e.target.value)} required autoFocus />
          </Campo>
          <Campo etiqueta="Motivo" id="aj-motivo">
            <select id="aj-motivo" value={motivo} onChange={(e) => setMotivo(e.target.value)} required>
              {(listas.data?.motivos ?? ['Conteo físico']).map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </Campo>
          <Campo etiqueta="Observaciones" id="aj-obs" ancho>
            <textarea id="aj-obs" rows={2} maxLength={250} value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Obligatorias si el motivo es Otro" />
          </Campo>
        </div>
        <p className="previa" aria-live="polite" data-prueba="previa-ajuste">{previaAjuste(producto.cantidad, contado, producto.unidad)}</p>
        {error && <Mensaje tipo="error">{error}</Mensaje>}
        <div className="acciones">
          <button type="submit" className="boton boton-principal" disabled={enviando}>Registrar ajuste</button>
          <button type="button" className="boton boton-secundario" onClick={alCerrar}>Cancelar</button>
        </div>
      </form>
    </Ventana>
  );
}

/** Opciones de una lista, agregando el valor actual si ya no está en el catálogo. */
const opciones = (lista: string[] | undefined, actual: string) => {
  const v = [...(lista ?? [])];
  if (actual && !v.includes(actual)) v.unshift(actual);
  return v.map((x) => <option key={x} value={x}>{x}</option>);
};

export function EditarProducto({ producto, alCerrar }: { producto: ProductoStock; alCerrar(): void }) {
  const listas = useListas();
  const [nombre, setNombre] = useState(producto.nombre);
  const [unidad, setUnidad] = useState(producto.unidad);
  const [grupo, setGrupo] = useState(producto.grupo);
  const [stockMin, setStockMin] = useState(String(producto.stockMin));
  // El código de barras solo se envía si cambió (así una lista que no lo trae nunca lo borra)
  const barrasInicial = producto.codigoBarras ?? '';
  const [barras, setBarras] = useState(barrasInicial);
  const { sesion } = useSesion();
  const { error, enviando, enviar } = useEnvio(alCerrar);
  const [errorLocal, setErrorLocal] = useState('');

  function alEnviar(e: FormEvent) {
    e.preventDefault();
    const errorBarras = errorCodigoBarras(barras);
    setErrorLocal(errorBarras);
    if (errorBarras) return;
    void enviar(() => api.put(rutaProducto(producto.codigo), {
      nombre: nombre.trim(), unidad, grupo, stockMin: Number(stockMin) || 0,
      ...(barras.trim() !== barrasInicial ? { codigoBarras: barras.trim() } : {})
    }));
  }

  return (
    <Ventana titulo={`Editar producto ${producto.codigo}`} alCerrar={alCerrar}>
      <form onSubmit={alEnviar} className="formulario">
        <div className="rejilla">
          <Campo etiqueta="Código (no se puede cambiar)" id="ed-codigo">
            <input id="ed-codigo" value={producto.codigo} disabled />
          </Campo>
          <Campo etiqueta="Nombre" id="ed-nombre">
            <input id="ed-nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={100} required autoFocus />
          </Campo>
          <Campo etiqueta="Unidad de medida" id="ed-unidad">
            <select id="ed-unidad" value={unidad} onChange={(e) => setUnidad(e.target.value)} required>{opciones(listas.data?.unidades, producto.unidad)}</select>
          </Campo>
          <Campo etiqueta="Grupo" id="ed-grupo">
            <select id="ed-grupo" value={grupo} onChange={(e) => setGrupo(e.target.value)} required>{opciones(listas.data?.grupos, producto.grupo)}</select>
          </Campo>
          <Campo etiqueta="Stock mínimo" id="ed-minimo">
            <input id="ed-minimo" type="number" min="0" step="0.01" inputMode="decimal" value={stockMin} onChange={(e) => setStockMin(e.target.value)} />
          </Campo>
          <CampoCodigoBarras id="ed-barras" valor={barras} alCambiar={setBarras} codigoProducto={producto.codigo} puedeGenerar={sesion?.rol === 'ADMIN' && !barrasInicial} />
        </div>
        {(errorLocal || error) && <Mensaje tipo="error">{errorLocal || error}</Mensaje>}
        <div className="acciones">
          <button type="submit" className="boton boton-principal" disabled={enviando}>Guardar cambios</button>
          <button type="button" className="boton boton-secundario" onClick={alCerrar}>Cancelar</button>
        </div>
      </form>
    </Ventana>
  );
}

export function ConfirmarEstado({ producto, activar, alCerrar }: { producto: ProductoStock; activar: boolean; alCerrar(): void }) {
  const { error, enviando, enviar } = useEnvio(alCerrar);
  const confirmar = () => void enviar(() => api.patch(rutaProducto(producto.codigo) + '/estado', { activo: activar }));
  return (
    <Ventana titulo={activar ? `Reactivar ${producto.codigo}` : `Desactivar ${producto.codigo}`} alCerrar={alCerrar}>
      <div className="formulario">
        <p>¿{activar ? 'Reactivar' : 'Desactivar'} el producto <strong>{producto.codigo} - {producto.nombre}</strong>?</p>
        {!activar && (
          <p>Ya no saldrá en las búsquedas ni en las alertas, y no recibirá movimientos. Su historia se conserva y puede reactivarlo cuando quiera.</p>
        )}
        {!activar && (producto.total ?? producto.cantidad) > 0 && (
          <Mensaje tipo="aviso">Atención: todavía tiene {fmtNum(producto.total ?? producto.cantidad)} {producto.unidad} en stock.</Mensaje>
        )}
        {error && <Mensaje tipo="error">{error}</Mensaje>}
        <div className="acciones">
          <button type="button" className={'boton ' + (activar ? 'boton-entrada' : 'boton-peligro')} onClick={confirmar} disabled={enviando} autoFocus>
            {activar ? 'Reactivar producto' : 'Desactivar producto'}
          </button>
          <button type="button" className="boton boton-secundario" onClick={alCerrar}>Cancelar</button>
        </div>
      </div>
    </Ventana>
  );
}
