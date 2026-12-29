import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import type { AdfNode } from '../lib/adf.js';
import type { JiraSettings } from '../lib/jira-client.js';
import {
  assertValidAdf,
  readBody,
  respondJson,
  runCli,
  withMockServer,
} from '../lib/test-helpers.js';

const UUID = '11111111-2222-3333-4444-555555555555';

interface FakeComment {
  id: string;
  author: { displayName: string } | null;
  created: string;
  updated: string;
  body: unknown;
}

interface FakeJira {
  description: unknown;
  comments: FakeComment[];
  writes: { method: string; path: string; body: unknown }[];
}

const doc = (...content: AdfNode[]) => ({ type: 'doc', version: 1, content });
const p = (text: string): AdfNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text }],
});
const image = (alt: string): AdfNode => ({
  type: 'mediaSingle',
  attrs: { layout: 'center' },
  content: [
    { type: 'media', attrs: { type: 'file', id: 'm1', alt, collection: '' } },
  ],
});
const comment = (id: string, body: unknown): FakeComment => ({
  id,
  author: { displayName: 'Ana Pérez' },
  created: '2026-01-31T14:03:12.000-0300',
  updated: '2026-01-31T14:03:12.000-0300',
  body,
});

// Un Jira mínimo en memoria: un ticket (WQM-1), sus comentarios y adjuntos.
async function withFakeJira(
  initial: Partial<FakeJira>,
  run: (jira: FakeJira, settings: JiraSettings) => Promise<void>,
): Promise<void> {
  const jira: FakeJira = {
    description: null,
    comments: [],
    writes: [],
    ...initial,
  };
  await withMockServer(
    async (req, res) => {
      const url = new URL(req.url ?? '', 'http://localhost');
      const path = url.pathname.replace('/rest/api/3/issue/', '');
      const method = req.method ?? '';
      const raw = await readBody(req);
      const isJson = req.headers['content-type'] === 'application/json';
      const body = isJson ? (JSON.parse(raw) as Record<string, unknown>) : raw;
      if (method !== 'GET') jira.writes.push({ method, path, body });

      const commentId = /^WQM-1\/comment\/(\d+)$/.exec(path)?.[1];
      if (path === '/adjunto') {
        res.writeHead(303, { Location: `https://media/file/${UUID}/binary` });
        res.end();
      } else if (path === 'WQM-1' && method === 'GET') {
        respondJson(res, 200, {
          key: 'WQM-1',
          fields: {
            summary: 'Título',
            description: jira.description,
            status: { name: 'Abierto' },
            issuetype: { name: 'Tarea' },
            labels: [],
          },
        });
      } else if (path === 'WQM-1' && method === 'PUT') {
        res.writeHead(204).end();
      } else if (path === 'WQM-1/attachments') {
        respondJson(res, 200, [
          { id: '9', content: `http://${req.headers.host}/adjunto` },
        ]);
      } else if (path === 'WQM-1/comment' && method === 'GET') {
        const startAt = Number(url.searchParams.get('startAt'));
        respondJson(res, 200, {
          total: jira.comments.length,
          // Páginas de a dos, para ejercitar la paginación.
          comments: jira.comments.slice(startAt, startAt + 2),
        });
      } else if (path === 'WQM-1/comment' && method === 'POST') {
        respondJson(res, 201, comment('77', (body as { body: unknown }).body));
      } else if (commentId) {
        const found = jira.comments.find(({ id }) => id === commentId);
        respondJson(res, found ? 200 : 404, found ?? {});
      } else {
        respondJson(res, 404, {});
      }
    },
    (settings) => run(jira, settings),
  );
}

function sentDoc(jira: FakeJira, index = 0): AdfNode {
  const body = jira.writes[index]?.body as {
    fields?: { description: AdfNode };
    body?: AdfNode;
  };
  const sent = body.fields?.description ?? body.body;
  assert.ok(sent, 'no se envió ningún documento');
  assertValidAdf(sent);
  return sent;
}

