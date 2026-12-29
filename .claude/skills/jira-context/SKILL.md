---
name: jira-context
description: Obtiene el contexto de un ticket de Jira Cloud (resumen, descripción,
  estado, tipo, asignado, labels) cuando el usuario menciona una key con el
  patrón PROYECTO-123 (ej. WQM-136, PROJ-42) en una tarea de desarrollo. Usar
  al principio de la tarea, antes de ponerse a programar, para tener los
  requisitos/criterios de aceptación como contexto. Solo lee - para editar,
  comentar o especificar un ticket, usar jira-sdd; para implementar uno que ya
  tiene plan, jira-impl.
---

# Contexto de un ticket de Jira

Cuando el usuario mencione una key de Jira (patrón `[A-Z][A-Z0-9]+-\d+`, ej.
`WQM-136`, `wqm-136`) en una tarea de desarrollo:

1. Ejecutar `fi-jira get <KEY>` (podés pasar la key tal cual aparece, en
   mayúsculas o minúsculas — el CLI la normaliza solo).
2. Usar el Markdown de la salida (resumen, descripción, estado, asignado,
   labels) como contexto de la tarea: requisitos, criterios de aceptación,
   alcance técnico ya definido, etc. No hace falta pedirle el contexto al
   usuario si el comando lo devolvió con éxito (exit code 0).
3. Si el mismo ticket ya se consultó antes en esta conversación, no lo vuelvas
   a pedir — reusá el contexto que ya tenés.
4. No le muestres al usuario la salida cruda del comando ni el exit code —
   integrá el contexto a tu respuesta de forma natural, como si ya supieras
   los requisitos.

Si la descripción remite a una conversación ("según lo charlado", "ver
comentarios"), o el ticket ya tiene un plan de `jira-sdd`, sumá los comentarios
con `fi-jira get <KEY> --comments`.

Si el ticket tiene una spec (la descripción empieza con `# Especificación`) y el
usuario pidió implementarlo, no arranques por tu cuenta: seguí con la skill
`jira-impl`, que comprueba que esté aprobada.

Esta skill no escribe en Jira. Para editar el ticket, comentarlo o armar su
spec, plan y tareas, usá la skill `jira-sdd`, que tiene las reglas para hacerlo.

## Si el comando falla

Revisá el exit code (`echo $?` después de correrlo):

| Exit code | Qué pasó | Qué hacer |
|---|---|---|
| `2` | No hay `site`/`email`/token configurados todavía, o la key no tiene formato válido | Avisale al usuario que corra `fi-jira config set site <url>`, `fi-jira config set email <email>` y `fi-jira auth login` (una sola vez por máquina) — o confirmá si realmente escribió una key de Jira |
| `3` | Token inválido o expirado | Avisale que corra `fi-jira auth login` para renovarlo |
| `4` | Ticket no encontrado, sin permiso, o (más raro) token expirado — Jira Cloud no distingue estos tres casos en este endpoint en particular | Confirmá la key con el usuario antes de asumir que está mal escrita; si dudás, sugerí `fi-jira auth status` como diagnóstico |
| `5` | Error de red o timeout | No es un problema del ticket — avisale al usuario y seguí con la tarea sin el contexto si no se resuelve al toque |
| (comando no encontrado) | `fi-jira` no está instalado en esta máquina | Avisale al usuario (ver el README de `fi-jira-cli` para instalarlo) y seguí sin el contexto |

En todos los casos: contale al usuario en una frase corta qué pasó y qué
harías (ej. "no pude traer el contexto de WQM-136 porque el token expiró,
¿corrés `fi-jira auth login`?"), y seguí con la tarea sin bloquearte a
esperar — el contexto de Jira es una ayuda, no un requisito para poder
trabajar.
