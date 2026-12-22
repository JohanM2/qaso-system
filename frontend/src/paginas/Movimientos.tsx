// Registro de movimientos: entradas y salidas (ADMIN y BODEGA); ajustes con motivo (solo ADMIN).
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api } from '../api/cliente';
import { useInvalidarInventario, useListas } from '../api/consultas';
import { SelectorProducto } from '../componentes/SelectorProducto';
import { useGuardarConTeclado } from '../componentes/atajos';
import { Mensaje, textoError, type TipoMensaje } from '../componentes/Mensaje';
import { Bloque, Campo, Pagina } from '../componentes/Pagina';
import { useSesion } from '../sesion/Sesion';
import { fechaIso } from '../util/formato';
import { useBodega } from '../bodega/BodegaActual';
import { useAbrirDesdeDireccion } from '../busqueda/direccion';

const TIPOS = [
  { valor: 'INGRESO', texto: 'Entrada (llegó mercancía)', ayuda: 'Cantidad que entra', termino: 'entrada' },
  { valor: 'SALIDA', texto: 'Salida (salió mercancía)', ayuda: 'Cantidad que sale', termino: 'salida' },
  { valor: 'AJUSTE_POSITIVO', texto: 'Ajuste positivo (sobra)', ayuda: 'Cantidad a sumar', admin: true, termino: 'ajuste' },
  { valor: 'AJUSTE_NEGATIVO', texto: 'Ajuste negativo (falta)', ayuda: 'Cantidad a restar', admin: true, termino: 'ajuste' }
];

const nuevo = () => ({ codigo: '', fecha: fechaIso(), tipo: 'INGRESO', cantidad: '', motivo: '', observaciones: '' });

