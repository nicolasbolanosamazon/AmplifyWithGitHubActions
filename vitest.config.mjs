import { defineConfig } from 'vitest/config';

// Vitest transforma JSX con esbuild (runtime automático de React); no necesita el plugin de Vite.
export default defineConfig({
  esbuild: { jsx: 'automatic' },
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
      exclude: ['**/__tests__/**', 'src/pages/**'],
      reporter: ['text-summary'],
    },
  },
});
