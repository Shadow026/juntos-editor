# Repositorio y configuración en GitHub

Guía para crear y configurar el repositorio remoto antes del primer `git push`.

## Nombre propuesto

- **Recomendado:** `juntos-editor` — marca corta y memorable ("Juntos"), con sufijo descriptivo.
- **Alternativa descriptiva:** `editor-colaborativo` — claro y buscable, útil si el repo es público y quieres que se entienda por el nombre.

Descripción sugerida (About):

> Editor de texto colaborativo en tiempo real con CRDT (Yjs + Hocuspocus), Next.js 15, Postgres y Redis.

Topics sugeridos:

`nextjs`, `typescript`, `tiptap`, `yjs`, `hocuspocus`, `crdt`, `collaborative-editor`, `realtime`, `drizzle-orm`, `postgres`, `redis`, `docker`

## Antes del primer push

- [x] Historial purgado: el `GITHUB_SECRET` que aparecía en la primera versión de `.env.example` se eliminó de todos los commits con `git filter-branch` + `git gc --prune=now`. Verificado que no queda ninguna aparición en el historial.
- [ ] **Rotar la OAuth App de GitHub** si ese `client secret` llegó a compartirse o si quieres empezar limpio: GitHub → Settings → Developer settings → OAuth Apps → tu app → *Generate a new client secret*. Actualiza `GITHUB_SECRET` en `.env` (no se versiona).
- [ ] Confirmar que `.env`, `web/.env` y `web/.env copy` siguen ignorados (`git check-ignore -v .env web/.env`).
- [ ] Revisar `git status` y que no haya archivos temporales ni `node_modules`.

## Crear el repositorio y subir

```bash
# Con GitHub CLI (recomendado)
gh repo create juntos-editor --private --source=. --remote=origin --push

# O manualmente: crea el repo vacío en GitHub y luego
git remote add origin https://github.com/<usuario>/<repo>.git
git push -u origin main
```

## Configuración recomendada del repositorio

### General (Settings → General)
- **Default branch:** `main`.
- **Features:** Issues activado, Discussions opcional, Wiki desactivado (la documentación vive en `Docs/`).
- **Pull Requests:** permitir *squash merge* (historial limpio) y borrar ramas al hacer merge.
- **Merge commits:** desactivar si se usa squash; mantener "Require linear history" si se quiere.

### Branch protection (Settings → Branches → regla para `main`)
- Require a pull request before merging (1 aprobación si hay más colaboradores; 0 si es solo tuyo pero con CI obligatorio).
- Require status checks to pass: **Collab (Node 22 · typecheck + tests)** y **Web (Node 20 · typecheck)**.
- Require branches to be up to date before merging.
- Do not allow bypassing the above settings (opcional en proyectos personales).
- Restringir force pushes y borrado de la rama.

### Seguridad (Settings → Code security)
- Activar **Dependabot alerts** y **Dependabot security updates** (además de `.github/dependabot.yml` para actualizaciones semanales).
- Activar **Secret scanning** y **Push protection** (especialmente si el repo es público).
- Activar **Private vulnerability reporting** (enlazado desde `.github/SECURITY.md`).
- Activar **CodeQL** (Default setup) si el repo es público o tienes GitHub Advanced Security.

### Acciones (Settings → Actions)
- Permissions: *Read repository contents* por defecto; el workflow de CI solo necesita `contents: read`.
- Si más adelante se añade deploy: crear **Environments** (`staging`, `production`) con secretos y aprobación manual para producción.

### OAuth App de GitHub
En GitHub → Settings → Developer settings → OAuth Apps, la app usada por Auth.js debe tener:

- **Homepage URL:** `http://localhost:3000` (y la URL de producción cuando exista).
- **Authorization callback URL:** `http://localhost:3000/api/auth/callback/github`.
- Para producción, añadir `https://<dominio>/api/auth/callback/github` (o crear una OAuth App separada para producción) y configurar `NEXTAUTH_URL` y `NEXTAUTH_SECRET` en el entorno.

### Secretos y despliegue
- `.env` local nunca se sube; `.env.example` solo contiene placeholders.
- En producción: `NEXTAUTH_SECRET` (y por tanto `COLLAB_JWT_SECRET`), `GITHUB_ID`, `GITHUB_SECRET`, `DATABASE_URL`, `REDIS_URL`, `NEXT_PUBLIC_COLLAB_URL` (en un VPS con TLS debe ser `wss://<dominio-collab>`).
- Si se añade CI/CD, guardar los secretos en GitHub Actions Secrets o Environment Secrets, nunca en el YAML.

### Licencia
El repo aún no tiene `LICENSE`. Si es público, añade una (MIT es la más habitual para proyectos personales; para un producto comercial quizá quieras mantenerlo privado o usar una licencia más restrictiva).

## Archivos de repo ya incluidos

| Archivo | Función |
|---|---|
| `.github/workflows/ci.yml` | CI en push/PR a `main`: typecheck + tests de `collab` (Node 22) y typecheck de `web` (Node 20, con `next typegen`) |
| `.github/dependabot.yml` | Actualizaciones semanales de npm (`web` y `collab`), mensuales de Docker y GitHub Actions |
| `.github/pull_request_template.md` | Checklist de PR (tests, migraciones, docs, secretos) |
| `.github/ISSUE_TEMPLATE/*` | Plantillas de bug report y feature request; issues en blanco desactivados |
| `.github/SECURITY.md` | Canal de reporte privado de vulnerabilidades y medidas de seguridad |
| `.gitattributes` | LF normalizado, binarios y lockfiles marcados como generados |
| `.editorconfig` | Codificación UTF-8, LF, indentación de 2 espacios |
| `web/next-env.d.ts` | Tipos de Next.js versionados (necesarios para `tsc` en CI limpio) |

## Nota sobre el lockfile de `web`

`web/package-lock.json` se regeneró dentro del contenedor para incluir `@hocuspocus/provider` y `jose`. Los Dockerfiles usan ahora `npm ci` (con `--legacy-peer-deps` en `web` por los peers de TipTap/React) para builds reproducibles.
