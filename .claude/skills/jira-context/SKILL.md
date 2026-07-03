---
name: jira-context
description: Obtiene el contexto de un ticket de Jira Cloud (resumen, descripción,
  estado, tipo, asignado, labels) cuando el usuario menciona una key con el
  patrón PROYECTO-123 (ej. WQM-136, PROJ-42) en una tarea de desarrollo. Usar
  al principio de la tarea, antes de ponerse a programar, para tener los
  requisitos/criterios de aceptación como contexto. También permite actualizar
  el resumen o la descripción de un ticket cuando el usuario lo pide
  explícitamente.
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

## Editar un ticket

`fi-jira edit <KEY> [--summary "..."] [--description "..."] [--attach archivo]
[--replace-all]` actualiza el resumen y/o la descripción de un ticket. Reglas:

- Corré este comando **solo cuando el usuario lo pida explícitamente**
  (ej. "actualizá el resumen de WQM-136 a X", "cambiá la descripción de este
  ticket"). Nunca lo ejecutes como efecto secundario de otra tarea.
- Antes de correrlo, confirmale al usuario el texto exacto que vas a mandar
  (resumen y/o descripción), sobre todo si vos mismo redactaste el texto en
  vez de que el usuario lo dictara literal.
- `--description` **reemplaza el texto y el formato de la descripción
  existente** (tablas, paneles, estilos se pierden), pero **conserva los
  archivos adjuntos/imágenes embebidos**: quedan al final de la descripción
  nueva, o en la posición donde el texto tenga una línea `📎 _nombre_` (tal
  como aparecen en la salida de `fi-jira get`). Lo recomendado: correr
  primero `fi-jira get <KEY>`, partir de ese texto y mantener las líneas
  `📎 ...` donde correspondan. Si la descripción original tiene tablas o
  paneles, avisale al usuario que eso sí se pierde.
- Solo con `--replace-all` (junto a `--description`) se descartan también
  los adjuntos embebidos — usalo únicamente si el usuario lo pide de forma
  explícita.
- `--description` se envía como texto plano (sin soporte de Markdown); los
  párrafos se separan con una línea en blanco.
- Para **agregar imágenes/capturas nuevas** a la descripción, usá
  `--attach <archivo>` (repetible) junto con `--description`. El CLI sube
  cada archivo y lo embebe: posicionalo con una línea `📎 nombre-del-archivo`
  en el texto (usá el nombre base del archivo), o dejalo sin referenciar para
  que quede al final. Pedile al usuario la ruta del archivo si no la dio;
  nunca inventes rutas.
- Tras un edit exitoso (exit code 0), confirmale al usuario en una frase
  corta qué se actualizó — no hace falta mostrar la salida cruda.

## Si el comando falla

Revisá el exit code (`echo $?` después de correrlo):

| Exit code | Qué pasó | Qué hacer |
|---|---|---|
| `2` | No hay `site`/`email`/token configurados todavía, la key no tiene formato válido, no se pasó ni `--summary` ni `--description` a `edit`, o (en `edit`) Jira rechazó los datos enviados (400, ej. resumen con salto de línea) | Avisale al usuario que corra `fi-jira config set site <url>`, `fi-jira config set email <email>` y `fi-jira auth login` (una sola vez por máquina) — o confirmá si realmente escribió una key de Jira o datos válidos |
| `3` | Token inválido o expirado | Avisale que corra `fi-jira auth login` para renovarlo |
| `4` | Ticket no encontrado, sin permiso, o (más raro) token expirado — Jira Cloud no distingue estos tres casos en este endpoint en particular | Confirmá la key con el usuario antes de asumir que está mal escrita; si dudás, sugerí `fi-jira auth status` como diagnóstico |
| `5` | Error de red o timeout | No es un problema del ticket — avisale al usuario y seguí con la tarea sin el contexto si no se resuelve al toque |
| (comando no encontrado) | `fi-jira` no está instalado en esta máquina | Avisale al usuario (ver el README de `fi-jira-cli` para instalarlo) y seguí sin el contexto |

En todos los casos: contale al usuario en una frase corta qué pasó y qué
harías (ej. "no pude traer el contexto de WQM-136 porque el token expiró,
¿corrés `fi-jira auth login`?"), y seguí con la tarea sin bloquearte a
esperar — el contexto de Jira es una ayuda, no un requisito para poder
trabajar.
