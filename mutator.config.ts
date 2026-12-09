import { defineConfig } from '@mizchi/mutator';

export default defineConfig({
  include: ['src/lib/**/*.ts', 'scripts/lib/**/*.mjs'],
  exclude: ['src/lib/chapters.ts', '**/*.test.ts'],
});
