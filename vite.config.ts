import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))

// Страница расширения (вкладка «Заказы и ДРР»). Фоновый service worker собирается отдельно: vite.sw.config.ts.
export default defineConfig({
  plugins: [react()],
  root: here('./src/page'),
  base: './',
  publicDir: here('./public'),
  resolve: {
    alias: {
      '@ui': here('./src/ui/index.ts'),
      '@format': here('./src/format.ts'),
      // Набор элементов взят из MP Hub, где ссылки идут через react-router; в расширении роутера нет — простые ссылки.
      'react-router-dom': here('./src/ui/router-shim.tsx'),
    },
  },
  build: {
    outDir: here('./dist'),
    emptyOutDir: true,
    chunkSizeWarningLimit: 800,
    rollupOptions: { input: { app: here('./src/page/app.html'), popup: here('./src/page/popup.html') } },
  },
  test: {
    root: here('.'),
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
})
