import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// base relativa: funciona en Vercel, GitHub Pages o cualquier hosting estático (rutas con HashRouter).
export default defineConfig({
  base: './',
  plugins: [react()],
  optimizeDeps: { exclude: ['@electric-sql/pglite'] },
})
