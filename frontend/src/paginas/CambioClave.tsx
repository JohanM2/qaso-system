// Quien entra con una contraseña temporal (por ejemplo, un administrador de una empresa
// recién creada) debe cambiarla antes de usar la aplicación. El servidor tampoco le permite otra cosa.
import { useEffect } from 'react';
import { useSesion } from '../sesion/Sesion';
import { CambiarClave } from './MiCuenta';

export function CambioClave() {
  const { sesion, actualizar, salir } = useSesion();
  useEffect(() => { document.title = 'Cambiar contraseña · QASO SYSTEM'; }, []);

  return (
    <main className="ingreso ingreso-ancho">
      <div className="ingreso-marca" aria-hidden="true"><span className="ingreso-franja" /></div>
      <div className="ingreso-tarjeta">
        <h1 className="ingreso-titulo">QASO SYSTEM</h1>
        <p className="ingreso-sub">{sesion?.empresa}</p>
        <p className="ingreso-ayuda">
          Hola, {sesion?.nombre}. Su contraseña es temporal: para proteger su cuenta, escriba una nueva antes de continuar.
        </p>
        <CambiarClave titulo="Cambie su contraseña temporal" alCambiar={actualizar} />
        <button type="button" className="boton boton-texto boton-bloque" onClick={() => void salir()}>Salir</button>
      </div>
    </main>
  );
}
