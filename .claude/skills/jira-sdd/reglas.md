# Reglas para escribir en Jira

**Versión 1.1.0** · Última modificación: 2026-12-29

Valen para todo lo que se publica en un ticket: specs, planes, resultados de
pruebas, comentarios y ediciones sueltas, sea con `jira-sdd` o con `jira-impl`.
Si una plantilla o la skill dicen otra cosa, gana esta hoja.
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
  | `{status:neutral:Borrador}`, `{status:blue:Aprobado}`, `{status:green:Implementado}` | Solo en la línea **Estado** de una spec (R4) |
  | `{status:green:Pasa}`, `{status:red:Falla}`, `{status:yellow:Sin probar}` | Solo en resultados de pruebas (R5) |

- **Negrita** para la palabra clave de una línea, no para frases enteras.
- **`Código`** para comandos, archivos, campos y valores literales.
- Sin emojis decorativos.

**Por qué:** si todos los tickets se ven igual, se sabe dónde mirar.

## R4. Solo una persona aprueba

La spec lleva una línea **Estado** debajo del título. Vale para la spec y su
plan, y nada se implementa sin que diga Aprobado.

| Estado | Significa | Quién lo pone |
|---|---|---|
| `{status:neutral:Borrador}` | Escrita, falta que alguien la relea | Claude, al publicarla |
| `{status:blue:Aprobado}` | Una persona la leyó y autorizó implementarla | Una persona, en Jira o pidiéndoselo a Claude con todas las letras |
| `{status:green:Implementado}` | El código está y las pruebas pasan | Claude, con el OK del usuario |

- El OK para publicar no es una aprobación. "Implementá", "dale" o "seguí"
  tampoco: tiene que decir que la spec está aprobada.
- Claude no propone aprobar ni lo da por hecho. Recuerda que falta y espera.
- Cambiar la spec, o el diseño, las pruebas o las tareas del plan, la devuelve a
  Borrador. Marcar tareas como hechas no.
- Una spec sin línea **Estado** está en Borrador.

**Por qué:** es el único momento en que alguien revisa qué se va a construir
antes de que exista el código. Va en la descripción porque un comentario ajeno
normalmente no se puede editar.

## R5. Probado es lo que se ejecutó

Un resultado se publica solo si la prueba se corrió de verdad.

- Cada resultado dice cómo se obtuvo: el comando, o los pasos y quién los hizo.
- Lo que no se pudo probar va como `{status:yellow:Sin probar}`, con el motivo.
  Leer el código y ver que "debería andar" es sin probar.
- Una falla se publica como falla. No se omite ni se suaviza.
- Ni textos ni capturas llevan datos de clientes, números de tarjeta o
  documento, tokens, credenciales ni direcciones internas. Usar datos de prueba,
  o taparlos antes de subir la captura.

**Por qué:** con ese comentario alguien decide si sale a producción, y el ticket
lo ve más gente que la que ve el código.

## Cómo cambian estas reglas

Se agregan, cambian o sacan a pedido del usuario, con su OK sobre el texto final.
Los números no se reutilizan. La versión sube así:

- **Mayor** (2.0.0): se saca una regla o pasa a decir otra cosa.
- **Menor** (1.1.0): se agrega una regla o un punto nuevo.
- **Parche** (1.0.1): se aclara la redacción.

### Historial

| Versión | Fecha | Cambio |
|---|---|---|
| 1.1.0 | 2026-12-29 | R4 (aprobación) y R5 (pruebas), con sus estados en R3 |
| 1.0.0 | 2026-12-29 | Reglas iniciales: R1, R2 y R3 |
