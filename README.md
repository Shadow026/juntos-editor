# Editor Colaborativo — Etapa 0 (Fundaciones)

Plan: https://github.com/tu-usuario/editor-colaborativo/blob/main/Docs/proyecto-1-editor-colaborativo.md

## Estructura

```
.
├── docker-compose.yml      # Postgres + Redis + MinIO + web
├── .env.example            # Variables de entorno (copia a .env)
├── web/                    # Next.js 15 (frontend + API)
│   ├── Dockerfile
│   ├── package.json
│   └── src/app/
│       ├── page.tsx        # Página principal
│       └── api/health/     # Endpoint /api/health
└── Docs/
    └── proyecto-1-editor-colaborativo.md  # Plan del proyecto
```

## Requisitos previos

- [Docker Desktop](https://www.docker.com/products/docker-desktop/) instalado y ejecutándose
- Node.js 20+ (solo si quieres correr `next dev` sin Docker)

## 1. Levantar los servicios con Docker Compose

Desde la raíz del proyecto:

```bash
docker compose up -d
```

Esto levanta:
- **Postgres** en el puerto 5432
- **Redis** en el puerto 6379
- **MinIO** en el puerto 9000 (API) y 9001 (Consola)
- **web** (Next.js) en el puerto 3000

## 2. Verificar que todo está arriba

```bash
docker compose ps
```

Deberías ver los 4 contenedores con estado `healthy` o `Up`.

## 3. Health check

Abre en tu navegador:

```
http://localhost:3000/api/health
```

Debe devolver:

```json
{ "status": "ok", "service": "editor-web" }
```

También puedes ver la página principal en:

```
http://localhost:3000
```

## 4. Detener los servicios

```bash
docker compose down
```

Si quieres borrar también los volúmenes de datos (Postgres, Redis, MinIO):

```bash
docker compose down -v
```

## 5. Desarrollo sin Docker (opcional)

```bash
cp .env.example .env
cd web
npm install
npm run dev
```

Luego abre `http://localhost:3000`.

## Siguiente paso (Etapa 1)

Una vez tengas el "Hello world" desplegado y el health check verde, continuar con:
1. Auth.js (GitHub + magic link)
2. CRUD de workspaces y documentos
3. Editor TipTap + Yjs con persistencia