export function Movimientos() {
  const { sesion } = useSesion();
  const { bodega: bodegaTrabajo, puedeRegistrar, registrables } = useBodega();
  // La bodega del movimiento empieza en la de trabajo, si el usuario puede registrar en ella
  const inicial = puedeRegistrar ? bodegaTrabajo : registrables[0]?.codigo ?? '';
  const [bodega, setBodega] = useState(inicial);
  useEffect(() => { setBodega(inicial); }, [inicial]);
  const listas = useListas();
  const invalidar = useInvalidarInventario();
  const [d, setD] = useState(nuevo);
  const [estado, setEstado] = useState<{ tipo: TipoMensaje; texto: string } | null>(null);
  const [enviando, setEnviando] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  useGuardarConTeclado(form);

  const tipos = TIPOS.filter((t) => !t.admin || sesion?.rol === 'ADMIN');
  // El buscador llega con el tipo ya elegido («vender» → ?tipo=SALIDA)
  useAbrirDesdeDireccion('tipo', (t) => { if (tipos.some((x) => x.valor === t)) setD((x) => ({ ...x, tipo: t, motivo: '' })); });
  const esAjuste = d.tipo.startsWith('AJUSTE');
  const tipo = TIPOS.find((t) => t.valor === d.tipo)!;
  const cambiar = (k: keyof ReturnType<typeof nuevo>) => (e: { target: { value: string } }) => setD({ ...d, [k]: e.target.value });

  async function enviar(e: FormEvent) {
    e.preventDefault();
    const cantidad = Number(d.cantidad);
    if (!d.codigo.trim()) { setEstado({ tipo: 'error', texto: 'Elija el producto: escriba su nombre o su código, o escanéelo.' }); return; }
    if (!d.fecha) { setEstado({ tipo: 'error', texto: 'Elija la fecha del movimiento.' }); return; }
    if (!(cantidad > 0)) { setEstado({ tipo: 'error', texto: 'Escriba una cantidad mayor que 0.' }); return; }
    if (!bodega) { setEstado({ tipo: 'error', texto: 'No tiene bodegas asignadas. Pida a un administrador que le asigne una.' }); return; }
    if (esAjuste && !d.motivo) { setEstado({ tipo: 'error', texto: 'Elija el motivo del ajuste.' }); return; }
    if (esAjuste && d.motivo === 'Otro' && d.observaciones.trim().length < 5) {
      setEstado({ tipo: 'error', texto: 'Si el motivo es «Otro», explique el ajuste en las observaciones.' });
      return;
    }
    setEnviando(true);
    try {
      const r = await api.post<{ mensaje: string }>('/movimientos', {
        codigo: d.codigo.trim().toUpperCase(), fecha: d.fecha, tipo: d.tipo, cantidad, observaciones: d.observaciones.trim(), bodega,
        ...(esAjuste ? { motivo: d.motivo } : {})
      });
      setEstado({ tipo: 'exito', texto: r.mensaje });
      setD(nuevo());
      await invalidar();
    } catch (err) {
      setEstado({ tipo: 'error', texto: textoError(err) });
    } finally {
      setEnviando(false);
    }
  }

  return (
    <Pagina titulo="Movimientos" guia="movimientos"
      descripcion="Registre la mercancía que entra o sale de una [[bodega|bodega]]. Para pasarla de una bodega a otra use Traslados. Atajo: Ctrl+S guarda.">
      <Bloque titulo="Nuevo movimiento">
        <form ref={form} onSubmit={enviar} className="formulario" id="form-movimiento">
          <div className="rejilla">
            <Campo etiqueta="Bodega del movimiento" id="mov-bodega" termino="bodega">
              <select id="mov-bodega" value={bodega} onChange={(e) => setBodega(e.target.value)} required>
                {registrables.length === 0 && <option value="">No tiene bodegas asignadas</option>}
                {registrables.map((b) => <option key={b.codigo} value={b.codigo}>{b.nombre}</option>)}
              </select>
            </Campo>
            <Campo etiqueta="Producto" id="mov-codigo">
              <SelectorProducto id="mov-codigo" valor={d.codigo} alCambiar={(v) => setD((x) => ({ ...x, codigo: v }))} bodega={bodega || undefined} />
            </Campo>
            <Campo etiqueta="Fecha" id="mov-fecha">
              <input id="mov-fecha" type="date" value={d.fecha} onChange={cambiar('fecha')} required />
            </Campo>
            <Campo etiqueta="Tipo de movimiento" id="mov-tipo" termino={tipo.termino}>
              <select id="mov-tipo" value={d.tipo} onChange={(e) => setD({ ...d, tipo: e.target.value, motivo: '' })} required>
                {tipos.map((t) => <option key={t.valor} value={t.valor}>{t.texto}</option>)}
              </select>
            </Campo>
            <Campo etiqueta="Cantidad" id="mov-cantidad">
              <input id="mov-cantidad" type="number" min="0.01" step="0.01" inputMode="decimal" value={d.cantidad} onChange={cambiar('cantidad')} placeholder={tipo.ayuda} required />
            </Campo>
            {esAjuste && (
              <Campo etiqueta="Motivo del ajuste" id="mov-motivo" ayuda="Queda guardado en la auditoría.">
                <select id="mov-motivo" value={d.motivo} onChange={cambiar('motivo')} required>
                  <option value="">Elija el motivo…</option>
                  {(listas.data?.motivos ?? []).map((m) => <option key={m} value={m}>{m}</option>)}
                </select>
              </Campo>
            )}
            <Campo etiqueta="Observaciones" id="mov-obs" ancho>
              <textarea id="mov-obs" rows={3} maxLength={250} value={d.observaciones} onChange={cambiar('observaciones')}
                placeholder={esAjuste ? 'Obligatorias si el motivo es Otro' : 'Opcional: remisión, factura, destino…'} />
            </Campo>
          </div>
          <div className="acciones">
            <button type="submit" className="boton boton-principal" disabled={enviando}>Guardar movimiento</button>
            <button type="button" className="boton boton-secundario" onClick={() => { setD(nuevo()); setEstado(null); }}>Limpiar</button>
          </div>
        </form>
        {estado && (
          <Mensaje tipo={estado.tipo}
            accion={estado.tipo === 'exito' ? <Link to="/inventario" className="boton boton-chico boton-secundario">Ver inventario</Link> : undefined}>
            {estado.texto}
          </Mensaje>
        )}
      </Bloque>
    </Pagina>
  );
}
