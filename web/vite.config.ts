import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  cacheDir: path.resolve(import.meta.dirname, '.vite-cache'),
  // El frontend habla con las API locales mediante rutas relativas.
  server: { proxy: {
    '/api': { target: 'http://127.0.0.1:8000', ws: true },
    '/clinical/v1': { target: 'http://127.0.0.1:8765', ws: false },
  } },
})
