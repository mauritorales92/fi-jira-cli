import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { adfToMarkdown } from './adf.js';

describe('adfToMarkdown', () => {
  test('input inválido devuelve string vacío', () => {
    assert.equal(adfToMarkdown(null), '');
    assert.equal(adfToMarkdown(undefined), '');
    assert.equal(adfToMarkdown('texto plano'), '');
    assert.equal(adfToMarkdown(42), '');
    assert.equal(adfToMarkdown({ type: 'doc' }), '');
    assert.equal(adfToMarkdown({ type: 'doc', content: 'no es array' }), '');
  });

  test('documento vacío devuelve string vacío', () => {
    assert.equal(adfToMarkdown({ type: 'doc', content: [] }), '');
  });

  test('heading de varios niveles', () => {
    const doc = {
      type: 'doc',
      content: [1, 2, 3, 6].map((level) => ({
        type: 'heading',
        attrs: { level },
        content: [{ type: 'text', text: `Título ${level}` }],
      })),
    };
    const md = adfToMarkdown(doc);
    assert.match(md, /^# Título 1$/m);
    assert.match(md, /^## Título 2$/m);
    assert.match(md, /^### Título 3$/m);
    assert.match(md, /^###### Título 6$/m);
  });

  test('nivel de heading fuera de rango se clampea a 1-6', () => {
    const doc = {
      type: 'doc',
      content: [
        {
          type: 'heading',
          attrs: { level: 0 },
          content: [{ type: 'text', text: 'A' }],
        },
        {
          type: 'heading',
          attrs: { level: 99 },
          content: [{ type: 'text', text: 'B' }],
        },
      ],
    };
    const md = adfToMarkdown(doc);
    assert.match(md, /^# A$/m);
    assert.match(md, /^###### B$/m);
  });

  test('marks: strong/em/code/strike/link', () => {
    const doc = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'negrita', marks: [{ type: 'strong' }] },
            { type: 'text', text: ' y ' },
            { type: 'text', text: 'itálica', marks: [{ type: 'em' }] },
            { type: 'text', text: ' y ' },
            { type: 'text', text: 'code', marks: [{ type: 'code' }] },
            { type: 'text', text: ' y ' },
            { type: 'text', text: 'tachado', marks: [{ type: 'strike' }] },
            { type: 'text', text: ' y un ' },
            {
              type: 'text',
              text: 'link',
              marks: [{ type: 'link', attrs: { href: 'https://example.com' } }],
            },
          ],
        },
      ],
    };
    const md = adfToMarkdown(doc);
    assert.match(md, /\*\*negrita\*\*/);
    assert.match(md, /\*itálica\*/);
    assert.match(md, /`code`/);
    assert.match(md, /~~tachado~~/);
    assert.match(md, /\[link]\(https:\/\/example\.com\)/);
  });

  test('bug real de Fase 3: un mark sobre texto con espacio al borde no rompe el delimitador', () => {
    // Reproduce el caso encontrado contra un ticket real: un nodo de texto con
    // espacio inicial marcado en negrita daba 'usuario** "x"**' (Markdown inválido,
    // CommonMark no abre ** pegado a un espacio). Ver Fase 3 en PLANIFICACION.md.
    const doc = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'usuario' },
            {
              type: 'text',
              text: ' "caproni_web_qr"',
              marks: [{ type: 'strong' }],
            },
          ],
        },
      ],
    };
    const md = adfToMarkdown(doc);
    assert.equal(md, 'usuario **"caproni_web_qr"**');
    assert.ok(
      !md.includes('** "'),
      'el "**" abierto no debe quedar pegado a un espacio',
    );
  });

  test('codeBlock con y sin lenguaje', () => {
    const doc = {
      type: 'doc',
      content: [
        {
          type: 'codeBlock',
          attrs: { language: 'sql' },
          content: [{ type: 'text', text: 'SELECT * FROM t;' }],
        },
        {
          type: 'codeBlock',
          content: [{ type: 'text', text: 'plain' }],
        },
      ],
    };
    const md = adfToMarkdown(doc);
    assert.match(md, /```sql\nSELECT \* FROM t;\n```/);
    assert.match(md, /```\nplain\n```/);
  });

  test('bulletList y orderedList, con order custom', () => {
    const doc = {
      type: 'doc',
      content: [
        {
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [
                { type: 'paragraph', content: [{ type: 'text', text: 'uno' }] },
              ],
            },
            {
              type: 'listItem',
              content: [
                { type: 'paragraph', content: [{ type: 'text', text: 'dos' }] },
              ],
            },
          ],
        },
        {
          type: 'orderedList',
          attrs: { order: 5 },
          content: [
            {
              type: 'listItem',
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: 'cinco' }],
                },
              ],
            },
            {
              type: 'listItem',
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: 'seis' }],
                },
              ],
            },
          ],
        },
      ],
    };
    const md = adfToMarkdown(doc);
    assert.match(md, /^- uno$/m);
    assert.match(md, /^- dos$/m);
    assert.match(md, /^5\. cinco$/m);
    assert.match(md, /^6\. seis$/m);
  });

  test('listItem con contenido en varias líneas se indenta', () => {
    const doc = {
      type: 'doc',
      content: [
        {
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: 'primera línea' }],
                },
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: 'segunda línea' }],
                },
              ],
            },
          ],
        },
      ],
    };
    const md = adfToMarkdown(doc);
    assert.match(md, /^- primera línea$/m);
    assert.match(md, /^ {2}segunda línea$/m);
  });

  test('panel usa el emoji/etiqueta según panelType, con fallback a info', () => {
    const panel = (panelType: string) => ({
      type: 'doc',
      content: [
        {
          type: 'panel',
          attrs: { panelType },
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: 'contenido' }],
            },
          ],
        },
      ],
    });
    assert.match(adfToMarkdown(panel('info')), /ℹ️ Info/);
    assert.match(adfToMarkdown(panel('warning')), /⚠️ Advertencia/);
    assert.match(adfToMarkdown(panel('error')), /🚫 Error/);
    assert.match(adfToMarkdown(panel('success')), /✅ Listo/);
    assert.match(adfToMarkdown(panel('tipo-inventado')), /ℹ️ Info/);
  });

  test('blockquote', () => {
    const doc = {
      type: 'doc',
      content: [
        {
          type: 'blockquote',
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: 'una cita' }],
            },
          ],
        },
      ],
    };
    assert.match(adfToMarkdown(doc), /^> una cita$/m);
  });

  test('table con header y filas', () => {
    const cell = (text: string) => ({
      type: 'tableCell',
      content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
    });
    const doc = {
      type: 'doc',
      content: [
        {
          type: 'table',
          content: [
            {
              type: 'tableRow',
              content: [cell('Nombre'), cell('Valor')],
            },
            {
              type: 'tableRow',
              content: [cell('a'), cell('1')],
            },
          ],
        },
      ],
    };
    const md = adfToMarkdown(doc);
    assert.match(md, /\| Nombre \| Valor \|/);
    assert.match(md, /\| --- \| --- \|/);
    assert.match(md, /\| a \| 1 \|/);
  });

  test('mention y emoji', () => {
    const doc = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'mention', attrs: { text: '@Ana' } },
            { type: 'text', text: ' ' },
            { type: 'emoji', attrs: { text: '🎉' } },
          ],
        },
      ],
    };
    assert.match(adfToMarkdown(doc), /@Ana 🎉/);
  });

  test('hardBreak inserta un salto de línea Markdown (dos espacios + \\n)', () => {
    const doc = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'línea 1' },
            { type: 'hardBreak' },
            { type: 'text', text: 'línea 2' },
          ],
        },
      ],
    };
    assert.match(adfToMarkdown(doc), /línea 1 {2}\nlínea 2/);
  });

  test('media/mediaInline/mediaSingle se degradan a placeholder, sin descargar nada', () => {
    const doc = {
      type: 'doc',
      content: [
        {
          type: 'mediaSingle',
          content: [{ type: 'media', attrs: { alt: 'captura.png' } }],
        },
        {
          type: 'paragraph',
          content: [{ type: 'mediaInline', attrs: {} }],
        },
      ],
    };
    const md = adfToMarkdown(doc);
    assert.match(md, /📎 _captura\.png_/);
    assert.match(md, /📎 _archivo adjunto_/);
  });

  test('inlineCard/blockCard/embedCard se convierten a link', () => {
    const doc = {
      type: 'doc',
      content: [
        { type: 'inlineCard', attrs: { url: 'https://example.com/1' } },
        { type: 'blockCard', attrs: { url: 'https://example.com/2' } },
        { type: 'embedCard', attrs: {} },
      ],
    };
    const md = adfToMarkdown(doc);
    assert.match(
      md,
      /\[https:\/\/example\.com\/1]\(https:\/\/example\.com\/1\)/,
    );
    assert.match(
      md,
      /\[https:\/\/example\.com\/2]\(https:\/\/example\.com\/2\)/,
    );
  });

  test('tipo de nodo desconocido no rompe: recursa a sus hijos', () => {
    const doc = {
      type: 'doc',
      content: [
        {
          type: 'un-tipo-inventado-que-no-existe-todavia',
          content: [{ type: 'text', text: 'rescatado' }],
        },
      ],
    };
    assert.match(adfToMarkdown(doc), /rescatado/);
  });

  test('rescata el texto de nodos válidos aunque haya un nodo desconocido en el medio', () => {
    const doc = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'antes' }] },
        {
          type: 'nodo-futuro-desconocido',
          content: [{ type: 'text', text: 'en el medio' }],
        },
        { type: 'paragraph', content: [{ type: 'text', text: 'después' }] },
      ],
    };
    const md = adfToMarkdown(doc);
    assert.match(md, /antes/);
    assert.match(md, /en el medio/);
    assert.match(md, /después/);
  });

  test('descripción realista de un ticket (heading + bulletList + panel + codeBlock + marks)', () => {
    // Estructura modelada sobre la que se validó en la Fase 3 contra un ticket real.
    const doc = {
      version: 1,
      type: 'doc',
      content: [
        {
          type: 'heading',
          attrs: { level: 3 },
          content: [{ type: 'text', text: 'Alcance técnico' }],
        },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Se implementó un nuevo recurso en ' },
            { type: 'text', text: 'TREXWS', marks: [{ type: 'strong' }] },
            { type: 'text', text: '.' },
          ],
        },
        {
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: 'Punto uno' }],
                },
              ],
            },
            {
              type: 'listItem',
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: 'Punto dos' }],
                },
              ],
            },
          ],
        },
        {
          type: 'panel',
          attrs: { panelType: 'info' },
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: 'Dato relevante.' }],
            },
          ],
        },
        {
          type: 'codeBlock',
          attrs: { language: 'sql' },
          content: [{ type: 'text', text: 'SELECT 1 FROM DUAL;' }],
        },
      ],
    };
    const md = adfToMarkdown(doc);
    assert.match(md, /^### Alcance técnico$/m);
    assert.match(md, /\*\*TREXWS\*\*/);
    assert.match(md, /^- Punto uno$/m);
    assert.match(md, /^- Punto dos$/m);
    assert.match(md, /ℹ️ Info.*Dato relevante\./);
    assert.match(md, /```sql\nSELECT 1 FROM DUAL;\n```/);
  });

  test('contenido malformado en profundidad no rompe (try/catch general)', () => {
    // node.content de una fila de tabla que no es un array: revienta adentro de
    // renderTable si no fuera por el try/catch que envuelve todo adfToMarkdown.
    const malformed = {
      type: 'doc',
      content: [
        {
          type: 'table',
          content: [{ type: 'tableRow', content: 'esto debería ser un array' }],
        },
      ],
    };
    assert.doesNotThrow(() => adfToMarkdown(malformed));
    assert.equal(adfToMarkdown(malformed), '');
  });
});
