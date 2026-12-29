import { readFileSync } from 'node:fs';
import { AdfDoc, adfToMarkdown, NewMedia, textToAdf } from './adf.js';
import { findLossyNodes } from './adf-loss.js';
import { markdownToAdf } from './markdown-to-adf.js';
import { printWarning } from './output.js';

export class InvalidInputError extends Error {}

// Lo que hay en Jira ya no es lo que se esperaba según --if-unchanged.
export class ContentChangedError extends Error {}

// Corta si el contenido vigente cambió respecto del texto que se guardó al leerlo.
export function assertUnchanged(current: unknown, expected?: string): void {
  if (expected !== undefined && adfToMarkdown(current) !== expected.trim()) {
    throw new ContentChangedError();
  }
}

// Lee el contenido de --description-file/--body-file; "-" es la entrada estándar.
export async function readTextInput(path: string): Promise<string> {
  if (path === '-') return readStdin();
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    throw new InvalidInputError(
      `no se pudo leer el archivo "${path}": ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

// Se lee como stream y no con readFileSync(0): si el otro lado del pipe todavía
// no escribió (ej. "fi-jira get ... | fi-jira edit ..."), eso falla con EAGAIN.
async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) {
    throw new InvalidInputError(
      'no llegó nada por la entrada estándar. Usá "-" junto con un pipe o una redirección.',
    );
  }
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

interface BuildOptions {
  plain?: boolean;
  // Contenido vigente en Jira, si se está reemplazando uno.
  original?: unknown;
  newMedia?: NewMedia[];
}

// Arma el documento a publicar e informa por stderr todo lo que se pierde del
// original o se tuvo que adaptar del texto nuevo.
export function buildDocument(source: string, options: BuildOptions): AdfDoc {
  const { plain, original, newMedia } = options;
  if (plain) return textToAdf(source, original, newMedia);

  const lost = findLossyNodes(original);
  if (lost.length > 0) {
    printWarning(
      `el contenido actual tiene formato que no se puede conservar: ${lost.join(', ')}.`,
    );
  }
  const { doc, warnings } = markdownToAdf(source, {
    preserveMediaFrom: original,
    newMedia,
  });
  warnings.forEach(printWarning);
  return doc;
}

// Cómo se va a ver el documento, releído desde el ADF que se enviaría: muestra
// el resultado real y no el texto de entrada.
export function printPreview(doc: AdfDoc): void {
  console.log(adfToMarkdown(doc));
}
