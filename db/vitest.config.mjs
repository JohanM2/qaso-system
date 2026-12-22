import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['pruebas/**/*.test.mjs'],
    // Todos los archivos usan la misma base qaso_pruebas: se ejecutan uno tras otro
    fileParallelism: false,
    pool: 'forks',
    testTimeout: 30000,
    hookTimeout: 180000
  }
});
