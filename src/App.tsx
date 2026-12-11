import { lazy, Suspense } from 'react'
import { HashRouter, Outlet, Route, Routes } from 'react-router-dom'
import Layout from './components/Layout'
import { Cargando } from './components/ui'
import { SesionProvider } from './lib/session'
import Presentacion from './pages/Presentacion'

// Cada pantalla se descarga al abrirla: la portada y la vista móvil del chofer cargan rápido.
const Inicio = lazy(() => import('./pages/Inicio'))
const Flota = lazy(() => import('./pages/Flota'))
const Camion = lazy(() => import('./pages/Camion'))
const Rutas = lazy(() => import('./pages/Rutas'))
const Traspasos = lazy(() => import('./pages/Traspasos'))
const Chofer = lazy(() => import('./pages/Chofer'))
const Reportes = lazy(() => import('./pages/Reportes'))
const Carga = lazy(() => import('./pages/Carga'))
const Inventario = lazy(() => import('./pages/Inventario'))
const Gps = lazy(() => import('./pages/Gps'))

function Pantalla() {
  return (
    <Suspense fallback={<Cargando texto="Abriendo pantalla…" />}>
      <Outlet />
    </Suspense>
  )
}

export default function App() {
  return (
    <SesionProvider>
      <HashRouter>
        <Routes>
          <Route element={<Layout />}>
            <Route element={<Pantalla />}>
              <Route index element={<Presentacion />} />
              <Route path="tablero" element={<Inicio />} />
              <Route path="gps" element={<Gps />} />
              <Route path="flota" element={<Flota />} />
              <Route path="flota/:codigo" element={<Camion />} />
              <Route path="rutas" element={<Rutas />} />
              <Route path="traspasos" element={<Traspasos />} />
              <Route path="chofer" element={<Chofer />} />
              <Route path="reportes" element={<Reportes />} />
              <Route path="carga" element={<Carga />} />
              <Route path="carga/:codigo" element={<Carga />} />
              <Route path="inventario" element={<Inventario />} />
              <Route path="*" element={<Presentacion />} />
            </Route>
          </Route>
        </Routes>
      </HashRouter>
    </SesionProvider>
  )
}
