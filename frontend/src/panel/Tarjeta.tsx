// Tarjeta de un indicador: valor del período, variación frente al período anterior y, con «?», su fórmula.
// La variación no depende solo del color: lleva flecha, texto y una lectura completa para lectores de pantalla.
import { useState } from 'react';
import type { PanelDatos } from '../api/tipos';
import { formatear, partesValor, variacion, type DefIndicador } from './indicadores';

export function Tarjeta({ def, datos }: { def: DefIndicador; datos: PanelDatos }) {
  const [abierta, setAbierta] = useState(false);
  const par = def.par(datos);
  const v = variacion(par, def.formato, def.mejor);
  const idFormula = `formula-${def.id}`;
  const completo = formatear(par.actual, def.formato);
  const { numero, unidad } = partesValor(par.actual, def.formato);
  return (
    <li className="indicador" data-indicador={def.id}>
      <div className="indicador-cabecera">
        <h4 className="indicador-titulo">{def.titulo}</h4>
        <button type="button" className="boton-formula" aria-expanded={abierta} aria-controls={idFormula}
          aria-label={`Cómo se calcula: ${def.titulo}`} title="Cómo se calcula" onClick={() => setAbierta(!abierta)}>?</button>
      </div>
      <p className="indicador-valor" title={completo}>
        {numero}{unidad && <span className="indicador-unidad"> {unidad}</span>}
        {def.formato === 'pesos' && completo !== numero && <span className="solo-lectores"> ({completo})</span>}
      </p>
      <p className={`indicador-variacion variacion-${v.calidad}`}>
        <span aria-hidden="true">{v.texto}</span>
        {v.direccion && v.direccion !== 'igual' && par.anterior !== null && (
          <span className="indicador-antes" aria-hidden="true">{v.texto.length > 1 ? ' · ' : ' '}antes {formatear(par.anterior, def.formato, true)}</span>
        )}
        <span className="solo-lectores">{v.lectura}</span>
      </p>
      {def.detalle && <p className="indicador-detalle">{def.detalle(datos)}</p>}
      <p className="indicador-formula" id={idFormula} hidden={!abierta}>{def.formula}</p>
    </li>
  );
}
