// Bloque plegable «¿Cómo funciona esta pantalla?» bajo el título de cada pantalla.
// Usa <details>, que el navegador abre y cierra con el teclado y anuncia a los lectores de pantalla.
import { useSesion } from '../sesion/Sesion';
import { GUIAS, pasosDe, type PantallaGuia } from './guias';
import { TextoConTerminos } from './Termino';

export function ComoFunciona({ pantalla, abierta = false }: { pantalla: PantallaGuia; abierta?: boolean }) {
  const { sesion } = useSesion();
  const guia = GUIAS[pantalla];
  const pasos = pasosDe(guia, sesion?.rol ?? '');
  return (
    <details className="como-funciona" open={abierta} data-guia={pantalla}>
      <summary>¿Cómo funciona esta pantalla?</summary>
      <ol className="como-funciona-pasos">
        {pasos.map((p) => <li key={p}><TextoConTerminos texto={p} /></li>)}
      </ol>
      {'consejo' in guia && guia.consejo && <p className="como-funciona-consejo"><strong>Consejo:</strong> <TextoConTerminos texto={guia.consejo} /></p>}
    </details>
  );
}
