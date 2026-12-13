import { existsSync } from 'node:fs'
import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Recursos sin derecho de redistribución (docs/ASSETS.md): la interfaz no los pide si no están instalados.
const installed = (file: string) => existsSync(path.resolve(import.meta.dirname, 'public', file))

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    { name: 'favicon-local', transformIndexHtml: (html) => (installed('favicon.svg') ? html : html.replace('/favicon.svg', 'data:,')) },
  ],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  cacheDir: path.resolve(import.meta.dirname, '.vite-cache'),
  define: {
    __HAS_BRAND__: JSON.stringify(installed('branding/vall-hebron-logo.svg')),
    __HAS_NODY__: JSON.stringify(installed('nody/hero/poster.webp')),
    __HAS_VH2__: JSON.stringify(installed('models/vall-hebron/vh2.glb')),
  },
  // El frontend habla con las API locales mediante rutas relativas.
  server: { proxy: {
    '/api': { target: 'http://127.0.0.1:8000', ws: true },
    '/clinical/v1': { target: 'http://127.0.0.1:8765', ws: false },
  } },
})
