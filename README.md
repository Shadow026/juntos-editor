# Editor Colaborativo

Editor de texto enriquecido colaborativo en tiempo real (CRDT con Yjs + Hocuspocus), con workspaces, permisos y enlaces públicos.
Plan del proyecto: `Docs/proyecto-1-editor-colaborativo.md`.

## Estado actual

- **Etapa 0 — Fundaciones:** Docker Compose con Postgres, Redis, MinIO-compatible (`pgsty/silo`), `web` y `collab`.
- **Etapa 1 — Auth, workspaces y editor:** login con GitHub (Auth.js v5), workspaces, documentos con límites del plan Free, editor TipTap + Yjs con persistencia en Postgres (`document_state`) y caché local (`y-indexeddb`).
- **Etapa 2 — Colaboración en tiempo real:**
  - Servidor **Hocuspocus** (`collab/`) con autenticación por **JWT de 60 s** emitido por `GET /api/documents/:id/ws-token`.
  - Persistencia con hooks `onLoadDocument` / `onStoreDocument` (debounce 2 s) en `document_state`.
  - **Awareness**: cursores, selección, avatares y presencia de otros usuarios.
  - **Roles** `editor` / `commenter` / `viewer` (tabla `document_members`). Los roles sin edición se conectan en **solo lectura** y el servidor rechaza sus escrituras.
  - **Enlaces públicos** (`share_links`, token guardado como hash SHA-256) con página `/share/:token` y panel "Compartir" en el editor.
  - **Presencia y límite de concurrentes por plan** en Redis (`maxConcurrent`: Free = 2, Pro = 20). Rechaza con `plan_limit_concurrent`.
  - **Límites de protocolo**: 1 MB por mensaje (`maxPayload`) y 20 mensajes/s por conexión.
  - **Reconexión automática** con renovación de token; cambios offline se fusionan al reconectar.
  - **Tests de convergencia** con `fast-check` + Yjs y **test de integración** contra el servidor real.

## Estructura

```
.
├── docker-compose.yml      # Postgres + Redis + MinIO(silo) + collab + web
├── .env.example            # Variables de entorno (copia a .env)
├── web/                    # Next.js 15 (frontend + API)
│   ├── src/auth.ts         # Auth.js v5 (GitHub OAuth + sync con users)
│   ├── src/db/schema.ts    # Esquema Drizzle
│   ├── src/lib/            # entitlements, collab (JWT/hash), current-user
│   └── src/app/
│       ├── dashboard/      # Workspaces y documentos
│       ├── documents/[id]/ # Editor colaborativo
│       ├── share/[token]/  # Vista pública de solo lectura
│       └── api/            # /me, /workspaces, /documents, ws-token, share, health
├── collab/                 # Servidor Hocuspocus (Node 22 + TypeScript)
│   ├── server.ts           # Auth JWT, persistencia, presencia Redis, rate limit
│   └── tests/              # convergence.test.ts + integration.ts
└── Docs/                   # Plan del proyecto
```

## Levantar con Docker

```bash
docker compose up -d --build
```

Servicios:
- **web** (Next.js) → http://localhost:3000
- **collab** (Hocuspocus WS) → ws://localhost:1234
- **Postgres** → localhost:5432
- **Redis** → localhost:6379
- **MinIO/Silo** → localhost:9000 (API) y localhost:9001 (consola)

Health checks:
- `http://localhost:3000/api/health`
- `http://localhost:1234/` (Hocuspocus responde `Welcome to Hocuspocus!`)

### Variables de entorno

Copia `.env.example` a `.env` y rellena al menos:
- `NEXTAUTH_SECRET` (se usa también como `COLLAB_JWT_SECRET` en Docker)
- `GITHUB_ID` / `GITHUB_SECRET` (OAuth App con callback `http://localhost:3000/api/auth/callback/github`)

En `docker-compose.yml`, `web` y `collab` comparten `COLLAB_JWT_SECRET: ${NEXTAUTH_SECRET}`.

## Base de datos y migraciones

El esquema está en `web/src/db/schema.ts`. Para generar una migración:

```bash
cd web
npx drizzle-kit generate --name <nombre>
```

Aplicar el SQL en el contenedor:

```bash
docker cp web/drizzle/<archivo>.sql editor-postgres:/tmp/migracion.sql
docker exec editor-postgres psql -U editor -d editor -f /tmp/migracion.sql
```

Seed de planes (`free` y `pro`):

```bash
docker exec editor-web npm run seed
```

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

## Desarrollo sin Docker (opcional)

```bash
cp .env.example .env
cd web && npm install && npm run dev
cd collab && npm install && npm start
```
