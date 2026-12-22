// Lee la configuración de la base de datos desde el archivo .env de la raíz del proyecto.
'use strict';
const path = require('node:path');
const fs = require('node:fs');

const RUTA_ENV = path.join(__dirname, '..', '.env');

function leerEntorno() {
  if (fs.existsSync(RUTA_ENV)) {
    require('dotenv').config({ path: RUTA_ENV, quiet: true });
  }
  const v = (k, def) => (process.env[k] !== undefined && process.env[k] !== '' ? process.env[k] : def);
  return {
    // En producción las herramientas nunca borran la base principal (ver migrar.js)
    produccion: v('NODE_ENV', 'development') === 'production',
    host: v('DB_HOST', '127.0.0.1'),
    puerto: parseInt(v('DB_PUERTO', '3306'), 10),
    // Socket local de MySQL; si se indica, se usa en lugar de host y puerto (ver backend/src/config.ts)
    socket: v('DB_SOCKET', '') || null,
    bd: v('DB_NOMBRE', 'qaso_dev'),
    bdPruebas: v('DB_NOMBRE_PRUEBAS', 'qaso_pruebas'),
    // Base donde se prueba la restauración de los respaldos
    bdRestauracion: v('DB_NOMBRE_RESTAURACION', 'qaso_restauracion'),
    migrador: { usuario: v('DB_MIGRADOR_USUARIO', 'qaso_migrador'), clave: v('DB_MIGRADOR_CLAVE', '') },
    app: { usuario: v('DB_APP_USUARIO', 'qaso_app'), clave: v('DB_APP_CLAVE', '') }
  };
}

module.exports = { leerEntorno };
