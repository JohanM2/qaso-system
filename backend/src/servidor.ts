// Punto de entrada: carga la configuración, arranca la API y la cierra con orden.
import { crearApp } from './app.js';
import { cargarConfig } from './config.js';
import { ajustarConexiones } from './conexiones.js';

const cfg = cargarConfig();
const { app, deps } = crearApp(cfg);

const servidor = app.listen(cfg.puerto, '127.0.0.1', () => {
  deps.registro.info({ puerto: cfg.puerto, entorno: cfg.entorno, bd: cfg.bd.nombre },
    `QASO SYSTEM API escuchando en http://127.0.0.1:${cfg.puerto}` + (cfg.documentacionApi ? ' · documentación en /api/docs' : ''));
});
// Node espera más que Nginx antes de cerrar una conexión sin uso (ver conexiones.ts)
ajustarConexiones(servidor);

function cerrar(senal: string) {
  deps.registro.info({ senal }, 'Cerrando la API');
  servidor.close(() => { deps.cerrar().finally(() => process.exit(0)); });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGINT', () => cerrar('SIGINT'));
process.on('SIGTERM', () => cerrar('SIGTERM'));
