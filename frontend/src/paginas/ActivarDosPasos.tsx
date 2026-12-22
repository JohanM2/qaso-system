// El operador de la plataforma (tiene acceso a todas las empresas) debe activar la verificación en
// dos pasos antes de usar la aplicación. El servidor tampoco le permite otra cosa (403 DOS_PASOS_REQUERIDO).
import { useEffect } from 'react';
import { useSesion } from '../sesion/Sesion';
import { DosPasos } from './MiCuenta';

export function ActivarDosPasos() {
  const { sesion, salir } = useSesion();
  useEffect(() => { document.title = 'Activar la verificación en dos pasos · QASO SYSTEM'; }, []);

  return (
    <main className="ingreso ingreso-ancho">
      <div className="ingreso-marca" aria-hidden="true"><span className="ingreso-franja" /></div>
      <div className="ingreso-tarjeta">
        <h1 className="ingreso-titulo">QASO SYSTEM</h1>
        <p className="ingreso-sub">Operador de la plataforma</p>
        <p className="ingreso-ayuda">
          Hola, {sesion?.nombre}. Antes de continuar, active la verificación en dos pasos: así, aunque alguien conozca su
          contraseña, no podrá entrar sin su celular.
        </p>
        <DosPasos titulo="Active la verificación en dos pasos" />
        <button type="button" className="boton boton-texto boton-bloque" onClick={() => void salir()}>Salir</button>
      </div>
    </main>
  );
}
