# Seguridad

## Dónde se guarda el token

`fi-jira auth login` guarda el API token en:

```
~/.config/fi-jira/credentials.json
```

(o `$XDG_CONFIG_HOME/fi-jira/credentials.json` si tenés esa variable seteada).
El archivo se crea con permisos **`600`** (solo lectura/escritura para tu
usuario) de forma explícita, sin importar el `umask` del sistema.

El sitio y el email (`fi-jira config set site|email`) se guardan aparte, en
`~/.config/fi-jira/config.json` — ese archivo no contiene ningún secreto.

**No hay ningún token, site ni email hardcodeado en el código fuente.** El único
lugar donde el CLI obtiene el token es, en este orden de prioridad:

1. La variable de entorno `FI_JIRA_API_TOKEN`, si está seteada.
2. Si no, `~/.config/fi-jira/credentials.json` — el único archivo donde el CLI
   persiste el token, y solo se escribe desde `fi-jira auth login`.

El flag `--token <token>` de `fi-jira auth login` no es una tercera fuente
consultada en cada request: es la forma de *proveerle* el token a `auth login`
sin el prompt interactivo (para scripts/CI), que termina guardado en el archivo
del punto 2 igual que si lo hubieras tipeado en el prompt.

## Qué acceso da el token

El CLI se autentica contra la API de Jira con **Basic Auth** (`email` + API
token, codificado en base64) — **no** es OAuth con scopes acotados. Esto
significa que el token tiene **los mismos permisos que tu usuario de Jira**, no
solo lectura acotada a issues. Tratalo con el mismo cuidado que tu contraseña de
Jira.

Este CLI hace principalmente requests de **lectura** (`GET`). Escribe en Jira solo
con dos comandos, y solo cuando se los invoca:

- `fi-jira edit`: actualiza resumen y/o descripción (`PUT`) y, con `--attach`,
  sube archivos al ticket.
- `fi-jira comment`: agrega un comentario (`POST`) o, con `--update`, reemplaza
  uno existente (`PUT`). Con `--attach`, también sube archivos al ticket.

Con `--dry-run` ninguno de los dos escribe nada. El CLI nunca crea ni borra
tickets, ni transiciona su estado, sin importar qué permisos tenga el token.

Lo que se sube con `--attach` lo ve cualquiera con acceso al ticket: revisá que
las capturas no muestren datos de clientes, tokens ni credenciales.

## Rotación y revocación

**Para rotar el token** (por vencimiento, buena práctica periódica, o sospecha de
exposición):

1. Generá uno nuevo en <https://id.atlassian.com/manage-profile/security/api-tokens>.
2. Corré `fi-jira auth login` de nuevo — pide el token por un prompt oculto y
   sobrescribe el guardado. No hace falta editar ni borrar ningún archivo a
   mano.
3. Revocá el token viejo desde la misma página de Atlassian.

**Si sospechás que el token se filtró** (por ejemplo, quedó en un log, se
compartió por error, o se usó `--token` en un script y el valor quedó en el
historial de la shell o en la lista de procesos):

1. Revocalo **inmediatamente** en
   <https://id.atlassian.com/manage-profile/security/api-tokens> (no hace falta
   esperar a generar el nuevo primero).
2. Generá uno nuevo y corré `fi-jira auth login`.

Se recomienda crear los tokens **con fecha de expiración** (Atlassian lo permite
al generarlos) en vez de dejarlos sin vencimiento, para acotar el daño si uno se
filtra sin que nadie se dé cuenta.

## Recomendaciones al usar el CLI

- Preferí el prompt interactivo (`fi-jira auth login` sin `--token`) al flag
  `--token <TOKEN>`: el prompt no deja el token en el historial de la terminal
  ni visible en la lista de procesos (`ps`) mientras corre. Reservá `--token`
  (o la variable `FI_JIRA_API_TOKEN`) para scripts/CI, donde ya se maneja el
  secreto por otros medios (ej. un secret manager).
- Nunca commitees `~/.config/fi-jira/credentials.json` ni pegues el token en un
  ticket, PR, mensaje de chat o `.env` que se vaya a compartir.
- Si ves un `.env` u otro archivo con el token en la raíz de este repo durante
  desarrollo, es un descuido — borralo. El CLI nunca lo lee desde ahí.

## Reportar un problema de seguridad

Si encontrás una vulnerabilidad o un problema de manejo de credenciales en este
CLI, avisale directamente a quien mantiene el proyecto en el equipo — no lo
publiques en un canal ni ticket abierto a todo el equipo.
