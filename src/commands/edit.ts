import { readFileSync } from 'node:fs';
import { basename, extname } from 'node:path';
import { Command, Option } from 'commander';
import { NewMedia } from '../lib/adf.js';
import { isValidIssueKey, normalizeIssueKey } from '../lib/issue-key.js';
import {
  editIssue,
  getIssue,
  JiraEditFields,
  resolveJiraSettings,
  resolveMediaUuid,
  uploadAttachment,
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

interface GlobalOptions {
  quiet?: boolean;
}

interface EditOptions {
  summary?: string;
  description?: string;
  descriptionFile?: string;
  plain?: boolean;
  dryRun?: boolean;
  ifUnchanged?: string;
  replaceAll?: boolean;
  attach?: string[];
}

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
};

function mimeTypeFor(filename: string): string {
  return (
    MIME_BY_EXT[extname(filename).toLowerCase()] ?? 'application/octet-stream'
  );
}

function collectAttach(value: string, previous: string[] = []): string[] {
  return previous.concat([value]);
}

export function registerEditCommand(program: Command): void {
  program
    .command('edit <key>')
    .description(
      'Edita el resumen y/o la descripción de un ticket (ej: WQM-136)',
    )
    .option('--summary <texto>', 'nuevo resumen del ticket (una sola línea)')
    .option(
      '--description <markdown>',
      'nueva descripción en Markdown — reemplaza la existente, conservando los adjuntos embebidos',
    )
    .addOption(
      new Option(
        '--description-file <archivo>',
        'lee la descripción de un archivo ("-" para la entrada estándar)',
      ).conflicts('description'),
    )
    .option('--plain', 'toma la descripción literal, sin interpretar Markdown')
    .option('--dry-run', 'muestra cómo quedaría, sin escribir nada en Jira')
    .option(
      '--if-unchanged <archivo>',
      'publica solo si la descripción sigue igual a la guardada en ese archivo con "get --description-only"',
    )
    .option(
      '--replace-all',
      'con --description: reemplaza todo, sin conservar los adjuntos/media embebidos',
    )
    .option(
      '--attach <archivo>',
      'sube un archivo y lo embebe en la descripción (repetible); requiere --description',
      collectAttach,
    )
    .addHelpText(
      'after',
      `
Ejemplos:
  $ fi-jira edit WQM-136 --summary "Nuevo título"
  $ fi-jira edit WQM-136 --description "## Contexto

Falla al **confirmar** la jugada."
  $ fi-jira edit WQM-136 --description-file spec.md --dry-run
  $ fi-jira edit WQM-136 --attach captura.png --description "Pasos:

📎 captura.png"

Sintaxis de la descripción (Markdown más lo propio de Jira):
  Panel         > [!INFO]  (también NOTE, SUCCESS, WARNING, ERROR)
                > contenido
  Checklist     - [ ] pendiente   - [x] hecho
  Desplegable   <details><summary>Título</summary> ... </details>
  Estado        {status:green:Listo}  (neutral, purple, blue, red, yellow, green)
  Fecha         {date:2026-01-31}
  Mención       [@Nombre](mention:accountId), tal como la imprime "get"
  Adjunto       📎 nombre-del-archivo, en su propia línea
  Tabla         la de Markdown; <br> dentro de una celda es un salto de línea

Atención: --description reemplaza toda la descripción. Para cambiar una parte,
partí de "fi-jira get <key> --description-only", que usa esta misma sintaxis.
Los adjuntos embebidos se conservan siempre: en la posición de su línea
"📎 nombre", o al final si no se los menciona. Con --replace-all se descartan.
El formato que Markdown no puede representar (color de texto, celdas
combinadas, macros) se pierde; --dry-run avisa si el ticket tiene algo así.

Si otra persona puede estar editando el ticket, --if-unchanged evita pisar sus
cambios: compara justo antes de escribir y, si no coincide, no publica nada.

--attach sube uno o más archivos y los embebe en la descripción nueva, con la
misma regla de posición. Con --dry-run no se sube nada.

Exit codes: 0 ok · 2 uso inválido/datos rechazados por Jira · 3 token inválido/expirado · 4 no encontrado/sin permiso · 5 error de red · 6 el ticket cambió (--if-unchanged).`,
    )
    .action(async (rawKey: string, options: EditOptions, command: Command) => {
      const { quiet } = command.optsWithGlobals<GlobalOptions>();
      const key = normalizeIssueKey(rawKey);

      if (!isValidIssueKey(key)) {
        printError(
          `"${rawKey}" no tiene el formato de un ticket de Jira (ej: WQM-136).`,
        );
        process.exitCode = 2;
        return;
      }

      let description: string | undefined;
      let expected: string | undefined;
      try {
        if (options.ifUnchanged !== undefined) {
          expected = await readTextInput(options.ifUnchanged);
        }
        description =
          options.descriptionFile !== undefined
            ? await readTextInput(options.descriptionFile)
            : options.description;
      } catch (error) {
        if (!(error instanceof InvalidInputError)) throw error;
        printError(error.message);
        process.exitCode = 2;
        return;
      }

      const attachPaths = options.attach ?? [];

      if (attachPaths.length > 0 && description === undefined) {
        printError(
          '--attach requiere --description: los adjuntos se embeben en la descripción nueva.',
        );
        process.exitCode = 2;
        return;
      }

      if (options.summary === undefined && description === undefined) {
        printError(
          'nada para editar: pasá --summary y/o --description (o --description-file).',
        );
        process.exitCode = 2;
        return;
      }

      if (options.replaceAll && description === undefined) {
        printError('--replace-all solo aplica junto con --description.');
        process.exitCode = 2;
        return;
      }

      if (options.plain && description === undefined) {
        printError('--plain solo aplica junto con --description.');
        process.exitCode = 2;
        return;
      }

      if (options.ifUnchanged !== undefined && description === undefined) {
        printError('--if-unchanged solo aplica junto con --description.');
        process.exitCode = 2;
        return;
      }

      // Se leen los archivos a subir antes de tocar la red, para fallar rápido
      // y claro si alguno no existe o no se puede leer.
      const attachments: {
        filename: string;
        data: Buffer;
        mimeType: string;
      }[] = [];
      for (const path of attachPaths) {
        let data: Buffer;
        try {
          data = readFileSync(path);
        } catch (error) {
          printError(
            `no se pudo leer el archivo "${path}": ${error instanceof Error ? error.message : String(error)}`,
          );
          process.exitCode = 2;
          return;
        }
        const filename = basename(path);
        attachments.push({ filename, data, mimeType: mimeTypeFor(filename) });
      }

      const fields: JiraEditFields = {};
      const changed: string[] = [];

      if (options.summary !== undefined) {
        const summary = options.summary.trim();
        if (!summary) {
          printError('el resumen no puede estar vacío.');
          process.exitCode = 2;
          return;
        }
        if (/\n/.test(summary)) {
          printError('el resumen debe ser una sola línea.');
          process.exitCode = 2;
          return;
        }
        fields.summary = summary;
        changed.push('resumen');
      }

      if (description !== undefined) {
        if (!description.trim()) {
          printError('la descripción no puede estar vacía.');
          process.exitCode = 2;
          return;
        }
        changed.push('descripción');
      }

      // Descripción vigente, para conservar sus adjuntos y saber qué formato se
      // pierde. No se lee si no hace falta: sin descripción nueva, o si se
      // descarta todo (--replace-all).
      const readOriginal = async (): Promise<unknown> => {
        if (
          description === undefined ||
          (options.replaceAll && expected === undefined)
        ) {
          return undefined;
        }
        const { fields: current } = await getIssue(resolveJiraSettings(), key);
        assertUnchanged(current.description, expected);
        return options.replaceAll ? undefined : current.description;
      };

      try {
        if (options.dryRun) {
          const original = await readOriginal();
          if (fields.summary !== undefined) {
            console.log(`Resumen: ${fields.summary}`);
          }
          if (description !== undefined) {
            if (fields.summary !== undefined) console.log('');
            printPreview(
              buildDocument(description, {
                ...options,
                original,
                newMedia: attachments.map(({ filename }) => ({
                  uuid: 'vista-previa',
                  filename,
                })),
              }),
            );
          }
          return;
        }

        const settings = resolveJiraSettings();
        if (description !== undefined) {
          // Va antes de subir nada, para no dejar adjuntos sueltos si el ticket
          // no existe o cambió.
          const original = await readOriginal();

          // Se sube cada adjunto y se resuelve su UUID de media para poder
          // embeberlo; el orden de options.attach se preserva.
          const newMedia: NewMedia[] = [];
          for (const attachment of attachments) {
            const uploaded = await uploadAttachment(
              settings,
              key,
              attachment.filename,
              attachment.data,
              attachment.mimeType,
            );
            const uuid = await resolveMediaUuid(settings, uploaded.content);
            newMedia.push({ uuid, filename: attachment.filename });
          }

          fields.description = buildDocument(description, {
            ...options,
            original,
            newMedia,
          });
        }
        await editIssue(settings, key, fields);
        if (attachments.length > 0) {
          changed.push(
            `${attachments.length} adjunto${attachments.length > 1 ? 's' : ''}`,
          );
        }
        printInfo(`${key} actualizado (${changed.join(', ')}).`, quiet);
      } catch (error) {
        if (error instanceof ContentChangedError) {
          printError(
            `la descripción de ${key} cambió desde que la leíste: no se publicó nada.`,
          );
          printHint(
            `Mirá qué cambió con "fi-jira get ${key} --description-only" e incorporalo antes de volver a intentar.`,
          );
          process.exitCode = 6;
          return;
        }
        reportIssueError(error, 'editarlo');
      }
    });
}
