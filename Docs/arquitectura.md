# Arquitectura

## Visión general

El sistema se compone de dos aplicaciones Node.js y tres servicios de infraestructura, orquestados con Docker Compose:

```mermaid
flowchart LR
  U[Usuario / Invitado] -->|HTTPS :3000| WEB[Next.js 15 · UI + API]
  U -->|WSS :1234| WS[Hocuspocus · Collab Server]
  WEB --> PG[(Postgres 16)]
  WEB --> RD[(Redis 7)]
  WEB -->|JWT HS256 60 s| WS
  WS --> PG
  WS <--> RD
  WS -->|snapshots Yjs en document_state| PG
  WS <-->|Pub/Sub multi-instancia| RD
  WEB -.->|S3 API :9000| S3[(pgsty/silo · MinIO)]
```

| Servicio | Contenedor | Puerto host | Responsabilidad |
|---|---|---|---|
| `web` | `editor-web` | 3000 | UI Next.js 15 (App Router), Auth.js v5, API REST, emisión de JWT para el WS |
| `collab` | `editor-collab` | 1234 | Servidor Hocuspocus (WebSocket) para sincronización Yjs en tiempo real |
| `postgres` | `editor-postgres` | 5432 | Base de datos relacional (Drizzle ORM) |
| `redis` | `editor-redis` | 6379 | Presencia/concurrencia, rate limiting y Pub/Sub entre instancias Hocuspocus |
| `minio` | `editor-minio` | 9000 / 9001 | Almacenamiento S3-compatible (`pgsty/silo`), reservado para snapshots/adjuntos futuros |

## Estructura del repositorio

```
.
├── docker-compose.yml          # Postgres, Redis, MinIO/silo, collab, web
├── .env.example                # Plantilla de variables de entorno
├── README.md                   # Puerta de entrada y guía rápida
├── Docs/
│   ├── proyecto-1-editor-colaborativo.md   # Plan original
│   ├── arquitectura.md         # Este documento
│   ├── api.md                  # Contrato de API REST
│   ├── modelo-de-datos.md      # Esquema Drizzle y migraciones
│   ├── operacion.md            # Desarrollo, tests y troubleshooting
│   └── incidencias.md          # Registro de bugs (INC-001 hydration mismatch)
├── web/                        # Next.js 15 + TypeScript
│   ├── src/auth.ts             # Auth.js v5 (GitHub OAuth + sincronización con users)
│   ├── src/db/schema.ts        # Esquema Drizzle
│   ├── src/db/index.ts         # Cliente postgres-js + Drizzle
│   ├── src/lib/
│   │   ├── entitlements.ts     # Resolución de plan y límites (datos en BD)
│   │   ├── collab.ts           # Firma JWT, colores, hash de tokens de share
│   │   ├── format.ts           # Formateo determinista de fechas (SSR/cliente)
│   │   └── current-user.ts     # Sesión → fila de users
│   ├── drizzle/                # Migraciones SQL generadas
│   └── src/app/
│       ├── dashboard/          # Panel de workspaces y documentos
│       ├── documents/[id]/     # Editor colaborativo
│       ├── share/[token]/      # Vista pública de solo lectura
│       └── api/                # Endpoints REST
└── collab/                     # Servidor Hocuspocus (Node 22 + TypeScript)
    ├── server.ts               # Auth, persistencia, presencia, rate limit
    ├── Dockerfile
    └── tests/
        ├── convergence.test.ts # Propiedades CRDT con fast-check
        └── integration.ts      # Integración contra el servidor real
```

## Flujo de autenticación web

1. El usuario pulsa "Entrar con GitHub" → Auth.js redirige a GitHub OAuth.
2. En el callback `signIn`/`jwt`, `web/src/auth.ts` resuelve el email (si es privado, lo pide a `GET /api/users/emails` de GitHub con el access token) y hace *upsert* en `users` usando `github_id` o `email`.
3. `token.sub` se sustituye por el **id numérico de la base de datos**; la sesión expone `id`, `name`, `email` y `avatar`.
4. `middleware.ts` protege todas las rutas salvo `/`, `/auth/signin`, `/api/auth`, `/api/health`, `/share/*` y `/api/documents/:id/ws-token` (este último valida el enlace público por su cuenta).

## Flujo de colaboración en tiempo real

```mermaid
sequenceDiagram
  participant B as Navegador
  participant W as Next.js API
  participant P as Postgres
  participant H as Hocuspocus
  participant R as Redis

  B->>W: GET /api/documents/:id/ws-token[?share=token]
  W->>P: valida membership / share_link (hash SHA-256)
  W-->>B: { token (JWT 60 s), wsUrl, role, user }
  B->>H: WebSocket + token
  H->>H: verifica JWT (HS256, issuer, docId == documentName)
  H->>P: resuelve rol (document_members > JWT) y plan del workspace
  H->>R: Lua atómico reserva plaza en presence:ws:<workspaceId>
  alt límite de concurrentes alcanzado
    H-->>B: auth failed: plan_limit_concurrent
  else plaza reservada
    H-->>B: sync step 1/2 + awareness
    H->>P: onLoadDocument → document_state (Yjs base64)
    B->>B: IndexeddbPersistence (caché offline)
    B->>H: updates Yjs + awareness (cursor, nombre, color)
    H-->>B: broadcast al resto de clientes
    H->>P: onStoreDocument (debounce 2 s / máx 10 s) → document_state
    H->>R: refresh presencia cada 10 s (TTL 30 s)
  end
  B-->>H: desconexión
  H->>R: libera plaza (onDisconnect)
```

