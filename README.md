# fi-jira-cli

CLI de uso interno para obtener el contexto de un ticket de Jira Cloud (resumen,
descripción, estado, tipo, asignado, labels) desde la terminal, en Markdown o JSON.
Pensado sobre todo para integrarse como *skill* de Claude Code: cuando en una tarea
de desarrollo se menciona un ticket (ej. `WQM-136`), el agente ejecuta este CLI y
obtiene el contexto automáticamente, sin que el usuario tenga que copiar/pegar la
descripción a mano.

Además de leer, puede **editar el resumen y la descripción** de un ticket
(`fi-jira edit`) cuando se lo pide explícitamente — nunca crea, transiciona ni
borra tickets. Solo funciona contra **Jira Cloud** (no Jira Server/Data
Center).

## Requisitos

- Node.js **≥ 18**.
- Una cuenta en la instancia de Jira Cloud de la organización (ej.
  `https://tuempresa.atlassian.net`).

## Instalación

Se distribuye como repo git interno, no por un registry propio. Dos formas de
instalarlo:

**Clonando el repo** (para desarrollo, o si ya lo tenés local):

```bash
cd fi-jira-cli
npm install
npm link
```

`npm link` deja el comando `fi-jira` disponible globalmente y corre el build
automáticamente (script `prepare`). Si tu entorno tiene una política de
`allow-scripts` que bloquea scripts de `npm link`/`npm install` (pasa en algunos
setups corporativos), el build simplemente no se dispara solo — corré `npm run
build` a mano una vez y volvé a intentar `npm link`.

**Directamente desde git** (sin clonar a mano):

```bash
npm install -g git+https://github.com/mauritorales92/fi-jira-cli.git
```

npm clona, instala dependencias y corre `prepare` (que compila) solo.

Verificá la instalación:

```bash
fi-jira --version
fi-jira --help
```

## Configuración inicial

### 1. Generar un API token de Jira

Entrá a <https://id.atlassian.com/manage-profile/security/api-tokens> y creá un
token nuevo. Se recomienda ponerle una **fecha de expiración** (Atlassian lo
permite al crearlo) en vez de dejarlo sin vencimiento.

### 2. Configurar el site y el email

```bash
fi-jira config set site https://tuempresa.atlassian.net
fi-jira config set email vos@tuempresa.com
```

- `site` tiene que ser una URL `https://` (Jira Cloud no sirve por HTTP).
- Podés revisar lo que quedó configurado con `fi-jira config get <clave>` o
  `fi-jira config list`.

### 3. Guardar el token

```bash
fi-jira auth login
```

Pide el token por un prompt oculto (no queda en el historial de la terminal) y lo
guarda en `~/.config/fi-jira/credentials.json` con permisos `600`. Para verificar
que quedó todo bien:

```bash
fi-jira auth status
# Autenticado como Tu Nombre (vos@tuempresa.com) en https://tuempresa.atlassian.net.
```

Ver [SECURITY.md](SECURITY.md) para el detalle de dónde se guarda el token y cómo
rotarlo o revocarlo.

## Uso

```bash
fi-jira get WQM-136
```

```markdown
# WQM-136: [backend] Crear recurso para fechas de sorteo en TREXWS

- **Tipo:** Subtarea · **Estado:** Finalizada · **Prioridad:** Alta
- **Asignado:** Mauricio Torales · **Reporter:** Nicolás Olmedo

## Descripción
Se implementó un nuevo recurso en TREXWS...
```

La key se normaliza sola (`wqm-136` → `WQM-136`), así que también funciona en
minúsculas.

### Formato JSON

Para consumo por scripts/otras herramientas:

```bash
fi-jira get WQM-136 --format json
```

```json
{
  "key": "WQM-136",
  "summary": "...",
  "status": "Finalizada",
  "issueType": "Subtarea",
  "priority": "Alta",
  "assignee": "Mauricio Torales",
  "reporter": "Nicolás Olmedo",
  "labels": [],
  "description": "..."
}
```

### Editar un ticket

