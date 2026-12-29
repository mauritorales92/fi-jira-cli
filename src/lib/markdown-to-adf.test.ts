import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { AdfMark, AdfNode, adfToMarkdown } from './adf.js';
import { findLossyNodes } from './adf-loss.js';
import { markdownToAdf } from './markdown-to-adf.js';
import { assertValidAdf, normalizeAdf } from './test-helpers.js';

const text = (value: string, ...marks: (string | AdfMark)[]): AdfNode => ({
  type: 'text',
  text: value,
  ...(marks.length > 0
    ? {
        marks: marks.map((mark) =>
          typeof mark === 'string' ? { type: mark } : mark,
        ),
      }
    : {}),
});
const node =
  (type: string, attrs?: Record<string, unknown>) =>
  (...content: AdfNode[]): AdfNode => ({
    type,
    ...(attrs ? { attrs } : {}),
    content,
  });
const p = (...content: (string | AdfNode)[]): AdfNode => ({
  type: 'paragraph',
  content: content.map((item) =>
    typeof item === 'string' ? text(item) : item,
  ),
});
const br: AdfNode = { type: 'hardBreak' };
const ul = node('bulletList');
const li = node('listItem');
const quote = node('blockquote');
const panel = (panelType: string, ...content: AdfNode[]) =>
  node('panel', { panelType })(...content);
const expand = (title: string, ...content: AdfNode[]) =>
  node('expand', { title })(...content);
const code = (value: string, language?: string): AdfNode => ({
  type: 'codeBlock',
  ...(language ? { attrs: { language } } : {}),
  content: [text(value)],
});
const tasks = node('taskList', { localId: 'x' });
const task = (state: string, ...content: AdfNode[]) =>
  node('taskItem', { localId: 'x', state })(...content);
const table = node('table');
const tr = node('tableRow');
const th = node('tableHeader');
const td = node('tableCell');
const link = (href: string): AdfMark => ({ type: 'link', attrs: { href } });
const media = (alt: string): AdfNode => ({
  type: 'mediaSingle',
  attrs: { layout: 'center' },
  content: [
    {
      type: 'media',
      attrs: { type: 'file', id: `id-${alt}`, alt, collection: '' },
    },
  ],
});

// Convierte, exige que el resultado cumpla el esquema oficial y lo devuelve
// sin ids locales.
function convert(source: string, options = {}) {
  const { doc, warnings } = markdownToAdf(source, options);
  assertValidAdf(doc, `para:\n${source}`);
  return { content: normalizeAdf(doc).content ?? [], warnings };
}
const expected = (...content: AdfNode[]) => content.map(normalizeAdf);

