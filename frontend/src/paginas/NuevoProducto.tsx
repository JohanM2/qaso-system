// Registrar un producto nuevo (ADMIN y BODEGA).
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api } from '../api/cliente';
import { useInvalidarInventario, useListas } from '../api/consultas';
import { useGuardarConTeclado } from '../componentes/atajos';
import { Mensaje, textoError, type TipoMensaje } from '../componentes/Mensaje';
import { Bloque, Campo, Pagina } from '../componentes/Pagina';
import { CampoCodigoBarras } from '../escaner/CampoCodigoBarras';
import { errorCodigoBarras } from '../escaner/codigos';
import { useSesion } from '../sesion/Sesion';

const VACIO = { codigo: '', nombre: '', unidad: '', grupo: '', stockMin: '0', codigoBarras: '' };

export function NuevoProducto() {
  const { puede } = useSesion();
  const listas = useListas();
  const invalidar = useInvalidarInventario();
  const [d, setD] = useState(VACIO);
  const [estado, setEstado] = useState<{ tipo: TipoMensaje; texto: string } | null>(null);
  const [enviando, setEnviando] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  useGuardarConTeclado(form);

  // Al cargar las listas se eligen "Unidades" y "General" (o la primera opción)
  useEffect(() => {
    if (!listas.data) return;
    const { unidades, grupos } = listas.data;
    setD((x) => ({
      ...x,
      unidad: x.unidad || (unidades.includes('Unidades') ? 'Unidades' : unidades[0] ?? ''),
      grupo: x.grupo || (grupos.includes('General') ? 'General' : grupos[0] ?? '')
    }));
  }, [listas.data]);

  const cambiar = (k: keyof typeof VACIO) => (e: { target: { value: string } }) => setD({ ...d, [k]: e.target.value });

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (!d.codigo.trim() || !d.nombre.trim()) { setEstado({ tipo: 'error', texto: 'Escriba el código y el nombre del producto.' }); return; }
    const errorBarras = errorCodigoBarras(d.codigoBarras);
    if (errorBarras) { setEstado({ tipo: 'error', texto: errorBarras }); return; }
    setEnviando(true);
    try {
      const r = await api.post<{ mensaje: string }>('/productos', {
        codigo: d.codigo.trim().toUpperCase(), nombre: d.nombre.trim(), unidad: d.unidad, grupo: d.grupo, stockMin: Number(d.stockMin) || 0,
        codigoBarras: d.codigoBarras.trim()
      });
      setEstado({ tipo: 'exito', texto: r.mensaje });
      setD({ ...VACIO, unidad: d.unidad, grupo: d.grupo });
      await invalidar();
      form.current?.querySelector<HTMLInputElement>('#np-codigo')?.focus();
    } catch (err) {
      setEstado({ tipo: 'error', texto: textoError(err) });
    } finally {
      setEnviando(false);
    }
  }

  return (
    <Pagina titulo="Nuevo producto" guia="nuevo-producto"
      descripcion="Registre un producto para empezar a llevar su [[stock|stock]]. Atajo: Ctrl+S guarda."
      acciones={puede('ADMIN') ? <Link to="/productos/importar" className="boton boton-secundario boton-chico">¿Son muchos? Impórtelos desde Excel</Link> : undefined}>
      <Bloque>
        <form ref={form} onSubmit={enviar} className="formulario">
          <div className="rejilla">
            <Campo etiqueta="Código" id="np-codigo" termino="codigo" ayuda="Corto y único, por ejemplo P001. Después no se puede cambiar.">
              <input id="np-codigo" value={d.codigo} onChange={cambiar('codigo')} maxLength={40} placeholder="Código único del producto" required autoFocus
                spellCheck={false} className="mayusculas" />
            </Campo>
            <Campo etiqueta="Nombre" id="np-nombre">
              <input id="np-nombre" value={d.nombre} onChange={cambiar('nombre')} maxLength={100} placeholder="Nombre del producto" required />
            </Campo>
            <Campo etiqueta="Unidad de medida" id="np-unidad" termino="unidad">
              <select id="np-unidad" value={d.unidad} onChange={cambiar('unidad')} required>
                {(listas.data?.unidades ?? []).map((u) => <option key={u} value={u}>{u}</option>)}
              </select>
            </Campo>
            <Campo etiqueta="Grupo" id="np-grupo" termino="grupo">
              <select id="np-grupo" value={d.grupo} onChange={cambiar('grupo')} required>
                {(listas.data?.grupos ?? []).map((g) => <option key={g} value={g}>{g}</option>)}
              </select>
            </Campo>
            <Campo etiqueta="Stock mínimo" id="np-minimo" termino="stock-minimo"
              ayuda="Cuando el stock llegue a este número, el producto saldrá en las alertas. Deje 0 si no quiere alertas.">
              <input id="np-minimo" type="number" min="0" step="0.01" inputMode="decimal" value={d.stockMin} onChange={cambiar('stockMin')} aria-describedby="np-minimo-ayuda" />
            </Campo>
            <CampoCodigoBarras id="np-barras" valor={d.codigoBarras} alCambiar={(v) => setD((x) => ({ ...x, codigoBarras: v }))} />
          </div>
          <div className="acciones">
            <button type="submit" className="boton boton-principal" disabled={enviando}>Registrar producto</button>
            <button type="button" className="boton boton-secundario" onClick={() => { setD({ ...VACIO, unidad: d.unidad, grupo: d.grupo }); setEstado(null); }}>Limpiar</button>
          </div>
        </form>
        {estado && (
          <Mensaje tipo={estado.tipo}
            accion={estado.tipo === 'exito' ? <Link to="/movimientos" className="boton boton-chico boton-secundario">Registrar su entrada</Link> : undefined}>
            {estado.texto}
          </Mensaje>
        )}
      </Bloque>
    </Pagina>
  );
}
