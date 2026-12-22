// Arma la aplicación Express: seguridad, límites de solicitudes, rutas, documentación y errores.
import cookieParser from 'cookie-parser';
import express, { type NextFunction, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import type { Config } from './config.js';
import { crearDependencias, type Dependencias, type OpcionesDependencias } from './dependencias.js';
import { errores } from './errores.js';
import { RegistroRutas, manejarErrores, montarRutas, rutaNoEncontrada, type Contexto } from './http.js';
import { rutasAuditoria } from './modulos/auditoria.js';
import { rutasBodegas } from './modulos/bodegas.js';
import { rutasBusqueda } from './modulos/busqueda.js';
import { rutasCompras } from './modulos/compras.js';
import { rutasConteos } from './modulos/conteos.js';
import { rutasEmpresas } from './modulos/empresas.js';
import { rutasInventario } from './modulos/inventario.js';
import { rutasImportacion } from './modulos/importacion.js';
import { rutasKardex } from './modulos/kardex.js';
import { rutasMovimientos } from './modulos/movimientos.js';
import { rutasPanel } from './modulos/panel.js';
import { rutasPrediccion } from './modulos/prediccion.js';
import { rutasProductos } from './modulos/productos.js';
import { rutasProveedores } from './modulos/proveedores.js';
import { rutasRecepciones } from './modulos/recepciones.js';
import { rutasSesion } from './modulos/sesion.js';
import { rutasSistema } from './modulos/sistema.js';
import { rutasTraslados } from './modulos/traslados.js';
import { rutasUsuarios } from './modulos/usuarios.js';
import { documentoOpenApi } from './openapi.js';

const DIEZ_MINUTOS = 10 * 60 * 1000;

function valorProxy(v: string): boolean | number | string {
  if (v === 'true' || v === 'false') return v === 'true';
  if (/^\d+$/.test(v)) return Number(v);
  return v;
}

/**
 * Rechaza solicitudes que cambian datos (POST, PUT, PATCH, DELETE) enviadas desde otro sitio web.
 * Junto con la cookie SameSite=Strict protege contra la falsificación de solicitudes (CSRF).
 */
function verificarOrigen(permitidos: string[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const origen = req.headers.origin;
    const propio = `${req.protocol}://${req.get('host')}`;
    if (origen && origen !== propio && !permitidos.includes(origen)) return next(errores.origen());
    if (req.headers['sec-fetch-site'] === 'cross-site') return next(errores.origen());
    next();
  };
}

export interface App {
  app: express.Express;
  deps: Dependencias;
  rutas: RegistroRutas;
}

export function crearApp(cfg: Config, op: OpcionesDependencias = {}): App {
  const deps = crearDependencias(cfg, op);
  const app = express();
  app.set('trust proxy', valorProxy(cfg.confiarProxy));
  app.disable('x-powered-by');
  app.use(helmet());

  // Registro técnico de cada solicitud (sin cuerpo ni cookies)
  app.use((req, res, next) => {
    const inicio = process.hrtime.bigint();
    res.on('finish', () => {
      deps.registro.info({ metodo: req.method, ruta: req.path, estado: res.statusCode, ms: Number(process.hrtime.bigint() - inicio) / 1e6 }, 'solicitud');
    });
    next();
  });

  const limite = (limit: number, extra: Parameters<typeof rateLimit>[0] = {}) => rateLimit({
    windowMs: DIEZ_MINUTOS, limit, standardHeaders: 'draft-8', legacyHeaders: false,
    handler: (_req, _res, next) => next(errores.demasiados()), ...extra
  });

  app.use(limite(cfg.limites.globalIp));
  app.use(cookieParser());
  app.use(express.json({ limit: '100kb' }));
  app.use(verificarOrigen(cfg.origenesPermitidos));

  // Inicio de sesión: solo cuentan los intentos fallidos, por dirección IP
  const limiteLogin = limite(cfg.limites.loginIp, { skipSuccessfulRequests: true });
  // Límite de solicitudes por sesión
  const limiteSesion = limite(cfg.limites.solicitudesSesion, {
    keyGenerator: (_req, res) => 'sesion_' + (res.locals.ctx as Contexto).sesion.id
  });

  const rutas = new RegistroRutas();
  rutasSistema(rutas, deps);
  rutasSesion(rutas, deps, limiteLogin);
  rutasUsuarios(rutas, deps);
  // Antes que las de productos: así GET /productos/importacion/plantilla no se confunde con nada
  rutasImportacion(rutas, deps);
  rutasProductos(rutas, deps);
  rutasKardex(rutas, deps);
  rutasMovimientos(rutas, deps);
  rutasInventario(rutas, deps);
  rutasPanel(rutas, deps);
  rutasBodegas(rutas, deps);
  rutasTraslados(rutas, deps);
  rutasProveedores(rutas, deps);
  rutasCompras(rutas, deps);
  rutasRecepciones(rutas, deps);
  rutasConteos(rutas, deps);
  rutasPrediccion(rutas, deps);
  rutasAuditoria(rutas, deps);
  rutasEmpresas(rutas, deps);
  // «Buscar en QASO»
  rutasBusqueda(rutas, deps);

  const router = express.Router();
  montarRutas(router, rutas, { sesiones: deps.sesiones, auditor: deps.auditor, registro: deps.registro, limiteSesion });
  app.use('/api', router);

  if (cfg.documentacionApi) {
    const documento = documentoOpenApi(rutas);
    app.get('/api/openapi.json', (_req, res) => { res.json(documento); });
    app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(documento, { customSiteTitle: 'QASO SYSTEM · API' }));
  }

  app.use(rutaNoEncontrada);
  app.use(manejarErrores(deps.registro));
  return { app, deps, rutas };
}
