# Plan técnico: [KEY]

> [!INFO]
> [Enfoque elegido y por qué, en una o dos frases.]

## Contexto técnico

| Tema | Detalle |
|---|---|
| Repositorio | [nombre] |
| Tecnología | [lenguaje, framework y versiones que importan] |
| Datos | [base, tablas o servicios involucrados] |
| Pruebas | [cómo se prueba en este repo] |

## Verificación contra las reglas del proyecto

- {status:green:Cumple} [regla y cómo se cumple]
- {status:red:No cumple} [regla, motivo y qué se propone]

## Diseño

[Cómo funciona la solución: qué cambia, dónde y cómo se conecta con lo que ya existe.]

| Archivo | Cambio |
|---|---|
| `[ruta/real.ts]` | [qué se agrega o modifica] |

## Riesgos

- [Riesgo → cómo se reduce]

## Tareas

`[P]` se puede hacer en paralelo · `[H1]` historia que cubre

### Fase 1. Preparación

- [ ] T001 [descripción con la ruta del archivo]

### Fase 2. H1: [título]

**Listo cuando:** [comprobación de la historia]

- [ ] T002 [H1] [prueba que falla sin el cambio, con la ruta]
- [ ] T003 [H1] [implementación, con la ruta]

### Fase 3. H2: [título]

**Listo cuando:** [comprobación de la historia]

- [ ] T004 [P] [H2] [descripción con la ruta]

### Fase final. Cierre

- [ ] T005 [documentación, limpieza, verificación completa]

## Dependencias

- [Qué bloquea a qué. Ej.: T003 necesita T002; las fases 2 y 3 son independientes]
