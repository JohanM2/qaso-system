// Campo «Código de barras» de los formularios de producto: se escribe, se lee con la cámara
// o, para un producto que ya existe y no tiene, el ADMIN genera un código interno (EAN-13, prefijo 2009).
import { useState } from 'react';
import { api, rutaProducto } from '../api/cliente';
import { useInvalidarInventario } from '../api/consultas';
import { textoError } from '../componentes/Mensaje';
import { Termino } from '../ayuda/Termino';
import { BotonLeerCodigo } from './BotonEscanear';
import { errorCodigoBarras, NOMBRE_SIMBOLOGIA, simbologia } from './codigos';

interface Props {
  id: string;
  valor: string;
  alCambiar(v: string): void;
  /** Producto ya registrado: permite generar un código interno si no tiene. */
  codigoProducto?: string;
  puedeGenerar?: boolean;
}

export function CampoCodigoBarras({ id, valor, alCambiar, codigoProducto, puedeGenerar }: Props) {
  const invalidar = useInvalidarInventario();
  const [aviso, setAviso] = useState('');
  const [generando, setGenerando] = useState(false);
  const error = errorCodigoBarras(valor);
  const t = valor.trim();
  const ayuda = error || aviso || (t ? `Se imprime como ${NOMBRE_SIMBOLOGIA[simbologia(t)]}.` : 'Opcional: el que viene impreso en el empaque. Si no tiene, la etiqueta usa el código del producto.');

  async function generar() {
    if (!codigoProducto) return;
    setGenerando(true);
    try {
      const r = await api.post<{ codigoBarras: string; mensaje: string }>(rutaProducto(codigoProducto) + '/codigo-interno');
      alCambiar(r.codigoBarras);
      setAviso(r.mensaje + ' Ya quedó guardado.');
      await invalidar();
    } catch (e) {
      setAviso(textoError(e));
    } finally {
      setGenerando(false);
    }
  }

  return (
    <div className="campo campo-barras">
      <span className="campo-etiqueta"><label htmlFor={id}>Código de barras</label><Termino id="codigo-barras" variante="icono" /></span>
      <div className="campo-con-boton">
        <input id={id} value={valor} onChange={(e) => { alCambiar(e.target.value); setAviso(''); }} maxLength={64} spellCheck={false} autoComplete="off"
          inputMode="text" placeholder="Escriba o escanee" aria-invalid={error ? true : undefined} aria-describedby={id + '-ayuda'} />
        <BotonLeerCodigo alLeer={(v) => { alCambiar(v); setAviso(''); }} />
        {puedeGenerar && codigoProducto && !t && (
          <button type="button" className="boton boton-secundario boton-chico" onClick={() => void generar()} disabled={generando}>Generar código interno</button>
        )}
      </div>
      <small id={id + '-ayuda'} className={'campo-ayuda' + (error ? ' campo-ayuda-error' : '')}>{ayuda}</small>
    </div>
  );
}