const typesOf = (node: AdfNode) => node.content?.map((child) => child.type);

describe('publicar con formato (CLI contra un Jira de prueba)', () => {
  let dir: string;
  before(() => {
    dir = mkdtempSync(join(tmpdir(), 'fi-jira-test-'));
  });
  after(() => rmSync(dir, { recursive: true }));

  test('edit envía Markdown como ADF', () =>
    withFakeJira({}, async (jira, settings) => {
      const { code, stdout } = await runCli(
        ['edit', 'wqm-1', '--description', '## Hola\n\n- [ ] **uno**'],
        { settings },
      );
      assert.equal(code, 0);
      assert.match(stdout, /WQM-1 actualizado \(descripción\)/);
      assert.deepEqual(typesOf(sentDoc(jira)), ['heading', 'taskList']);
    }));

  test('edit --plain envía el texto literal', () =>
    withFakeJira({}, async (jira, settings) => {
      await runCli(['edit', 'WQM-1', '--description', '# **x**', '--plain'], {
        settings,
      });
      assert.deepEqual(sentDoc(jira).content, [p('# **x**')]);
    }));

  test('edit --description-file lee un archivo o la entrada estándar', () =>
    withFakeJira({}, async (jira, settings) => {
      const file = join(dir, 'd.md');
      writeFileSync(file, '# Archivo\n');
      await runCli(['edit', 'WQM-1', '--description-file', file], { settings });
      await runCli(['edit', 'WQM-1', '--description-file', '-'], {
        settings,
        stdin: '# Entrada\n',
        // El otro lado del pipe puede tardar en escribir.
        stdinDelayMs: 500,
      });
      assert.equal(
        sentDoc(jira, 0).content?.[0]?.content?.[0]?.text,
        'Archivo',
      );
      assert.equal(
        sentDoc(jira, 1).content?.[0]?.content?.[0]?.text,
        'Entrada',
      );
    }));

  test('edit --dry-run muestra el resultado y avisa, sin escribir ni subir', () =>
    withFakeJira(
      {
        description: doc(
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: 'rojo',
                marks: [{ type: 'textColor', attrs: { color: '#ff0000' } }],
              },
            ],
          },
          image('vieja.png'),
        ),
      },
      async (jira, settings) => {
        const file = join(dir, 'nueva.png');
        writeFileSync(file, 'x');
        const { code, stdout, stderr } = await runCli(
          [
            'edit',
            'WQM-1',
            '--summary',
            'Otro',
            '--description',
            '> [!INFO]\n> hola\n\n📎 nueva.png',
            '--attach',
            file,
            '--dry-run',
          ],
          { settings },
        );
        assert.equal(code, 0);
        assert.equal(
          stdout,
          'Resumen: Otro\n\n> [!INFO]\n> hola\n\n📎 _nueva.png_\n\n📎 _vieja.png_\n',
        );
        assert.match(stderr, /no se puede conservar: color de texto en "rojo"/);
        assert.deepEqual(jira.writes, []);
      },
    ));

  test('edit --attach sube y embebe donde está el placeholder', () =>
    withFakeJira({}, async (jira, settings) => {
      const file = join(dir, 'cap.png');
      writeFileSync(file, 'x');
      const { code } = await runCli(
        [
          'edit',
          'WQM-1',
          '--description',
          'a\n\n📎 cap.png\n\nb',
          '--attach',
          file,
        ],
        { settings },
      );
      assert.equal(code, 0);
      const sent = sentDoc(jira, 1);
      assert.deepEqual(typesOf(sent), [
        'paragraph',
        'mediaSingle',
        'paragraph',
      ]);
      assert.equal(sent.content?.[1]?.content?.[0]?.attrs?.id, UUID);
    }));

  test('edit: si el ticket no existe no queda ningún adjunto suelto', () =>
    withFakeJira({}, async (jira, settings) => {
      const file = join(dir, 'cap.png');
      writeFileSync(file, 'x');
      const { code } = await runCli(
        ['edit', 'WQM-2', '--description', 'a', '--attach', file],
        { settings },
      );
      assert.equal(code, 4);
      assert.deepEqual(jira.writes, []);
    }));

  test('get --description-only → edit devuelve el mismo documento', () => {
    const original = doc(
      p('uno'),
      { type: 'panel', attrs: { panelType: 'note' }, content: [p('dos')] },
      image('a.png'),
      p('tres'),
    );
    return withFakeJira({ description: original }, async (jira, settings) => {
      const { stdout } = await runCli(['get', 'WQM-1', '--description-only'], {
        settings,
      });
      await runCli(['edit', 'WQM-1', '--description-file', '-'], {
        settings,
        stdin: stdout,
      });
      assert.deepEqual(sentDoc(jira), original);
    });
  });

  test('edit --if-unchanged publica solo si nadie tocó la descripción', () =>
    withFakeJira({ description: doc(p('uno')) }, async (jira, settings) => {
      const file = join(dir, 'original.md');
      const { stdout } = await runCli(['get', 'WQM-1', '--description-only'], {
        settings,
      });
      writeFileSync(file, stdout);
      const args = ['edit', 'WQM-1', '--description', 'dos'];

      jira.description = doc(p('uno, editado por otra persona'));
      for (const extra of [[], ['--dry-run'], ['--replace-all']]) {
        const { code, stderr } = await runCli(
          [...args, '--if-unchanged', file, ...extra],
          { settings },
        );
        assert.equal(code, 6);
        assert.match(stderr, /cambió desde que la leíste: no se publicó nada/);
      }
      assert.deepEqual(jira.writes, []);

      jira.description = doc(p('uno'));
      const ok = await runCli([...args, '--if-unchanged', file], { settings });
      assert.equal(ok.code, 0);
      assert.deepEqual(sentDoc(jira).content, [p('dos')]);
    }));

  test('comment agrega un comentario e informa su id', () =>
    withFakeJira({}, async (jira, settings) => {
      const { code, stdout } = await runCli(
        ['comment', 'WQM-1', '--body', '**listo**'],
        { settings },
      );
      assert.equal(code, 0);
      assert.match(stdout, /Comentario 77 agregado a WQM-1/);
      assert.equal(jira.writes[0]?.method, 'POST');
      assert.deepEqual(typesOf(sentDoc(jira)), ['paragraph']);
    }));

  test('comment --update reemplaza y conserva los adjuntos', () =>
    withFakeJira(
      { comments: [comment('10', doc(p('viejo'), image('a.png')))] },
      async (jira, settings) => {
        const { code, stdout } = await runCli(
          ['comment', 'WQM-1', '--update', '10', '--body', 'nuevo'],
          { settings },
        );
        assert.equal(code, 0);
        assert.match(stdout, /Comentario 10 de WQM-1 actualizado/);
        assert.equal(jira.writes[0]?.method, 'PUT');
        assert.equal(jira.writes[0]?.path, 'WQM-1/comment/10');
        assert.deepEqual(typesOf(sentDoc(jira)), ['paragraph', 'mediaSingle']);
      },
    ));

  test('comment --update --if-unchanged no pisa una edición ajena', () =>
    withFakeJira(
      { comments: [comment('10', doc(p('viejo')))] },
      async (jira, settings) => {
        const file = join(dir, 'comentario.md');
        const read = await runCli(['get', 'WQM-1', '--comment', '10'], {
          settings,
        });
        assert.equal(read.stdout, 'viejo\n');
        writeFileSync(file, read.stdout);
        const args = ['comment', 'WQM-1', '--update', '10', '--body', 'nuevo'];

        jira.comments = [comment('10', doc(p('viejo, tarea marcada')))];
        const changed = await runCli([...args, '--if-unchanged', file], {
          settings,
        });
        assert.equal(changed.code, 6);
        assert.match(changed.stderr, /comentario 10 de WQM-1 cambió/);
        assert.deepEqual(jira.writes, []);

        jira.comments = [comment('10', doc(p('viejo')))];
        const ok = await runCli([...args, '--if-unchanged', file], {
          settings,
        });
        assert.equal(ok.code, 0);
        assert.deepEqual(sentDoc(jira).content, [p('nuevo')]);
      },
    ));

  test('comment --dry-run no publica', () =>
    withFakeJira(
      { comments: [comment('10', doc(p('viejo')))] },
      async (jira, settings) => {
        for (const extra of [[], ['--update', '10']]) {
          const { code, stdout } = await runCli(
            ['comment', 'WQM-1', '--body', '- [x] a', '--dry-run', ...extra],
            { settings },
          );
          assert.equal(code, 0);
          assert.equal(stdout, '- [x] a\n');
        }
        assert.deepEqual(jira.writes, []);
      },
    ));

  test('comment --attach sube y embebe donde está el placeholder', () =>
    withFakeJira({}, async (jira, settings) => {
      const files = ['uno.png', 'dos.png'].map((name) => join(dir, name));
      files.forEach((file) => writeFileSync(file, 'x'));
      const { code, stdout, stderr } = await runCli(
        [
          'comment',
          'WQM-1',
          '--body',
          'a\n\n📎 dos.png\n\nb',
          ...files.flatMap((file) => ['--attach', file]),
        ],
        { settings },
      );
      assert.equal(code, 0);
      assert.equal(stderr, '');
      assert.match(stdout, /Comentario 77 agregado a WQM-1 \(2 adjuntos\)/);
      assert.deepEqual(
        jira.writes.map(({ path }) => path),
        ['WQM-1/attachments', 'WQM-1/attachments', 'WQM-1/comment'],
      );
      // El que no se menciona va al final.
      const sent = sentDoc(jira, 2);
      assert.deepEqual(typesOf(sent), [
        'paragraph',
        'mediaSingle',
        'paragraph',
        'mediaSingle',
      ]);
      assert.deepEqual(
        [1, 3].map((i) => sent.content?.[i]?.content?.[0]?.attrs?.alt),
        ['dos.png', 'uno.png'],
      );
      assert.equal(sent.content?.[1]?.content?.[0]?.attrs?.id, UUID);
    }));

  test('comment --update --attach suma el archivo y conserva los que había', () =>
    withFakeJira(
      { comments: [comment('10', doc(p('viejo'), image('a.png')))] },
      async (jira, settings) => {
        const file = join(dir, 'b.png');
        writeFileSync(file, 'x');
        const args = [
          'comment',
          'WQM-1',
          '--update',
          '10',
          '--body',
          '📎 b.png\n\nnuevo\n\n📎 a.png',
          '--attach',
          file,
        ];
        const preview = await runCli([...args, '--dry-run'], { settings });
        assert.equal(preview.stdout, '📎 _b.png_\n\nnuevo\n\n📎 _a.png_\n');
        assert.deepEqual(jira.writes, []);

        const { code, stdout } = await runCli(args, { settings });
        assert.equal(code, 0);
        assert.match(
          stdout,
          /Comentario 10 de WQM-1 actualizado \(1 adjunto\)/,
        );
        assert.deepEqual(typesOf(sentDoc(jira, 1)), [
          'mediaSingle',
          'paragraph',
          'mediaSingle',
        ]);
      },
    ));

  test('comment --attach no deja adjuntos sueltos si no se puede publicar', () =>
    withFakeJira(
      { comments: [comment('10', doc(p('editado por otra persona')))] },
      async (jira, settings) => {
        const file = join(dir, 'c.png');
        const original = join(dir, 'leido.md');
        writeFileSync(file, 'x');
        writeFileSync(original, 'viejo\n');
        const args = ['comment', 'WQM-1', '--body', 'x', '--attach'];
        const cases: [string[], number][] = [
          [[file, '--update', '10', '--if-unchanged', original], 6],
          [[file, '--update', '99'], 4],
          [[file, '--dry-run'], 0],
          [[join(dir, 'no-existe.png')], 2],
        ];
        for (const [extra, expected] of cases) {
          const { code } = await runCli([...args, ...extra], { settings });
          assert.equal(code, expected, extra.join(' '));
        }
        assert.deepEqual(jira.writes, []);
      },
    ));

  test('comment --update con un id inexistente sale con exit code 4', () =>
    withFakeJira({}, async (jira, settings) => {
      const { code, stderr } = await runCli(
        ['comment', 'WQM-1', '--update', '99', '--body', 'x'],
        { settings },
      );
      assert.equal(code, 4);
      assert.match(stderr, /permiso para comentarlo/);
      assert.deepEqual(jira.writes, []);
    }));

  test('get --comments trae todas las páginas, en Markdown y JSON', () =>
    withFakeJira(
      { comments: ['1', '2', '3'].map((id) => comment(id, doc(p(`c${id}`)))) },
      async (_jira, settings) => {
        const md = await runCli(['get', 'WQM-1', '--comments'], { settings });
        assert.match(md.stdout, /## Comentarios \(3\)/);
        assert.match(
          md.stdout,
          /### Ana Pérez · 2026-01-31 14:03 · id 3\n\nc3/,
        );
        const json = await runCli(
          ['get', 'WQM-1', '--comments', '--format', 'json'],
          { settings },
        );
        const parsed = JSON.parse(json.stdout) as {
          comments: { id: string; body: string }[];
        };
        assert.deepEqual(
          parsed.comments.map(({ id, body }) => [id, body]),
          [
            ['1', 'c1'],
            ['2', 'c2'],
            ['3', 'c3'],
          ],
        );
      },
    ));
});

