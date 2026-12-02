import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Configuración de Vite y Vitest.
// El único VITE_* del proyecto es VITE_COMMIT_SHA (valor público, inyectado por el pipeline).
export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
  },
  test: {
    include: [
      'src/**/*.test.{js,jsx}',
      'scripts/__tests__/**/*.test.mjs',
      'infra/scripts/__tests__/**/*.test.mjs',
    ],
    // Los tests de src/ declaran `// @vitest-environment jsdom`; el resto corre en Node.
    environment: 'node',
    coverage: {
      provider: 'v8',
      include: ['src/**', 'scripts/**/*.mjs'],
      exclude: ['**/__tests__/**', 'src/main.jsx'],
      reporter: ['text-summary'],
    },
  },
});
