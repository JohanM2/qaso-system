// Bodegas de la empresa: listar, crear, editar, inactivar y reactivar.
// Como los productos, una bodega nunca se borra (su historial se conserva) y su código no cambia.
import { z } from 'zod';
import { AUD } from '../auditoria.js';
import { consultar, consultarUno, ejecutar, enTransaccion } from '../bd.js';
import type { Dependencias } from '../dependencias.js';
import { siDuplicado } from '../dependencias.js';
import { errores } from '../errores.js';
import type { RegistroRutas } from '../http.js';
import {
  MAX_DIRECCION_BODEGA, MAX_NOMBRE_BODEGA, PATRON_CODIGO_BODEGA, TODAS, bodegaPorCodigo, bodegasDeEmpresa, bodegasParaRegistrar,
  normalizarCodigoBodega
} from './bodegas_comun.js';
import { redondear } from './inventario_comun.js';

const TODOS = ['ADMIN', 'BODEGA', 'CONSULTA'] as const;
const parametroCodigo = z.object({ codigo: z.string().max(100) });
const datosBodega = z.object({ nombre: z.string().max(1000).optional(), direccion: z.string().max(1000).optional() });

function validarDatos(c: z.infer<typeof datosBodega>) {
  const nombre = (c.nombre ?? '').trim();
  const direccion = (c.direccion ?? '').trim();
  if (nombre.length < 2 || nombre.length > MAX_NOMBRE_BODEGA) throw errores.solicitud(`Escriba un nombre para la bodega de 2 a ${MAX_NOMBRE_BODEGA} caracteres.`);
  if (direccion.length > MAX_DIRECCION_BODEGA) throw errores.solicitud(`La dirección es muy larga: use máximo ${MAX_DIRECCION_BODEGA} caracteres.`);
  return { nombre, direccion };
}

