# Editor Colaborativo

Editor de texto enriquecido colaborativo en tiempo real (CRDT con Yjs + Hocuspocus), con workspaces, planes, permisos por documento y enlaces públicos de solo lectura.

Plan original del proyecto: [`Docs/proyecto-1-editor-colaborativo.md`](Docs/proyecto-1-editor-colaborativo.md).

## Estado actual

- **Etapa 0 — Fundaciones:** Docker Compose con Postgres, Redis, MinIO-compatible (`pgsty/silo`), `web` y `collab`; healthchecks; migraciones Drizzle; seed de planes.
- **Etapa 1 — Auth, workspaces y editor:** login con GitHub (Auth.js v5), workspaces y documentos con límites de plan, editor TipTap + Yjs, persistencia en Postgres (`document_state`) y caché local (`y-indexeddb`).
- **Etapa 2 — Colaboración en tiempo real:**
  - Servidor **Hocuspocus v4** (`collab/`) con autenticación por **JWT de 60 s** emitido por `GET /api/documents/:id/ws-token`.
  - Persistencia con hooks `onLoadDocument` / `onStoreDocument` (debounce 2 s, máx. 10 s) en `document_state`.
  - **Awareness**: cursores, selección, avatares y presencia de otros usuarios.
  - **Roles** `editor` / `commenter` / `viewer` (tabla `document_members`). Los roles sin edición se conectan en **solo lectura** y el servidor rechaza sus escrituras.
  - **Enlaces públicos** (`share_links`, token guardado como hash SHA-256) con página `/share/:token` y panel "Compartir" en el editor.
  - **Presencia y límite de concurrentes por plan** en Redis (`maxConcurrent`: Free = 2, Pro = 20). Rechaza con `plan_limit_concurrent`.
  - **Límites de protocolo**: 1 MB por mensaje (`maxPayload`) y 20 mensajes/s por conexión.
  - **Reconexión automática** con renovación de token; los cambios offline se fusionan al reconectar.
  - **Tests**: convergencia CRDT con `fast-check` + Yjs e integración contra el servidor real.
- **Dashboard:** panel de workspaces con plan, rol, uso de límites (documentos/miembros/concurrentes), filtrado de documentos por workspace, creación optimista y fechas con formato determinista (ver `Docs/incidencias.md`, INC-001).

## Documentación

| Documento | Contenido |
|---|---|
| [`Docs/arquitectura.md`](Docs/arquitectura.md) | Componentes, diagramas, flujos de auth/colaboración, decisiones de diseño, roles y planes |
| [`Docs/api.md`](Docs/api.md) | Contrato completo de la API REST, JWT del WS, motivos de error y enlaces públicos |
| [`Docs/modelo-de-datos.md`](Docs/modelo-de-datos.md) | Tablas, relaciones, migraciones y datos semilla |
| [`Docs/operacion.md`](Docs/operacion.md) | Puesta en marcha, variables de entorno, comandos, tests y troubleshooting |
| [`Docs/incidencias.md`](Docs/incidencias.md) | Registro de bugs y problemas conocidos (INC-001: hydration mismatch en `/dashboard`) |
| [`Docs/repositorio.md`](Docs/repositorio.md) | Nombre propuesto, creación del repo en GitHub, branch protection, seguridad y CI |
| [`Docs/proyecto-1-editor-colaborativo.md`](Docs/proyecto-1-editor-colaborativo.md) | Plan original y roadmap de etapas |

## Estructura

```
.
├── docker-compose.yml      # Postgres + Redis + MinIO(silo) + collab + web
├── .env.example            # Variables de entorno (copia a .env)
├── web/                    # Next.js 15 (frontend + API)
│   ├── src/auth.ts         # Auth.js v5 (GitHub OAuth + sync con users)
│   ├── src/db/schema.ts    # Esquema Drizzle
│   ├── src/lib/            # entitlements, collab (JWT/hash), format (fechas), current-user
│   └── src/app/
│       ├── dashboard/      # Workspaces, uso de planes y documentos
│       ├── documents/[id]/ # Editor colaborativo
│       ├── share/[token]/  # Vista pública de solo lectura
│       └── api/            # /me, /workspaces, /documents, ws-token, share, health
├── collab/                 # Servidor Hocuspocus (Node 22 + TypeScript)
│   ├── server.ts           # Auth JWT, persistencia, presencia Redis, rate limit
│   └── tests/              # convergence.test.ts + integration.ts
└── Docs/                   # Documentación técnica y plan
```

