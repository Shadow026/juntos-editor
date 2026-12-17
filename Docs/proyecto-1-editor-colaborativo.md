# Proyecto 1 — Editor colaborativo en tiempo real (CRDT)

> **Idea:** un editor de documentos tipo Notion/Google Docs donde varias personas escriben a la vez, ven cursores ajenos, funcionan sin conexión y convergen sin conflictos.
> **Documento:** plan de ejecución de ~4 semanas, con stack justificado, etapas y una estrategia de **Free vs Pro desde el día 1** para que la beta pública y la versión completa sean el **mismo producto**, no dos builds.

---

## 1. Qué vas a construir (y qué no)

### Producto
Un editor de texto enriquecido colaborativo, con workspaces, permisos, historial de versiones y un modo de revisión (sugerencias). Se vende como SaaS: plan Free permanente y plan Pro de pago.

### Alcance del MVP (lo que sí)
- Documentos de texto enriquecido (títulos, listas, código, tablas, imágenes).
- Colaboración en vivo: varios usuarios, cursores, selección y presencia.
- Persistencia real (recargar no pierde nada) y offline (editas sin red y sincroniza).
- Workspaces con roles (`owner`, `admin`, `member`) y permisos por documento.
- Historial de versiones con restauración.
- Enlaces públicos de solo lectura.
- Planes con límites aplicados en servidor.

### No-goals (dilo en el README)
- No es un clon de Figma: no hay canvas ni dibujo.
- No hay edición de hojas de cálculo ni presentaciones.
- No hay app móvil nativa (la PWA responsive es suficiente).
- No hay IA generativa en el MVP (queda como Pro futuro, no lo metas si no llegas).

> Recortar el alcance es una decisión de ingeniería, no un fracaso. Documéntalo.

---

## 2. Estrategia Free vs Pro desde el día 1 (lo más importante)

### Principio rector
**Un solo código, un solo deploy, un solo producto.** El plan del usuario es **un dato** que se consulta en runtime. Nunca:
- ❌ un fork "demo" con datos mock,
- ❌ features comentadas o eliminadas en la versión gratuita,
- ❌ límites hardcodeados en el frontend.

La versión gratuita es la **misma aplicación** con un objeto de *entitlements* más restrictivo. Así, cuando quieras abrir la beta o cobrar, **cambias datos, no código**.

### Matriz de planes (propuesta)

| Capacidad | Free | Pro (9 USD/mes) |
|---|---|---|
| Documentos por workspace | 5 | Ilimitados |
| Miembros por workspace | 3 | 25 |
| Colaboradores simultáneos por documento | 2 | 20 |
| Historial de versiones | 7 días | Ilimitado |
| Modo revisión (sugerencias) | ❌ | ✅ |
| Comentarios | ✅ (básico) | ✅ (con hilos y menciones) |
| Exportar PDF | ❌ | ✅ |
| Enlaces públicos de solo lectura | ✅ | ✅ |
| Dominio propio para docs publicados | ❌ | ✅ |
| Auditoría (quién hizo qué) | ❌ | ✅ |
| Almacenamiento de adjuntos | 50 MB | 5 GB |
| Retención de snapshots | 7 días | Ilimitada |

### Cómo se implementa (sin rehacer nada)

**a) Tabla de planes y resolver de entitlements**
```ts
// plans: free | pro  (tabla `plans` con un JSON de límites)
// getEntitlements(workspaceId) -> { maxDocs, maxMembers, maxConcurrent, historyDays, features: {...} }
// Cacheado en Redis 60s; se invalida cuando llega un webhook de suscripción.
```
Toda la app (front y back) consume **un único helper** `can(entitlements, 'pdf_export')`.

