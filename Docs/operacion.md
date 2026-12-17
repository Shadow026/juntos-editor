# Operación, desarrollo y troubleshooting

## Requisitos

- Docker Desktop con Docker Compose v2
- Node.js 20+ (solo para ejecutar `drizzle-kit`, tests de convergencia o scripts fuera de Docker)
- Una OAuth App de GitHub con callback `http://localhost:3000/api/auth/callback/github`

## Puesta en marcha

1. Copia `.env.example` a `.env` y rellena `NEXTAUTH_SECRET`, `GITHUB_ID` y `GITHUB_SECRET`.
2. Levanta los servicios:

```bash
docker compose up -d --build
```

3. Aplica las migraciones (solo la primera vez o tras generar una nueva):

```bash
docker cp web/drizzle/0003_document_members_share_links.sql editor-postgres:/tmp/migracion.sql
docker exec editor-postgres psql -U editor -d editor -f /tmp/migracion.sql
```

4. Siembra los planes:

```bash
docker exec editor-web npm run seed
```

5. Comprueba salud:

```bash
curl http://localhost:3000/api/health
curl http://localhost:1234/        # "Welcome to Hocuspocus!"
docker compose ps                  # todos los servicios "healthy"
```

> **Importante sobre el código en Docker:** la imagen `web` copia el código (`Dockerfile`), no usa bind mount. Tras cambiar código de `web/` hay que reconstruir y recrear:
>
> ```bash
> docker compose build web && docker compose up -d --force-recreate web
> ```
>
> Para `collab/` igual: `docker compose build collab && docker compose up -d --force-recreate collab`.

## Variables de entorno

| Variable | Usada por | Descripción |
|---|---|---|
| `DATABASE_URL` | web, collab | `postgres://editor:editor_password@<host>:5432/editor` |
| `REDIS_URL` | web, collab | `redis://<host>:6379` |
| `NEXTAUTH_SECRET` | web | Secreto de Auth.js; en Docker también se pasa como `COLLAB_JWT_SECRET` |
| `NEXTAUTH_URL` | web | `http://localhost:3000` |
| `GITHUB_ID` / `GITHUB_SECRET` | web | Credenciales de la OAuth App |
| `COLLAB_JWT_SECRET` | web, collab | Secreto HS256 para firmar/validar los JWT del WS (debe coincidir en ambos) |
| `NEXT_PUBLIC_COLLAB_URL` | web | URL pública del WS que reciben los navegadores (`ws://localhost:1234`) |
| `PORT` | collab | Puerto de escucha (1234) |

En `docker-compose.yml`, `web` y `collab` reciben `COLLAB_JWT_SECRET: ${NEXTAUTH_SECRET}` para garantizar que coinciden. Los `.env` reales no se versionan (`.gitignore`).

## Servicios y puertos

| Servicio | Contenedor | Host |
|---|---|---|
| web (Next.js) | `editor-web` | `http://localhost:3000` |
| collab (Hocuspocus) | `editor-collab` | `ws://localhost:1234` |
| Postgres | `editor-postgres` | `localhost:5432` |
| Redis | `editor-redis` | `localhost:6379` |
| MinIO / Silo | `editor-minio` | `localhost:9000` (API), `localhost:9001` (consola) |

## Comandos útiles

```bash
# Logs
docker logs -f editor-web
docker logs -f editor-collab

# Estado y salud
docker compose ps
docker inspect --format "{{json .State.Health}}" editor-collab

# Reiniciar un servicio (los clientes WS reconectan solos)
docker compose restart collab

# Typecheck dentro del contenedor (usa el node_modules de la imagen)
docker exec editor-web npx tsc --noEmit

# Acceder a Postgres
docker exec -it editor-postgres psql -U editor -d editor

# Redis: claves de presencia activas
docker exec editor-redis redis-cli keys "presence:ws:*"
docker exec editor-redis redis-cli zrange presence:ws:1 0 -1 withscores

# Seed de planes
docker exec editor-web npm run seed
```

## Tests

### Convergencia CRDT (local, sin contenedores)

```bash
cd collab
npm test
```