export function rutasBodegas(r: RegistroRutas, d: Dependencias): void {
  const { pool, auditor, cfg, reloj } = d;

  r.agregar({
    metodo: 'get', ruta: '/bodegas', etiqueta: 'Bodegas', acceso: TODOS,
    resumen: 'Bodegas de la empresa con su stock, traslados en tránsito y (para ADMIN) los usuarios BODEGA asignados',
    descripcion: '«puedeRegistrar» indica si el usuario de la sesión puede registrar movimientos y traslados en esa bodega.',
    async manejador({ ctx }) {
      const e = ctx.usuario.idEmpresa;
      const [bodegas, permitidas, stock, transito] = await Promise.all([
        bodegasDeEmpresa(pool, e),
        bodegasParaRegistrar(pool, ctx),
        consultar<{ id_bodega: number; productos: number; unidades: number }>(pool,
          'SELECT id_bodega, SUM(stock > 0) AS productos, SUM(GREATEST(stock, 0)) AS unidades FROM v_stock WHERE id_empresa = ? GROUP BY id_bodega', [e]),
        consultar<{ id_bodega: number; n: number }>(pool,
          "SELECT b.id_bodega, COUNT(t.id_traslado) AS n FROM bodegas b JOIN traslados t ON t.id_empresa = b.id_empresa AND t.estado = 'EN_TRANSITO' " +
          'AND (t.id_bodega_origen = b.id_bodega OR t.id_bodega_destino = b.id_bodega) WHERE b.id_empresa = ? GROUP BY b.id_bodega', [e])
      ]);
      const asignados = ctx.usuario.rol === 'ADMIN'
        ? await consultar<{ id_bodega: number; usuario: string }>(pool,
          "SELECT ub.id_bodega, u.usuario FROM usuarios_bodegas ub JOIN usuarios u ON u.id_usuario = ub.id_usuario JOIN roles r ON r.id_rol = u.id_rol " +
          "WHERE ub.id_empresa = ? AND r.nombre = 'BODEGA' AND u.activo = TRUE ORDER BY u.usuario", [e])
        : [];
      const idsPermitidas = new Set(permitidas.map((b) => b.id));
      return {
        ok: true,
        predeterminada: cfg.bodegaPredeterminada,
        bodegas: bodegas.map((b) => {
          const s = stock.find((x) => x.id_bodega === b.id);
          return {
            codigo: b.codigo, nombre: b.nombre, direccion: b.direccion, activo: b.activo,
            predeterminada: b.codigo === cfg.bodegaPredeterminada,
            puedeRegistrar: idsPermitidas.has(b.id),
            productosConStock: Number(s?.productos ?? 0),
            unidades: redondear(Number(s?.unidades ?? 0)),
            trasladosEnTransito: Number(transito.find((x) => x.id_bodega === b.id)?.n ?? 0),
            ...(ctx.usuario.rol === 'ADMIN' ? { usuarios: asignados.filter((a) => a.id_bodega === b.id).map((a) => a.usuario) } : {})
          };
        })
      };
    }
  });

  r.agregar({
    metodo: 'post', ruta: '/bodegas', etiqueta: 'Bodegas', acceso: ['ADMIN'], estadoExito: 201,
    resumen: 'Crear una bodega',
    descripcion: 'El código (hasta 20 letras mayúsculas, números, guion o guion bajo) es único en la empresa y no se puede cambiar.',
    cuerpo: datosBodega.extend({ codigo: z.string().max(1000).optional() }),
    async manejador({ cuerpo, ctx }) {
      const codigo = normalizarCodigoBodega(cuerpo.codigo);
      if (!PATRON_CODIGO_BODEGA.test(codigo)) throw errores.solicitud('Escriba un código corto para la bodega, como NORTE o LOCAL2: hasta 20 letras sin tilde, números o guiones.');
      if (codigo === TODAS) throw errores.solicitud(`La aplicación ya usa «${TODAS}». Elija otro código.`);
      const v = validarDatos(cuerpo);
      try {
        await ejecutar(pool, 'INSERT INTO bodegas (id_empresa, codigo, nombre, direccion, activo, creado_en) VALUES (?, ?, ?, ?, TRUE, ?)',
          [ctx.usuario.idEmpresa, codigo, v.nombre, v.direccion || null, reloj.ahora()]);
      } catch (err) {
        siDuplicado(err, 'Ya hay una bodega con ese código. Use otro.');
      }
      await auditor.registrar(ctx.actor, AUD.BODEGA_CREADA, codigo, v.nombre + (v.direccion ? ' · ' + v.direccion : ''));
      return { ok: true, mensaje: 'Listo: bodega creada.' };
    }
  });

  r.agregar({
    metodo: 'put', ruta: '/bodegas/:codigo', etiqueta: 'Bodegas', acceso: ['ADMIN'],
    resumen: 'Editar el nombre y la dirección de una bodega (el código no cambia)',
    parametros: parametroCodigo,
    cuerpo: datosBodega,
    async manejador({ parametros, cuerpo, ctx }) {
      const codigo = normalizarCodigoBodega(parametros.codigo);
      const v = validarDatos(cuerpo);
      const cambios = await enTransaccion(pool, async (c) => {
        const b = await bodegaPorCodigo(c, ctx.usuario.idEmpresa, codigo, 'exclusivo');
        if (!b) throw errores.noEncontrado('Esa bodega no existe. Elija una de la lista.');
        const lista: string[] = [];
        if (b.nombre !== v.nombre) lista.push('nombre: ' + b.nombre + ' → ' + v.nombre);
        if (b.direccion !== v.direccion) lista.push('dirección: ' + (b.direccion || '(vacía)') + ' → ' + (v.direccion || '(vacía)'));
        await ejecutar(c, 'UPDATE bodegas SET nombre = ?, direccion = ? WHERE id_bodega = ?', [v.nombre, v.direccion || null, b.id]);
        return lista;
      });
      if (cambios.length) await auditor.registrar(ctx.actor, AUD.BODEGA_EDITADA, codigo, cambios.join('; '));
      return { ok: true, mensaje: 'Listo: se guardaron los cambios de la bodega.' };
    }
  });

  r.agregar({
    metodo: 'patch', ruta: '/bodegas/:codigo/estado', etiqueta: 'Bodegas', acceso: ['ADMIN'],
    resumen: 'Inactivar o reactivar una bodega',
    descripcion: 'No se puede inactivar la bodega predeterminada, ni una bodega con stock o con traslados en tránsito. Una bodega inactiva no recibe movimientos.',
    parametros: parametroCodigo,
    cuerpo: z.object({ activo: z.boolean() }),
    async manejador({ parametros, cuerpo, ctx }) {
      const codigo = normalizarCodigoBodega(parametros.codigo);
      const e = ctx.usuario.idEmpresa;
      const antes = await enTransaccion(pool, async (c) => {
        // FOR UPDATE espera a que terminen los registros en curso (que la bloquean en modo compartido)
        const b = await bodegaPorCodigo(c, e, codigo, 'exclusivo');
        if (!b) throw errores.noEncontrado('Esa bodega no existe. Elija una de la lista.');
        if (!cuerpo.activo && b.activo) {
          if (b.codigo === cfg.bodegaPredeterminada) throw errores.solicitud('La bodega principal no se puede desactivar: es la que se usa si no se elige otra.');
          const conStock = await consultarUno<{ n: number }>(c, 'SELECT COUNT(*) AS n FROM v_stock WHERE id_empresa = ? AND id_bodega = ? AND stock > 0', [e, b.id]);
          if (Number(conStock?.n) > 0) throw errores.solicitud(`La bodega todavía tiene ${Number(conStock?.n) === 1 ? '1 producto' : conStock?.n + ' productos'} con stock. Páselos a otra bodega o ajústelos antes de desactivarla.`);
          const transito = await consultarUno<{ n: number }>(c,
            "SELECT COUNT(*) AS n FROM traslados WHERE id_empresa = ? AND estado = 'EN_TRANSITO' AND (id_bodega_origen = ? OR id_bodega_destino = ?)", [e, b.id, b.id]);
          if (Number(transito?.n) > 0) throw errores.solicitud('La bodega tiene traslados en camino. Primero hay que recibirlos o anularlos.');
        }
        await ejecutar(c, 'UPDATE bodegas SET activo = ? WHERE id_bodega = ?', [cuerpo.activo, b.id]);
        return b;
      });
      if (antes.activo !== cuerpo.activo) {
        await auditor.registrar(ctx.actor, cuerpo.activo ? AUD.BODEGA_REACTIVADA : AUD.BODEGA_INACTIVADA, codigo, antes.nombre);
      }
      return { ok: true, mensaje: cuerpo.activo ? 'Listo: la bodega está activa otra vez.' : 'Listo: la bodega quedó desactivada. No se borra nada de su historia.' };
    }
  });
}
