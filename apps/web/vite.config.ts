import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  define: { CESIUM_BASE_URL: JSON.stringify('/cesium') },
  build: { chunkSizeWarningLimit: 6000, assetsInlineLimit: 0, target: 'es2022' },
  worker: { format: 'es' },
  server: { port: 5178, proxy: { '/api': { target: 'http://127.0.0.1:47808', headers: { origin: 'http://127.0.0.1:47808' } } } },
  test: { include: ['test/**/*.test.ts'] },
})
