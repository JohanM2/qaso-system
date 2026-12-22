// Pruebas de interfaz de extremo a extremo: el frontend real (Vite) contra la API real en modo
// de pruebas (backend/scripts/servidor_e2e.ts, base qaso_pruebas). Nunca tocan qaso_dev.
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 45_000,
  expect: { timeout: 8_000 },
  reporter: [['list'], ['html', { outputFolder: 'e2e/resultados/informe', open: 'never' }]],
  outputDir: 'e2e/resultados/artefactos',
  use: {
    baseURL: 'http://127.0.0.1:5174',
    locale: 'es-CO',
    timezoneId: 'America/Bogota',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure'
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
  webServer: [
    {
      command: 'npx tsx scripts/servidor_e2e.ts',
      cwd: '../backend',
      url: 'http://127.0.0.1:3100/api/salud',
      reuseExistingServer: true,
      timeout: 120_000
    },
    {
      command: 'npx vite --port 5174 --strictPort',
      url: 'http://127.0.0.1:5174',
      reuseExistingServer: true,
      env: { API_DESTINO: 'http://127.0.0.1:3100' },
      timeout: 60_000
    }
  ]
});
