// Botón «Escanear» que abre la cámara y entrega el producto leído.
// Lo leído se identifica en el servidor (GET /productos/escaneo): QR de etiqueta, código de barras o código.
import { useState } from 'react';
import { api } from '../api/cliente';
import type { ProductoEscaneado, RespuestaEscaneo } from '../api/tipos';
import { Escaner } from './Escaner';

/** Busca en la empresa el producto que corresponde a lo leído. */
export async function identificar(valor: string): Promise<ProductoEscaneado> {
  return (await api.get<RespuestaEscaneo>('/productos/escaneo', { valor })).producto;
}

interface Props {
  /** Recibe el producto; puede devolver un texto para mostrar o lanzar un error (modo continuo). */
  alProducto(p: ProductoEscaneado): Promise<string | void> | string | void;
  /** Si es true, la cámara queda abierta para leer varios productos seguidos. */
  continuo?: boolean;
  /** Si es true, también acepta productos inactivos (por ejemplo, para ver su ficha). */
  aceptarInactivos?: boolean;
  texto?: string;
  etiqueta?: string;
  titulo?: string;
  ayuda?: string;
  clase?: string;
}

export function BotonEscanear({ alProducto, continuo, aceptarInactivos, texto = 'Escanear', etiqueta, titulo, ayuda, clase = 'boton boton-secundario boton-chico boton-escanear' }: Props) {
  const [abierto, setAbierto] = useState(false);
  return (
    <>
      <button type="button" className={clase} onClick={() => setAbierto(true)} aria-label={etiqueta} title={etiqueta}>
        <span className="icono-escanear" aria-hidden="true" />{texto}
      </button>
      {abierto && (
        <Escaner titulo={titulo} continuo={continuo} ayuda={ayuda} alCerrar={() => setAbierto(false)}
          alLeer={async (valor) => {
            const p = await identificar(valor);
            if (!p.activo && !aceptarInactivos) throw new Error(`El producto ${p.codigo} (${p.nombre}) está inactivo y no se puede usar. Pida a un administrador que lo active de nuevo.`);
            return (await alProducto(p)) || `${p.codigo} · ${p.nombre}`;
          }} />
      )}
    </>
  );
}

/** Botón que solo lee el código (sin buscar el producto): para llenar el campo «Código de barras». */
// El nombre accesible empieza con el texto visible («Escanear»), como pide WCAG 2.5.3
export function BotonLeerCodigo({ alLeer, etiqueta = 'Escanear el código de barras con la cámara' }: { alLeer(valor: string): void; etiqueta?: string }) {
  const [abierto, setAbierto] = useState(false);
  return (
    <>
      <button type="button" className="boton boton-secundario boton-chico boton-escanear" onClick={() => setAbierto(true)} aria-label={etiqueta} title={etiqueta}>
        <span className="icono-escanear" aria-hidden="true" />Escanear
      </button>
      {abierto && <Escaner titulo="Leer código de barras" alCerrar={() => setAbierto(false)} alLeer={(v) => { alLeer(v); }} />}
    </>
  );
}