describe('markdownToAdf: elementos', () => {
  const cases: [string, string, AdfNode[]][] = [
    [
      'títulos',
      '# Uno\n\n### Tres',
      [
        node('heading', { level: 1 })(text('Uno')),
        node('heading', { level: 3 })(text('Tres')),
      ],
    ],
    [
      'formato de texto',
      '**n** *i* ~~t~~ `c` ***ni*** [l](https://x.com)',
      [
        p(
          text('n', 'strong'),
          ' ',
          text('i', 'em'),
          ' ',
          text('t', 'strike'),
          ' ',
          text('c', 'code'),
          ' ',
          text('ni', 'em', 'strong'),
          ' ',
          text('l', link('https://x.com')),
        ),
      ],
    ],
    [
      'code dentro de negrita queda solo como code',
      '**usar `npm` ya**',
      [p(text('usar ', 'strong'), text('npm', 'code'), text(' ya', 'strong'))],
    ],
    [
      'etiquetas HTML de formato',
      '<u>sub</u> H<sub>2</sub>O <b>x</b>',
      [
        p(
          text('sub', 'underline'),
          ' H',
          text('2', { type: 'subsup', attrs: { type: 'sub' } }),
          'O ',
          text('x', 'strong'),
        ),
      ],
    ],
    [
      'un salto de línea simple se conserva',
      'uno\ndos  \ntres<br>cuatro',
      [p('uno', br, 'dos', br, 'tres', br, 'cuatro')],
    ],
    [
      'listas anidadas y numeración propia',
      '- a\n  - b\n\n3. c\n   - d\n4. e',
      [
        ul(li(p('a'), ul(li(p('b'))))),
        node('orderedList', { order: 3 })(
          li(p('c'), ul(li(p('d')))),
          li(p('e')),
        ),
      ],
    ],
    [
      'checklist con sub-checklist',
      '- [ ] uno\n  - [x] sub\n- [X] **dos**',
      [
        tasks(
          task('TODO', text('uno')),
          tasks(task('DONE', text('sub'))),
          task('DONE', text('dos', 'strong')),
        ),
      ],
    ],
    [
      'checklist con ítems separados por línea en blanco',
      '- [ ] uno\n\n- [x] dos',
      [tasks(task('TODO', text('uno')), task('DONE', text('dos')))],
    ],
    [
      'lista mixta: checklist e ítems comunes van aparte',
      '- [ ] uno\n- dos',
      [tasks(task('TODO', text('uno'))), ul(li(p('dos')))],
    ],
    [
      'bloque de código',
      '```ts\nconst a = "*x*";\n\n\n\nb\n```',
      [code('const a = "*x*";\n\n\n\nb', 'ts')],
    ],
    ['cita y separador', '> hola\n\n---', [quote(p('hola')), { type: 'rule' }]],
    [
      'paneles',
      '> [!WARNING]\n> **Ojo**\n>\n> - a\n\n> [!TIP] Dale',
      [
        panel('warning', p(text('Ojo', 'strong')), ul(li(p('a')))),
        panel('success', p('Dale')),
      ],
    ],
    [
      'desplegable con contenido y otro anidado',
      '<details><summary>Ver **más**</summary>\n\nhola\n\n<details>\n<summary>Dos</summary>\n\nchau\n</details>\n\n</details>\n\nfin',
      [
        expand(
          'Ver más',
          p('hola'),
          node('nestedExpand', { title: 'Dos' })(p('chau')),
        ),
        p('fin'),
      ],
    ],
    [
      'desplegable sin líneas en blanco y con </details> en código',
      '<details><summary>T</summary>\nhola\n```\n</details>\n```\n</details>',
      [expand('T', p('hola'), code('</details>'))],
    ],
    [
      'estado, fecha y mención',
      '{status:green:En curso} {date:2026-01-31} [@Ana P](mention:5b10:ab-c)',
      [
        p(
          { type: 'status', attrs: { text: 'En curso', color: 'green' } },
          ' ',
          { type: 'date', attrs: { timestamp: '1769817600000' } },
          ' ',
          { type: 'mention', attrs: { id: '5b10:ab-c', text: '@Ana P' } },
        ),
      ],
    ],
    [
      'tabla con pipe escapado y estado',
      '| A | B |\n|---|---|\n| x \\| y | {status:red:No} |\n| - | |',
      [
        table(
          tr(th(p('A')), th(p('B'))),
          tr(
            td(p('x | y')),
            td(p({ type: 'status', attrs: { text: 'No', color: 'red' } })),
          ),
          tr(td(p('-')), td({ type: 'paragraph' })),
        ),
      ],
    ],
    [
      'celda con <br>: varios párrafos y lista',
      '| A |\n|---|\n| uno<br><br>dos<br>- a<br>- b |',
      [
        table(
          tr(th(p('A'))),
          tr(td(p('uno'), p('dos'), ul(li(p('a')), li(p('b'))))),
        ),
      ],
    ],
    [
      'encabezado vacío = tabla sin encabezado',
      '| | |\n|---|---|\n| a | b |',
      [table(tr(td(p('a')), td(p('b'))))],
    ],
    [
      'entidades y escapes',
      'a &amp; b &lt;c&gt; \\*no\\* &copia;',
      [p('a & b <c> *no* &copia;')],
    ],
    [
      'HTML desconocido queda como texto',
      'List<String> <b sin cerrar',
      [p('List<String> <b sin cerrar')],
    ],
    [
      'emails sueltos no se vuelven enlace; las URL sí',
      'npm@1.2.com y https://x.com/a?b=1&c=2',
      [
        p(
          'npm@1.2.com y ',
          text('https://x.com/a?b=1&c=2', link('https://x.com/a?b=1&c=2')),
        ),
      ],
    ],
  ];
  for (const [name, source, content] of cases) {
    test(name, () => {
      const result = convert(source);
      assert.deepEqual(result.content, expected(...content));
      assert.deepEqual(result.warnings, []);
    });
  }

  test('documento vacío es válido', () => {
    assert.deepEqual(convert('').content, []);
  });
});

