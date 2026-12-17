# Contrato de API

Base URL local: `http://localhost:3000`. Todas las respuestas son JSON.
Errores comunes: `{ "error": "<codigo>" }` con el código HTTP correspondiente.

Autenticación web: cookie de sesión de Auth.js (GitHub OAuth). Las rutas protegidas redirigen a `/auth/signin` si no hay sesión.

---

## Salud

### `GET /api/health`
Público. Comprueba que el proceso web responde.

```json
{ "status": "ok", "service": "editor-web" }
```

---

## Autenticación (Auth.js)

| Método | Ruta | Descripción |
|---|---|---|
| GET/POST | `/api/auth/*` | Endpoints de Auth.js v5 (signin, callback de GitHub, signout, session) |
| GET | `/auth/signin` | Página de login con GitHub |

Callback OAuth configurado: `http://localhost:3000/api/auth/callback/github`.

---

## Usuario

### `GET /api/me`
Requiere sesión. Devuelve el usuario de BD y sus workspaces con rol y entitlements efectivos.

```json
{
  "user": { "id": 1, "email": "a@b.com", "name": "Ana", "avatar_url": "https://..." },
  "workspaces": [
    {
      "id": 1,
      "name": "Personal",
      "slug": "personal",
      "plan": "free",
      "role": "owner",
      "entitlements": {
        "plan": "free",
        "maxDocs": 5,
        "maxMembers": 3,
        "maxConcurrent": 2,
        "historyDays": 7,
        "features": { "comments": true, "suggestions": false, "pdf_export": false, "custom_domain": false }
      }
    }
  ]
}
```

Errores: `401 unauthorized`.

---

## Workspaces

### `GET /api/workspaces`
Requiere sesión. Lista los workspaces del usuario.

```json
{ "workspaces": [ { "workspace": { "id": 1, "name": "Personal", "slug": "personal", "plan": "free", "owner_id": 1 }, "role": "owner" } ] }
```

### `POST /api/workspaces`
Requiere sesión. Crea un workspace en plan `free` y añade al usuario como `owner`.

```json
// Request
{ "name": "Equipo Marketing" }

// 201
{ "workspace": { "id": 2, "name": "Equipo Marketing", "slug": "equipo-marketing", "plan": "free", "owner_id": 1 } }
```

Errores: `400 invalid_body`, `400 name_required`.

---

## Documentos

### `GET /api/documents?workspaceId=<id>`
Requiere sesión y pertenencia al workspace. Lista los documentos del workspace (incluye archivados).

```json
{ "documents": [ { "id": 1, "workspace_id": 1, "title": "Doc prueba", "type": "doc", "updated_at": "..." } ] }
```

Errores: `400 workspace_required`, `403 forbidden`.

### `POST /api/documents`
Requiere sesión y pertenencia al workspace. Crea un documento validando `maxDocs` del plan.

```json
// Request
{ "workspaceId": 1, "title": "Nuevo documento" }

// 201
{ "document": { "id": 7, "workspace_id": 1, "title": "Nuevo documento", "type": "doc" } }
```

Si se alcanza el límite:

```json
// 402
{ "error": "plan_limit", "feature": "maxDocs", "upgrade_url": "/billing/upgrade" }
```

Errores: `400 invalid_body`, `400 workspace_required`, `403 forbidden`.

### `GET /api/documents/:id`
Requiere sesión y pertenencia al workspace del documento.

```json
{ "document": { "id": 1, "workspace_id": 1, "title": "Doc prueba", "archived_at": null } }
```

Errores: `400 invalid_id`, `404 not_found`, `403 forbidden`.

### `PATCH /api/documents/:id`
Renombra el documento (solo título; actualiza `updated_at`).

```json
// Request
{ "title": "Nuevo título" }
// 200
{ "document": { "id": 1, "title": "Nuevo título" } }
```

Errores: `400 invalid_id`, `400 invalid_body`, `400 title_required`, `403 forbidden`, `404 not_found`.

### `GET /api/documents/:id/state`
Requiere sesión y pertenencia al workspace. Devuelve el estado Yjs persistido (base64) o `null`.
Endpoint heredado de la Etapa 1; el editor actual usa el servidor Hocuspocus.

```json
{ "state": "<base64 | null>" }
```