// Cortan antes de resolver config/credenciales, como los de edit.test.ts.
describe('uso inválido de las opciones nuevas', () => {
  const cases: [string[], RegExp][] = [
    [['comment', 'WQM-1'], /falta el texto/],
    [['comment', 'WQM-1', '--body', '  '], /no puede estar vacío/],
    [['comment', 'nada', '--body', 'x'], /no tiene el formato/],
    [
      ['comment', 'WQM-1', '--body', 'x', '--if-unchanged', 'y'],
      /solo aplica junto con --update/,
    ],
    [['get', 'WQM-1', '--comment', 'abc'], /no es un id de comentario/],
    [
      ['comment', 'WQM-1', '--body', 'x', '--update', 'abc'],
      /no es un id de comentario/,
    ],
    [
      ['comment', 'WQM-1', '--body', 'x', '--body-file', 'y'],
      /cannot be used with/,
    ],
    [
      ['edit', 'WQM-1', '--description', 'x', '--description-file', 'y'],
      /cannot be used with/,
    ],
    [
      ['edit', 'WQM-1', '--description-file', '/no/existe.md'],
      /no se pudo leer el archivo/,
    ],
    [
      ['comment', 'WQM-1', '--body', 'x', '--attach', '/no/existe.png'],
      /no se pudo leer el archivo "\/no\/existe.png"/,
    ],
    [['edit', 'WQM-1', '--summary', 'x', '--plain'], /--plain solo aplica/],
    [
      ['edit', 'WQM-1', '--description', 'x', '--if-unchanged', '/no/existe'],
      /no se pudo leer el archivo/,
    ],
    [
      ['get', 'WQM-1', '--description-only', '--comments'],
      /no se combinan entre sí/,
    ],
  ];
  for (const [args, message] of cases) {
    test(args.join(' '), async () => {
      const { code, stderr } = await runCli(args);
      assert.equal(code, 2);
      assert.match(stderr, message);
    });
  }
});
