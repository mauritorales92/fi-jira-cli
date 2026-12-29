# Sintaxis para publicar en Jira

`fi-jira edit` y `fi-jira comment` reciben Markdown y lo convierten al formato
nativo de Jira. `fi-jira get` devuelve esta misma sintaxis, así que lo que
imprime se puede editar y volver a enviar.

**Lo más importante: un salto de línea simple se ve en Jira.** Escribí cada
párrafo, viñeta y tarea en una sola línea, por larga que sea. No cortes a 80
columnas.

## Elementos

| Elemento | Cómo se escribe |
|---|---|
| Título | `## Título` |
| Formato | `**negrita**`, `*itálica*`, `~~tachado~~`, `` `código` ``, `<u>subrayado</u>` |
| Enlace | `[texto](https://…)`, siempre con la dirección completa |
| Tarjeta de enlace | `[https://…](https://… "card")` |
| Viñetas y numeración | `- ítem`, `1. ítem`; los subniveles, alineados con el texto de arriba |
| Checklist | `- [ ] pendiente`, `- [x] hecho` |
| Estado | `{status:green:Listo}` (neutral, purple, blue, red, yellow, green) |
| Fecha | `{date:2027-01-31}` |
| Mención | `[@Nombre](mention:accountId)` |
| Adjunto | `📎 archivo.png`, solo en su línea |
| Separador | `---` |

Para mencionar a alguien hace falta su `accountId`: copiá la mención de otro lugar
del ticket. Si no aparece, escribí el nombre sin mención; no inventes el id.

### Panel

```markdown
> [!WARNING]
> Falta definir el **monto máximo**.
>
> - Lo decide Finanzas
```

### Desplegable

```markdown
<details><summary>Pedido original</summary>

Contenido, con cualquier formato.

</details>
```

### Tabla

La de Markdown. Dentro de una celda, `<br>` es un salto de línea y permite
listas. Una barra literal se escribe `\|`.

```markdown
| Caso | Resultado |
|---|---|
| Sin saldo | Muestra el error:<br>- con el monto<br>- sin el saldo real |
```

### Bloque de código

````markdown
```sql
SELECT 1 FROM DUAL;
```
````

## Lo que Jira no permite

El CLI no descarta nada: lo reubica y avisa por stderr. Conviene evitarlo:

| No va adentro de… | Esto |
|---|---|
| Un ítem de checklist | Viñetas, código, varios bloques. Solo texto y sub-checklists |
| Un panel | Tablas, desplegables, otro panel, citas |
| Una lista | Tablas, paneles, desplegables, títulos |
| Una cita | Títulos, tablas, paneles, checklists |
| Un desplegable dentro de otro | Tablas, y un tercer nivel |

Tampoco se publican los comentarios `<!-- -->`, la alineación de columnas ni las
imágenes externas (quedan como enlace).

Si el texto tiene que salir literal, con sus asteriscos y numerales, usá
`--plain`.
