# fi-jira-cli — Plan de desarrollo

> CLI para obtener la descripción y contexto de un ticket de Jira Cloud (ej. `WQM-136`),
> pensado para integrarse como *skill* de Claude Code: cuando en una tarea de desarrollo
> se referencia un ticket, el agente ejecuta el CLI y obtiene el contexto automáticamente.

**Fecha:** 2026-07-02 · **Estado:** planificación

---

## 1. Objetivo y alcance

### v1 (MVP)
- Comando principal: `fi-jira get <TICKET-KEY>` → imprime resumen, descripción, estado,
  tipo, asignado y labels del ticket en **Markdown** por stdout.
- Autenticación con **API token** (Basic Auth) — método simple para uso interno.
- Configuración persistente (site, email) + token guardado de forma segura.
- Salida alternativa `--format json` para consumo programático.
- Documentación de instalación, configuración e integración con skills.

### v2 (opcional, según necesidad)
- Autenticación **OAuth 2.0 (3LO)** según la doc de Atlassian (ver §4.2) — necesaria solo
  si el CLI se distribuye a todo el equipo como app instalable sin que cada usuario genere su token.
- Incluir comentarios del ticket (`--comments`), subtareas y links a otros issues.
- Búsqueda por JQL (`fi-jira search "project = WQM AND status = 'In Progress'"`).

### Fuera de alcance
- Crear/editar tickets (el CLI es de **solo lectura**, scope mínimo).
- Jira Server/Data Center (solo Jira **Cloud**).

---

## 2. Decisiones técnicas

| Decisión | Elección | Justificación |
|---|---|---|
| Lenguaje | **Node.js + TypeScript** | Coherente con el ecosistema del equipo (mayoría de proyectos en Node); npm facilita distribución interna. |
| Framework CLI | **commander** | Liviano, estándar de facto; oclif sería sobredimensionado para un solo comando. |
| HTTP | `fetch` nativo (Node ≥ 18) | Sin dependencias extra. |
| API Jira | **REST API v3** (`/rest/api/3/issue/{key}`) | Versión actual; ver observación sobre ADF en §8. |
| Config | `~/.config/fi-jira/config.json` (XDG) | Precedencia: flags > variables de entorno > archivo. |
| Secretos | Archivo con permisos `600`; alternativa: macOS Keychain vía `security` | Nunca en argv ni en logs. |
| Distribución | **Repo git interno + `npm install -g git+<url>`** (o `npm link` en desarrollo) | Decidido en Fase 8. Cero infraestructura nueva que mantener (a diferencia de un registry npm privado, sobredimensionado para una sola CLI de uso interno con pocos usuarios); el equipo ya tiene acceso a git interno (se ve en los demás proyectos de la organización); el script `prepare` ya deja el build automático al instalar desde git, sin pasos manuales extra. Se descartó un binario con `pkg`: no hay beneficio real porque el equipo ya tiene Node.js en todas las máquinas (es la pila del resto de los proyectos), así que eliminar esa dependencia no resuelve nada, y sí suma una herramienta de build más para mantener. |
| Módulos | **ESM** (`"type": "module"`, `module`/`moduleResolution: NodeNext`) | `commander@15` (última mayor) es ESM-only (sin build CJS), lo que forzó la decisión. Node 18+ soporta ESM de sobra; es además la dirección del ecosistema. Imports relativos requieren extensión `.js`. |
| Prompt oculto | **`@inquirer/prompts`** (función `password`) | Enmascarar input de forma correcta cross-terminal (backspace, Ctrl+C, restaurar echo) es complejo de hacer a mano; la librería es modular (se importa solo `password`, no todo inquirer) y ESM-nativa. |
| HTTP | `fetch` nativo + `AbortSignal.timeout()` | Ambos disponibles como globals desde Node 18+ sin dependencias extra (confirmado en `src/lib/jira-client.ts`). |

---

## 3. Diseño del CLI

```
fi-jira config set site https://fintechinnovacion.atlassian.net
fi-jira config set email mtorales@fintechinversiones.com.py
fi-jira auth login              # pide el API token (input oculto) y lo guarda seguro
fi-jira auth status             # verifica credenciales contra /rest/api/3/myself
fi-jira get WQM-136             # salida Markdown (default)
fi-jira get WQM-136 --format json
fi-jira get WQM-136 --comments  # v2
fi-jira --help / --version
```

### Contrato de salida (Markdown, default)

```markdown
# WQM-136: <summary>

- **Tipo:** Story · **Estado:** In Progress · **Prioridad:** High
- **Asignado:** <nombre> · **Reporter:** <nombre>
- **Labels:** backend, pagos

## Descripción
<descripción convertida de ADF a Markdown>
```

### Convenciones (mejores prácticas CLI — clig.dev)

- **stdout = datos, stderr = mensajes** (progreso, warnings, errores). Un skill/pipe solo consume stdout.
- **Exit codes definidos:** `0` ok · `1` error genérico · `2` uso inválido · `3` auth inválida/expirada · `4` ticket no encontrado o sin permiso · `5` error de red/timeout.
- Errores **accionables**: "401 Unauthorized → ejecutá `fi-jira auth login` para renovar el token".
- Sin prompts interactivos cuando no hay TTY (modo no interactivo para uso por agentes).
- Timeout de red explícito (ej. 15 s) con mensaje claro.
- `--format json` estable y versionado para consumo por máquinas.
- Validar el formato del key (`^[A-Z][A-Z0-9]+-\d+$`) antes de llamar a la API.

---

## 4. Autenticación

### 4.1 API token + Basic Auth (v1 — recomendado)

1. El usuario genera un token en <https://id.atlassian.com/manage-profile/security/api-tokens>.
2. `fi-jira auth login` lo solicita (input oculto) y lo guarda en `~/.config/fi-jira/credentials.json` con permisos `600`.
3. Requests: `Authorization: Basic base64(email:api_token)` directo contra
   `https://<site>.atlassian.net/rest/api/3/issue/{key}`.
