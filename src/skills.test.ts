import assert from 'node:assert/strict';
import { existsSync, globSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { markdownToAdf } from './lib/markdown-to-adf.js';
import { assertValidAdf } from './lib/test-helpers.js';

const root = fileURLToPath(new URL('../.claude/skills/', import.meta.url));
const read = (file: string) => readFileSync(join(root, file), 'utf8');

describe('skills', () => {
  const templates = globSync('*/plantillas/*.md', { cwd: root });

  test('hay plantillas para revisar', () => assert.ok(templates.length > 0));

  // Una plantilla que Jira no admite tal cual haría que la skill arranque con
  // avisos, o que el contenido quede en otro lugar.
  for (const file of templates) {
    test(`${file} se publica sin avisos`, () => {
      const source = read(file);
      const newMedia = [...source.matchAll(/^📎 (.+)$/gm)].map(
        ([, filename = '']) => ({ uuid: 'prueba', filename }),
      );
      const { doc, warnings } = markdownToAdf(source, { newMedia });
      assertValidAdf(doc, file);
      assert.deepEqual(warnings, []);
    });
  }

  // jira-impl usa archivos de jira-sdd: un enlace roto la deja sin reglas.
  for (const file of globSync('**/*.md', { cwd: root })) {
    test(`${file} no tiene enlaces rotos`, () => {
      const links = [
        ...read(file).matchAll(/\]\(([^)\s#:]+\.md)(?:#[^)]*)?\)/g),
      ];
      for (const [, link = ''] of links) {
        assert.ok(existsSync(join(root, dirname(file), link)), link);
      }
    });
  }
});
