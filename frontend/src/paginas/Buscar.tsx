// Búsqueda de productos activos por código, nombre o grupo (en tiempo real desde 2 letras).
// También por código de barras, con el botón «Escanear» y con lectores USB; y la dirección del QR de
// una etiqueta (/productos/P001) abre aquí la ficha del producto.
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { useParams } from 'react-router';
import { api } from '../api/cliente';
import { claves } from '../api/consultas';
import type { ProductoStock } from '../api/tipos';
import { Cargando, Mensaje, textoError } from '../componentes/Mensaje';
import { Bloque, Campo, Pagina } from '../componentes/Pagina';
import { TablaProductos } from '../producto/TablaProductos';
import { useBodega } from '../bodega/BodegaActual';
import { BotonEscanear, identificar } from '../escaner/BotonEscanear';
import { pareceEscaneado } from '../escaner/codigos';
import { useAbrirAccion } from '../producto/AccionesProducto';

/** Lo mínimo para abrir la ficha de un producto (la ficha carga el resto). */
const paraFicha = (codigo: string, nombre = '', activo = true): ProductoStock => ({ codigo, nombre, unidad: '', grupo: '', stockMin: 0, cantidad: 0, activo });

/** Ruta /productos/:codigo (la del QR de las etiquetas): muestra Buscar con la ficha abierta. */
export function ProductoDesdeQr() {
  const { codigo = '' } = useParams();
  const abrir = useAbrirAccion();
  useEffect(() => { if (codigo) abrir('ver', paraFicha(codigo.toUpperCase())); }, [codigo, abrir]);
  return <Buscar />;
}

export function Buscar() {
  const { bodega, nombre } = useBodega();
  const [texto, setTexto] = useState('');
  const [buscado, setBuscado] = useState('');
  const [aviso, setAviso] = useState('');
  const abrir = useAbrirAccion();

  // Búsqueda en tiempo real: espera 300 ms después de la última tecla
  useEffect(() => {
    const t = texto.trim();
    const temporizador = setTimeout(() => { if (t.length >= 2) setBuscado(t); else if (t.length === 0) setBuscado(''); }, 300);
    return () => clearTimeout(temporizador);
  }, [texto]);

  const q = useQuery({
    queryKey: claves.busqueda(buscado, bodega),
    queryFn: async () => (await api.get<{ productos: ProductoStock[] }>('/productos', { texto: buscado, bodega })).productos.map((p) => ({ ...p, activo: true })),
    enabled: buscado.length > 0
  });

  function buscar(e: FormEvent) {
    e.preventDefault();
    const t = texto.trim();
    if (!t) { setAviso('Escriba qué busca: parte del código, del nombre o del grupo.'); return; }
    setAviso('');
    // Un lector USB escribe el código de barras (o la dirección del QR) y Enter: se abre la ficha
    if (pareceEscaneado(t)) {
      identificar(t).then((p) => abrir('ver', paraFicha(p.codigo, p.nombre, p.activo))).catch(() => setBuscado(t));
      return;
    }
    if (t === buscado) void q.refetch(); else setBuscado(t);
  }

  return (
    <Pagina titulo="Buscar productos" guia="buscar" descripcion={`Busque un producto activo por su código, su nombre, su grupo o su código de barras. El stock es el de ${nombre}.`}>
      <Bloque>
        <form onSubmit={buscar} className="formulario" role="search">
          <div className="rejilla">
            <Campo etiqueta="Buscar por código, nombre o grupo" id="buscar-texto" ancho>
              <input id="buscar-texto" type="search" value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Escriba para buscar…" autoFocus />
            </Campo>
          </div>
          <div className="acciones">
            <button type="submit" className="boton boton-principal">Buscar</button>
            <button type="button" className="boton boton-secundario" onClick={() => { setTexto(''); setBuscado(''); setAviso(''); }}>Limpiar</button>
            <BotonEscanear aceptarInactivos texto="Escanear" titulo="Escanear un producto" clase="boton boton-secundario boton-escanear"
              alProducto={(p) => { abrir('ver', paraFicha(p.codigo, p.nombre, p.activo)); }} />
          </div>
        </form>
        <div className="resultados" aria-live="polite">
          {aviso && <Mensaje tipo="aviso">{aviso}</Mensaje>}
          {buscado && (q.isPending ? <Cargando texto="Buscando…" /> : q.isError ? <Mensaje tipo="error">{textoError(q.error)}</Mensaje> :
            q.data && q.data.length === 0 ? <Mensaje tipo="aviso">Ningún producto coincide con «{buscado}». Revise cómo lo escribió o busque con otra palabra.</Mensaje> :
            q.data && <TablaProductos productos={q.data} titulo={`Resultados de "${buscado}"`} />)}
        </div>
      </Bloque>
    </Pagina>
  );
}