```bash
fi-jira edit WQM-136 --summary "Nuevo título"
fi-jira edit WQM-136 --description "Detalle actualizado"
fi-jira edit WQM-136 --summary "Nuevo título" --description "Detalle actualizado"
```

Hace falta pasar al menos una de las dos opciones. El resumen tiene que ser
una sola línea; la descripción se manda como texto plano (los párrafos se
separan con una línea en blanco, sin soporte de Markdown).

**⚠️ `--description` reemplaza el texto de la descripción existente** y su
formato enriquecido (tablas, paneles, colores, etc.) — eso se pierde sin
posibilidad de deshacerlo desde el CLI. Los **archivos adjuntos e imágenes
embebidos, en cambio, se conservan**: por defecto quedan al final de la
descripción nueva, o podés posicionarlos incluyendo en el texto una línea
`📎 nombre-del-archivo` (tal como los muestra `fi-jira get`):

```bash
fi-jira edit WQM-136 --description "Pasos reproducidos en POS T1:

📎 captura.png

El ticket digital llega con la hora atrasada."
```

Para reemplazar absolutamente todo, adjuntos incluidos, usá `--replace-all`.
Si el ticket tiene otro contenido que valga la pena conservar, revisalo antes
con `fi-jira get WQM-136`.

#### Adjuntar imágenes nuevas

`--attach <archivo>` sube uno o más archivos al ticket y los embebe en la
descripción nueva (por eso requiere `--description`). Se posicionan igual que
los adjuntos ya existentes: con una línea `📎 nombre-del-archivo`, o al final
si no se los referencia.

```bash
# Una imagen, posicionada donde va el placeholder
fi-jira edit WQM-136 --attach captura.png --description "Pasos reproducidos:

📎 captura.png

El error aparece al confirmar la jugada."

# Varias imágenes (--attach es repetible)
fi-jira edit WQM-136 --description "Antes y después:

📎 antes.png
📎 despues.png" --attach antes.png --attach despues.png
```

Se toma el nombre base del archivo (`./capturas/foo.png` → `foo.png`), que es
el que tenés que usar en la línea `📎 ...`. Formatos con MIME conocido: png,
jpg/jpeg, gif, webp, svg, pdf; cualquier otro se sube como binario genérico.

> **Nota técnica:** embeber una imagen en la descripción (no solo dejarla en
> la sección "Adjuntos") requiere resolver el identificador interno de *media
> services* del adjunto, algo que la API pública de Jira no documenta. El CLI
> lo obtiene siguiendo el redirect del contenido del adjunto — validado
> contra Jira Cloud, pero es un detalle que Atlassian podría cambiar. Si algún
> día deja de funcionar, el archivo igual queda subido como adjunto y el
> comando lo avisa con un error claro.

### Otros comandos

```bash
fi-jira config set <site|email> <valor>   # define un valor de configuración
fi-jira config get <site|email>           # muestra un valor
fi-jira config list                       # lista toda la configuración

fi-jira auth login [--token <token>]      # guarda el API token (prompt oculto, o --token para scripts)
fi-jira auth status                       # verifica las credenciales configuradas

fi-jira get <KEY> [--format markdown|json]
fi-jira edit <KEY> [--summary <texto>] [--description <texto>] [--replace-all] [--attach <archivo>]
```

Ayuda de cualquier comando: `fi-jira <comando> --help` (ej. `fi-jira get --help`).

### Opciones globales

| Flag | Descripción |
|---|---|
| `-q`, `--quiet` | Suprime mensajes informativos (confirmaciones de `config set`/`auth login`/`auth status`/`edit`). Nunca suprime errores ni la salida de datos de `get`/`config get`/`config list`. |
| `-h`, `--help` | Ayuda del comando. |
| `-V`, `--version` | Versión del CLI. |

### Uso no interactivo (scripts, CI, agentes)

El CLI está pensado para poder usarse sin una terminal interactiva:

- **Variables de entorno** (tienen prioridad sobre el archivo de configuración):
  `FI_JIRA_SITE`, `FI_JIRA_EMAIL`, `FI_JIRA_API_TOKEN`.
