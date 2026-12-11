import { HashRouter, Route, Routes } from 'react-router-dom'
import Layout from './components/Layout'
import { SesionProvider } from './lib/session'
import Inicio from './pages/Inicio'
import Flota from './pages/Flota'
import Camion from './pages/Camion'
import Rutas from './pages/Rutas'
import Traspasos from './pages/Traspasos'
import Chofer from './pages/Chofer'
import Reportes from './pages/Reportes'

export default function App() {
  return (
    <SesionProvider>
      <HashRouter>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<Inicio />} />
            <Route path="flota" element={<Flota />} />
            <Route path="flota/:codigo" element={<Camion />} />
            <Route path="rutas" element={<Rutas />} />
            <Route path="traspasos" element={<Traspasos />} />
            <Route path="chofer" element={<Chofer />} />
            <Route path="reportes" element={<Reportes />} />
            <Route path="*" element={<Inicio />} />
          </Route>
        </Routes>
      </HashRouter>
    </SesionProvider>
  )
}