Usa `fast-check` + Yjs: 100 operaciones aleatorias aplicadas en orden arbitrario y con duplicados deben converger al mismo texto y snapshot; el update completo es determinista e idempotente.

### Integración contra el servidor real

```bash
docker exec editor-collab npm run test:integration
```

Crea un documento temporal, prueba y limpia:

1. Token inválido rechazado (`invalid_token`).
2. Sync en tiempo real entre dos clientes (`editor`) y convergencia.
3. Awareness: un cliente ve la presencia del otro.
4. Persistencia en `document_state` tras el debounce.
5. Viewer recibe el documento pero el servidor rechaza sus escrituras (ni en vivo ni persistidas).
6. Límite de concurrentes del plan Free (`plan_limit_concurrent`) y reconexión al liberar plazas.

### Verificación manual recomendada

1. Abre `/documents/1` en dos pestañas: dos avatares y cursores; los cambios aparecen en ambas.
2. Panel **Compartir** → **Crear enlace** → abrir en ventana de incógnito: etiqueta "Solo lectura", no se puede editar.
3. Tercera pestaña en el mismo workspace Free → aviso de límite de conexiones simultáneas.
4. `docker compose restart collab` → el editor pasa por "Sin conexión — reintentando…" y vuelve a "En vivo" sin perder texto.
5. Recargar `/dashboard` → sin errores de hidratación en consola.

## Troubleshooting

### El contenedor `web` está `unhealthy`
El healthcheck usa `node -e "fetch('http://127.0.0.1:3000/api/health')..."` porque la imagen `node:20-alpine` no incluye `curl`. Si falla, revisa `docker logs editor-web`.

### El contenedor `collab` está `unhealthy`
El healthcheck usa `wget -qO- http://127.0.0.1:1234/`. Debe ser `127.0.0.1` (no `localhost`, que en Alpine puede resolver a IPv6 `::1` y dar conexión rechazada). Revisa `docker logs editor-collab`.

### Error `password authentication failed` al conectar desde el host
Puede haber otro PostgreSQL nativo escuchando en el puerto 5432 del host. Los contenedores usan la red interna (`postgres:5432`) y no se ven afectados. Desde el host, usa `docker exec editor-postgres psql ...` en lugar de conectar a `localhost:5432`.

### El dashboard mostraba un error de hidratación con fechas
Resuelto en `web/src/lib/format.ts` (locale y zona horaria fijas). Ver `Docs/incidencias.md` (INC-001).

### Un enlace público deja de funcionar
- Comprueba que no esté revocado ni caducado en `share_links`.
- Los JWT duran 60 s: una conexión ya abierta con un enlace revocado se mantiene hasta que el cliente reconecte; a partir de ahí el servidor devuelve `share_revoked`.
- Tras revocar, el token en claro no se puede recuperar (solo se guarda el hash): crea uno nuevo.

### Cambios en `web` o `collab` no se reflejan
Las imágenes copian el código; hay que reconstruir (`docker compose build <servicio>`) y recrear (`docker compose up -d --force-recreate <servicio>`). En desarrollo con `next dev` dentro del contenedor, los cambios de código en la imagen no se recargan solos.

### Limpieza de datos de prueba
```bash
docker exec editor-postgres psql -U editor -d editor -c \
  "delete from document_state where document_id in (select id from documents where title = 'Test integración collab'); delete from documents where title = 'Test integración collab';"
```

## Convenciones de desarrollo

- **Idioma:** UI y documentación en español; nombres de código en inglés salvo conceptos del dominio.
- **Fechas en UI:** usar `formatDate` / `formatDateTime` de `web/src/lib/format.ts`; nunca `toLocale*String()` sin locale y `timeZone` en componentes SSR.
- **Límites de plan:** siempre en servidor; los límites son datos en `plans.limits`, no ramas por plan.
- **Tokens de enlace:** generar con `generateShareToken()` y guardar solo `hashShareToken(token)`.
- **Estilos:** inline styles en los componentes cliente actuales (sin Tailwind todavía); mantener consistencia con el resto del dashboard/editor.
