# Ruta Control

**Flota, rutas y traspasos en un solo tablero.** Ruta Control coordina traspasos de mercancía entre sucursales, asigna unidad y chofer, estima la llegada considerando **semáforos y zonas escolares**, deja que el chofer confirme la entrega desde el celular y mide el cumplimiento con KPIs. Todo se guarda en Supabase.

MVP construido para **Builder Day · Mexico City**. Toda la interfaz está en español de México, y las horas se muestran en `America/Mexico_City`.

---

## Recorrido de demostración (2 minutos)

1. **Portada:** inicia la demo. Se abre una sesión anónima con tu propio espacio de datos ficticios.
2. **Traspasos:** selecciona **TR-024**, 24 cajas de *CEDIS Tlalnepantla → Sucursal Naucalpan*, en tránsito. El lienzo muestra la conexión entre sucursales y el mapa esquemático muestra el trayecto. El panel enseña la **llegada estimada** con su desglose: tiempo base, semáforos y escuelas.
3. **Camión T-08:** abre la unidad asignada para ver su ficha, el modelo del camión y la carga, con el chofer Carlos Méndez.
4. **Chofer:** cambia al rol chofer, elige a *Carlos Méndez* y pulsa **«Entregado»** sobre TR-024. La confirmación se guarda con la hora del servidor. Si se repite, no se duplica.
5. **Reportes:** vuelve a operador. El reporte muestra la **hora real de entrega**, la puntualidad frente al compromiso y el cambio en el KPI de entregas. Si recargas la página, el resultado sigue ahí.

Otros datos de ejemplo: TR-025 va a Azcapotzalco en la camioneta V-02, con Luis Ortega y 12 cajas, programado. TR-021, TR-022 y TR-023 son de días anteriores. Hay 18 semáforos y 6 escuelas de ejemplo.

> Capturas de pantalla: pendientes.

## Stack

- **React 19 + TypeScript + Vite 8**, con `react-router-dom` 7 (`HashRouter`, sin rewrites en el hosting).
- **@xyflow/react** (React Flow) para el lienzo de sucursales y traspasos, y **lucide-react** para los iconos.
- **Supabase**: Postgres, Auth con sesiones anónimas, RLS y RPC.
- **PGlite**: Postgres en WASM. Sin llaves de Supabase, la app corre **el mismo SQL** dentro del navegador y lo guarda en IndexedDB.

## Arquitectura de datos

- **Espacio demo aislado por visitante.** Cada visitante entra con una **sesión anónima de Supabase Auth**, y `iniciar_demo()` le crea un *espacio* con sus propios datos ficticios. Ningún visitante puede leer ni modificar el espacio de otro.
- **Roles `operador` y `chofer`.** El operador ve y administra todo su espacio. El chofer solo ve sus asignaciones y solo puede confirmar los folios que tiene asignados. En la demo, el visitante cambia de rol dentro de su espacio con `cambiar_rol`. En producción, el rol lo asignaría un administrador.
- **RLS en todas las tablas.** Las políticas de lectura filtran por `mi_espacio()`, `mi_rol()` y `mi_chofer()`. No existen políticas de insert, update ni delete para `anon` o `authenticated`.
- **Todas las escrituras pasan por RPC** (`security definer`). Cada función valida el rol y la pertenencia al espacio antes de escribir. Las funciones internas viven en el esquema `privado`, que la API no expone.
- **Confirmación idempotente en una transacción.** `confirmar_entrega` bloquea el traspaso (`for update`), verifica que el chofer sea el asignado y que el folio esté en tránsito, inserta la entrega (única por traspaso), marca el traspaso como entregado, libera la unidad y completa la parada de la ruta. Una segunda llamada devuelve la entrega existente con `ya_existia: true`.
- **Hora del servidor.** La hora de entrega la pone Postgres con `now()`, no el navegador.
- **Zona horaria `America/Mexico_City`.** El reporte agrupa por día local y los horarios escolares se evalúan en hora local. La interfaz formatea toda hora en esa zona.
- **Puntualidad.** La vista `v_traspasos` compara la hora de entrega con el compromiso y clasifica cada traspaso como `a_tiempo`, `demorada`, `vencida` o `en_plazo`. El reporte calcula programados, entregados, pendientes, % completado y % puntual.

## Llegada estimada: semáforos y escuelas

La función `privado.estimar(espacio, puntos, tipo, salida)` calcula la llegada de cada viaje. Cada cálculo se **guarda en Supabase** en la tabla `estimaciones`, con su desglose completo en `detalle`.

**Tiempo base:** distancia del trayecto (haversine) ÷ velocidad del tipo de unidad. Por defecto son 24 km/h para camión y 30 km/h para camioneta. Si solo hay origen y destino en línea recta, se aplica un **factor de rodeo** (1.3 por defecto) y un corredor más ancho para detectar cruces.

**Semáforos:** se cuenta cada semáforo activo a menos de `radio_semaforo_m` del trayecto. La espera de cada uno es:

```
espera = rojo² / (2 · ciclo)  +  (rojo / ciclo) · pérdida_arranque
```

- `rojo² / (2·ciclo)` es la espera promedio por llegar en un momento aleatorio del ciclo.
- `(rojo/ciclo) · pérdida_arranque` es la pérdida por frenar y arrancar, proporcional a la probabilidad de encontrar el rojo.

Ejemplo con ciclo de 90 s, rojo de 45 s y pérdida de 6 s: 11.25 s + 3 s ≈ 14 s por cruce.

**Escuelas:** se mide cuántos metros del trayecto quedan dentro del radio de cada escuela y se calcula a qué hora pasa la unidad por ahí. Si ese paso cae en un **horario de entrada o salida** (por defecto 07:30–08:30 y 13:00–14:00) y en un día escolar (lunes a viernes por defecto), se suman dos cosas:

