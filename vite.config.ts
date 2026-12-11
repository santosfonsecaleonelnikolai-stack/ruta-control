import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/**
 * URL pública del sitio (con «/» final) para que og:image y twitter:image sean absolutas:
 * los lectores de vista previa (redes, Builder Day) no resuelven rutas relativas.
 * SITE_URL / VITE_SITE_URL a mano, o el dominio de producción que Vercel expone al compilar.
 */
function urlSitio(): string | null {
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL
  const url = process.env.SITE_URL || process.env.VITE_SITE_URL || (vercel ? `https://${vercel}` : '')
  return /^https?:\/\//.test(url) ? `${url.replace(/\/+$/, '')}/` : null
}

function metadatosAbsolutos(): Plugin {
  return {
    name: 'ruta-control-og-absoluto',
    transformIndexHtml(html) {
      const base = urlSitio()
      if (!base) return html
      return html
        .replace(/content="\.\/(og-image\.png)"/g, `content="${base}$1"`)
        .replace('<meta property="og:type"', `<meta property="og:url" content="${base}" />\n    <meta property="og:type"`)
    },
  }
}

// base relativa: funciona en Vercel, GitHub Pages o cualquier hosting estático (rutas con HashRouter).
export default defineConfig({
  base: './',
  plugins: [react(), metadatosAbsolutos()],
  optimizeDeps: { exclude: ['@electric-sql/pglite'] },
  // Los únicos trozos > 500 kB son librerías que ya se cargan bajo demanda (import dinámico):
  // PGlite (solo en modo local) y three/@react-three (solo en vistas 3D). La app base queda en ~450 kB.
  build: { chunkSizeWarningLimit: 1000 },
})
