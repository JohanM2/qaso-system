// El buscador general «Buscar en QASO».
// GET /busqueda para los usuarios de una empresa y GET /plataforma/busqueda para el operador de la plataforma.
// Una consulta por tipo, máximo 5 resultados de cada uno, siempre solo de la empresa del usuario.
// La auditoría no entra en la búsqueda. Las pantallas y la ayuda se buscan en el navegador.
import { z } from 'zod';
import type { Dependencias } from '../dependencias.js';
import type { RegistroRutas } from '../http.js';
import { MAX_POR_TIPO, buscarDocumentos, buscarEmpresas, buscarProveedores, buscarUsuarios, esReferencia } from '../busqueda/general.js';
import { buscarProductos, stockDeProductos } from '../busqueda/productos.js';
import { alcanceLectura } from './bodegas_comun.js';

const TODOS = ['ADMIN', 'BODEGA', 'CONSULTA'] as const;
const consultaTexto = z.object({ texto: z.string().max(500).optional() });

export function rutasBusqueda(r: RegistroRutas, d: Dependencias): void {
  const { pool } = d;

  r.agregar({
    metodo: 'get', ruta: '/busqueda', etiqueta: 'Búsqueda', acceso: TODOS,
    resumen: 'Buscar en QASO: productos, documentos por su número, proveedores y (para ADMIN) usuarios',
    descripcion: `Máximo ${MAX_POR_TIPO} de cada tipo; «hayMas» avisa que hay más. ` +
      '«productos»: como /productos/sugerencias (palabras en cualquier orden, sin importar tildes; también los inactivos, con activo = false), ' +
      'con «cantidad», su stock en «bodega» (un código o TODAS; sin bodega, en todas). «quisoDecir» trae el texto corregido si nada coincidía. ' +
      '«documentos»: órdenes de compra, recepciones, traslados y conteos con ese número. Sirve «OC-000012», «oc 12», «orden 12» o solo «12» ' +
      '(el 12 de cada tipo); las recepciones también por la factura o remisión del proveedor, escrita completa. ' +
      '«proveedores»: por nombre, NIT o contacto. «usuarios»: solo para ADMIN, por usuario o nombre. La auditoría no entra en la búsqueda.',
    consulta: consultaTexto.extend({ bodega: z.string().max(50).optional() }),
    async manejador({ consulta, ctx }) {
      const e = ctx.usuario.idEmpresa;
      const texto = (consulta.texto ?? '').trim();
      // La bodega se revisa aunque no haya texto: una bodega que no existe es un error, no una lista vacía
      const alcance = await alcanceLectura(d, e, consulta.bodega || 'TODAS');
      if (!texto) return { ok: true, productos: [], hayMasProductos: false, quisoDecir: null, documentos: [], proveedores: [], hayMasProveedores: false };
      const esAdmin = ctx.usuario.rol === 'ADMIN';
      const [prod, documentos, proveedores, usuarios] = await Promise.all([
        // Un número de documento («oc 12») no se corrige como si fuera el nombre de un producto
        buscarProductos(pool, e, texto, { inactivos: true, limite: MAX_POR_TIPO, corregir: !esReferencia(texto) }),
        buscarDocumentos(pool, e, texto),
        buscarProveedores(pool, e, texto),
        esAdmin ? buscarUsuarios(pool, e, texto) : null
      ]);
      const stock = await stockDeProductos(pool, e, prod.productos.map((p) => p.id), alcance.todas ? null : alcance.bodega.id);
      return {
        ok: true,
        productos: prod.productos.map((p) => ({
          codigo: p.codigo, codigoBarras: p.codigoBarras ?? '', nombre: p.nombre, unidad: p.unidad, grupo: p.grupo, stockMin: p.stockMin,
          activo: p.activo, cantidad: stock.get(p.id) ?? 0
        })),
        hayMasProductos: prod.hayMas,
        quisoDecir: prod.quisoDecir,
        bodega: alcance.todas ? { codigo: 'TODAS', nombre: 'Todas las bodegas' } : { codigo: alcance.bodega.codigo, nombre: alcance.bodega.nombre },
        documentos,
        proveedores: proveedores.lista,
        hayMasProveedores: proveedores.hayMas,
        ...(usuarios ? { usuarios: usuarios.lista, hayMasUsuarios: usuarios.hayMas } : {})
      };
    }
  });

  r.agregar({
    metodo: 'get', ruta: '/plataforma/busqueda', etiqueta: 'Plataforma', acceso: ['PLATAFORMA'],
    resumen: 'Buscar en QASO para el operador de la plataforma: empresas por nombre o NIT',
    descripcion: `Máximo ${MAX_POR_TIPO} empresas, primero las activas. No incluye datos de negocio (productos, documentos, proveedores).`,
    consulta: consultaTexto,
    async manejador({ consulta }) {
      const texto = (consulta.texto ?? '').trim();
      const r2 = await buscarEmpresas(pool, texto);
      return { ok: true, empresas: r2.lista, hayMasEmpresas: r2.hayMas };
    }
  });
}
