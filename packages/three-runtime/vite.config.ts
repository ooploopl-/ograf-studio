import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

// Produces an optional self-contained ESM Three.js WebGPU + TSL runtime bundle loaded on demand
// ONLY when an exported OGraf graphic contains a scene3d layer (0 KB overhead for 2D graphics).
export default defineConfig({
  build: {
    lib: {
      entry: fileURLToPath(new URL('./src/bundleEntry.ts', import.meta.url)),
      formats: ['es'],
      fileName: () => 'three-runtime.js',
    },
    outDir: 'dist',
    emptyOutDir: true,
    minify: 'esbuild',
  },
});
