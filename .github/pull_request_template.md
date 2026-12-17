## Qué cambia

<!-- Describe brevemente el cambio y el porqué. -->

## Tipo de cambio

- [ ] Bug fix
- [ ] Nueva funcionalidad
- [ ] Documentación
- [ ] Refactor / chore
- [ ] Infraestructura / CI

## Checklist

- [ ] `cd collab && npm run typecheck && npm test` pasa
- [ ] `docker exec editor-web npx tsc --noEmit` (o `cd web && npx next typegen && npm run typecheck`) pasa
- [ ] Si cambia el esquema: migración generada en `web/drizzle/` y aplicada
- [ ] Si cambia la API: `Docs/api.md` actualizado
- [ ] Si cambia la arquitectura o una decisión relevante: `Docs/arquitectura.md` actualizado
- [ ] No se han incluido secretos ni `.env` reales
- [ ] Si hay un bug relevante: entrada en `Docs/incidencias.md`

## Cómo probarlo

<!-- Pasos para verificar el cambio manualmente. -->
