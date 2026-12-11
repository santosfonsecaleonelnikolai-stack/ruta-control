import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// base relativa: funciona en Vercel, GitHub Pages o cualquier hosting estático (rutas con HashRouter).
export default defineConfig({
  base: './',
  plugins: [react()],
  optimizeDeps: { exclude: ['@electric-sql/pglite'] },
  // Los únicos trozos > 500 kB son librerías que ya se cargan bajo demanda (import dinámico):
  // PGlite (solo en modo local) y three/@react-three (solo en vistas 3D). La app base queda en ~450 kB.
  build: { chunkSizeWarningLimit: 1000 },
})
