import { readFileSync } from 'node:fs';
import { basename, extname } from 'node:path';
import { Command } from 'commander';
import { NewMedia, textToAdf } from '../lib/adf.js';
import { isValidIssueKey, normalizeIssueKey } from '../lib/issue-key.js';
import {
  editIssue,
  getIssue,
  JiraApiError,
  JiraEditFields,
  resolveJiraSettings,
  resolveMediaUuid,
  uploadAttachment,
} from '../lib/jira-client.js';
import {
  printError,
  printHint,
  printInfo,
  reportCommonJiraError,
} from '../lib/output.js';

interface GlobalOptions {
  quiet?: boolean;
}

interface EditOptions {
  summary?: string;
  description?: string;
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

function reportEditError(error: unknown): void {
  if (reportCommonJiraError(error)) return;
  if (error instanceof JiraApiError) {
    printError(error.message);
    switch (error.status) {
      case 400:
        process.exitCode = 2;
        break;
      case 401:
        printHint('Ejecutá "fi-jira auth login" para renovar el token.');
        process.exitCode = 3;
        break;
      case 403:
      case 404:
        printHint(
          'El ticket no existe, la key está mal escrita, no tenés permiso para editarlo, o el token expiró ' +
            '(Jira responde 404 en varios de estos casos). Si dudás, probá "fi-jira auth login" o "fi-jira auth status".',
        );
        process.exitCode = 4;
        break;
      default:
        process.exitCode = 5;
    }
    return;
  }
  throw error;
}

export function registerEditCommand(program: Command): void {
  program
    .command('edit <key>')
    .description(
      'Edita el resumen y/o la descripción de un ticket (ej: WQM-136)',
    )
    .option('--summary <texto>', 'nuevo resumen del ticket (una sola línea)')
    .option(
      '--description <texto>',
      'nueva descripción en texto plano — reemplaza el texto existente, conservando los adjuntos embebidos',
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
  $ fi-jira edit WQM-136 --description "Línea 1

Párrafo 2"
  $ fi-jira edit WQM-136 --summary "Nuevo título" --description "Detalle actualizado"
  $ fi-jira edit WQM-136 --attach captura.png --description "Pasos:

📎 captura.png

Falla al confirmar."

Atención: --description reemplaza el texto de la descripción existente y su
formato enriquecido (tablas, paneles, etc.), pero conserva los archivos
adjuntos/imágenes embebidos: quedan al final de la descripción nueva, o en
la posición donde el texto tenga una línea "📎 nombre-del-archivo" (tal como
los muestra "fi-jira get"). Con --replace-all se reemplaza todo, adjuntos
incluidos.

--attach sube uno o más archivos y los embebe en la descripción nueva (por
eso requiere --description). Se posicionan igual que los ya existentes: con
una línea "📎 nombre-del-archivo", o al final si no se los referencia.

Exit codes: 0 ok · 2 uso inválido/datos rechazados por Jira · 3 token inválido/expirado · 4 no encontrado/sin permiso · 5 error de red.`,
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

      const attachPaths = options.attach ?? [];

      if (attachPaths.length > 0 && options.description === undefined) {
        printError(
          '--attach requiere --description: los adjuntos se embeben en la descripción nueva.',
        );
        process.exitCode = 2;
        return;
      }

      if (options.summary === undefined && options.description === undefined) {
        printError('nada para editar: pasá --summary y/o --description.');
        process.exitCode = 2;
        return;
      }

      if (options.replaceAll && options.description === undefined) {
        printError('--replace-all solo aplica junto con --description.');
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

      if (options.description !== undefined) {
        if (!options.description.trim()) {
          printError('la descripción no puede estar vacía.');
          process.exitCode = 2;
          return;
        }
        changed.push('descripción');
      }

      try {
        const settings = resolveJiraSettings();
        if (options.description !== undefined) {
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

          // Se trae la descripción vigente para conservar los adjuntos/media
          // embebidos; con --replace-all se omite y se reemplaza todo.
          const original = options.replaceAll
            ? undefined
            : (await getIssue(settings, key)).fields.description;
          fields.description = textToAdf(
            options.description,
            original,
            newMedia,
          );
        }
        await editIssue(settings, key, fields);
        if (attachments.length > 0) {
          changed.push(
            `${attachments.length} adjunto${attachments.length > 1 ? 's' : ''}`,
          );
        }
        printInfo(`${key} actualizado (${changed.join(', ')}).`, quiet);
      } catch (error) {
        reportEditError(error);
      }
    });
}
