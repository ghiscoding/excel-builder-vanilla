import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, normalizePath } from 'vite';

const __dirname = dirname(fileURLToPath(import.meta.url));
const pivotEntry = normalizePath(resolve(__dirname, 'src/pivot.ts'));

export default defineConfig({
  build: {
    lib: {
      entry: {
        index: resolve(__dirname, 'src/index.ts'),
        pivot: pivotEntry,
      },
      formats: ['es'],
      name: 'ExcelBuilder',
      fileName: (_format, name) => `${name}.js`,
    },
    emptyOutDir: false,
    sourcemap: true,
    rollupOptions: {
      external: (id, importer) => id === 'fflate' || (id === './index.js' && importer === pivotEntry),
      output: {
        globals: {
          fflate: 'fflate',
        },
      },
    },
  },
});
