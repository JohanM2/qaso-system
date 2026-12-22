// Pantalla Ayuda. Glosario con buscador, cómo funciona cada pantalla y los primeros pasos.
import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { CATEGORIAS_GLOSARIO, buscarEnGlosario, type TerminoGlosario } from '../ayuda/glosario';
import { guiasPara, pasosDe } from '../ayuda/guias';
import { guardarPreferencias } from '../ayuda/primeros_pasos';
import { TextoConTerminos } from '../ayuda/Termino';
import { Bloque, Campo, Pagina } from '../componentes/Pagina';
import { useSesion } from '../sesion/Sesion';

function Definicion({ t, resaltado }: { t: TerminoGlosario; resaltado: boolean }) {
  return (
    <div className={'glosario-termino' + (resaltado ? ' resaltado' : '')} id={t.id} tabIndex={-1}>
      <dt>{t.termino}</dt>
      <dd>
        {t.definicion}
        {t.pantalla && <> <Link to={t.pantalla.ruta} className="glosario-pantalla">Ir a {t.pantalla.texto}</Link></>}
      </dd>
    </div>
  );
}

export function Ayuda() {
  const { sesion } = useSesion();
  const rol = sesion?.rol ?? 'CONSULTA';
  const ubicacion = useLocation();
  const navegar = useNavigate();
  const [texto, setTexto] = useState('');
  const resaltado = decodeURIComponent(ubicacion.hash.replace(/^#/, ''));

  // Al llegar desde la burbuja de un término (/ayuda#stock-minimo), se muestra ese término
  useEffect(() => {
    if (!resaltado) return;
    setTexto('');
    requestAnimationFrame(() => {
      const el = document.getElementById(resaltado);
      el?.scrollIntoView({ block: 'center' });
      el?.focus({ preventScroll: true });
    });
  }, [resaltado]);

  const encontrados = buscarEnGlosario(texto);
  const buscando = texto.trim() !== '';
  const verPrimerosPasos = () => {
    if (sesion) guardarPreferencias(sesion.usuario, { primerosPasos: 'activo' });
    navegar('/');
  };

  return (
    <Pagina titulo="Ayuda" descripcion="Qué significa cada palabra de la aplicación y cómo se usa cada pantalla.">
      {(rol === 'ADMIN' || rol === 'BODEGA') && (
        <Bloque titulo="Primeros pasos">
          <p className="texto-ayuda">Una lista corta para empezar: crear un producto, registrar su primera entrada y ver el inventario.</p>
          <button type="button" className="boton boton-secundario" onClick={verPrimerosPasos}>Ver los primeros pasos en el Panel</button>
        </Bloque>
      )}

      <Bloque titulo="Glosario">
        <div className="glosario-buscar">
          <Campo etiqueta="Buscar una palabra" id="glosario-buscar" ayuda="Por ejemplo: mínimo, traslado o ajuste.">
            <input id="glosario-buscar" type="search" value={texto} onChange={(e) => setTexto(e.target.value)} autoComplete="off" />
          </Campo>
        </div>
        <p className="texto-ayuda" aria-live="polite" id="glosario-resultado">
          {buscando ? (encontrados.length === 0
            ? `No encontramos «${texto.trim()}». Pruebe con otra palabra.`
            : `${encontrados.length} ${encontrados.length === 1 ? 'palabra encontrada' : 'palabras encontradas'}.`) : ''}
        </p>
        {buscando ? (
          <dl className="glosario">{encontrados.map((t) => <Definicion key={t.id} t={t} resaltado={false} />)}</dl>
        ) : CATEGORIAS_GLOSARIO.map((c) => (
          <section key={c} className="glosario-categoria" aria-labelledby={'glosario-' + c}>
            <h3 id={'glosario-' + c}>{c}</h3>
            <dl className="glosario">
              {encontrados.filter((t) => t.categoria === c).map((t) => <Definicion key={t.id} t={t} resaltado={t.id === resaltado} />)}
            </dl>
          </section>
        ))}
      </Bloque>

      <Bloque titulo="Cómo funciona cada pantalla">
        <div className="guias">
          {guiasPara(rol).map(([id, g]) => (
            <details key={id} className="como-funciona" data-guia-ayuda={id}>
              <summary>{g.titulo}</summary>
              <ol className="como-funciona-pasos">
                {pasosDe(g, rol).map((p) => <li key={p}><TextoConTerminos texto={p} /></li>)}
              </ol>
              {g.consejo && <p className="como-funciona-consejo"><strong>Consejo:</strong> <TextoConTerminos texto={g.consejo} /></p>}
              <p><Link to={g.ruta}>Ir a {g.titulo}</Link></p>
            </details>
          ))}
        </div>
      </Bloque>
    </Pagina>
  );
}
