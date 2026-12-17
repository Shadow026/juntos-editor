# Registro de incidencias

Historial de bugs y problemas conocidos, con causa raíz, solución y estado.
Formato: `ID — Título — Estado — Fecha`.

---

## INC-001 — Error de hidratación en `/dashboard` al formatear fechas

- **Estado:** Resuelto
- **Fecha:** 2026-12-17
- **Severidad:** Media (la página se recuperaba en cliente, pero React regeneraba el árbol y mostraba el overlay de error)
- **Componente:** `web/src/app/dashboard/dashboard-client.tsx`

### Síntoma

Al recargar `/dashboard` aparecía en desarrollo un error recuperable de React:

```text
Recoverable Error
Hydration failed because the server rendered text didn't match the client.
+ 17/12/2026
- 12/17/2026
    at span (src/app/dashboard/dashboard-client.tsx:175)
```

La notificación solo se hacía visible al recargar la página.

### Causa raíz

El componente cliente renderizaba la fecha de actualización con:

```tsx
{new Date(doc.updated_at).toLocaleDateString()}
```

`toLocaleDateString()` sin argumentos usa el **locale y la zona horaria del entorno**:

- El servidor (contenedor Docker `node:20-alpine`) usa por defecto `en-US` / UTC → `12/17/2026`.
- El navegador del usuario usa `es-ES` / Europe/Madrid → `17/12/2026`.

El HTML generado en servidor y el primer render en cliente no coincidían, por lo que React abortaba la hidratación de ese árbol y lo regeneraba en cliente.

### Solución

1. Se creó el helper `web/src/lib/format.ts` con formateadores `Intl.DateTimeFormat` que fijan **locale (`es-ES`) y zona horaria (`Europe/Madrid`)** de forma explícita:
   - `formatDate(value)` → `dd/mm/aaaa`
   - `formatDateTime(value)` → `dd/mm/aaaa hh:mm`
2. El dashboard y el panel de enlaces del editor usan ahora `formatDate` / `formatDateTime` en lugar de `toLocaleDateString()` / `toLocaleString()` sin configuración.

### Prevención

- En componentes que se renderizan en servidor y cliente, **nunca** usar `toLocale*String()` sin locale y `timeZone` explícitos, ni `Date.now()` / `Math.random()` en el render inicial.
- Si un valor depende del reloj o del locale del usuario, formatearlo en un `useEffect` (solo cliente) o recibirlo ya formateado desde el servidor.

### Verificación

```bash
docker exec -e TZ=UTC editor-web node -e "const f=new Intl.DateTimeFormat('es-ES',{day:'2-digit',month:'2-digit',year:'numeric',timeZone:'Europe/Madrid'});console.log(f.format(new Date('2026-12-17T10:00:00Z')))"
# 17/12/2026
docker exec -e TZ=America/New_York editor-web node -e "const f=new Intl.DateTimeFormat('es-ES',{day:'2-digit',month:'2-digit',year:'numeric',timeZone:'Europe/Madrid'});console.log(f.format(new Date('2026-12-17T10:00:00Z')))"
# 17/12/2026
```

Ambos entornos producen exactamente la misma cadena.

---

## Plantilla para nuevas incidencias

```md
## INC-XXX — Título breve

- **Estado:** Abierto | En progreso | Resuelto
- **Fecha:** AAAA-MM-DD
- **Severidad:** Baja | Media | Alta | Crítica
- **Componente:** ruta o servicio afectado

### Síntoma
### Causa raíz
### Solución
### Prevención
### Verificación
```
