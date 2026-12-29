# Pruebas: [KEY]

> [!SUCCESS]
> [Cuántos escenarios pasan y si se puede avanzar. Si algo falla o quedó sin probar, usar WARNING y decir qué.]

| Dato | Valor |
|---|---|
| Fecha | {date:2026-12-29} |
| Rama | `[rama actual]` |
| Versión del código | [último commit, o "cambios sin commitear sobre" ese commit] |
| Entorno | [local, desarrollo o QA; nunca producción] |

## Escenarios

| Escenario | Cómo se probó | Resultado |
|---|---|---|
| H1.1 [título corto] | `[comando]` | {status:green:Pasa} |
| H1.2 [título corto] | [pasos, y quién los hizo si no fue Claude] | {status:red:Falla}<br>[qué pasó en lugar de lo esperado] |
| Límite: [caso] | [cómo] | {status:yellow:Sin probar} |

## Requisitos y criterios de éxito

| Código | Se comprueba con | Resultado |
|---|---|---|
| RF-001 | H1.1 | {status:green:Pasa} |
| CE-001 | [medición y valor obtenido] | {status:green:Pasa} |

## Sin probar

- [Qué, por qué, y quién aceptó dejarlo así. Si no hay nada, sacar la sección]

## Cambios respecto del plan

- [Qué se hizo distinto y por qué. Si no hubo, decir "Ninguno"]

<details><summary>Evidencia</summary>

**H1.2:** [qué muestra la captura]

📎 captura.png

</details>
