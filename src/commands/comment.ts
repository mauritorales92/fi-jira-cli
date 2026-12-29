import { Command, Option } from 'commander';
import {
  collectAttach,
  countAttachments,
  previewMedia,
  readAttachments,
  uploadAttachments,
} from '../lib/attachments.js';
import { isValidIssueKey, normalizeIssueKey } from '../lib/issue-key.js';
import {
  addComment,
  getComment,
  resolveJiraSettings,
  updateComment,
} from '../lib/jira-client.js';
import {
  printError,
  printHint,
  printInfo,
  reportIssueError,
} from '../lib/output.js';
import {
  assertUnchanged,
  buildDocument,
  ContentChangedError,
  InvalidInputError,
  printPreview,
  readTextInput,
} from '../lib/rich-text.js';

interface CommentOptions {
  body?: string;
  bodyFile?: string;
  update?: string;
  plain?: boolean;
  dryRun?: boolean;
  ifUnchanged?: string;
  attach?: string[];
}

export function registerCommentCommand(program: Command): void {
  program
    .command('comment <key>')
    .description('Agrega o actualiza un comentario de un ticket (ej: WQM-136)')
    .option('--body <markdown>', 'texto del comentario, en Markdown')
    .addOption(
      new Option(
        '--body-file <archivo>',
        'lee el comentario de un archivo ("-" para la entrada estándar)',
      ).conflicts('body'),
    )
    .option(
      '--update <id>',
      'reemplaza un comentario existente en vez de agregar uno (el id sale en "get --comments")',
    )
    .option('--plain', 'toma el texto literal, sin interpretar Markdown')
    .option('--dry-run', 'muestra cómo quedaría, sin publicar nada')
    .option(
      '--if-unchanged <archivo>',
      'con --update: publica solo si el comentario sigue igual al guardado en ese archivo con "get --comment <id>"',
    )
    .option(
      '--attach <archivo>',
      'sube un archivo al ticket y lo embebe en el comentario (repetible)',
      collectAttach,
    )
    .addHelpText(
      'after',
      `
Ejemplos:
  $ fi-jira comment WQM-136 --body "Listo para **revisar**"
  $ fi-jira comment WQM-136 --body-file plan.md --dry-run
  $ fi-jira comment WQM-136 --body-file plan.md --update 10234 --if-unchanged original.md
  $ fi-jira comment WQM-136 --attach captura.png --body "Probado en QA:

📎 captura.png"

La sintaxis es la misma que en "fi-jira edit --help".

--attach embebe cada archivo donde esté su línea "📎 nombre-del-archivo", o al
final si no se lo menciona. Con --dry-run no se sube nada.

Exit codes: 0 ok · 2 uso inválido/datos rechazados por Jira · 3 token inválido/expirado · 4 no encontrado/sin permiso · 5 error de red · 6 el comentario cambió (--if-unchanged).`,
    )
    .action(
      async (rawKey: string, options: CommentOptions, command: Command) => {
        const { quiet } = command.optsWithGlobals<{ quiet?: boolean }>();
        const key = normalizeIssueKey(rawKey);

        if (!isValidIssueKey(key)) {
          printError(
            `"${rawKey}" no tiene el formato de un ticket de Jira (ej: WQM-136).`,
          );
          process.exitCode = 2;
          return;
        }

        if (options.update !== undefined && !/^\d+$/.test(options.update)) {
          printError(
            `"${options.update}" no es un id de comentario. Buscalo con "fi-jira get ${key} --comments".`,
          );
          process.exitCode = 2;
          return;
        }

        if (options.ifUnchanged !== undefined && options.update === undefined) {
          printError('--if-unchanged solo aplica junto con --update.');
          process.exitCode = 2;
          return;
        }

        try {
          const expected =
            options.ifUnchanged === undefined
              ? undefined
              : await readTextInput(options.ifUnchanged);
          const body =
            options.bodyFile !== undefined
              ? await readTextInput(options.bodyFile)
              : options.body;
          if (body === undefined) {
            throw new InvalidInputError(
              'falta el texto: pasá --body o --body-file.',
            );
          }
          if (!body.trim()) {
            throw new InvalidInputError('el comentario no puede estar vacío.');
          }
          const attachments = readAttachments(options.attach);
          const detail =
            attachments.length > 0 ? ` (${countAttachments(attachments)})` : '';

          // Agregar no depende de nada que haya en Jira, así que su vista
          // previa funciona incluso sin configurar.
          if (options.dryRun && options.update === undefined) {
            printPreview(
              buildDocument(body, {
                ...options,
                newMedia: previewMedia(attachments),
              }),
            );
            return;
          }

          const settings = resolveJiraSettings();
          if (options.update === undefined) {
            const { id } = await addComment(
              settings,
              key,
              buildDocument(body, {
                ...options,
                newMedia: await uploadAttachments(settings, key, attachments),
              }),
            );
            printInfo(`Comentario ${id} agregado a ${key}${detail}.`, quiet);
            return;
          }

          // Va antes de subir nada, para no dejar adjuntos sueltos si el
          // comentario no existe o cambió.
          const current = await getComment(settings, key, options.update);
          assertUnchanged(current.body, expected);
          const doc = buildDocument(body, {
            ...options,
            original: current.body,
            newMedia: options.dryRun
              ? previewMedia(attachments)
              : await uploadAttachments(settings, key, attachments),
          });
          if (options.dryRun) {
            printPreview(doc);
            return;
          }
          await updateComment(settings, key, options.update, doc);
          printInfo(
            `Comentario ${options.update} de ${key} actualizado${detail}.`,
            quiet,
          );
        } catch (error) {
          if (error instanceof InvalidInputError) {
            printError(error.message);
            process.exitCode = 2;
            return;
          }
          if (error instanceof ContentChangedError) {
            printError(
              `el comentario ${options.update} de ${key} cambió desde que lo leíste: no se publicó nada.`,
            );
            printHint(
              `Mirá qué cambió con "fi-jira get ${key} --comment ${options.update}" e incorporalo antes de volver a intentar.`,
            );
            process.exitCode = 6;
            return;
          }
          reportIssueError(error, 'comentarlo');
        }
      },
    );
}