**b) Puntos de enforcement (servidor, no cliente)**
| Acción | Dónde se valida |
|---|---|
| Crear documento | `POST /documents` cuenta documentos del workspace |
| Invitar miembro | `POST /workspaces/:id/invites` compara con `maxMembers` |
| Unirse a la sala | Servidor WS consulta presencia en Redis y `maxConcurrent` |
| Ver historial | `GET /documents/:id/versions` recorta a `historyDays` |
| Exportar PDF | `POST /documents/:id/export` exige la feature |
| Crear sugerencia | `POST /documents/:id/suggestions` exige la feature |
| Adjuntar archivo | Valida tamaño y cuota antes de firmar la URL de subida |
| Job de limpieza | Borra snapshots según `historyDays` del plan |

Cuando falta permiso, la API responde `402 Payment Required` con un payload útil:
```json
{ "error": "plan_limit", "feature": "pdf_export", "upgrade_url": "/billing/upgrade" }
```
El frontend muestra un modal de upgrade genérico que ya existe desde la etapa 1.

**c) Beta gratuita sin rehacer**
Tres estados, un solo código:
1. **Free** → `plan = free`.
2. **Beta** → mismas cuentas, pero `granted_plan = pro` con `grant_expires_at`. El resolver devuelve Pro. Se activa con un flag o un cupón.
3. **Paid Pro** → webhook de Stripe/Lemon Squeezy actualiza `plan = pro`.

Mientras no quieras cobrar, pon `BILLING_ENABLED=false`: se oculta el checkout, pero **los límites y features Pro siguen funcionando** y ya están desplegados. El día que actives el cobro, solo enciendes el flag.

**d) Medición de uso**
Tabla `usage_counters(workspace_id, metric, period_start, value)` para documentos, miembros, storage y minutos de export. Los límites se validan contra contadores, no contra `COUNT(*)` en cada request.

> **Resultado:** la demo pública y la versión completa son la misma URL. Un usuario Free ve la app completa con candados; un usuario Pro ve lo mismo sin candados. Cero reescritura.

---

## 3. Arquitectura

```mermaid
flowchart LR
  U[Usuario] -->|HTTPS| WEB[Next.js · UI + API]
  U -->|WSS| WS[Hocuspocus · Collab Server]
  WEB --> PG[(Postgres)]
  WS --> PG
  WS <--> RD[(Redis)]
  WEB <--> RD
  WS --> S3[(S3 / R2 · snapshots)]
  WK[Worker BullMQ] --> PG
  WK --> S3
  WK --> RD
  PAY[Stripe / Lemon Squeezy] -->|webhook| WEB
```

**Por qué el servidor de colaboración va separado del API**
- Los WebSockets son conexiones largas: escalan distinto que las peticiones HTTP.
- Permite reiniciar el API sin tirar las sesiones (y viceversa).
- Redis Pub/Sub sincroniza varias instancias del servidor WS: dos usuarios pueden estar conectados a pods distintos y aun así verse.

**Flujo de datos de un documento**
1. El cliente carga el documento desde el API (metadata y permisos).
2. Se conecta al servidor WS con un JWT de corta duración.
3. Yjs aplica actualizaciones locales optimistas y las envía por WS.
4. El servidor persiste *updates* y, cada N updates, genera un snapshot comprimido en S3.
5. El historial se reconstruye desde el último snapshot + updates posteriores.

---

## 4. Stack y justificación