- `auth login --token <token>` evita el prompt oculto (útil en scripts, pero
  preferí el prompt interactivo cuando puedas — ver [SECURITY.md](SECURITY.md)).
- Si no hay terminal interactiva y no se pasó `--token`, `auth login` falla con
  un mensaje claro en vez de quedarse esperando input.
- Salida siempre separada: **stdout = datos** (Markdown/JSON de `get`, valores de
  `config get`/`list`), **stderr = mensajes** (progreso, warnings, errores). Un
  pipe o un agente que solo lee stdout nunca recibe ruido mezclado con los datos.
- Sin colores/emojis en la salida de datos, nunca (ni siquiera con terminal
  interactiva) — los mensajes de error sí se colorean en rojo, pero solo cuando
  `stderr` es una terminal real y no está seteada la variable `NO_COLOR`.

Ejemplo en CI:

```bash
FI_JIRA_SITE=https://tuempresa.atlassian.net \
FI_JIRA_EMAIL=bot@tuempresa.com \
FI_JIRA_API_TOKEN="$JIRA_TOKEN_SECRETO" \
fi-jira get WQM-136 --format json --quiet
```

## Integración con Claude Code

Este es el objetivo real del proyecto: que cuando en una conversación de
desarrollo se mencione un ticket (ej. "arreglá el bug de WQM-136"), el agente
ejecute `fi-jira get WQM-136` solo y use la descripción como contexto — sin que
nadie tenga que copiar/pegarla a mano.

La skill ya está en este repo, en
[`.claude/skills/jira-context/SKILL.md`](.claude/skills/jira-context/SKILL.md).
Claude Code no lee skills de otros repositorios automáticamente, así que hay
que copiarla a uno de estos dos lugares:

### Opción A — Skill personal (recomendado)

Queda disponible en **todos** tus proyectos, no solo en este:

```bash
mkdir -p ~/.claude/skills
cp -r .claude/skills/jira-context ~/.claude/skills/jira-context
```

### Opción B — Skill de un proyecto puntual

Si preferís que solo se active al trabajar en un proyecto específico (y de
paso versionarla para compartirla con el resto del equipo de ese proyecto):

```bash
mkdir -p /ruta/al/otro-proyecto/.claude/skills
cp -r .claude/skills/jira-context /ruta/al/otro-proyecto/.claude/skills/jira-context
```

y commiteá `.claude/skills/jira-context/` en ese proyecto.

### Sin clonar este repo (directo desde GitHub)

Si no tenés este repo clonado en la máquina donde querés instalar la skill,
la traés directo desde GitHub con un solo comando:

```bash
git clone --depth 1 https://github.com/mauritorales92/fi-jira-cli.git /tmp/fi-jira-cli-skill && \
  cp -r /tmp/fi-jira-cli-skill/.claude/skills/jira-context ~/.claude/skills/jira-context && \
  rm -rf /tmp/fi-jira-cli-skill
```

Cambiá el destino (`~/.claude/skills/jira-context`) por la ruta de un
proyecto puntual si preferís la Opción B en vez de la personal.

### Verificar que funciona

Abrí Claude Code en el proyecto donde instalaste la skill — tiene que ser una
sesión **nueva**, las skills disponibles se leen al arrancar — y mencioná un
ticket real en un pedido, por ejemplo:

```
Revisá los criterios de aceptación de WQM-136 antes de que arranquemos.
```

El agente debería correr `fi-jira get WQM-136` solo y contestar usando esa
descripción como contexto, sin que se lo pidas explícitamente ni le pegues vos
el texto del ticket. Si no pasa eso:

- Confirmá que `fi-jira` esté en el `PATH` de esa sesión (`fi-jira --version`).
- Confirmá que la skill haya quedado bien copiada (tiene que existir el
  archivo `SKILL.md`, no alcanza con la carpeta vacía).
- Confirmá que el CLI ya esté configurado (`fi-jira auth status`) — la skill no
  configura nada por vos, solo lo *usa*.

