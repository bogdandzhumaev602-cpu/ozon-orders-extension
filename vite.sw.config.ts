import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))

// Фоновый service worker: один файл dist/sw.js без общих кусков со страницей (модульный worker, Manifest V3).
export default defineConfig({
  publicDir: false,
  build: {
    outDir: here('./dist'),
    emptyOutDir: false,
    target: 'es2022',
    minify: false,
    lib: { entry: here('./src/background/sw.ts'), formats: ['es'], fileName: () => 'sw.js' },
    rollupOptions: { output: { codeSplitting: false } },
  },
})
