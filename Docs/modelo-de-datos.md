# Modelo de datos

Esquema definido con Drizzle ORM en `web/src/db/schema.ts` sobre PostgreSQL.
Migraciones SQL en `web/drizzle/` generadas con `drizzle-kit`.

## Tablas

### `users`
Usuarios sincronizados desde GitHub OAuth.

| Columna | Tipo | Notas |
|---|---|---|
| `id` | serial PK | |
| `email` | text NOT NULL UNIQUE | Resuelto vía API de GitHub si es privado |
| `github_id` | integer UNIQUE | Id numérico de GitHub |
| `name` | text | |
| `avatar_url` | text | |
| `created_at` | timestamp NOT NULL DEFAULT now() | |

### `workspaces`
Espacio de trabajo con plan y posibles concesiones beta.

| Columna | Tipo | Notas |
|---|---|---|
| `id` | serial PK | |
| `name` | text NOT NULL | |
| `slug` | text NOT NULL UNIQUE | Generado a partir del nombre; sufijo aleatorio si colisiona |
| `owner_id` | integer NOT NULL → `users.id` | |
| `plan` | text NOT NULL DEFAULT `'free'` | `free` \| `pro` |
| `granted_plan` | text | Plan concedido (beta/cupón); tiene prioridad si está activo |
| `grant_expires_at` | timestamp | Caducidad de `granted_plan` |
| `trial_ends_at` | timestamp | Reservado para pruebas |
| `created_at` | timestamp NOT NULL DEFAULT now() | |

### `workspace_members`
Pertenencia y rol dentro de un workspace.

| Columna | Tipo | Notas |
|---|---|---|
| `id` | serial PK | |
| `workspace_id` | integer NOT NULL → `workspaces.id` | |
| `user_id` | integer NOT NULL → `users.id` | |
| `role` | text NOT NULL DEFAULT `'member'` | `owner` \| `admin` \| `member` |
| `created_at` | timestamp NOT NULL DEFAULT now() | |

Restricción única: `(workspace_id, user_id)`.

### `documents`
Documentos del editor.

| Columna | Tipo | Notas |
|---|---|---|
| `id` | serial PK | También es el `documentName` en Hocuspocus |
| `workspace_id` | integer NOT NULL → `workspaces.id` | |
| `title` | text NOT NULL DEFAULT `'Documento sin título'` | |
| `type` | text NOT NULL DEFAULT `'doc'` | `doc` \| `board` (futuro) |
| `created_by` | integer NOT NULL → `users.id` | |
| `created_at` | timestamp NOT NULL DEFAULT now() | |
| `updated_at` | timestamp NOT NULL DEFAULT now() | Se actualiza al renombrar y al persistir estado Yjs |
| `archived_at` | timestamp | Si no es null, el documento está archivado |

### `document_members`
Rol específico de un usuario en un documento. Si no hay fila, un miembro del workspace es `editor` por defecto.

| Columna | Tipo | Notas |
|---|---|---|
| `id` | serial PK | |
| `document_id` | integer NOT NULL → `documents.id` | |
| `user_id` | integer NOT NULL → `users.id` | |
| `role` | text NOT NULL DEFAULT `'editor'` | `editor` \| `commenter` \| `viewer` |
| `created_at` | timestamp NOT NULL DEFAULT now() | |

Restricción única: `(document_id, user_id)`.

### `share_links`
Enlaces públicos de solo lectura.

| Columna | Tipo | Notas |
|---|---|---|
| `id` | serial PK | |
| `document_id` | integer NOT NULL → `documents.id` | |
| `token_hash` | text NOT NULL UNIQUE | SHA-256 hex del token; nunca se guarda el token en claro |
| `role` | text NOT NULL DEFAULT `'viewer'` | `viewer` \| `commenter` (nunca `editor`) |
| `expires_at` | timestamp | Null = no caduca |
| `created_by` | integer NOT NULL → `users.id` | |
| `revoked_at` | timestamp | Null = activo |
| `created_at` | timestamp NOT NULL DEFAULT now() | |

### `document_state`
Estado CRDT actual de cada documento (un único snapshot Yjs en base64).

| Columna | Tipo | Notas |
|---|---|---|
| `document_id` | integer PK → `documents.id` | |
| `state` | text NOT NULL | `Y.encodeStateAsUpdate(doc)` en base64 |
| `updated_at` | timestamp NOT NULL DEFAULT now() | |

### `plans`
Límites de cada plan como dato (JSON en texto).

| Columna | Tipo | Notas |
|---|---|---|
| `id` | serial PK | |
| `name` | text NOT NULL UNIQUE | `free` \| `pro` |
| `limits` | text NOT NULL | JSON con `maxDocs`, `maxMembers`, `maxConcurrent`, `historyDays`, `features` |
| `created_at` | timestamp NOT NULL DEFAULT now() | |

Valores sembrados por `web/seed.ts`:

| Plan | maxDocs | maxMembers | maxConcurrent | historyDays |
|---|---|---|---|---|
| `free` | 5 | 3 | 2 | 7 |
| `pro` | 1 000 000 | 25 | 20 | `null` |

## Relaciones

```mermaid
erDiagram
  users ||--o{ workspace_members : pertenece
  workspaces ||--o{ workspace_members : tiene
  users ||--o{ workspaces : posee
  workspaces ||--o{ documents : contiene
  users ||--o{ documents : crea
  documents ||--o{ document_members : asigna
  users ||--o{ document_members : recibe
  documents ||--o{ share_links : comparte
  users ||--o{ share_links : crea
  documents ||--|| document_state : guarda
  plans ||..o{ workspaces : limita
```

## Migraciones

- `web/drizzle/0000_watery_mephisto.sql` — tablas iniciales (`users`, `workspaces`, `workspace_members`, `documents`, `document_state`, `plans`).
- `web/drizzle/0001_modern_vapor.sql`, `0002_watery_star_brand.sql` — ajustes de la Etapa 1.
- `web/drizzle/0003_document_members_share_links.sql` — añade `document_members` y `share_links`.

Generar una nueva migración:

```bash
cd web
npx drizzle-kit generate --name <nombre>
```

Aplicarla en el contenedor:

```bash
docker cp web/drizzle/<archivo>.sql editor-postgres:/tmp/migracion.sql
docker exec editor-postgres psql -U editor -d editor -f /tmp/migracion.sql
```

> Nota: el journal de Drizzle (`web/drizzle/meta/_journal.json`) registra las migraciones generadas; las migraciones se aplican manualmente en este entorno.

## Datos semilla

```bash
docker exec editor-web npm run seed
```

Inserta o actualiza los planes `free` y `pro` (idempotente).

## Índices y restricciones relevantes

- `users.email`, `users.github_id`, `workspaces.slug`, `share_links.token_hash` son únicos.
- `workspace_members(workspace_id, user_id)` y `document_members(document_id, user_id)` son únicos.
- `document_state.document_id` es PK y FK a `documents.id` (borrar un documento requiere borrar antes su estado).
- Pendiente para etapas futuras: índices `documents(workspace_id, updated_at desc)` y `workspace_members(user_id)` (hoy las consultas son pequeñas; añadir en la migración de la Etapa 3/6).
