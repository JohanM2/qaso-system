// Guía de primeros pasos en el Panel, para una empresa nueva o vacía.
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useEmpresa, useResumen } from '../api/consultas';
import { TODAS } from '../bodega/BodegaActual';
import { Mensaje } from '../componentes/Mensaje';
import { useSesion } from '../sesion/Sesion';
import { empresaVacia, guardarPreferencias, leerPreferencias, pasosPara } from './primeros_pasos';

export function PrimerosPasos() {
  const { sesion } = useSesion();
  const usuario = sesion?.usuario ?? '';
  const rol = sesion?.rol ?? 'CONSULTA';
  const resumen = useResumen(TODAS);
  const empresa = useEmpresa(rol === 'ADMIN');
  const [pref, setPref] = useState(() => leerPreferencias(usuario));
  const r = resumen.data;
  const productos = r ? r.totalProductos + r.inactivos : 0;
  const movimientos = r?.totalMovimientos ?? 0;

  // La guía se enciende sola la primera vez que la persona entra a una empresa que está empezando
  useEffect(() => {
    if (r && pref.primerosPasos === undefined && empresaVacia(productos, movimientos) && (rol === 'ADMIN' || rol === 'BODEGA')) {
      setPref(guardarPreferencias(usuario, { primerosPasos: 'activo' }));
    }
  }, [r, pref.primerosPasos, productos, movimientos, rol, usuario]);

  if (!r) return null;

  // Consulta no registra nada: si la empresa no tiene productos, se le dice qué esperar
  if (rol === 'CONSULTA') {
    return productos === 0 ? (
      <Mensaje tipo="info" accion={<Link to="/ayuda" className="boton boton-chico boton-secundario">Abrir la Ayuda</Link>}>
        Su empresa todavía no tiene productos. Cuando los registren, aquí verá el inventario.
      </Mensaje>
    ) : null;
  }

  if (pref.primerosPasos !== 'activo') return null;
  const empresaCompleta = !!(empresa.data && (empresa.data.direccion || empresa.data.telefono));
  const pasos = pasosPara({ rol, productos, movimientos, empresaCompleta, inventarioVisto: !!pref.inventarioVisto });
  if (!pasos.length || (rol === 'ADMIN' && empresa.isPending)) return null;
  const listos = pasos.filter((p) => p.hecho).length;
  const siguiente = pasos.find((p) => !p.hecho);
  const ocultar = () => setPref(guardarPreferencias(usuario, { primerosPasos: 'oculto' }));

  return (
    <section className="bloque primeros-pasos" aria-labelledby="titulo-primeros-pasos" data-primeros-pasos={`${listos}/${pasos.length}`}>
      <header className="bloque-cabecera">
        <h2 id="titulo-primeros-pasos">{siguiente ? 'Primeros pasos' : '¡Listo! Ya sabe lo básico'}</h2>
        <span className="primeros-pasos-avance">{listos} de {pasos.length} listos</span>
      </header>
      <div className="bloque-cuerpo">
        <div className="barra-avance" role="progressbar" aria-label="Avance de los primeros pasos" aria-valuemin={0} aria-valuemax={pasos.length}
          aria-valuenow={listos} aria-valuetext={`${listos} de ${pasos.length} pasos listos`}>
          <span style={{ width: `${(100 * listos) / pasos.length}%` }} />
        </div>
        {siguiente ? (
          <ol className="primeros-pasos-lista">
            {pasos.map((p) => (
              <li key={p.id} className={p.hecho ? 'paso-hecho' : p === siguiente ? 'paso-siguiente' : ''} data-paso={p.id}>
                <span className="paso-marca" aria-hidden="true">{p.hecho ? '✓' : ''}</span>
                <div className="paso-texto">
                  <strong>{p.titulo}</strong>
                  <span className="solo-lectores">{p.hecho ? ' (listo)' : ' (pendiente)'}</span>
                  <span className="paso-detalle">{p.detalle}</span>
                </div>
                {!p.hecho && (
                  <Link to={p.ruta} className={'boton boton-chico ' + (p === siguiente ? 'boton-principal' : 'boton-secundario')}>{p.boton}</Link>
                )}
              </li>
            ))}
          </ol>
        ) : (
          <p>Ya tiene productos, registró su primera entrada y vio el inventario. En la <Link to="/ayuda">Ayuda</Link> encuentra
            qué significa cada palabra y cómo funciona cada pantalla.</p>
        )}
        <div className="acciones primeros-pasos-acciones">
          <button type="button" className={'boton boton-chico ' + (siguiente ? 'boton-texto' : 'boton-secundario')} onClick={ocultar}>
            {siguiente ? 'Ocultar los primeros pasos' : 'Cerrar'}
          </button>
          {siguiente && <span className="texto-ayuda">Puede volver a verlos desde la Ayuda.</span>}
        </div>
      </div>
    </section>
  );
}