### Decisiones clave

- **JWT de corta duración (60 s)**: el cliente pide uno nuevo en cada conexión/reconexión (`token` como función async en `HocuspocusProvider`). El servidor no confía en el rol del JWT a ciegas: `document_members` en BD tiene prioridad.
- **Un documento = un `documentName`**: se usa `String(docId)`. El JWT incluye `docId` y el servidor exige que coincida con `documentName` (`document_mismatch`).
- **Solo lectura en servidor**: para `viewer` y `commenter` se asigna `connectionConfig.readOnly = true`. Hocuspocus descarta actualizaciones de esas conexiones en el protocolo; además, el cliente TipTap arranca con `editable: false`.
- **Presencia en Redis**: sorted set `presence:ws:<workspaceId>` con score = expiración. Un script Lua limpia entradas caducadas, comprueba `maxConcurrent` e inserta la nueva conexión de forma atómica. Cada conexión refresca su score cada 10 s (TTL 30 s) y lo elimina en `onDisconnect`. Si el proceso muere sin limpiar, la entrada caduca sola.
- **Límite por plan**: `maxConcurrent` se resuelve en cada conexión leyendo `workspaces.plan` / `granted_plan` y `plans.limits` (Free = 2, Pro = 20). No hay ramas de código por plan.
- **Persistencia**: `onLoadDocument` aplica el estado base64 de `document_state`; `onStoreDocument` guarda `Y.encodeStateAsUpdate(doc)` en base64 y actualiza `documents.updated_at`. El debounce es de 2 s con máximo de 10 s. Redis Pub/Sub (extensión Redis de Hocuspocus) permite escalar horizontalmente el servidor WS.
- **Rate limiting y tamaño**: máximo 1 MB por mensaje (`websocketOptions.maxPayload`) y 20 mensajes por segundo por conexión (`beforeHandleMessage`).
- **Enlaces públicos**: el token se genera con 32 bytes aleatorios (base64url) y solo se muestra al crearlo; en BD se guarda su SHA-256. La página `/share/:token` y `ws-token?share=` validan hash, revocación y caducidad. Los enlaces públicos se crean siempre como `viewer` (o `commenter`, también solo lectura).
- **Reconexión**: `HocuspocusProvider` reintenta automáticamente, pide un JWT nuevo y fusiona los cambios offline de Yjs con el servidor sin pérdida de datos. `y-indexeddb` conserva el documento localmente.
- **Formato de fechas determinista**: `web/src/lib/format.ts` fija `es-ES` y `Europe/Madrid` para evitar mismatches de hidratación SSR/cliente (ver `Docs/incidencias.md`, INC-001).

## Roles y permisos

| Ámbito | Valores | Dónde se valida |
|---|---|---|
| Workspace (`workspace_members.role`) | `owner`, `admin`, `member` | API: pertenencia al workspace |
| Documento (`document_members.role`) | `editor`, `commenter`, `viewer` | `ws-token` + servidor Hocuspocus |
| Enlace público (`share_links.role`) | `viewer` (por defecto), `commenter` | `ws-token` + servidor Hocuspocus |

- Si un miembro del workspace no tiene fila en `document_members`, su rol por defecto es `editor`.
- `editor` es el único rol con escritura. `commenter` y `viewer` se conectan en solo lectura.
- Solo un `editor` autenticado (no invitado) puede crear, listar y revocar enlaces públicos.

## Planes y entitlements

Los límites viven en la tabla `plans` (semilla en `web/seed.ts`) y se resuelven con `getEntitlements(workspaceId)`:

| Límite | Free | Pro |
|---|---|---|
| `maxDocs` | 5 | 1 000 000 |
| `maxMembers` | 3 | 25 |
| `maxConcurrent` | 2 | 20 |
| `historyDays` | 7 | `null` (ilimitado) |

Prioridad de resolución: `granted_plan` activo (beta) > `workspaces.plan` > `free`. El enforcement se hace siempre en servidor; los límites devuelven `402` con `{ error: "plan_limit", feature, upgrade_url }` (documentos) o el motivo `plan_limit_concurrent` en el WS.

## Fuera de alcance (MVP actual)

- Historial de versiones/restauración y snapshots en S3 (la tabla `document_state` guarda el estado actual).
- Facturación real (checkout/webhooks) y modal de upgrade.
- Comentarios, sugerencias, export PDF y auditoría.
- Invitaciones por email y magic link.
- Escalado horizontal verificado con carga (la extensión Redis ya está integrada).