### `PUT /api/documents/:id/state`
Requiere sesión y pertenencia al workspace. Sobrescribe el estado Yjs (base64) y actualiza `updated_at`.
Endpoint heredado de la Etapa 1.

```json
// Request
{ "state": "<base64>" }
// 200
{ "ok": true }
```

---

## Colaboración (WebSocket)

### `GET /api/documents/:id/ws-token[?share=<token>]`
Público si se pasa `share`; en caso contrario requiere sesión.

- **Usuario autenticado:** debe pertenecer al workspace del documento. Rol = `document_members.role` o `editor` por defecto.
- **Invitado con enlace:** `share` debe corresponder al hash SHA-256 de un `share_link` activo (no revocado, no caducado) de ese documento. Rol = `viewer` (o `commenter`, ambos solo lectura).

```json
{
  "token": "<JWT HS256, 60 s>",
  "wsUrl": "ws://localhost:1234",
  "role": "editor",
  "user": { "name": "Ana", "color": "#2563eb", "avatar": "https://..." }
}
```

Payload del JWT (issuer `editor-collab`, `sub` = id de usuario o `guest`):

```json
{ "docId": 1, "role": "editor", "name": "Ana", "color": "#2563eb", "shareId": 3 }
```

`shareId` solo aparece en invitados.

Errores: `400 invalid_id`, `404 not_found`, `410 archived`, `401 unauthorized`, `403 forbidden`, `403 invalid_share`, `403 share_expired`.

### Protocolo WebSocket (`ws://localhost:1234`, Hocuspocus v4)
- `name` del documento = `String(documentId)`.
- Autenticación: mensaje `Authentication` con el JWT. El servidor valida firma, issuer, `docId === documentName`, rol y límite de concurrentes.
- `connectionConfig.readOnly = true` para `viewer`/`commenter`: el servidor descarta sus actualizaciones.
- Awareness: campo `user = { name, color, avatar }`.
- Límites: 1 MB por mensaje, 20 mensajes/s por conexión.
- Persistencia: carga/guardado en `document_state` con debounce de 2 s (máx. 10 s).

**Motivos de error de autenticación** (`onAuthenticationFailed.reason`):

| Reason | Significado |
|---|---|
| `token_required` | No se envió token |
| `invalid_token` | JWT inválido o caducado |
| `document_mismatch` | El `docId` del JWT no coincide con el documento |
| `document_not_found` | El documento no existe en BD |
| `invalid_user` | `sub` no es un id de usuario válido |
| `forbidden` | El usuario no pertenece al workspace |
| `invalid_share` | Enlace público inexistente o de otro documento |
| `share_revoked` | Enlace público revocado |
| `share_expired` | Enlace público caducado |
| `plan_limit_concurrent` | Límite de conexiones simultáneas del plan alcanzado |

---

## Enlaces públicos (Share)

Todas requieren sesión, pertenencia al workspace y rol efectivo `editor` en el documento.

### `GET /api/documents/:id/share`
Lista los enlaces activos (no revocados y no caducados). Nunca devuelve el token.

```json
{ "links": [ { "id": 3, "role": "viewer", "expires_at": null, "created_at": "2026-12-17T..." } ] }
```

### `POST /api/documents/:id/share`
Crea un enlace público. El token en claro **solo se devuelve en esta respuesta**; en BD se guarda su SHA-256.

```json
// Request (opcional)
{ "role": "viewer", "expiresInDays": 30 }

// 201
{ "id": 3, "url": "/share/<token>", "role": "viewer", "expires_at": null }
```

- `role`: `viewer` (por defecto) o `commenter`. Nunca `editor` (los enlaces públicos no permiten edición).
- `expiresInDays`: entero 1–365; si se omite, no caduca.

### `DELETE /api/documents/:id/share?id=<linkId>`
Revoca un enlace (marca `revoked_at`). Las conexiones WS ya abiertas con ese enlace siguen hasta que caduque su JWT de 60 s y fallen al reconectar; los nuevos intentos reciben `share_revoked`.

```json
{ "ok": true }
```

---

## Página pública

### `GET /share/:token`
No requiere sesión. Valida el hash del token contra `share_links` (activo y no caducado) y muestra el editor en solo lectura con `shareToken`. Si el enlace no existe, está revocado o caducado → `404`.