| Capa | Elección | Por qué | Alternativa descartada |
|---|---|---|---|
| Front | **Next.js 15 + TypeScript + Tailwind + shadcn/ui** | Un solo deploy para landing, dashboard y app; SSR para docs públicos; ecosistema | Vite SPA + API aparte (más piezas, sin SSR) |
| Editor | **TipTap (ProseMirror)** | Extensible, schema robusto, extensión oficial de colaboración | Lexical (Yjs menos maduro), Slate (colaboración débil) |
| CRDT | **Yjs** | Rápido, probado, ecosistema completo (`y-prosemirror`, `y-indexeddb`, awareness) | Automerge (más pesado, modelo JSON) |
| Servidor WS | **Hocuspocus** | Servidor de Yjs listo para producción: auth, persistencia, extensión Redis, debounce | `y-websocket` (tendrías que construir auth/persistencia), servidor propio (más lento de desarrollar) |
| Base de datos | **Postgres + Drizzle ORM** | Relacional para permisos/planes; Drizzle es tipado y ligero | Prisma (válido, más pesado), MongoDB (peor para permisos y joins) |
| Caché / presencia | **Redis** | Pub/Sub entre instancias, contadores de presencia, rate limiting, caché de entitlements | Memoria local (no escala a 2 instancias) |
| Archivos | **Cloudflare R2** (MinIO en local) | Snapshots y adjuntos sin coste de egreso | S3 directo (egreso caro), disco local (no escala) |
| Colas | **BullMQ** | Export PDF, compactación de snapshots, limpieza por plan, emails | Cron con `setInterval` (no fiable) |
| Auth | **Auth.js v5** (GitHub + magic link) | OAuth y sesiones sin reinventarlo; JWT para el WS | Clerk (rápido, pero dependencia cara y menos "construido por ti") |
| Pagos | **Lemon Squeezy o Paddle** (o Stripe en test) | Merchant of record: resuelve impuestos y facturación global para un dev solo | Stripe directo (más control, más carga fiscal) |
| Deploy | **VPS + Docker Compose + Caddy** | Barato, aprendes ops real, TLS automático; o Fly.io/Railway si prefieres PaaS | Vercel + servicios gestionados (más fácil, más caro y menos aprendizaje de infra) |
| Observabilidad | **pino + Sentry** | Logs estructurados y errores con trazas | `console.log` (no sirve en prod) |

> **Regla:** si no puedes defender una tecnología en 30 segundos, cámbiala por una que sí.

---

## 5. Modelo de datos

```sql
users(id, email, name, avatar_url, created_at)

workspaces(id, name, slug, owner_id, plan, granted_plan, grant_expires_at,
           trial_ends_at, created_at)

workspace_members(workspace_id, user_id, role, created_at)
  -- role: owner | admin | member

documents(id, workspace_id, title, type, created_by, created_at,
          updated_at, archived_at)
  -- type: doc | board (empieza solo con doc)

document_members(document_id, user_id, role)
  -- role: editor | commenter | viewer

share_links(id, document_id, token_hash, role, expires_at, created_by, revoked_at)

snapshots(id, document_id, seq, s3_key, size_bytes, created_at)
  -- índice (document_id, seq desc)

comments(id, document_id, author_id, anchor_json, body, resolved_at, created_at)

suggestions(id, document_id, author_id, ops_json, status, created_at, resolved_by)
  -- status: pending | accepted | rejected

audit_events(id, workspace_id, actor_id, action, target_type, target_id,
             metadata, created_at)

subscriptions(id, workspace_id, provider, provider_customer_id,
              provider_subscription_id, plan, status, current_period_end)

usage_counters(workspace_id, metric, period_start, value)
```

**Notas**
- `token_hash`: guarda el hash del token del enlace público, nunca el token en claro.
- Los *updates* de Yjs no van a Postgres uno por uno: se acumulan y se escriben como snapshot en S3 cada ~50 updates o 30 s.
- Índices mínimos: `documents(workspace_id, updated_at desc)`, `snapshots(document_id, seq desc)`, `workspace_members(user_id)`.

---

## 6. Contrato de API (resumen)

| Método | Ruta | Descripción |
|---|---|---|
| POST | `/api/auth/*` | Login OAuth / magic link |
| GET | `/api/me` | Usuario + workspaces + entitlements |
| POST | `/api/workspaces` | Crear workspace |
| POST | `/api/workspaces/:id/invites` | Invitar (valida `maxMembers`) |
| GET/POST | `/api/documents` | Listar / crear (valida `maxDocs`) |
| GET/PATCH/DELETE | `/api/documents/:id` | Detalle / renombrar / archivar |
| POST | `/api/documents/:id/share` | Crear enlace público |
| GET | `/api/documents/:id/versions` | Historial (recortado por plan) |
| POST | `/api/documents/:id/versions/:seq/restore` | Restaurar |
| POST | `/api/documents/:id/export` | PDF (feature Pro) |
| GET/POST | `/api/documents/:id/comments` | Comentarios |
| GET/POST | `/api/documents/:id/suggestions` | Sugerencias (feature Pro) |
| POST | `/api/billing/checkout` | Crear sesión de pago |
| POST | `/api/billing/webhook` | Eventos del proveedor |
| GET | `/api/documents/:id/ws-token` | JWT de 60 s para el WS |

