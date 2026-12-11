// Genera los recursos de marca de Ruta Control (vista previa e iconos) a partir de SVG.
// Uso: node scripts/generar-imagenes.mjs
// Salida en public/: og-image.png (1200×630), icon-192.png, icon-512.png, apple-touch-icon.png (180×180).
import { Resvg } from '@resvg/resvg-js'
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const destino = join(raiz, 'public')
mkdirSync(destino, { recursive: true })

const ROJO = '#C41230'
const TEXTO = '#171717'
const FUENTE = "Arial, 'Segoe UI', Helvetica, sans-serif"

// Fuentes del sistema; además se registran explícitamente Arial y Segoe UI si existen (Windows).
const candidatas = [
  'C:/Windows/Fonts/arial.ttf',
  'C:/Windows/Fonts/arialbd.ttf',
  'C:/Windows/Fonts/segoeui.ttf',
  'C:/Windows/Fonts/segoeuib.ttf',
  'C:/Windows/Fonts/seguisb.ttf',
  '/Library/Fonts/Arial.ttf',
  '/System/Library/Fonts/Supplemental/Arial.ttf',
  '/System/Library/Fonts/Supplemental/Arial Bold.ttf',
  '/usr/share/fonts/truetype/msttcorefonts/Arial.ttf',
  '/usr/share/fonts/truetype/msttcorefonts/Arial_Bold.ttf',
]
const fontFiles = candidatas.filter((f) => existsSync(f))

function renderizar(svg, ancho) {
  const resvg = new Resvg(svg, {
    fitTo: { mode: 'width', value: ancho },
    font: {
      loadSystemFonts: true,
      fontFiles,
      defaultFontFamily: 'Arial',
      sansSerifFamily: 'Arial',
    },
  })
  return resvg.render().asPng()
}

function guardar(nombre, png) {
  const ruta = join(destino, nombre)
  writeFileSync(ruta, png)
  const kb = statSync(ruta).size / 1024
  console.log(`✔ public/${nombre}  ${kb.toFixed(1)} KB`)
}

