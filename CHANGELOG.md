# Changelog

Todas las versiones notables de este proyecto se documentan en este archivo.

El formato está basado en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/),
y este proyecto sigue [Semantic Versioning](https://semver.org/lang/es/).

## [1.0.0] - 2026-07-02

Primera versión estable. Cubre el alcance de v1 definido en `PLANIFICACION.md`
§1: lectura de tickets de Jira Cloud, autenticación por API token, y la
integración con Claude Code como skill.

### Agregado

- `fi-jira get <KEY>`: resumen, descripción, estado, tipo, prioridad, asignado,
  reporter y labels de un ticket, en Markdown (default) o JSON (`--format
  json`). La key se normaliza sola (minúsculas → mayúsculas).
- `fi-jira config set|get|list`: configuración persistente de `site` y `email`
  en `~/.config/fi-jira/config.json`, con precedencia de variables de entorno
  (`FI_JIRA_SITE`, `FI_JIRA_EMAIL`) sobre el archivo.
- `fi-jira auth login|status`: autenticación con API token (Basic Auth),
  guardado en `~/.config/fi-jira/credentials.json` con permisos `600`; prompt
  oculto interactivo o `--token`/`FI_JIRA_API_TOKEN` para scripts y CI.
- Conversión de ADF (Atlassian Document Format) a Markdown propia y sin
  dependencias externas: headings, listas (bullet/ordered, anidadas), tablas,
  code blocks, blockquotes, panels, marks (negrita/itálica/code/tachado/link),
  menciones, emojis, hard breaks y adjuntos (como placeholder, sin descargar
  contenido).
- Contrato de exit codes (`0` ok · `1` error genérico · `2` uso inválido · `3`
  credenciales inválidas/expiradas · `4` no encontrado/sin permiso · `5`
  red/timeout), mensajes de error accionables en stderr, `--quiet` para
  suprimir confirmaciones, y color condicionado a TTY/`NO_COLOR`.
- `--help` con ejemplos en el comando raíz y en `get`.
- Suite de tests (`node:test`, sin dependencias de testing externas) para la
  conversión ADF→Markdown, configuración, credenciales, validación de keys y
  el cliente HTTP (incluyendo mocks de 401/403/404/429/timeout), más un test
  de humo end-to-end opcional contra un ticket real.
- `README.md` y `SECURITY.md`.
- Skill de Claude Code (`.claude/skills/jira-context/`) para traer el contexto
  de un ticket automáticamente cuando se lo menciona en una tarea de
  desarrollo.

### Fuera de alcance (a propósito, ver `PLANIFICACION.md` §1)

- Crear o editar tickets — el CLI es de solo lectura.
- Jira Server/Data Center — solo Jira Cloud.
- OAuth 2.0 (3LO) — queda para v2, si hace falta distribuir el CLI como app
  instalable sin que cada usuario genere su propio API token.