**Protocolo WS (Hocuspocus)**
- Autenticación: `token` en el handshake, validado contra `document_members` y `share_links`.
- Al conectar: verifica presencia (`maxConcurrent`) y rol.
- Awareness: nombre, color y cursor; efímero, no se persiste.
- Límite: 1 MB por mensaje, 20 msg/s por conexión.

---

## 7. Etapas de ejecución (~4 semanas)

> La regla de oro: **cada etapa termina con algo desplegado y demostrable**, no con código a medias.

### Etapa 0 — Fundaciones (2–3 días)
**Objetivo:** repo, entornos y deploy vacío funcionando.

**Tareas**
- Monorepo o dos carpetas (`web`, `collab`) con TypeScript y lint.
- `docker-compose.yml`: Postgres, Redis, MinIO, app, collab.
- CI en GitHub Actions: lint + typecheck + tests + build.
- Deploy del "hello world" a tu VPS con Caddy y TLS.
- Definir tablas `plans` y `usage_counters` desde ya.

**Entregable:** URL pública con "Hello" y health check verde.
**Criterios de aceptación**
- [ ] `docker compose up` levanta todo en una máquina limpia.
- [ ] CI pasa en cada push.
- [ ] Deploy reproducible documentado en el README.

**Riesgo:** perder días en Kubernetes o Terraform. No lo hagas. Un VPS y Compose bastan.

---

### Etapa 1 — Auth, workspaces y editor de un solo usuario (3–4 días)
**Objetivo:** crear cuenta, crear documento, escribir y que persista.

**Tareas**
- Auth.js con GitHub + magic link; sesión y middleware.
- CRUD de workspaces y documentos; membresías y roles.
- Editor TipTap con Yjs **desde el inicio** (aunque solo haya un usuario).
- Persistencia: `y-indexeddb` en cliente + snapshot en servidor al desconectar.
- Resolver de entitlements + helper `can()` + endpoint `/api/me`.
- Modal de upgrade genérico (aún sin checkout).

**Entregable:** escribes, recargas y el contenido sigue ahí.
**Criterios**
- [ ] Un usuario no puede leer documentos de otro workspace.
- [ ] El documento se guarda sin depender del autosave del navegador.
- [ ] Los límites Free ya se aplican al crear documentos.

**Riesgo:** dejar la persistencia para el final. Si el editor no persiste, nada más importa.

---

### Etapa 2 — Colaboración en tiempo real (4–5 días)
**Objetivo:** dos navegadores editando a la vez sin conflictos.

**Tareas**
- Servidor Hocuspocus con auth por JWT y hooks de persistencia.
- `y-prosemirror` + awareness (cursores, selección, avatares).
- Permisos: editor / commenter / viewer; enlaces públicos.
- Presencia con Redis y límite de concurrentes por plan.
- Rate limiting por conexión y tamaño máximo de mensaje.
- Tests de convergencia: aplicar operaciones en distinto orden y comparar estado.

**Entregable:** video/GIF de dos cursores escribiendo a la vez y reconciliando.
**Criterios**
- [ ] Dos clientes convergen tras 100 operaciones aleatorias (test automatizado).
- [ ] Un viewer no puede escribir (validado en servidor, no solo en UI).
- [ ] Al caer una instancia del servidor WS, los clientes reconectan sin perder datos.

**Riesgo:** intentar escribir tu propio CRDT. Usa Yjs; tu valor está en integrarlo bien.

---

### Etapa 3 — Historial, snapshots y restauración (3 días)
**Objetivo:** ver versiones anteriores y volver a una.