Si más adelante cambian los exit codes o el comportamiento del CLI, actualizá
la skill repitiendo el `cp -r` desde este repo — no hay sincronización
automática entre esta copia y la de `~/.claude/skills/` o la de otros
proyectos.

## Exit codes

| Code | Significado |
|---|---|
| `0` | OK |
| `1` | Error genérico / inesperado |
| `2` | Uso inválido (argumento/opción/formato incorrecto, configuración faltante o corrupta, o Jira rechazó los datos de `edit` con 400) |
| `3` | Credenciales inválidas o expiradas |
| `4` | Ticket no encontrado o sin permiso para verlo/editarlo |
| `5` | Error de red o timeout |

Los errores propios del CLI (config/credenciales, validación, respuestas de
Jira) se imprimen en stderr con el prefijo `fi-jira:`, y cuando hay una acción
concreta para resolverlo (ej. renovar el token) se agrega como una segunda
línea. Los errores de uso inválido a nivel de comando (key/flag/comando
inexistente, ej. `fi-jira frobnicate`) los reporta Commander con su propio
formato (`error: ...`) — igual siempre van a stderr con exit code `2`.

## Troubleshooting

**`fi-jira: Falta configurar: site, email.`**
Corré `fi-jira config set site <url>` y `fi-jira config set email <email>`.

**`fi-jira: No hay un API token configurado.`**
Corré `fi-jira auth login`.

**`fi-jira: Credenciales inválidas (401)...` (exit code 3)**
El token es incorrecto o expiró. Corré `fi-jira auth login` de nuevo para
generarlo/pegarlo otra vez — no hace falta tocar ningún archivo a mano.

**`get` devuelve "no encontrado" (exit code 4) pero estás seguro de que el ticket existe**
Jira Cloud devuelve **404** tanto para "ticket inexistente" como para "sin
permiso" *y también* para "token expirado" en este endpoint en particular (no
distingue los tres casos, a diferencia de otros endpoints). Antes de asumir que
la key está mal, corré `fi-jira auth status` — si eso también falla, el problema
es el token, no el ticket.

**`auth status`/`auth login` fallan con "no encontrado" (exit code 2) y el token es correcto**
Revisá la URL configurada: `fi-jira config get site`. Un site mal escrito da 404
en vez de un error de autenticación.

**`edit` falla con "Jira rechazó los datos enviados (400)..." (exit code 2)**
Algún campo no cumple lo que espera Jira — el caso más común es un `--summary`
con salto de línea (tiene que ser una sola línea). El mensaje de error suele
incluir el detalle que devuelve Jira sobre qué campo rechazó.

**`edit` falla con "Sin permiso (403)..." (exit code 4)**
Tu usuario no tiene permiso de edición sobre ese ticket/proyecto en Jira,
aunque sí pueda verlo con `get`. Consultá a un administrador de Jira.

**El archivo de configuración o de credenciales quedó corrupto**
Los mensajes de error (`...tiene un JSON inválido...`) indican la ruta exacta del
archivo. Podés corregirlo a mano o simplemente borrarlo y volver a correr
`fi-jira config set ...` / `fi-jira auth login`.

**`auth login: no se detectó una terminal interactiva` (exit code 2)**
Pasa al correr `auth login` sin `--token` en un script/CI, donde no hay terminal
para el prompt oculto — el CLI corta al toque en vez de quedarse esperando
input. Usá `fi-jira auth login --token <TOKEN>`, o seteá `FI_JIRA_API_TOKEN`
como variable de entorno directamente (sin pasar por `auth login`).

**Error de red / timeout (exit code 5)**
Revisá la conectividad a internet y que `fi-jira config get site` apunte a la URL
correcta de tu instancia. Los requests tienen un timeout de 15 segundos.

## Desarrollo

```bash
npm run typecheck   # tsc --noEmit
npm run lint        # eslint
npm run format      # prettier --write
npm test            # node --test (build + suite completa)
npm run build       # compila src/ a dist/
```

## Seguridad

Ver [SECURITY.md](SECURITY.md).
