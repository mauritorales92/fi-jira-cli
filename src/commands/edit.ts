import { Command } from 'commander';
import { textToAdf } from '../lib/adf.js';
import { isValidIssueKey, normalizeIssueKey } from '../lib/issue-key.js';
import {
  editIssue,
  getIssue,
  JiraApiError,
  JiraEditFields,
  resolveJiraSettings,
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
    .addHelpText(
      'after',
      `
Ejemplos:
  $ fi-jira edit WQM-136 --summary "Nuevo título"
  $ fi-jira edit WQM-136 --description "Línea 1

Párrafo 2"
  $ fi-jira edit WQM-136 --summary "Nuevo título" --description "Detalle actualizado"

Atención: --description reemplaza el texto de la descripción existente y su
formato enriquecido (tablas, paneles, etc.), pero conserva los archivos
adjuntos/imágenes embebidos: quedan al final de la descripción nueva, o en
la posición donde el texto tenga una línea "📎 nombre-del-archivo" (tal como
los muestra "fi-jira get"). Con --replace-all se reemplaza todo, adjuntos
incluidos. Si querés conservar otro contenido, revisalo antes con
"fi-jira get WQM-136".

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
          // Se trae la descripción vigente para conservar los adjuntos/media
          // embebidos; con --replace-all se omite y se reemplaza todo.
          const original = options.replaceAll
            ? undefined
            : (await getIssue(settings, key)).fields.description;
          fields.description = textToAdf(options.description, original);
        }
        await editIssue(settings, key, fields);
        printInfo(`${key} actualizado (${changed.join(', ')}).`, quiet);
      } catch (error) {
        reportEditError(error);
      }
    });
}