**Tareas**
- Job de compactación: cada N updates o 30 s, snapshot a S3.
- Endpoint de versiones con metadatos (autor, fecha, tamaño).
- Restauración: crear una versión nueva a partir de una antigua (no destructiva).
- Limpieza por `historyDays` del plan (job nocturno).
- (Opcional) Replay: reproducir la sesión a partir de los updates.

**Entregable:** lista de versiones + restaurar + ver el límite de 7 días en Free.
**Criterios**
- [ ] Restaurar una versión no borra las posteriores.
- [ ] Un usuario Free solo ve 7 días; Pro ve todo.
- [ ] El job de limpieza está testeado con fechas simuladas.

---

### Etapa 4 — Planes, límites y cobro (4 días)
**Objetivo:** que Free y Pro sean reales y verificables.

**Tareas**
- Checkout + Customer Portal (Lemon Squeezy/Paddle/Stripe).
- Webhook idempotente: `subscription.created/updated/canceled` → actualiza `plan`.
- Invalidación de caché de entitlements al cambiar plan.
- Pantalla de facturación con uso actual (documentos, miembros, storage).
- Cupones de beta: `granted_plan=pro` por 90 días.
- Endurecer todos los puntos de enforcement de la sección 2.

**Entregable:** puedes pasar de Free a Pro en modo test y los límites cambian sin redeploy.
**Criterios**
- [ ] Un webhook duplicado no duplica la suscripción ni el cobro.
- [ ] Al cancelar, el plan vuelve a Free al final del periodo.
- [ ] El frontend nunca es la única barrera: probar los endpoints con `curl`.

**Riesgo:** dejar el enforcement solo en la UI. Es el error más común y el más grave.

---

### Etapa 5 — Modo revisión, export y auditoría (4 días)
**Objetivo:** las features que justifican pagar.

**Tareas**
- Sugerencias: operaciones pendientes sobre el documento, aceptar/rechazar.
- Comentarios con hilos y menciones.
- Export a PDF/Markdown en worker (gated).
- Auditoría de acciones (crear, compartir, exportar, cambiar permisos).
- Dominio propio para docs publicados (opcional, si sobra tiempo).

**Entregable:** demo de "sugerir cambio → aceptar" y PDF exportado.
**Criterios**
- [ ] Aceptar una sugerencia genera una operación Yjs válida y converge.
- [ ] Export no bloquea el event loop (va en worker).
- [ ] La auditoría registra actor, acción y objetivo.

---

### Etapa 6 — Hardening y lanzamiento (3 días)
**Objetivo:** que aguante una beta pública.

**Tareas**
- Load test: 50 clientes concurrentes en 10 documentos (k6 o Artillery WS).
- Límites de memoria/CPU por contenedor y alertas.
- Backups de Postgres y política de retención de S3.
- README con arquitectura, ADRs y limitaciones.
- Video demo de 60 s y post técnico corto.

**Entregable:** beta pública abierta.
**Criterios**
- [ ] p95 de latencia de sincronización < 200 ms en la carga de prueba.
- [ ] No hay errores 500 en 24 h de uso.
- [ ] Runbook de incidentes escrito.

---

## 8. Testing y calidad

| Nivel | Qué pruebas | Herramienta |
|---|---|---|
| Unitario | Resolver de entitlements, permisos, límites | Vitest |
| Propiedades | Convergencia CRDT con operaciones aleatorias | `fast-check` + Yjs |
| Integración | API + Postgres + Redis con contenedores | Testcontainers |
| E2E | Dos contextos de navegador colaborando, offline y reconexión | Playwright |
| Carga | WebSockets concurrentes | k6 / Artillery |
| Seguridad | Acceso cruzado entre workspaces, tokens de share | Tests explícitos |

**Test estrella (el que te van a preguntar):** dos clientes aplican las mismas operaciones en orden distinto y el documento final debe ser idéntico byte a byte.

---

## 9. CI/CD y entornos

