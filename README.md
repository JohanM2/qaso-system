# QASO SYSTEM

Aplicación web de control de inventario para varias empresas: bodegas, compras, traslados, kardex valorizado, conteo físico con escáner y pedido sugerido a partir de un pronóstico de demanda.

![Panel](docs/capturas/panel.png)

## Qué hace

- **Inventario:** productos, entradas, salidas y ajustes con motivo. El stock se calcula a partir de los movimientos.
- **Bodegas y traslados:** envío, recepción y anulación entre bodegas.
- **Compras:** proveedores, órdenes de compra y recepciones parciales.
- **Kardex:** entradas, salidas y saldo valorados con costo promedio ponderado.
- **Conteo físico:** lectura de códigos de barras y QR con la cámara del celular.
- **Pronóstico y pedido sugerido:** qué pedir a cada proveedor y cuánto.
- **Varias empresas y roles:** los datos de cada empresa están separados. Roles: administrador, bodega, consulta y operador de la plataforma.
- **Seguridad:** contraseñas con argon2id, verificación en dos pasos, límites de intentos y auditoría.

| Pedido sugerido | Ficha de un producto |
|---|---|
| ![Pedido sugerido](docs/capturas/pedido_sugerido.png) | ![Ficha](docs/capturas/ficha_producto.png) |

Las capturas usan datos ficticios.

## Tecnologías

| Parte | Con qué |
|---|---|
| Interfaz | React, TypeScript, Vite |
| API | Node.js, Express, TypeScript, Zod, OpenAPI (Swagger) |
| Base de datos | MySQL 8.4, con migraciones numeradas |
| Pruebas | Vitest, Supertest y Playwright |

## Carpetas

```
backend/    API, lógica de negocio, pruebas y evaluación del pronóstico
db/         migraciones, datos de prueba y creación de usuarios de MySQL
frontend/   interfaz web y pruebas de extremo a extremo
```

## Cómo ejecutarlo

Necesita Node.js 22 o superior y MySQL 8.4.

1. Copie `.env.example` como `.env` y complete las claves (entre comillas si llevan `#`). `TOTP_CLAVE_CIFRADO` se genera así:

   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
   ```

2. Prepare la base de datos (pide la contraseña de root de MySQL una vez):

   ```bash
   cd db
   npm install
   npm run servidor:configurar
   npm run reiniciar
   ```

   `npm run reiniciar` borra la base de desarrollo y la vuelve a crear con datos de prueba.

3. Inicie la API:

   ```bash
   cd backend
   npm install
   npm run usuarios:prueba
   npm run dev
   ```

4. En otra terminal, inicie la interfaz y abra <http://127.0.0.1:5173>:

   ```bash
   cd frontend
   npm install
   npm run dev
   ```

   Entre con `admin.dev` y la clave que puso en `DEV_CLAVE_ADMIN`. La documentación de la API está en <http://127.0.0.1:3000/api/docs>.

## Pruebas

```bash
cd db && npm test         # modelo de datos
cd backend && npm test    # API y reglas de negocio
cd frontend && npm test   # interfaz
cd frontend && npm run e2e
```

Las de `db`, `backend` y `e2e` usan una base aparte (`qaso_pruebas`).

## Evaluación del pronóstico

El motor se comparó con el promedio móvil usando ventas reales del conjunto público Online Retail II. En 2.383 productos, el error (MASE) bajó de 0,936 a 0,885. Es una mejora pequeña pero estadísticamente significativa. El método, los resultados y sus límites están en [`backend/evaluacion/README.md`](backend/evaluacion/README.md).

## Autor

Johan Matallana
