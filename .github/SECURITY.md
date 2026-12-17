# Política de seguridad

## Reportar una vulnerabilidad

No abras un issue público para vulnerabilidades. Usa **Security → Report a vulnerability** (GitHub Private Vulnerability Reporting) en este repositorio o contacta directamente con el mantenedor.

Incluye:

- Descripción del problema y su impacto.
- Pasos para reproducirlo o prueba de concepto.
- Versión/commit afectado.

## Alcance y medidas actuales

- Los secretos viven en `.env` (ignorado por git) o en variables del proveedor; nunca en el repositorio.
- Los enlaces públicos almacenan solo el hash SHA-256 del token; el token en claro se muestra una única vez.
- Los JWT del servidor de colaboración duran 60 s y se validan en cada conexión (firma HS256, issuer, documento, rol y límites).
- Los roles `viewer`/`commenter` se aplican en el servidor Hocuspocus (`readOnly`), no solo en la UI.
- Los límites de plan se validan siempre en servidor.
- Si se filtra una credencial, rota el secreto afectado (`GITHUB_SECRET`, `NEXTAUTH_SECRET`/`COLLAB_JWT_SECRET`) y revisa el historial de git.
