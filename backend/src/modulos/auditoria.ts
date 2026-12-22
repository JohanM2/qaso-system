import { z } from 'zod';
import { AUD } from '../auditoria.js';
import { consultar, patronLike } from '../bd.js';
import { condicionTexto } from '../busqueda/listas.js';
import type { Dependencias } from '../dependencias.js';
import type { RegistroRutas } from '../http.js';
import { esFechaValida, fechaVista } from '../tiempo.js';

const LIMITE = 300;

const filtros = z.object({
  // Fechas inválidas no son error: simplemente no filtran
  desde: z.string().max(200).optional(),
  hasta: z.string().max(200).optional(),
  accion: z.string().max(100).optional(),
  usuario: z.string().max(100).optional(),
  // «exacto» = el usuario elegido de la lista (sin él, «usuario» busca una parte del nombre de usuario)
  exacto: z.enum(['true', 'false']).optional(),
  // Cada palabra en el usuario, la acción, el objeto o el detalle, sin importar tildes ni el orden
  texto: z.string().max(500).optional()
});

interface FilaEvento {
  fecha: string; usuario: string | null; rol: string | null; accion: string; objeto: string | null; detalle: string | null; ip: string | null;
  empresa: string | null;
}

/** Consulta los eventos con un alcance fijo ("base") más los filtros de quien consulta. */
async function eventos(d: Dependencias, base: { sql: string; params: (string | number)[] }, f: z.infer<typeof filtros>) {
  const donde = [base.sql];
  const params = [...base.params];
  if (esFechaValida(f.desde)) { donde.push('a.fecha >= ?'); params.push(f.desde + ' 00:00:00'); }
  if (esFechaValida(f.hasta)) { donde.push('a.fecha <= ?'); params.push(f.hasta + ' 23:59:59.999'); }
  const accion = (f.accion ?? '').trim();
  if (accion) { donde.push('a.accion = ?'); params.push(accion.slice(0, 40)); }
  const usuario = (f.usuario ?? '').trim().toLowerCase().slice(0, 30);
  if (usuario && f.exacto === 'true') { donde.push('LOWER(a.usuario) = ?'); params.push(usuario); }
  else if (usuario) { donde.push('LOWER(a.usuario) LIKE ?'); params.push(patronLike(usuario)); }
  const texto = condicionTexto(f.texto, { columnas: ['a.usuario', 'a.accion', 'a.objeto', 'a.detalle'] });
  if (texto) { donde.push(texto.sql); params.push(...texto.params); }

  const filas = await consultar<FilaEvento>(d.pool,
    'SELECT a.fecha, a.usuario, a.rol, a.accion, a.objeto, a.detalle, a.ip, e.nombre AS empresa ' +
    'FROM auditoria a LEFT JOIN empresas e ON e.id_empresa = a.id_empresa WHERE ' + donde.join(' AND ') +
    ` ORDER BY a.id_evento DESC LIMIT ${LIMITE + 1}`, params);
  return {
    ok: true,
    filas: filas.slice(0, LIMITE).map((x) => ({
      fecha: fechaVista(x.fecha, true), usuario: x.usuario || '(sin usuario)', rol: x.rol ?? '', accion: x.accion,
      objeto: x.objeto ?? '', detalle: x.detalle ?? '', ip: x.ip ?? '', empresa: x.empresa ?? ''
    })),
    hayMas: filas.length > LIMITE,
    acciones: Object.values(AUD)
  };
}

export function rutasAuditoria(r: RegistroRutas, d: Dependencias): void {
  r.agregar({
    metodo: 'get', ruta: '/auditoria', etiqueta: 'Auditoría', acceso: ['ADMIN'],
    resumen: 'Eventos de auditoría de la empresa (más recientes primero, máximo 300)',
    descripcion: 'Solo los eventos de la empresa del administrador, incluidos los cambios que el operador de la plataforma hizo en ella. ' +
      '«texto» busca cada palabra en el usuario, la acción, el objeto o el detalle; con «exacto=true», «usuario» es el nombre de usuario completo.',
    consulta: filtros,
    manejador: ({ consulta, ctx }) => eventos(d, { sql: 'a.id_empresa = ?', params: [ctx.usuario.idEmpresa] }, consulta)
  });

  r.agregar({
    metodo: 'get', ruta: '/plataforma/auditoria', etiqueta: 'Plataforma', acceso: ['PLATAFORMA'],
    resumen: 'Eventos de auditoría de la plataforma (más recientes primero, máximo 300)',
    descripcion: 'Los eventos que no son de ninguna empresa (operadores de la plataforma, respaldos completos e intentos con usuarios que no existen) ' +
      'y lo que los operadores hicieron en cada empresa. No incluye lo que hacen los usuarios dentro de las empresas.',
    consulta: filtros,
    manejador: ({ consulta }) => eventos(d, { sql: "(a.id_empresa IS NULL OR a.rol = 'PLATAFORMA')", params: [] }, consulta)
  });
}