describe('markdownToAdf: lo que ADF no permite se reubica y se avisa', () => {
  const cases: [string, string, AdfNode[], RegExp][] = [
    [
      'tabla dentro de un panel parte el panel',
      '> [!INFO]\n> antes\n>\n> | A |\n> |---|\n> | 1 |\n>\n> después',
      [
        panel('info', p('antes')),
        table(tr(th(p('A'))), tr(td(p('1')))),
        panel('info', p('después')),
      ],
      /una tabla dentro de un panel/,
    ],
    [
      'título dentro de una lista queda en negrita',
      '- # Hola `x`',
      [ul(li(p(text('Hola ', 'strong'), text('x', 'code'))))],
      /un título dentro de una lista/,
    ],
    [
      'cita dentro de una cita se aplana',
      '> a\n>\n> > b',
      [quote(p('a'), p('b'))],
      /una cita dentro de una cita/,
    ],
    [
      'panel dentro de una lista numerada: sigue la numeración',
      '1. a\n\n   > [!NOTE]\n   > ojo\n2. b',
      [
        node('orderedList')(li(p('a'))),
        panel('note', p('ojo')),
        node('orderedList', { order: 2 })(li(p('b'))),
      ],
      /un panel dentro de una lista/,
    ],
    [
      'viñetas debajo de un ítem de checklist quedan a continuación',
      '- [ ] uno\n  - detalle\n- [ ] dos',
      [
        tasks(task('TODO', text('uno'))),
        ul(li(p('detalle'))),
        tasks(task('TODO', text('dos'))),
      ],
      /solo admite texto dentro de un ítem de checklist/,
    ],
    [
      'tabla en un desplegable anidado sube un nivel',
      '<details><summary>A</summary>\n\n<details><summary>B</summary>\n\n| x |\n|---|\n\n</details>\n\n</details>',
      [expand('A', table(tr(th(p('x')))))],
      /una tabla dentro de un desplegable anidado/,
    ],
    [
      'color de estado inexistente',
      '{status:verde:Ok}',
      [p({ type: 'status', attrs: { text: 'Ok', color: 'neutral' } })],
      /el color de estado "verde" no existe/,
    ],
    [
      'tipo de panel inexistente',
      '> [!OJO]\n> x',
      [panel('info', p('x'))],
      /el tipo de panel "OJO" no existe/,
    ],
    [
      'enlace relativo y javascript: quedan como texto',
      '[doc](docs/a.md) [x](javascript:alert)',
      [p('doc (docs/a.md) x (javascript:alert)')],
      /no es una dirección que se pueda abrir desde Jira/,
    ],
    [
      'imagen externa queda como enlace',
      '![logo](https://x.com/a.png)',
      [p(text('logo', link('https://x.com/a.png')))],
      /imagen externa/,
    ],
    [
      'imagen local sin adjuntar',
      '![logo](a.png)',
      [p('logo (a.png)')],
      /usá --attach/,
    ],
    ['comentario HTML', 'a\n\n<!-- nota -->', [p('a')], /comentarios HTML/],
  ];
  for (const [name, source, content, warning] of cases) {
    test(name, () => {
      const result = convert(source);
      assert.deepEqual(result.content, expected(...content));
      assert.match(result.warnings.join('\n'), warning);
    });
  }
});

describe('markdownToAdf: adjuntos', () => {
  const newMedia = [{ uuid: 'uuid-1', filename: 'mi_captura 1.png' }];

  test('"📎 nombre" ubica el adjunto y corta el párrafo', () => {
    const { content, warnings } = convert(
      'antes\n📎 mi_captura 1.png\ndespués',
      {
        newMedia,
      },
    );
    assert.deepEqual(
      content.map((item) => item.type),
      ['paragraph', 'mediaSingle', 'paragraph'],
    );
    assert.deepEqual(warnings, []);
  });

  test('![](nombre) también, sola o en medio de una línea', () => {
    const alone = convert('![x](<capturas/mi_captura 1.png>)', { newMedia });
    assert.deepEqual(
      alone.content.map((item) => item.type),
      ['mediaSingle'],
    );
    const inside = convert('mirá ![x](mi_captura%201.png) acá', { newMedia });
    assert.deepEqual(
      inside.content.map((item) => item.type),
      ['paragraph', 'mediaSingle'],
    );
  });

  test('dentro de una lista y de una celda', () => {
    const list = convert('- paso\n\n  📎 mi_captura 1.png', { newMedia });
    assert.deepEqual(
      list.content[0]?.content?.[0]?.content?.map((item) => item.type),
      ['paragraph', 'mediaSingle'],
    );
    const cell = convert('| A |\n|---|\n| 📎 mi_captura 1.png |', { newMedia });
    assert.equal(
      cell.content[0]?.content?.[1]?.content?.[0]?.content?.[0]?.type,
      'mediaSingle',
    );
  });

  test('los adjuntos existentes no referenciados quedan al final', () => {
    const original = { type: 'doc', content: [media('a.png'), media('b.png')] };
    const { content } = convert('📎 _b.png_\n\nfin', {
      preserveMediaFrom: original,
    });
    assert.deepEqual(
      content,
      expected(media('b.png'), p('fin'), media('a.png')),
    );
  });

  test('un nombre que no coincide queda como texto y se avisa', () => {
    const { content, warnings } = convert('📎 otro.png', { newMedia });
    assert.equal(content[0]?.type, 'paragraph');
    assert.equal(content[1]?.type, 'mediaSingle');
    assert.match(warnings.join(), /no coincide con ningún adjunto/);
  });
});

