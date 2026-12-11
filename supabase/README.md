# Base de datos de Ruta Control

Toda la base vive en una sola migración versionada:
`migrations/20261210000000_ruta_control.sql`.

## Cómo aplicarla

Antes, en el panel de Supabase activa **Authentication → Sign In / Providers → Allow anonymous sign-ins**. Cada visitante entra con una sesión anónima.

**Opción A: CLI**

```bash
npx supabase login
npx supabase link --project-ref <ref-de-tu-proyecto>
npx supabase db push
```

**Opción B: SQL Editor.** Copia el contenido completo de la migración, pégalo en **SQL Editor** y ejecútalo una sola vez.

> `local/auth_stub.sql` **no** se aplica en Supabase. Solo imita `auth.users`, `auth.uid()` y los roles `anon`/`authenticated` para el modo local (PGlite) y para `scripts/test-db.mjs`.

## Qué crea

- **Esquemas:** `public`, con tablas, vista y RPC expuestas, y `privado`, con funciones internas que la API no publica.
- **Tablas de operación:** `espacios`, `perfiles`, `choferes`, `sucursales`, `unidades`, `rutas`, `traspasos`, `cargas` y `entregas`. Cada traspaso tiene a lo sumo una entrega, porque `traspaso_id` es único, y la hora la pone el servidor.
- **Capa vial:** `semaforos` (ciclo y rojo en segundos), `escuelas` (radio, velocidad en zona, horarios de entrada/salida y días), `parametros_eta` (velocidades, radio de semáforo, pérdida por arranque y factor de rodeo) y `estimaciones`, donde cada cálculo de llegada queda guardado con su desglose.
- **Portada pública:** `vitrina_demo`, legible por `anon` solo mediante la RPC `vitrina()`.
- **Vista `v_traspasos`** (`security_invoker`): reúne folio, sucursales, unidad, chofer, entrega y puntualidad (`a_tiempo`, `demorada`, `vencida`, `en_plazo`).
- **RLS en todas las tablas:** cada usuario solo ve su espacio. El operador ve todo su espacio y el chofer solo sus asignaciones. No hay políticas de insert, update ni delete para `anon` o `authenticated`.
- **RPC** (todas las escrituras pasan por ellas):
  - Sesión: `estado_sesion`, `iniciar_demo`, `reiniciar_demo`, `cambiar_rol`.
  - Lecturas: `tablero_traspasos`, `flota`, `detalle_unidad`, `capa_vial`, `mis_entregas`, `reporte`, `vitrina`.
  - Escrituras del operador: `crear_sucursal`, `actualizar_sucursal`, `mover_nodo`, `crear_traspaso`, `despachar_traspaso`, `guardar_semaforo`, `eliminar_semaforo`, `guardar_escuela`, `eliminar_escuela`, `guardar_parametros_eta`, `recalcular_etas`, `simular_estimacion`.
  - Chofer: `confirmar_entrega`. Es idempotente y corre en una sola transacción con bloqueo de fila.
- **Estimación de llegada:** `privado.estimar(espacio, puntos, tipo, salida)` suma el tiempo base, la espera en semáforos y el tiempo extra por zonas escolares. El resultado se guarda en `estimaciones`.
- **Datos ficticios por espacio** (`privado.sembrar_demo`): 5 sucursales, flota, TR-021 a TR-025 (TR-024: CEDIS Tlalnepantla → Sucursal Naucalpan, T-08, Carlos Méndez, 24 cajas, en tránsito), 18 semáforos y 6 escuelas de ejemplo.

## Probar la migración sin Supabase

```bash
npm run test:db   # o bien: node scripts/test-db.mjs
```

La prueba aplica el stub de auth y la migración en PGlite, que es Postgres real compilado a WASM. Después comprueba RLS, permisos por rol, confirmación idempotente, la estimación con semáforos y escuelas, y los KPIs del reporte.
