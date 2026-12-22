import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['pruebas/**/*.test.ts'],
    // Todos los archivos comparten la base qaso_pruebas: se ejecutan uno tras otro
    fileParallelism: false,
    pool: 'forks',
    testTimeout: 30000,
    hookTimeout: 180000,
    env: { NODE_ENV: 'test' },
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts', 'evaluacion/**/*.ts'],
      // preparar_datos.ts solo lee el archivo original de UCI (se ejecuta a mano, ver evaluacion/README.md)
      exclude: ['src/servidor.ts', 'evaluacion/preparar_datos.ts'],
      reporter: ['text-summary', 'text', 'html'],
      reportsDirectory: 'pruebas/resultados/cobertura',
      thresholds: { lines: 80, functions: 80, statements: 80, branches: 70 }
    }
  }
});