## Levantar con Docker

```bash
cp .env.example .env    # rellena NEXTAUTH_SECRET, GITHUB_ID y GITHUB_SECRET
docker compose up -d --build
```

Servicios:

- **web** (Next.js) → http://localhost:3000
- **collab** (Hocuspocus WS) → ws://localhost:1234
- **Postgres** → localhost:5432
- **Redis** → localhost:6379
- **MinIO/Silo** → localhost:9000 (API) y localhost:9001 (consola)

Tras el primer arranque, aplica la migración pendiente si la hubiera y siembra los planes:

```bash
docker cp web/drizzle/0003_document_members_share_links.sql editor-postgres:/tmp/migracion.sql
docker exec editor-postgres psql -U editor -d editor -f /tmp/migracion.sql
docker exec editor-web npm run seed
```

Health checks:

- `http://localhost:3000/api/health`
- `http://localhost:1234/` (Hocuspocus responde `Welcome to Hocuspocus!`)

### Variables de entorno

Copia `.env.example` a `.env` y rellena al menos:

- `NEXTAUTH_SECRET` (se usa también como `COLLAB_JWT_SECRET` en Docker)
- `GITHUB_ID` / `GITHUB_SECRET` (OAuth App con callback `http://localhost:3000/api/auth/callback/github`)

En `docker-compose.yml`, `web` y `collab` comparten `COLLAB_JWT_SECRET: ${NEXTAUTH_SECRET}`.

> **Nota:** las imágenes copian el código en el build (no hay bind mount). Tras cambiar código de `web` o `collab`:
> `docker compose build web && docker compose up -d --force-recreate web`.

## Planes (Free vs Pro)

Los límites son **datos** en la tabla `plans` (semilla `web/seed.ts`), resueltos con `getEntitlements()` y aplicados siempre en servidor:

| Límite | Free | Pro |
|---|---|---|
| Documentos (`maxDocs`) | 5 | 1 000 000 |
| Miembros (`maxMembers`) | 3 | 25 |
| Conexiones simultáneas (`maxConcurrent`) | 2 | 20 |
| Historial (`historyDays`) | 7 | ilimitado |

Al superar un límite, la API devuelve `402` con `{ error: "plan_limit", feature, upgrade_url }`; el servidor WS rechaza con `plan_limit_concurrent`.

## Tests

```bash
# Convergencia CRDT (fast-check + Yjs)
cd collab && npm test

# Integración contra el servidor Hocuspocus real (dentro del contenedor)
docker exec editor-collab npm run test:integration
```

El test de integración crea un documento temporal, prueba sync entre dos clientes, awareness, persistencia, viewer en solo lectura, límite de concurrentes y token inválido, y borra el documento al terminar.

## Notas de seguridad

- Los `.env` reales no se versionan (ver `.gitignore`).
- Los enlaces públicos guardan solo el hash SHA-256 del token; el token en claro se muestra una única vez al crearlo.
- Los enlaces públicos se crean como `viewer` (solo lectura) por defecto; no se permiten enlaces públicos de edición.
- El rol `viewer`/`commenter` se aplica en el servidor WS (`connectionConfig.readOnly`), no solo en la UI.
- Los JWT del WS duran 60 s y se renuevan en cada reconexión; el servidor revalida rol, enlace y límites en cada conexión.

## Fuera de alcance (por ahora)

- Historial de versiones/restauración y snapshots en S3 (MinIO queda reservado).
- Facturación real, modal de upgrade y cupones.
- Comentarios, sugerencias, export PDF y auditoría.
- Invitaciones por email, magic link y escalado horizontal con carga.

## Roadmap

- **Etapa 3:** historial, snapshots y restauración.
- **Etapa 4:** planes, límites y cobro (checkout, webhooks, cupones).
- **Etapa 5:** modo revisión (sugerencias/comentarios), export PDF y auditoría.
- **Etapa 6:** hardening, load test WS, backups y despliegue con TLS.

## Desarrollo sin Docker (opcional)

```bash
cp .env.example .env
cd web && npm install && npm run dev
cd collab && npm install && npm start
```

Para más detalle (migraciones, seed, troubleshooting) consulta [`Docs/operacion.md`](Docs/operacion.md).

## Licencia

[MIT](LICENSE) © 2026 Shadow026.