describe('ida y vuelta ADF → Markdown → ADF', () => {
  const inlineFile: AdfNode = {
    type: 'mediaInline',
    attrs: { id: 'i1', collection: '', type: 'file', alt: 'log_1.txt' },
  };
  const documents: [string, AdfNode[]][] = [
    [
      'texto con símbolos de Markdown',
      [
        p(
          'user_id y __init__ con 2 * 3, *x*, `y`, ~a~ y [z](w) <div> &amp; C:\\_x\\',
        ),
        p('# no es título'),
        p('- no es lista', br, '1. tampoco', br, '> ni cita', br, '---'),
        p('| a |', br, '|---|'),
        p('[!INFO] literal'),
        p('{status:green:literal} {date:2026-01-01}'),
        p('[x] literal'),
      ],
    ],
    [
      'formatos pegados al texto',
      [
        p(text('Nota:', 'strong'), 'pegado'),
        p('pre', text('(x)', 'em'), 'post'),
        p(text('a', 'strong'), text('b', 'em'), text('c', 'strong', 'em')),
        p(text('x', 'underline', 'strong'), text('y', 'strike'), 'z'),
        p('E=mc', text('2', { type: 'subsup', attrs: { type: 'sup' } })),
      ],
    ],
    [
      'enlaces raros',
      [
        p(text('a [b] c', link('https://x.com/a_(b)?q=1&r=2'))),
        p(text('negrita', 'strong', link('https://x.com')), text('.', 'code')),
        p({ type: 'inlineCard', attrs: { url: 'https://x.com/browse/A-1' } }),
      ],
    ],
    [
      'código con backticks',
      [p(text('a `b` c', 'code')), code('```\nx\n```', 'md')],
    ],
    ['varios saltos seguidos', [p('a', br, br, br, 'b')]],
    [
      'lista numerada con sublista, código y dos párrafos',
      [
        node('orderedList', { order: 9 })(
          li(p('a'), ul(li(p('b'), node('orderedList')(li(p('c')))))),
          li(p('d'), code('x\n\n  y', 'sh'), p('e')),
        ),
      ],
    ],
    [
      'dos listas seguidas no se unen',
      [ul(li(p('a'))), ul(li(p('b'))), ul(li(p('c')))],
    ],
    [
      'sublista que no empieza en 1',
      [ul(li(p('a'), node('orderedList', { order: 4 })(li(p('b')))))],
    ],
    [
      'checklist anidado',
      [
        tasks(
          task('TODO', text('a')),
          tasks(task('DONE', text('b', 'strong'))),
          task('DONE', text('c')),
        ),
      ],
    ],
    [
      'paneles con lista y código',
      [
        panel('info', p('a'), p('b')),
        panel('error', ul(li(p('x')))),
        panel('note', code('y')),
        quote(p('[!INFO] literal'), ul(li(p('z')))),
      ],
    ],
    [
      'desplegable con de todo',
      [
        expand(
          'Pedido *original* <1>',
          p('a'),
          table(tr(th(p('A'))), tr(td(p('1')))),
          node('nestedExpand', { title: 'n' })(p('b')),
        ),
      ],
    ],
    [
      'tabla sin encabezado y celdas con bloques',
      [
        table(
          tr(td(p('a | b')), td(ul(li(p('x'))))),
          tr(
            td(p('1'), p('2', br, '3')),
            td(p('c'), ul(li(p('y'), ul(li(p('z')))), li(p('w')))),
          ),
          tr(
            td(code('if (a || b) {\n  x\n}', 'ts')),
            td(panel('info', p('k'))),
          ),
          tr(td(p('- literal')), td(p(text('p|q', 'code')))),
        ),
      ],
    ],
    [
      'casos encontrados con documentos al azar',
      [
        p(text('a', 'strong', 'strike'), 'b ~5 minutos'),
        p('ojo!', text('ver', link('https://x.com')), ' y \\'),
        p('a', br, text('!x', link('https://x.com'))),
        p({ type: 'status', attrs: { text: '</details> `x', color: 'red' } }),
        ul(li(p('a'), ul(li(p('b'))), ul(li(p('c'))))),
        p({ type: 'mention', attrs: { id: '5:a', text: '@[x]:ana' } }),
        p('a ~b ', {
          type: 'status',
          attrs: { text: '~2 días', color: 'blue' },
        }),
        expand(
          't',
          p('cierra </details> y sigue'),
          p(text('</details>', 'code')),
        ),
      ],
    ],
    [
      'estado, fecha, mención y emoji',
      [
        p(
          { type: 'status', attrs: { text: 'a}b|c', color: 'blue' } },
          ' ',
          { type: 'date', attrs: { timestamp: '1769817600000' } },
          ' ',
          { type: 'mention', attrs: { id: '557058:ab-c', text: '@Ana [QA]' } },
          ' 🎉',
        ),
      ],
    ],
    [
      'adjuntos: bloque, en lista, en celda, grupo y en línea',
      [
        media('a_b.png'),
        ul(li(p('x'), media('c.png'))),
        table(tr(th(p('A'))), tr(td(media('d.png')))),
        {
          type: 'mediaGroup',
          content: [
            {
              type: 'media',
              attrs: { type: 'file', id: '1', alt: 'e.pdf', collection: '' },
            },
            {
              type: 'media',
              attrs: { type: 'file', id: '2', alt: 'f.pdf', collection: '' },
            },
          ],
        },
        p('ver ', inlineFile, ', gracias'),
      ],
    ],
  ];

  for (const [name, content] of documents) {
    test(name, () => {
      const doc: AdfNode = { type: 'doc', content };
      assertValidAdf({ version: 1, ...doc }, 'del caso de prueba');
      const source = adfToMarkdown(doc);
      const back = convert(source, { preserveMediaFrom: doc });
      assert.deepEqual(back.content, expected(...content), source);
      assert.deepEqual(back.warnings, []);
      assert.deepEqual(findLossyNodes(doc), []);
    });
  }
});

