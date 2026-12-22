import basicSsl from '@vitejs/plugin-basic-ssl';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// En desarrollo, Vite reenvía /api al backend: el navegador ve un solo origen y la cookie
// de sesión (SameSite=Strict, Path=/api) funciona sin configuración extra.
const destino = process.env.API_DESTINO ?? 'http://127.0.0.1:3000';

// «npm run dev:celular» sirve la aplicación con HTTPS (certificado autofirmado) en la red
// local, para probar la cámara desde un celular: el navegador solo permite usar la cámara con HTTPS
// o en localhost. Solo escucha en la red mientras ese comando está abierto; «npm run dev» sigue
// escuchando únicamente en este equipo (127.0.0.1).
const celular = process.env.QASO_CELULAR === '1';

export default defineConfig({
  plugins: [react(), ...(celular ? [basicSsl({ name: 'qaso-desarrollo' })] : [])],
  server: {
    host: celular ? '0.0.0.0' : '127.0.0.1',
    port: 5173,
    strictPort: true,
    // xfwd: el backend recibe X-Forwarded-Proto=https y así acepta el origen https del celular
    proxy: { '/api': { target: destino, changeOrigin: false, xfwd: celular } }
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    proxy: { '/api': { target: destino, changeOrigin: false } }
  },
  build: { outDir: 'dist', sourcemap: true }
});