```
extra = metros_en_zona / velocidad_zona_escolar − metros_en_zona / velocidad_base  +  congestión
```

Por defecto son 20 km/h en zona escolar y 2 min de congestión. Fuera de horario, la escuela se lista pero no suma tiempo.

**Todo vive en Supabase:**

| Tabla | Contenido |
| --- | --- |
| `semaforos` | cruce, lat/lng, `ciclo_seg`, `rojo_seg`, activo |
| `escuelas` | nombre, nivel, lat/lng, `radio_m`, `velocidad_kmh`, `horarios`, `dias`, `congestion_min`, activo |
| `parametros_eta` | velocidades por tipo de unidad, radio de semáforo, pérdida por arranque y factor de rodeo |
| `estimaciones` | salida, ETA, distancia, minutos base, semáforos y escuelas, total y desglose |

El operador edita semáforos, escuelas y parámetros con RPC (`guardar_semaforo`, `guardar_escuela`, `guardar_parametros_eta`), recalcula con `recalcular_etas` y prueba otras horas de salida sin guardar con `simular_estimacion`.

## Qué es demo y qué está pendiente

**Demo, y así se rotula en la interfaz:**
- Mapa **esquemático** con coordenadas de ejemplo. No es cartografía real.
- Posiciones de las unidades **simuladas**. No hay GPS real.
- Semáforos y escuelas **de ejemplo**, con ciclos, horarios y radios ficticios.
- Sucursales, unidades, choferes y traspasos ficticios.

**Pendiente:**
- Mapa real con **MapLibre** y un proveedor de teselas autorizado.
- Vista **3D geográfica**. Hoy el 3D se limita al modelo del camión y su carga.
- **Datos abiertos reales** de semáforos y escuelas de la CDMX y el Estado de México.
- **Optimización de rutas**.
- **GPS en vivo** de las unidades.
- **Firma y foto** de evidencia en la entrega.
- **Movimientos de inventario** ligados a cada traspaso.

## Correr en local

Requisitos: Node 22 o superior.

```bash
npm install
npm run dev
```

**Sin llaves**, la app arranca en **modo local**: carga PGlite en el navegador y aplica `supabase/local/auth_stub.sql` más la migración. Es el mismo SQL, con el mismo RLS y las mismas RPC. Los datos quedan en IndexedDB de tu navegador.

**Pruebas de la base:**

```bash
npm run test:db   # o bien: node scripts/test-db.mjs
```

Aplican la migración en PGlite y verifican RLS, permisos por rol, confirmación idempotente, la estimación con semáforos y escuelas, y los KPIs del reporte.

## Conectar Supabase

1. Crea un proyecto en [supabase.com](https://supabase.com).
2. **Activa «Allow anonymous sign-ins»** en *Authentication → Sign In / Providers*. Sin esto no se puede iniciar la demo.
3. Aplica la migración por CLI:
   ```bash
   npx supabase login
   npx supabase link --project-ref <ref-de-tu-proyecto>
   npx supabase db push
   ```
   También puedes pegar `supabase/migrations/20261210000000_ruta_control.sql` en el **SQL Editor** y ejecutarlo. Hay más detalle en [`supabase/README.md`](supabase/README.md).
4. Copia `.env.example` a `.env.local` y llena:
   ```
   VITE_SUPABASE_URL=https://<ref>.supabase.co
   VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
   ```
   Usa solo la llave **publishable** (o la *anon* clásica). **Nunca uses la `service_role`**: va dentro del bundle del navegador y saltaría RLS.
5. Ejecuta `npm run dev`. La app detecta las llaves y usa Supabase.

## Despliegue

El build es estático (`npm run build`, con salida en `dist/`) y usa `base: './'` y `HashRouter`, así que funciona en cualquier hosting estático sin rewrites.

**Vercel**
1. Importa el repositorio. `vercel.json` ya define `framework: vite`, `buildCommand: npm run build` y `outputDirectory: dist`.
2. En *Settings → Environment Variables* agrega `VITE_SUPABASE_URL` y `VITE_SUPABASE_PUBLISHABLE_KEY`.
3. Despliega. Si cambias las variables, vuelve a desplegar, porque se incrustan en el build.

**GitHub Pages**
1. En *Settings → Pages*, elige **Source: GitHub Actions**.
2. En *Settings → Secrets and variables → Actions → Variables*, crea `VITE_SUPABASE_URL` y `VITE_SUPABASE_PUBLISHABLE_KEY` como variables del repositorio.
3. Haz push a `main`. El workflow `.github/workflows/pages.yml` instala con `npm ci`, compila y publica `dist`.

Si el despliegue no tiene variables, la app se publica igual y corre en modo local con PGlite.

## Seguridad

- **No hay secretos en el repo.** `.env` y `.env.*` están en `.gitignore`, salvo `.env.example`, que solo trae valores de ejemplo.
- En el navegador solo vive la llave **publishable**. El acceso real lo limitan RLS y las validaciones de cada RPC.
- La `service_role` nunca se usa en el cliente ni en el build.
- Los espacios demo están aislados por usuario anónimo. Los permisos de operador y chofer los revisa el servidor, no la interfaz.

## Estructura

```
src/
  pages/        Inicio, Traspasos, Flota, Camion, Rutas, Chofer, Reportes
  components/   UI compartida, mapa esquemático, desglose de llegada, camión 3D
  lib/          api.ts (RPC tipadas), backend.ts (Supabase / PGlite), sesión, formato
supabase/
  migrations/   esquema, RLS, RPC y datos de ejemplo
  local/        stub de auth solo para modo local y pruebas
scripts/
  test-db.mjs   pruebas de la migración con PGlite
```