test('una URL suelta pegada a otro formato conserva todo el texto', () => {
  const doc = {
    type: 'doc',
    content: [
      p('ver https://x.com/a_b', text('ya', 'strong'), ' (https://y.com/*)'),
    ],
  };
  const { content } = convert(adfToMarkdown(doc));
  assert.equal(
    content[0]?.content?.map((item) => item.text).join(''),
    'ver https://x.com/a_bya (https://y.com/*)',
  );
});

describe('findLossyNodes', () => {
  test('nombra lo que Markdown no puede representar', () => {
    const doc = {
      type: 'doc',
      content: [
        p(text('x', { type: 'textColor', attrs: { color: '#ff0000' } })),
        node('table')(
          tr(node('tableCell', { colspan: 2, background: '#fff' })(p('a'))),
          tr(th(p('b')), td(p('c'))),
        ),
        { type: 'extension', attrs: { extensionKey: 'toc' } },
        node('layoutSection')(node('layoutColumn')(p('d'))),
      ],
    };
    const found = findLossyNodes(doc);
    for (const label of [
      'color de texto en "x"',
      'celdas combinadas',
      'color de fondo de celdas',
      'encabezados de tabla fuera de la primera fila',
      'macros',
      'columnas',
    ]) {
      assert.ok(found.includes(label), `falta "${label}" en ${found.join()}`);
    }
  });

  test('un tipo desconocido se informa por su nombre', () => {
    const doc = { type: 'doc', content: [node('algoNuevo')(p('x'))] };
    assert.deepEqual(findLossyNodes(doc), ['elemento "algoNuevo"']);
  });

  test('sin descripción no hay nada que perder', () => {
    assert.deepEqual(findLossyNodes(null), []);
  });
});