// ---------- Icono «RC» ----------
function svgIcono({ redondeado }) {
  const rx = redondeado ? 112 : 0
  return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="${rx}" fill="${ROJO}"/>
  <text x="256" y="335" text-anchor="middle" font-family="${FUENTE}" font-size="220" font-weight="700" letter-spacing="-6" fill="#FFFFFF">RC</text>
</svg>`
}

// ---------- Vista previa (Open Graph) ----------
function chips(etiquetas, x0, y) {
  let x = x0
  const partes = []
  for (const t of etiquetas) {
    const ancho = Math.round(t.length * 10.6 + 40)
    partes.push(`<g>
      <rect x="${x}" y="${y}" width="${ancho}" height="40" rx="20" fill="#FFFFFF" stroke="#E5E5E5" stroke-width="2"/>
      <circle cx="${x + 20}" cy="${y + 20}" r="5" fill="${ROJO}"/>
      <text x="${x + 32}" y="${y + 26.5}" font-family="${FUENTE}" font-size="18" font-weight="700" fill="${TEXTO}">${t}</text>
    </g>`)
    x += ancho + 12
  }
  return partes.join('\n')
}

function semaforo(x, y) {
  // Semáforo esquemático (rojo encendido, ámbar y apagado; sin verde por la paleta de marca).
  return `<g transform="translate(${x} ${y})">
    <rect x="11" y="64" width="6" height="22" rx="2" fill="#525252"/>
    <rect x="0" y="0" width="28" height="68" rx="9" fill="${TEXTO}"/>
    <circle cx="14" cy="14" r="7.5" fill="#EF233C"/>
    <circle cx="14" cy="34" r="7.5" fill="#F5A524"/>
    <circle cx="14" cy="54" r="7.5" fill="#737373"/>
  </g>`
}

function zonaEscolar(cx, cy) {
  // Señal pentagonal de zona escolar con dos figuras.
  return `<g transform="translate(${cx} ${cy})">
    <path d="M0 -32 L28 -10 L28 28 Q28 32 24 32 L-24 32 Q-28 32 -28 28 L-28 -10 Z" fill="#FFC83D" stroke="${TEXTO}" stroke-width="3" stroke-linejoin="round"/>
    <circle cx="-9" cy="-4" r="5" fill="${TEXTO}"/>
    <path d="M-15 22 L-13 5 Q-9 1 -5 5 L-3 22 Z" fill="${TEXTO}"/>
    <circle cx="10" cy="-1" r="4.2" fill="${TEXTO}"/>
    <path d="M5 22 L6.5 8 Q10 4.5 13.5 8 L15 22 Z" fill="${TEXTO}"/>
  </g>`
}

function camion(cx, cy) {
  return `<g transform="translate(${cx} ${cy})">
    <circle r="22" fill="${ROJO}" stroke="#FFFFFF" stroke-width="5"/>
    <rect x="-12" y="-8" width="14" height="12" rx="1.5" fill="#FFFFFF"/>
    <path d="M3 -4 H8 L12 0 V4 H3 Z" fill="#FFFFFF"/>
    <circle cx="-7" cy="6.5" r="3" fill="#FFFFFF" stroke="${ROJO}" stroke-width="1.5"/>
    <circle cx="7" cy="6.5" r="3" fill="#FFFFFF" stroke="${ROJO}" stroke-width="1.5"/>
  </g>`
}

function sucursal(cx, cy, seleccionada) {
  return seleccionada
    ? `<circle cx="${cx}" cy="${cy}" r="15" fill="#FFFFFF" stroke="${ROJO}" stroke-width="6"/>
       <circle cx="${cx}" cy="${cy}" r="5" fill="${ROJO}"/>`
    : `<circle cx="${cx}" cy="${cy}" r="12" fill="#FFFFFF" stroke="#A3A3A3" stroke-width="5"/>`
}

function svgOg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <filter id="sombra" x="-20%" y="-20%" width="140%" height="150%">
      <feDropShadow dx="0" dy="14" stdDeviation="18" flood-color="#000000" flood-opacity="0.22"/>
    </filter>
    <pattern id="reticula" width="28" height="28" patternUnits="userSpaceOnUse">
      <circle cx="2" cy="2" r="1.6" fill="#E5E5E5"/>
    </pattern>
  </defs>

  <rect width="1200" height="630" fill="#FFFFFF"/>
  <!-- Banda roja de marca -->
  <path d="M770 0 H1200 V630 H660 Z" fill="${ROJO}"/>
  <rect x="0" y="0" width="1200" height="10" fill="${ROJO}"/>

  <!-- Logo -->
  <rect x="80" y="78" width="92" height="92" rx="22" fill="${ROJO}"/>
  <text x="126" y="139" text-anchor="middle" font-family="${FUENTE}" font-size="42" font-weight="700" letter-spacing="-1" fill="#FFFFFF">RC</text>

  <!-- Textos -->
  <text x="78" y="270" font-family="${FUENTE}" font-size="74" font-weight="700" letter-spacing="-1.5" fill="${TEXTO}">Ruta Control</text>
  <text x="80" y="324" font-family="${FUENTE}" font-size="32" font-weight="700" fill="${ROJO}">Flota, rutas y traspasos</text>
  <text font-family="${FUENTE}" font-size="25" fill="${TEXTO}">
    <tspan x="80" y="390">Coordina traspasos entre sucursales,</tspan>
    <tspan x="80" y="426">confirma entregas en ruta y mide el</tspan>
    <tspan x="80" y="462">cumplimiento en un solo tablero.</tspan>
  </text>
  ${chips(['Traspasos', 'Flota', 'Chofer', 'Reporte'], 80, 518)}

  <!-- Tarjeta con red esquemática -->
  <g filter="url(#sombra)">
    <rect x="700" y="92" width="440" height="446" rx="24" fill="#FFFFFF"/>
  </g>
  <rect x="716" y="150" width="408" height="372" rx="14" fill="url(#reticula)"/>
  <text x="728" y="132" font-family="${FUENTE}" font-size="19" font-weight="700" fill="${TEXTO}">Red y traspasos</text>
  <rect x="1022" y="112" width="96" height="28" rx="14" fill="#FDECEF"/>
  <text x="1070" y="131.5" text-anchor="middle" font-family="${FUENTE}" font-size="15" font-weight="700" fill="${ROJO}">TR-024</text>

  <!-- Rutas grises -->
  <path d="M790 448 C 880 448, 960 432, 1063 432" fill="none" stroke="#D4D4D4" stroke-width="6" stroke-linecap="round" stroke-dasharray="2 12"/>
  <path d="M770 430 C 770 340, 790 300, 800 252" fill="none" stroke="#D4D4D4" stroke-width="6" stroke-linecap="round" stroke-dasharray="2 12"/>

  <!-- Ruta seleccionada (roja) -->
  <path d="M790 440 C 900 440, 960 200, 1058 200" fill="none" stroke="${ROJO}" stroke-width="9" stroke-linecap="round"/>

  ${semaforo(832, 300)}
  ${zonaEscolar(1004, 296)}

  <!-- Sucursales -->
  ${sucursal(800, 240, false)}
  <text x="822" y="246" font-family="${FUENTE}" font-size="16" font-weight="700" fill="#525252">Satélite</text>
  ${sucursal(1075, 200, true)}
  <text x="1075" y="242" text-anchor="middle" font-family="${FUENTE}" font-size="16" font-weight="700" fill="${TEXTO}">Naucalpan</text>
  ${sucursal(1075, 432, false)}
  <text x="1075" y="470" text-anchor="middle" font-family="${FUENTE}" font-size="16" font-weight="700" fill="#525252">Azcapotzalco</text>

  <!-- CEDIS -->
  <rect x="748" y="418" width="44" height="44" rx="10" fill="${TEXTO}"/>
  <path d="M758 448 V436 L770 428 L782 436 V448 Z" fill="#FFFFFF"/>
  <rect x="766" y="440" width="8" height="8" fill="${TEXTO}"/>
  <text x="770" y="490" text-anchor="middle" font-family="${FUENTE}" font-size="16" font-weight="700" fill="${TEXTO}">CEDIS</text>
  <text x="770" y="510" text-anchor="middle" font-family="${FUENTE}" font-size="14" fill="#525252">Tlalnepantla</text>

  ${camion(930, 322)}
  <!-- Llegada estimada -->
  <rect x="950" y="364" width="150" height="34" rx="17" fill="#FFFFFF" stroke="${ROJO}" stroke-width="2"/>
  <text x="1025" y="386.5" text-anchor="middle" font-family="${FUENTE}" font-size="15" font-weight="700" fill="${TEXTO}">Llegada 10:42</text>
</svg>`
}

guardar('og-image.png', renderizar(svgOg(), 1200))
guardar('icon-512.png', renderizar(svgIcono({ redondeado: true }), 512))
guardar('icon-192.png', renderizar(svgIcono({ redondeado: true }), 192))
// iOS aplica su propia máscara: el icono va a sangre, sin transparencia.
guardar('apple-touch-icon.png', renderizar(svgIcono({ redondeado: false }), 180))
