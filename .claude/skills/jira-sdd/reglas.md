# Reglas para escribir en Jira

**Versión 1.0.0** · Última modificación: 2026-12-29

Valen para todo lo que se publica en un ticket: specs, planes, comentarios y
ediciones sueltas. Si una plantilla o la skill dicen otra cosa, gana esta hoja.
El usuario puede hacer una excepción puntual; si se repite, conviene cambiar la
regla.

## R1. Vista previa y confirmación

Nada se escribe en Jira sin que el usuario haya visto el resultado y dicho que
sí.

- Correr siempre `--dry-run` primero y mostrar cómo queda, no solo describirlo.
- Pedir un OK por cada publicación. El de la spec no sirve para el plan.
- Si después del OK cambia el texto, se vuelve a mostrar. La excepción es un
  ajuste puntual que el usuario pide en el mismo OK ("sí, pero sacá esa línea"):
  se aplica solo eso y se publica.

**Por qué:** el ticket lo lee todo el equipo y cada cambio manda notificaciones.

## R2. No perder contenido

Editar un ticket nunca borra algo sin que el usuario lo sepa.

- Partir del contenido actual (`fi-jira get`), no de la memoria ni de un resumen.
- No pisar cambios ajenos: toda edición de la descripción o de un comentario se
  publica con `--if-unchanged`.
- Conservar los adjuntos: toda línea `📎` del original sigue en el texto nuevo.
- Al convertir un ticket en spec, el texto original queda completo en el
  desplegable "Pedido original".
- Si el CLI avisa que algo no se puede conservar (color de texto, celdas
  combinadas, macros), decirlo antes de pedir el OK.

**Por qué:** lo que se borra de una descripción es difícil de encontrar después,
y suele ser lo que pidió otra persona.

## R3. Estilo visual

El formato está para encontrar las cosas rápido, no para decorar.

- **Títulos**: un `#` por documento, `##` para secciones, `###` para historias o
  fases. No saltear niveles.
- **Panel**: solo para lo que no se puede pasar por alto. Como mucho dos por
  documento.

  | Panel | Cuándo |
  |---|---|
  | `[!INFO]` | Resumen u objetivo, al principio |
  | `[!NOTE]` | Una decisión tomada que conviene recordar |
  | `[!WARNING]` | Riesgo, o algo que falta definir |
  | `[!ERROR]` | Bloqueo: no se puede avanzar |
  | `[!SUCCESS]` | Resultado ya comprobado |

- **Tabla**: para comparar cosas con los mismos datos. Para una lista simple,
  viñetas. Celdas cortas.
- **Checklist**: solo para tareas que alguien va a marcar.
- **Desplegable**: para lo largo o secundario (pedido original, logs, detalle).
  Nunca para algo que haya que leer sí o sí.
- **Estado**: siempre el mismo color para lo mismo.

  | Etiqueta | Significa |
  |---|---|
  | `{status:neutral:Pendiente}` | No empezó |
  | `{status:blue:En curso}` | Se está haciendo |
  | `{status:yellow:En revisión}` | Espera una revisión o una respuesta |
  | `{status:green:Listo}` | Terminado y comprobado |
  | `{status:red:Bloqueado}` | No puede avanzar |
  | `{status:green:Cumple}`, `{status:red:No cumple}` | Solo en la verificación de un plan |

- **Negrita** para la palabra clave de una línea, no para frases enteras.
- **`Código`** para comandos, archivos, campos y valores literales.
- Sin emojis decorativos.

**Por qué:** si todos los tickets se ven igual, se sabe dónde mirar.

## Cómo cambian estas reglas

Se agregan, cambian o sacan a pedido del usuario, con su OK sobre el texto final.
Los números no se reutilizan. La versión sube así:

- **Mayor** (2.0.0): se saca una regla o pasa a decir otra cosa.
- **Menor** (1.1.0): se agrega una regla o un punto nuevo.
- **Parche** (1.0.1): se aclara la redacción.

### Historial

| Versión | Fecha | Cambio |
|---|---|---|
| 1.0.0 | 2026-12-29 | Reglas iniciales: R1, R2 y R3 |