4. **Renovación (token vencido o rotado):** correr `fi-jira auth login` de nuevo — vuelve a
   preguntar el token por prompt oculto y sobrescribe el guardado. Nunca hay que editar
   archivos a mano ni hardcodear el valor en ningún lado; ver observaciones 11/14 en §6.

Variables de entorno soportadas (override, útil en CI): `FI_JIRA_SITE`, `FI_JIRA_EMAIL`, `FI_JIRA_API_TOKEN`.

### 4.2 OAuth 2.0 (3LO) (v2 — según [doc de Atlassian](https://developer.atlassian.com/cloud/confluence/oauth-2-3lo-apps/#3-2-construct-the-request-url))

Flujo *authorization code* con app registrada en [developer.atlassian.com](https://developer.atlassian.com/console/myapps/):

1. **URL de autorización:** `https://auth.atlassian.com/authorize` con
   `audience=api.atlassian.com`, `client_id`, `scope=read:jira-work offline_access`,
   `redirect_uri`, `state` (anti-CSRF, aleatorio), `response_type=code`, `prompt=consent`.
2. El CLI abre el navegador y levanta un server local efímero (`http://localhost:<puerto>/callback`) para capturar el `code`.
3. **Intercambio de token:** `POST https://auth.atlassian.com/oauth/token` con `client_id`, `client_secret`, `code`, `redirect_uri`.
4. **Obtener cloudid:** `GET https://api.atlassian.com/oauth/token/accessible-resources` (Bearer token).
5. **Requests a la API:** `https://api.atlassian.com/ex/jira/{cloudid}/rest/api/3/issue/{key}`.
6. **Refresh:** con `offline_access` se recibe *refresh token* rotativo (expira a los 90 días de inactividad); renovar con `grant_type=refresh_token`.

**Scope mínimo:** `read:jira-work` (solo lectura — principio de menor privilegio).

---

## 5. Fases y checklist

### Fase 0 — Setup del proyecto ✅ (2026-07-02)
- [x] `git init` + `.gitignore` (node_modules, dist, `*.local`, credenciales)
- [x] `npm init` + TypeScript + tsconfig estricto (`strict`, `noUncheckedIndexedAccess`)
- [x] ESLint (flat config, `typescript-eslint` + `eslint-config-prettier`) + Prettier (`singleQuote`, `trailingComma: all`) — mismas convenciones que `better-api-backoffice`
- [x] Estructura: `src/commands/` (get, config, auth — stubs wireados a Commander, cada uno imprime "no implementado (Fase N)" y sale con código 1) + `src/index.ts`. `src/lib/` se crea recién en Fase 1/2/3 con contenido real, para no dejar módulos vacíos.
- [x] `bin` en package.json → `fi-jira` ejecutable — verificado con `npm link`: `fi-jira --help`, `fi-jira --version` y el enrutamiento de subcomandos funcionan como binario global real.

Verificación realizada: `npm run typecheck`, `npm run lint`, `npm run format:check` y `npm run build` corren limpios; `node dist/index.js` y el binario linkeado (`fi-jira`) responden correctamente.

### Fase 1 — Configuración y autenticación (API token) ✅ (2026-07-02)
- [x] Módulo de config (`src/lib/config.ts`): lee/escribe `~/.config/fi-jira/config.json` (respeta `XDG_CONFIG_HOME`), precedencia env > archivo, valida `site` (URL https) y `email` (formato) antes de guardar, normaliza barra final del site.
- [x] Módulo de credenciales (`src/lib/auth.ts`): lee/escribe `~/.config/fi-jira/credentials.json` (solo `apiToken`), precedencia `FI_JIRA_API_TOKEN` > archivo, permisos `600` forzados con `chmodSync` explícito (por si el archivo ya existía con otro modo).
- [x] Cliente mínimo (`src/lib/jira-client.ts`): `resolveJiraSettings()` combina config+credenciales; `getMyself()` llama `/rest/api/3/myself` con Basic Auth, timeout de 15s, y mapea 401/403/404/429/red a errores tipados (`JiraApiError`, `JiraNetworkError`). Sienta la base para el cliente de Fase 2.
- [x] `fi-jira config set|get|list` — probado: normalización, clave inválida (exit 2), site sin https (exit 2).
- [x] `fi-jira auth login`: prompt oculto vía `@inquirer/prompts`; soporta `--token <valor>` para uso no interactivo/scripts; detecta ausencia de TTY y falla con mensaje accionable (exit 2) en vez de colgarse — importante porque un agente/skill nunca debería quedar esperando un prompt.
- [x] `fi-jira auth status`: valida contra `/rest/api/3/myself` y muestra el usuario autenticado.
- [x] Token nunca aparece en logs/errores — auditado: ningún mensaje interpola `apiToken` ni el header `Authorization`; `config list`/`config get` solo tocan `config.json` (site/email), nunca `credentials.json`.

Verificación realizada (con `HOME` aislado y, para las respuestas HTTP, un servidor Jira simulado local — sin tocar credenciales reales): los 5 exit codes del contrato (`0` éxito, `2` config/uso inválido, `3` credenciales rechazadas por Jira, `5` error de red) se ejercitaron end-to-end y se comportaron como lo diseñado. `typecheck`, `lint`, `format:check` y `build` corren limpios.

**Validado además contra la instancia real** (`https://fintechinnovacion.atlassian.net`, cuenta `mtorales@fintechinversiones.com.py`): `auth login --token <token real>` y `auth status` autentican correctamente ("Autenticado como Mauricio Torales"). En el proceso se detectó y corrigió un bug real de mapeo de errores (ver observación 9) gracias a que el primer intento de site fue incorrecto y devolvió 404 — quedó cubierto tanto el camino feliz como un caso de error real, no solo sintético.

### Fase 2 — Cliente Jira y comando `get` ✅ (2026-07-03)
- [x] Cliente HTTP (`getIssue()` en `src/lib/jira-client.ts`): reutiliza `jiraFetch()` de Fase 1; agrega `retryAfterSeconds` a `JiraApiError`, leído del header `Retry-After` en 429 e incluido en el mensaje.
- [x] `fi-jira get <KEY>`: fetch de `issue/{key}` con `fields=summary,description,status,issuetype,priority,assignee,reporter,labels`.
- [x] Validación del formato del key (`^[A-Z][A-Z0-9]+-\d+$`) antes del request — además normaliza a mayúsculas (`wqm-136` → `WQM-136`) para tolerar cómo un agente/skill probablemente extraiga la key de texto libre.
- [x] `--format json`: contrato propio del CLI (`key`, `summary`, `status`, `issueType`, `priority`, `assignee`, `reporter`, `labels`, `description`), no el JSON crudo de Jira. `description` usa el mismo extractor de texto plano que el Markdown (`src/lib/adf.ts`, ver Fase 3).
- [x] Extractor básico de texto plano desde ADF (`adfToPlainText`) para poder mostrar algo legible en la descripción ya en esta fase — deliberadamente sin preservar formato (negrita, listas, code blocks); la conversión fiel a Markdown sigue siendo Fase 3.
- [x] Exit codes propios de `get` (distintos de los de `auth`, ver observación 13): `401`→3, `403`/`404`→4, resto→5, config/credenciales faltantes→2.

**Validado contra el ticket real que motivó el proyecto:**
```
$ fi-jira get WQM-136
# WQM-136: [backend] Crear recurso para fechas de sorteo en TREXWS
- **Tipo:** Subtarea · **Estado:** Finalizada · **Prioridad:** Alta
- **Asignado:** Mauricio Torales · **Reporter:** Nicolás Olmedo
## Descripción
Se implementó un nuevo recurso en TREXWS...
```
También probado: `--format json`, normalización de key en minúsculas, key con formato inválido (exit 2), `--format` desconocido (exit 2), ticket inexistente (exit 4), y credenciales inválidas vía `get` (ver observación 13).

### Fase 3 — Conversión ADF → Markdown ✅ (2026-07-03)
- [x] **Spike resuelto:** parser ADF propio, no `expand=renderedFields`+turndown. Se hizo el spike empíricamente contra el ADF real de WQM-136 (headings, codeBlock, bulletList, panel, strong/code marks, media) en vez de solo en teoría — confirmó que el esquema necesario es chico y bien acotado. Ganó la opción propia por: cero dependencias nuevas, una sola capa de traducción (ADF→MD directo, no ADF→HTML→MD), y el schema ADF es estable/documentado mientras que el HTML renderizado por Jira es interno y puede cambiar sin aviso.
- [x] `adfToMarkdown()` (reemplaza el `adfToPlainText` de Fase 2) en `src/lib/adf.ts`: headings (1-6), listas (bullet/ordered, con `attrs.order` custom, un nivel de anidamiento), codeBlock (con `attrs.language` si está), blockquote, panel (→ blockquote con emoji según `panelType`), tablas, marks (strong/em/code/strike/link), mention/emoji, hardBreak, media/mediaInline/mediaSingle (→ placeholder `📎 archivo`, sin descargar el adjunto — fuera de alcance), inlineCard/blockCard/embedCard (→ link).
- [x] Fallback: nodo de tipo desconocido → recursa a sus `content` hijos igual (rescata el texto interno) en vez de perderlo o tirar; `adfToMarkdown` entero envuelto en `try/catch` → `''` ante cualquier error. Probado con input inválido (`null`, `undefined`, string, number, `content` no-array) y con un tipo de nodo inventado mezclado entre nodos válidos — nunca rompe.
- [x] Descripción vacía/null → `adfToMarkdown` devuelve `''`, `get.ts` lo convierte a "_Sin descripción._" (sin cambios respecto a Fase 2).
- [x] `--format json` usa la misma conversión a Markdown (antes usaba texto plano) — una sola fuente de verdad para el contenido de la descripción en ambos formatos.

**Bug real encontrado y corregido:** marks (negrita, etc.) sobre texto con espacio al borde generaban Markdown inválido — ej. `usuario** "caproni_web_qr"**` en vez de `usuario **"caproni_web_qr"**`. CommonMark no abre `**`/`*` si el delimitador queda pegado a un espacio, así que un nodo de texto como `" texto"` con mark `strong` no puede envolverse directo (`"** texto**"` no abre negrita en un renderer estricto). Fix: `applyMarks` ahora separa espacios de borde, los deja afuera de los delimitadores, y solo envuelve el contenido sin espacios. Confirmado con el ticket real (dos casos exactos de este bug) y no se hubiera detectado sin probar contra datos reales con ese patrón.

Verificado además con casos sintéticos (`orderedList` con `order` custom, tabla con header, link mark) — todos correctos. `typecheck`, `lint`, `format:check` y `build` corren limpios.

### Fase 4 — UX, errores y robustez ✅ (2026-07-02)
- [x] **Exit codes según tabla de §3:** además de los ya cubiertos en Fases 1-2, se corrigió un bug
  real (ver observación 15) donde los errores de uso propios de Commander (comando desconocido,
  argumento faltante, opción desconocida) salían con exit code 1 en vez de 2. `index.ts` ahora
  llama `program.exitOverride()` antes de registrar los subcomandos y mapea cualquier
  `CommanderError` no-cero a exit code 2 en el catch de `parseAsync` (los `exitCode === 0`, de
  `--help`/`--version`, se dejan pasar tal cual).
- [x] **Mensajes de error accionables en stderr:** nuevo `src/lib/output.ts` con
  `printError`/`printHint`/`reportCommonJiraError`, compartido entre `get.ts` y `auth.ts`, que
  elimina la duplicación de las ramas de error de config/credenciales/red. De paso quedaron
  cubiertos dos huecos que existían desde Fases 1-2: `InvalidConfigFileError`/
  `InvalidCredentialsFileError` (JSON corrupto en `config.json`/`credentials.json`) ahora se
  reportan con el prefijo `fi-jira:` y exit code 2 consistente en los tres comandos (antes caían
  al catch genérico de `index.ts` sin prefijo y con exit code 1); y los errores de red
  (`JiraNetworkError`) ahora incluyen una sugerencia ("revisá tu conexión... confirmá el site con
  `fi-jira config get site`") en vez de solo el mensaje crudo.
- [x] **`--quiet`/`-q`:** opción global en `program`, leída en cada subcomando vía
  `command.optsWithGlobals()` (no vía `program.opts()`, para que funcione sin importar en qué
  posición del comando se pase la flag). Suprime confirmaciones informativas (`config set`,
  `auth login`, `auth status`) sin afectar nunca los errores ni los comandos cuya salida ES el
  dato pedido (`get`, `config get`, `config list`).
- [x] **Detección de TTY (color, no spinner):** `src/lib/output.ts` colorea en rojo el prefijo
  `fi-jira:` de los errores —tanto los propios como los nativos de Commander, vía
  `configureOutput({ outputError })`— solo cuando `process.stderr.isTTY` es `true` y no está
  seteado `NO_COLOR`; sin dependencias nuevas (códigos ANSI crudos). La salida de datos de `get`
  (Markdown/JSON) nunca se colorea, ni siquiera en TTY, para no romper el contrato "stdout =
  datos" de §3. No se agregó spinner: no hay ninguna operación de larga duración que lo
  justifique (un solo `fetch` con timeout de 15s) — la misma detección de TTY serviría para
  gatearlo si hiciera falta en el futuro.
- [x] **`--help` con ejemplos:** bloque "Ejemplos" en el `--help` raíz (flujo completo
  config → auth → get) y en `get --help` (variantes de formato + tabla de exit codes).
  `--version` ya funcionaba desde la Fase 0.

Verificado exhaustivamente con `HOME` aislado + un servidor Jira simulado local (mismo enfoque que
Fase 1, implementado en esta sesión con Node `http` puro, sin dependencias): los 6 exit codes de
la tabla (`0,1,2,3,4,5`) se ejercitaron end-to-end para `get`, `auth status` y `auth login`,
incluyendo casos nuevos que Fases 1-2 no habían cubierto (comando desconocido, argumento
faltante, `config.json`/`credentials.json` con JSON corrupto, las 6 combinaciones de `--quiet`
sobre comandos con/sin salida informativa, color con/sin TTY vía `script -q` y respeto de
`NO_COLOR`). Se confirmó además que el flujo real contra `WQM-136` (instancia real de Jira) sigue
funcionando sin cambios de comportamiento tras el refactor. `typecheck`, `lint`, `format:check` y
`build` corren limpios.

### Fase 5 — Tests ✅ (2026-07-02)
- [x] **Test runner: `node:test` + `node:assert/strict` nativos de Node, cero dependencias nuevas**
  (coherente con la línea de la Fase 0/§2 de minimizar dependencias). Los tests se escriben en
  `.ts` junto al código que prueban (`src/lib/*.test.ts`), se compilan con el `tsc` normal (ya
  incluidos por el glob `src/**/*.ts` de `tsconfig.json`, sin config nueva) y corren contra el
  `dist/` compilado. Scripts nuevos: `pretest` (`npm run build`) y `test`
  (`node --test "dist/**/*.test.js"`).
- [x] **Refactors mínimos para poder testear (sin cambiar comportamiento):**
  `src/lib/issue-key.ts` (nuevo) extrae `isValidIssueKey`/`normalizeIssueKey`, antes inline y
  privado en `get.ts`, para poder testear la validación de keys de forma aislada;
  `getMyself`/`getIssue` en `jira-client.ts` aceptan un `timeoutMs?` opcional (default: el mismo
  de siempre, 15s) para poder ejercitar el timeout con un valor de milisegundos en vez de
  segundos reales.
- [x] **Unit tests de `adfToMarkdown`** (`src/lib/adf.test.ts`, 20 casos): headings (con
  clamping 1-6), las 5 marks, listas (bullet/ordered con `order` custom, anidamiento),
  codeBlock, blockquote, panel (los 5 `panelType` + fallback), tabla, mention/emoji, hardBreak,
  media/mediaInline/mediaSingle, cards, nodo desconocido (fallback y rescate de texto en medio de
  nodos válidos), inputs inválidos, contenido malformado en profundidad (ver bug encontrado
  abajo), y una fixture combinada modelada sobre la estructura real validada en la Fase 3
  (heading + bulletList + panel + codeBlock + marks) — no se usó el ADF real de WQM-136 tal cual
  porque su contenido es información interna de negocio (SQL, nombres de tablas/usuarios reales)
  y no corresponde versionarlo en fixtures de test de una herramienta de uso general.
- [x] **Unit tests de config/credenciales/keys:** `src/lib/config.test.ts` (11 casos: claves
  válidas, `XDG_CONFIG_HOME`, archivo ausente/corrupto, validación de site/email, precedencia
  env>archivo, `MissingConfigError` con el detalle de claves faltantes) y
  `src/lib/auth.test.ts` (5 casos: token ausente/presente, precedencia env>archivo, permisos 600,
  JSON corrupto) — ambos con un `beforeEach`/`afterEach` que aísla `XDG_CONFIG_HOME` en un
  directorio temporal (`mkdtempSync`) y restaura el entorno real al final, sin tocar nunca
  `~/.config/fi-jira/`. `src/lib/issue-key.test.ts` (3 casos) cubre la normalización y el
  regex de validación, incluyendo el caso límite de una key de proyecto de 1 sola letra
  (`X-1`, rechazada — coincide con la regla real de Jira de 2+ caracteres).
- [x] **Tests del cliente con mocks HTTP** (`src/lib/jira-client.test.ts`, 10 casos): 401, 403,
  404, 429 con `Retry-After` (verifica `retryAfterSeconds` y el mensaje), 429 sin `Retry-After`,
  500 (mensaje genérico), 200 (`getMyself` y `getIssue`), conexión rechazada, y timeout — este
  último posible sin esperar 15s reales gracias al `timeoutMs` inyectable. Se usa un servidor
  HTTP real (`node:http`, puerto efímero vía `listen(0)`) en vez de mockear `fetch`, para
  ejercitar el comportamiento real de headers/abort/conexión y no solo la lógica interna.
- [x] **Test de humo end-to-end** (`src/smoke.test.ts`): no corre en `npm test` por defecto
  (usa `{skip: ...}` de `node:test`) — se salta a menos que se exporte
  `FI_JIRA_RUN_SMOKE_TEST=1` junto con `FI_JIRA_SITE`/`FI_JIRA_EMAIL`/`FI_JIRA_API_TOKEN` reales
  (pensado para correrlo manualmente o desde credenciales de CI, como pedía el checklist).
  Validado en ambos modos: sin las variables (se salta, `npm test` sigue en verde) y con las
  variables reales de esta cuenta (pasa contra `WQM-136`, ~1s).

**Bug real encontrado por los tests (no sintético — lo destapó escribir el test de `hardBreak`,
no una revisión manual):** los saltos de línea "duros" de Jira (Shift+Enter, nodo ADF
`hardBreak`) nunca llegaban a producir un salto real en el Markdown final. `renderNode` los
renderizaba correctamente como `'  \n'` (dos espacios + salto, la sintaxis de CommonMark para
forzar un salto de línea dentro de un párrafo), pero la limpieza de espacios de fin de línea que
corre al final de `adfToMarkdown` (`.replace(/[ \t]+\n/g, '\n')`, pensada para higienizar
espacios incidentales de otros nodos) le borraba esos dos espacios igual que a cualquier otro
espacio "de sobra", dejando un `\n` simple — que en Markdown estricto es un salto de línea suave
(se renderiza como si no existiera, el texto queda corrido). No se notó en la Fase 3 porque la
verificación fue visual, contra texto plano en la terminal (donde un `\n` simple ya se ve como
salto de línea) y porque el ticket real usado como referencia aparentemente no tenía ningún
`hardBreak` en un lugar donde el defecto se notara a simple vista. Fix en `src/lib/adf.ts`:
`hardBreak` ahora renderiza un marcador interno (`HARD_BREAK_MARKER`, sin espacios/tabs/saltos de
línea en su composición, así ninguna limpieza posterior lo toca) que recién se materializa como
`'  \n'` al final de `adfToMarkdown`, después de que corrieron todas las limpiezas. Confirmado
además contra `WQM-136`: con el fix aplicado, el `get` real ahora muestra un salto de línea donde
antes el texto quedaba pegado.

Verificado con la suite completa: `npm run typecheck`, `lint`, `format:check` y `test` (49
tests + 1 smoke test saltado por defecto, ~200ms) corren en verde; el test de humo se corrió
además con las credenciales reales para confirmar que el camino "no saltado" funciona de
verdad y no solo el `skip`. Se re-confirmó manualmente `fi-jira get WQM-136` contra la instancia
real después del fix de `hardBreak` para asegurar que no cambió nada más en la salida.

### Fase 6 — Documentación ✅ (2026-07-02)
- [x] **`README.md`**: requisitos, instalación (`npm install` + `npm link` — sin URL de
  repositorio propia todavía porque no hay remote configurado ni se resolvió la Fase 8, así que
  se documentó como "cloná este repo" genérico), generación del API token, configuración inicial
  (`config set` + `auth login` + `auth status`), uso (`get` en Markdown y JSON, resto de
  comandos, opciones globales), uso no interactivo (env vars, `--token`, `--quiet`, contrato
  stdout/stderr, color condicionado a TTY/`NO_COLOR`), tabla de exit codes, troubleshooting
  (un caso por cada error real cubierto en Fases 1-5, incluyendo la ambigüedad 401/403/404 del
  endpoint de issues de la observación 13) y comandos de desarrollo.
- [x] **`SECURITY.md`**: ubicación exacta del archivo de credenciales y sus permisos `600`,
  orden real de resolución del token (env var → archivo; `--token` aclarado explícitamente como
  *input* de `auth login`, no como una tercera fuente consultada en cada request, para no
  confundir a quien lea rápido), qué acceso da el token (Basic Auth con los mismos permisos de
  la cuenta — no OAuth con scopes acotados — aunque el CLI en sí solo hace `GET`), pasos de
  rotación/revocación con el link a Atlassian, y recomendaciones (preferir el prompt interactivo
  sobre `--token` para no dejar el valor en el historial de la shell ni en `ps`).

Ambos documentos se redactaron revisando el `--help` real de cada comando (`fi-jira --help`,
`get --help`, `auth --help`, `auth login --help`, `config --help`) contra el binario compilado
en vez de confiar en la memoria de fases anteriores, y se corrigieron dos imprecisiones detectadas
en una relectura antes de darlos por terminados: (1) el README decía que *todos* los errores
llevan el prefijo `fi-jira:`, pero los errores de uso de Commander (comando/opción desconocidos)
usan el formato nativo `error: ...` de la librería, no el nuestro — aclarado; (2) la entrada de
troubleshooting sobre correr `auth login` sin TTY decía "se queda pidiendo el token", lo cual
contradice el diseño real (corta al toque con un mensaje, no se cuelga) — reescrita para
reflejar el comportamiento real. No se tocó código en esta fase.

### Fase 7 — Integración con skill de Claude Code ✅ (2026-07-02)
- [x] **Skill creada en `.claude/skills/jira-context/SKILL.md`** (dentro de este mismo repo, no
  en una carpeta `skills/` separada — así se puede copiar tal cual, sin restructurar, a
  `~/.claude/skills/` o al `.claude/skills/` de otro proyecto). Formato confirmado contra skills
  reales instaladas en esta máquina (`~/.claude/plugins/marketplaces/.../SKILL.md`) antes de
  escribirla, no asumido del borrador original. Elaborada sobre el borrador del plan: agrega los
  exit codes `2` y `5` que el borrador no cubría (solo tenía 3 y 4), corrige el patrón de key al
  regex real (`^[A-Z][A-Z0-9]+-\d+$`, no `[A-Z]+-\d+`), y agrega instrucciones de tono (no
  mostrarle al usuario la salida cruda/exit codes, reusar contexto ya obtenido en la misma
  conversación, no bloquearse si falla — el contexto de Jira ayuda pero no es un requisito).
- [x] **Instalada además como skill personal** (`~/.claude/skills/jira-context/`, copiada desde
  este repo) — queda activa para cualquier proyecto desde la próxima sesión nueva de Claude Code
  en esta máquina, no solo para este repositorio.
- [x] **Documentado en el README** (nueva sección "Integración con Claude Code"): las dos
  opciones de instalación (personal vs. por proyecto, con los comandos `cp -r` exactos), y cómo
  verificar que funciona en una sesión nueva.
- [x] **Probado el flujo, con un resultado importante: no se puede validar el auto-disparo
  dentro de la misma sesión.** Se hicieron dos pruebas con sub-agentes (`Agent`, en esta misma
  conversación, después de instalar la skill en `~/.claude/skills/`):
  1. Se le pidió a un sub-agente "revisá los criterios de aceptación de WQM-136 antes de que
     sigamos" (sin mencionar el CLI ni la skill). Devolvió correctamente el contenido real de
     WQM-136 (igual a lo que devuelve `fi-jira get WQM-136` — endpoint, INSERTs, procedimiento
     PL/SQL, sección de pruebas) y, de yapa, señaló con precisión una limitación real (ver abajo).
     En un primer momento esto pareció confirmar que la skill disparó sola — pero el sub-agente
     corrió con working directory dentro de *este mismo repo* (`fi-jira-cli`), con el código
     fuente del CLI a mano, así que pudo haber llegado al mismo resultado investigando el repo
     por su cuenta (leer `jira-client.ts`, deducir el comando, correrlo) sin necesidad de la
     skill. Quedaba ambiguo.
  2. Para sacarme la duda, se le preguntó directo a un sub-agente nuevo (sin ejecutar ninguna
     herramienta): "¿tenés disponible una skill llamada jira-context en tu lista de skills
     invocables?". Respuesta: **No** — no la tenía. Esto confirma que instalar el archivo en
     `~/.claude/skills/` a mitad de una sesión **no la agrega retroactivamente** a la lista de
     skills de los sub-agentes de esa misma sesión (ni de la sesión principal): la lista se arma
     al arrancar. Con este dato, la prueba (1) queda explicada del todo por la segunda hipótesis
     (el agente investigó el repo por su cuenta), no por la skill.

  **Conclusión:** el contenido de la skill está verificado (la prueba (1) confirma que las
  instrucciones, seguidas al pie de la letra, producen el resultado correcto), y el archivo está
  instalado en el lugar correcto — pero el disparo automático en una conversación real **no
  se pudo demostrar desde esta sesión**, porque eso requiere una sesión de Claude Code
  genuinamente nueva (algo que el usuario puede probar en un momento, pero que este agente no
  puede autoprovocarse). Documentado así de forma honesta en vez de asumir que la prueba (1)
  "probaba" el mecanismo cuando en realidad no lo hacía.

**Limitación real encontrada** (por el sub-agente de la prueba, no por revisión propia): `get`
pide un set fijo de campos (`summary, description, status, issuetype, priority, assignee,
reporter, labels`) y no incluye custom fields. Si algún proyecto de Jira tiene "Criterios de
Aceptación" (u otro dato relevante) en un customfield en vez de en la descripción, `fi-jira get`
hoy no lo trae. No se resolvió en esta fase (no estaba en el alcance de v1 — ver §1) pero queda
anotado como candidato a v2 si se vuelve un problema recurrente en el uso real.

### Fase 8 — Distribución ⚠️ (2026-07-02, parcial — ver pendiente al final)
- [x] **Decidido: repo git interno + `npm install -g git+<url>`** (o `npm link` para desarrollo
  local). Ver la fila nueva en la tabla de §2 para la justificación completa. Se descartaron el
  registry npm privado (infraestructura nueva sin necesidad real para una sola CLI de uso
  interno) y el binario con `pkg` (no resuelve nada que ya no esté resuelto — el equipo ya tiene
  Node.js en toda la pila de proyectos).
- [x] **Versionado semver + CHANGELOG:** `package.json` pasó de `0.1.0` a **`1.0.0`** (todo el
  alcance de v1 definido en §1 está implementado, probado y documentado — no queda nada
  "inestable" pendiente de las fases 0-7) y se agregó [`CHANGELOG.md`](CHANGELOG.md) con el
  formato [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/), resumiendo el contenido de
  la versión 1.0.0 a un nivel más alto que el detalle fase-por-fase de este documento. El README
  se actualizó para linkearlo y para agregar la alternativa de instalación
  `npm install -g git+<url>` (con placeholder explícito — todavía no hay una URL real, ver
  pendiente abajo).
- [ ] **(v2, sin hacer a propósito) Registrar app OAuth 3LO en developer.atlassian.com.** Sigue
  fuera de alcance de v1 (§1) y además requiere una acción que **no puede hacer un agente**:
  registrar la app implica loguearse a developer.atlassian.com con una cuenta de administrador y
  crear la app de forma interactiva en la consola web. Queda tal cual documentado en §4.2 para
  cuando el equipo decida distribuir el CLI como app única en vez de que cada dev genere su
  propio token.

**Pendiente real, no resuelto en esta sesión — necesita una decisión del usuario, no de un
agente:** este repo no tiene ningún commit ni remote configurado (se viene arrastrando desde la
Fase 0; confirmado de nuevo acá con `git log`/`git remote -v`). Sin al menos un commit no se
puede taguear `v1.0.0`, y sin un remote la instalación `npm install -g git+<url>` de arriba no le
sirve a nadie más que a quien tiene el repo local. No se hizo ningún commit ni push en esta fase
porque (a) commitear sin que el usuario lo pida explícitamente rompe la política de este agente, y
(b) el agente no puede inventar ni adivinar en qué servidor git interno debería vivir este repo.
Falta, cuando el usuario lo decida: `git add` + primer commit, decidir dónde hostearlo, `git
remote add` + push, y `git tag v1.0.0`.

---

## 6. Observaciones y riesgos

1. **API token ≠ OAuth 3LO.** La doc referenciada describe OAuth 2.0 (3LO), pero API token
   y OAuth son **dos métodos distintos y excluyentes por request**. Para un CLI interno donde
   cada dev puede generar su token, Basic Auth con API token es mucho más simple (sin app
   registrada, sin client_secret, sin refresh tokens). OAuth 3LO vale la pena solo si se
   distribuye como app única para todo el equipo — por eso queda en v2. Atlassian recomienda
   3LO para apps distribuibles; para herramienta interna el token es práctica aceptada.
2. **La descripción en API v3 viene en ADF** (Atlassian Document Format, un JSON de nodos),
   no en texto plano. La conversión a Markdown es el mayor riesgo técnico del proyecto —
   por eso la Fase 3 arranca con un spike. Alternativa de escape: `expand=renderedFields`
   devuelve HTML ya renderizado.
3. **Seguridad del token:** da acceso con los mismos permisos del usuario. Guardar con `600`,
   nunca loguearlo, documentar rotación. Los tokens de Atlassian pueden crearse con expiración —
   recomendarla en el README.
4. **Rate limits de Jira Cloud:** poco probable para este uso, pero manejar 429 + `Retry-After`
   desde el inicio cuesta poco.
5. **El CLI corre en contexto no interactivo** cuando lo invoca la skill: nada de prompts ni
   spinners en ese modo; los errores deben ser legibles por el agente (stderr claro + exit code).
6. **cloudid solo aplica a OAuth:** con API token se llama directo a `<site>.atlassian.net`;
   con OAuth se pasa por `api.atlassian.com/ex/jira/{cloudid}`. No mezclar ambas rutas.
7. **ESM forzado por `commander@15`:** la última mayor de `commander` no publica build CJS
   (`"type": "module"` puro, sin `exports` alternativo). Esto se descubrió recién al compilar
   en Fase 0 y llevó a migrar todo el proyecto a ESM (ver tabla de decisiones). Efectos prácticos
   a tener en cuenta en fases siguientes: los imports relativos necesitan extensión `.js`
   (aunque el archivo fuente sea `.ts`), y leer `package.json` para el `--version` requiere
   `createRequire(import.meta.url)` en vez de un `import` directo (evita la fricción de
   `import ... with { type: 'json' }`, cuya sintaxis varió entre versiones de Node 18/20/22).
8. **`tsconfig.json` necesita `"types": ["node"]` explícito.** Sin esa línea, `tsc` no resolvía
   los globals de Node (`process`, `console`) pese a tener `@types/node` instalado — probablemente
   por otros paquetes `@types/*` (de ESLint) hoisteados en el mismo `node_modules/@types`. Fijar
   `types` explícitamente también evita que tipos ambientales ajenos (de tooling) se filtren
   al código del CLI.
9. **Bug real encontrado al probar contra Jira real (no sintético):** `reportAuthError` (en `src/commands/auth.ts`) originalmente mapeaba *cualquier* `JiraApiError` a exit code 3 con el mensaje "ejecutá auth login para renovar el token" — al probar con una URL de site inexistente, Jira devolvió 404 y el CLI sugería erróneamente renovar el token cuando el problema real era la URL del site. Corregido: ahora el mensaje y exit code dependen del status (`401`→3 "renová el token", `403`→3 "consultá a un admin", `404`→2 "revisá `config set site`", resto→5). Este es exactamente el tipo de bug que las pruebas con servidor simulado (Fase 1 inicial) no detectan porque solo cubrían 200/401 — vale la pena tenerlo en cuenta para la Fase 5 (agregar un caso de test para 404 en `/myself`).
10. **`npm link` para probar el binario:** en esta máquina, una política de `allow-scripts` bloqueó
   el `prepare` (build automático) al correr `npm link`/`npm install`. No es un problema del
   proyecto sino de la política de scripts del entorno — si a algún miembro del equipo le pasa
   lo mismo, alcanza con correr `npm run build` manualmente una vez, o aprobar el script con
   `npm approve-scripts`.
11. **Sin valores hardcodeados — auditado explícitamente.** `resolveApiToken()` y `resolveConfig()`
   (en `src/lib/auth.ts` y `src/lib/config.ts`) no tienen ningún default embebido: el token
   *solo* puede llegar por `FI_JIRA_API_TOKEN`, por `~/.config/fi-jira/credentials.json`
   (escrito únicamente por `fi-jira auth login`), o por el flag `--token` pasado explícitamente
   en el momento de ejecución. Se verificó con `grep` que no hay ningún token, site o email
   hardcodeado en `src/`. El `.env` que existió brevemente en la raíz del proyecto (con el
   token real, para bootstrapping manual durante esta sesión) se eliminó una vez guardado
   correctamente vía `auth login` — nunca fue leído por el CLI mismo, solo se usó manualmente
   para extraer el valor y pasarlo por `--token`.
13. **`/rest/api/3/issue/{key}` no distingue 401 de 404 — a diferencia de `/myself`.** Probando
   `get` con un token inválido (vía `FI_JIRA_API_TOKEN` de prueba, sin tocar el token real),
   Jira devolvió **404**, no 401 — mientras que el mismo token inválido contra `/myself` sí da
   401 correctamente. Es decir, para el endpoint de issues, Jira colapsa "token inválido",
   "ticket inexistente" y "sin permiso" en un único 404 (probable medida anti-enumeración).
   Consecuencia práctica: `get` casi nunca va a mostrar exit code 3 aunque el token haya
   expirado — va a aparecer como exit code 4. Se ajustó el mensaje de `get` para mencionar
   explícitamente la posibilidad de token expirado y sugerir `auth login`/`auth status` como
   diagnóstico, ya que no hay forma de distinguir los tres casos por status code. Relevante
   dado que el token actual vence pronto (observación 14) — no extrañarse si en unas semanas
   `get` empieza a fallar con "ticket no encontrado" siendo en realidad el token vencido.
14. **El API token actual vence en menos de un mes (antes de ~2026-08-02, según lo indicado
   el 2026-07-02).** Cuando expire, `auth status`/`get` van a fallar con 401 (exit code 3) y
   el mensaje ya indica el remedio correcto: ejecutar `fi-jira auth login` de nuevo (prompt
   interactivo, sin tocar archivos ni variables de entorno a mano). No hace falta ningún
   cambio de código para la renovación — es el flujo normal ya implementado.
15. **Bug real (Fase 4): los errores de uso propios de Commander salían con exit code 1, no 2.**
   El contrato de exit codes (§3) pide `2` para "uso inválido" (comando desconocido, argumento
   faltante, opción desconocida, etc.), pero sin configuración adicional Commander llama a
   `this.error(msg, {code})` sin `exitCode` explícito, que internamente cae al default
   `exitCode = 1` — confirmado leyendo `node_modules/commander/lib/command.js` directamente, no
   solo por inferencia, y reproducido con el binario compilado (`fi-jira frobnicate`,
   `fi-jira get` sin key) antes del fix. Fix: `program.exitOverride()` en `index.ts`, llamado
   **antes** de registrar los subcomandos — importante porque `copyInheritedSettings` (el
   mecanismo interno de Commander para que un subcomando herede settings del padre) solo copia
   el `_exitCallback` al momento en que cada subcomando se crea; si `exitOverride()` se llama
   después de `registerConfigCommand`/`registerAuthCommand`/`registerGetCommand`, los
   subcomandos ya creados no lo heredan y siguen escapándose con `process.exit(1)` directo, sin
   pasar por nuestro catch. Con el orden correcto, Commander tira un `CommanderError` en vez de
   salir directo; el `catch` de `parseAsync` mapea cualquier `CommanderError` con
   `exitCode !== 0` a `2` (los casos `exitCode === 0`, de `--help`/`--version`, se dejan pasar
   tal cual, ya que Commander ya escribió la salida correspondiente antes de tirar el error).
16. **Bug real (Fase 5): los `hardBreak` de Jira no producían ningún salto de línea real en el
   Markdown final** — ver el detalle completo en la Fase 5 más arriba. Encontrado por un test
   unitario nuevo, no por revisión manual; es el ejemplo más claro hasta ahora de por qué vale
   la pena la Fase 5 aunque el CLI "ya funcionara" contra el ticket de referencia.
17. **`node --test <directorio>` no busca tests recursivamente como parece sugerir la doc a
   simple lectura.** Pasarle a `node --test` una ruta explícita que resuelve a un directorio
   (ej. `node --test dist`) no dispara un escaneo recursivo de ese árbol buscando archivos
   `*.test.js`: Node intenta resolver esa ruta como un módulo a importar directamente y, al ser
   un directorio, cae en `dist/index.js` (vía el campo `main` de `package.json` / convención de
   `index.js`) — que se "ejecuta como test" y falla, porque es el entrypoint del CLI, no un
   archivo de test. Se detectó porque el primer intento de `npm test` corrió el `--help` del CLI
   en vez de la suite. Fix: pasar el glob explícito entre comillas,
   `node --test "dist/**/*.test.js"` (comillas para que lo expanda Node y no el shell — algunos
   shells no tienen `**` recursivo habilitado por defecto en el modo no interactivo que usa
   `npm`), en vez de confiar en que un directorio a secas dispare el descubrimiento automático.
   Pendiente para la Fase 8 (Distribución): `"files": ["dist"]` en `package.json` hoy empaqueta
   también los `*.test.js` compilados junto al código real — no rompe nada (no se ejecutan solos
   ni son alcanzables desde `index.js`), pero conviene excluirlos del paquete publicado/instalado
   cuando se defina la estrategia de distribución.

---

## 7. Orden sugerido de ejecución

Fases 0→4 son el camino crítico del MVP (~2-3 días de trabajo efectivo).
Fase 5 en paralelo desde Fase 2. Fases 6-7 cierran la v1 (la skill es el objetivo real del
proyecto — no postergarla). Fase 8 solo cuando la v1 esté validada con uso real.