- **local:** `docker compose up` (Postgres, Redis, MinIO, app, collab).
- **preview:** un deploy por rama (o al menos por `main` + `staging`).
- **producción:** VPS con Caddy, contenedores con límites y health checks.
- **migraciones:** Drizzle Kit, ejecutadas en el deploy antes de levantar la app.
- **secretos:** `.env` en local, variables del proveedor en prod; nunca en el repo.
- **rollback:** imágenes etiquetadas por commit; volver es cambiar el tag.

---

## 10. Free vs Pro: checklist de "no rehacer nada"

- [ ] El plan vive en la base de datos, no en el código.
- [ ] Existe `getEntitlements()` y lo usan front y back.
- [ ] Todos los límites se validan en el servidor.
- [ ] Las features Pro están implementadas, solo ocultas por capacidad.
- [ ] La beta se activa con datos (`granted_plan`), no con un branch.
- [ ] `BILLING_ENABLED` permite abrir la beta sin cobrar.
- [ ] Los errores de límite devuelven `402` con `upgrade_url`.
- [ ] El modal de upgrade es único y reutilizable.

---

## 11. Riesgos y recortes

| Riesgo | Mitigación |
|---|---|
| El CRDT se come el tiempo | Yjs + Hocuspocus, no implementar OT/CRDT propio |
| WebSockets no escalan | Redis Pub/Sub desde el inicio; load test en etapa 6 |
| Crecimiento infinito de snapshots | Compactación + retención por plan |
| Cobros mal implementados | Webhooks idempotentes + modo test + logs |
| Scope creep (IA, canvas, móvil) | Lista de no-goals visible en el README |

**Recortes permitidos si vas corto:** replay de sesión, dominio propio, auditoría, export PDF. **Recortes prohibidos:** tests de convergencia, enforcement de límites, persistencia.

---

## 12. Backlog inicial (issues)

**Etapa 0**
- [ ] Inicializar repos y CI
- [ ] Docker Compose (Postgres/Redis/MinIO)
- [ ] Deploy hello world con Caddy
- [ ] Esquema inicial de planes y contadores

**Etapa 1**
- [ ] Auth GitHub + magic link
- [ ] CRUD workspaces/documentos
- [ ] Editor TipTap + Yjs local
- [ ] Persistencia de snapshots
- [ ] Resolver de entitlements + `/api/me`

**Etapa 2** *(completada)*
- [x] Servidor Hocuspocus con auth
- [x] Awareness (cursores/avatares)
- [x] Permisos por documento y enlaces públicos
- [x] Presencia en Redis + límite de concurrentes
- [x] Test de convergencia

**Etapa 3**
- [ ] Job de snapshots
- [ ] Listado y restauración de versiones
- [ ] Limpieza por plan

**Etapa 4**
- [ ] Checkout y portal de facturación
- [ ] Webhook idempotente
- [ ] Pantalla de uso y límites
- [ ] Cupones de beta
- [ ] Auditoría de enforcement con `curl`

**Etapa 5**
- [ ] Sugerencias aceptar/rechazar
- [ ] Comentarios con hilos
- [ ] Export PDF en worker
- [ ] Log de auditoría

**Etapa 6**
- [ ] Load test WS
- [ ] Backups y retención
- [ ] README + ADRs + video

---

## 13. Guion de demo (60 segundos)

1. Dos ventanas lado a lado: escribes en una y aparece en la otra con cursor y avatar.
2. Cortas la red de una ventana, sigues escribiendo, reconectas y converge.
3. Abres el historial y restauras una versión.
4. Entras como usuario Free e intentas exportar PDF → aparece el modal de upgrade.
5. Cambias la cuenta a Pro (cupón) y el mismo botón funciona **sin recargar la app**.

Ese último punto es la prueba de que Free y Pro son el mismo producto.

---

## 14. Definición de "terminado"

- [ ] Demo pública con TLS y datos de ejemplo.
- [ ] Dos usuarios reales colaborando sin conflictos.
- [ ] Free y Pro verificables con la misma URL.
- [ ] Tests de convergencia y de permisos en verde.
- [ ] README con arquitectura, ADRs y limitaciones.
- [ ] Video de 60 s y post técnico de 800 palabras.
