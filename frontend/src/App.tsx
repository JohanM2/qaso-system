// Rutas de la aplicación y control de acceso por rol (el servidor vuelve a verificar cada acción).
import { lazy, Suspense, type ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router';
import type { Rol } from './api/tipos';
import { Cargando } from './componentes/Mensaje';
import { Pagina } from './componentes/Pagina';
import { Marco, MarcoPlataforma } from './diseno/Marco';
import { ActivarDosPasos } from './paginas/ActivarDosPasos';
import { Ayuda } from './paginas/Ayuda';
import { Buscar, ProductoDesdeQr } from './paginas/Buscar';
import { CambioClave } from './paginas/CambioClave';
import { Ingreso } from './paginas/Ingreso';
import { Inventario } from './paginas/Inventario';
import { MiCuenta } from './paginas/MiCuenta';
import { Movimientos } from './paginas/Movimientos';
import { NuevoProducto } from './paginas/NuevoProducto';
import { Panel } from './paginas/Panel';
import { AccionesProductoProveedor } from './producto/AccionesProducto';
import { ProveedorBodega } from './bodega/BodegaActual';
import { useSesion } from './sesion/Sesion';

// Pantallas de uso menos frecuente: se descargan la primera vez que se abren
const Reportes = lazy(() => import('./paginas/Reportes').then((m) => ({ default: m.Reportes })));
const Usuarios = lazy(() => import('./paginas/Usuarios').then((m) => ({ default: m.Usuarios })));
const Auditoria = lazy(() => import('./paginas/Auditoria').then((m) => ({ default: m.Auditoria })));
const Traslados = lazy(() => import('./paginas/Traslados').then((m) => ({ default: m.Traslados })));
const Bodegas = lazy(() => import('./paginas/Bodegas').then((m) => ({ default: m.Bodegas })));
const Compras = lazy(() => import('./paginas/Compras').then((m) => ({ default: m.Compras })));
const Recepciones = lazy(() => import('./paginas/Recepciones').then((m) => ({ default: m.Recepciones })));
const Proveedores = lazy(() => import('./paginas/Proveedores').then((m) => ({ default: m.Proveedores })));
const Configuracion = lazy(() => import('./paginas/Configuracion').then((m) => ({ default: m.Configuracion })));
const MiEmpresa = lazy(() => import('./paginas/MiEmpresa').then((m) => ({ default: m.MiEmpresa })));
const Empresas = lazy(() => import('./paginas/Empresas').then((m) => ({ default: m.Empresas })));
const Respaldos = lazy(() => import('./paginas/Respaldos').then((m) => ({ default: m.Respaldos })));
const Conteos = lazy(() => import('./paginas/Conteos').then((m) => ({ default: m.Conteos })));
const Etiquetas = lazy(() => import('./paginas/Etiquetas').then((m) => ({ default: m.Etiquetas })));
const PedidoSugerido = lazy(() => import('./paginas/PedidoSugerido').then((m) => ({ default: m.PedidoSugerido })));
const ImportarProductos = lazy(() => import('./paginas/ImportarProductos').then((m) => ({ default: m.ImportarProductos })));
const Kardex = lazy(() => import('./paginas/Kardex').then((m) => ({ default: m.Kardex })));
const Diferida = ({ children }: { children: ReactNode }) => <Suspense fallback={<Cargando />}>{children}</Suspense>;

function SoloPara({ roles, children }: { roles: Rol[]; children: ReactNode }) {
  const { puede } = useSesion();
  if (puede(...roles)) return <>{children}</>;
  return (
    <Pagina titulo="Sin permiso">
      <p>Su rol no puede abrir esta pantalla. Use el menú para ir a otra o pídale ayuda a un administrador.</p>
    </Pagina>
  );
}

/** El operador de la plataforma tiene sus propias pantallas, sin bodegas ni inventario. */
function AppPlataforma() {
  return (
    <Routes>
      <Route element={<MarcoPlataforma />}>
        <Route index element={<Diferida><Empresas /></Diferida>} />
        <Route path="auditoria" element={<Diferida><Auditoria plataforma /></Diferida>} />
        <Route path="respaldos" element={<Diferida><Respaldos /></Diferida>} />
        <Route path="cuenta" element={<MiCuenta />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

export function App() {
  const { cargando, sesion } = useSesion();
  if (cargando) return <main className="ingreso"><Cargando texto="Cargando QASO SYSTEM…" /></main>;
  if (!sesion || sesion.verificacionPendiente) return <Ingreso />;
  // Con una contraseña temporal, lo único que se puede hacer es cambiarla (el servidor tampoco permite otra cosa)
  if (sesion.debeCambiarClave) return <CambioClave />;
  // Si su rol exige los dos pasos (PLATAFORMA), primero debe activarlos (el servidor tampoco permite otra cosa)
  if (sesion.dosPasosObligatoria && !sesion.dosPasosActiva) return <ActivarDosPasos />;
  if (sesion.rol === 'PLATAFORMA') return <AppPlataforma />;

  return (
    <ProveedorBodega>
    <AccionesProductoProveedor>
      <Routes>
        <Route element={<Marco />}>
          <Route index element={<Panel />} />
          <Route path="productos/nuevo" element={<SoloPara roles={['ADMIN', 'BODEGA']}><NuevoProducto /></SoloPara>} />
          <Route path="productos/importar" element={<SoloPara roles={['ADMIN']}><Diferida><ImportarProductos /></Diferida></SoloPara>} />
          <Route path="kardex" element={<Diferida><Kardex /></Diferida>} />
          {/* La dirección del QR de las etiquetas */}
          <Route path="productos/:codigo" element={<ProductoDesdeQr />} />
          <Route path="conteos" element={<Diferida><Conteos /></Diferida>} />
          <Route path="etiquetas" element={<SoloPara roles={['ADMIN', 'BODEGA']}><Diferida><Etiquetas /></Diferida></SoloPara>} />
          <Route path="movimientos" element={<SoloPara roles={['ADMIN', 'BODEGA']}><Movimientos /></SoloPara>} />
          <Route path="inventario" element={<Inventario />} />
          <Route path="reportes" element={<Diferida><Reportes /></Diferida>} />
          <Route path="buscar" element={<Buscar />} />
          <Route path="cuenta" element={<MiCuenta />} />
          <Route path="traslados" element={<Diferida><Traslados /></Diferida>} />
          <Route path="pedido-sugerido" element={<Diferida><PedidoSugerido /></Diferida>} />
          <Route path="compras" element={<Diferida><Compras /></Diferida>} />
          <Route path="recepciones" element={<Diferida><Recepciones /></Diferida>} />
          <Route path="proveedores" element={<Diferida><Proveedores /></Diferida>} />
          <Route path="bodegas" element={<SoloPara roles={['ADMIN']}><Diferida><Bodegas /></Diferida></SoloPara>} />
          <Route path="usuarios" element={<SoloPara roles={['ADMIN']}><Diferida><Usuarios /></Diferida></SoloPara>} />
          <Route path="empresa" element={<SoloPara roles={['ADMIN']}><Diferida><MiEmpresa /></Diferida></SoloPara>} />
          <Route path="auditoria" element={<SoloPara roles={['ADMIN']}><Diferida><Auditoria /></Diferida></SoloPara>} />
          <Route path="configuracion" element={<SoloPara roles={['ADMIN']}><Diferida><Configuracion /></Diferida></SoloPara>} />
          {/* Glosario, cómo funciona cada pantalla y primeros pasos */}
          <Route path="ayuda" element={<Ayuda />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </AccionesProductoProveedor>
    </ProveedorBodega>
  );
}
