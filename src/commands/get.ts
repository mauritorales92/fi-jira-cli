import { Command } from 'commander';
import { adfToMarkdown } from '../lib/adf.js';
import { isValidIssueKey, normalizeIssueKey } from '../lib/issue-key.js';
import {
  getComment,
  getIssue,
  JiraComment,
  JiraIssue,
  listComments,
  resolveJiraSettings,
} from '../lib/jira-client.js';
import { printError, reportIssueError } from '../lib/output.js';

interface GetOptions {
  format: string;
  comments?: boolean;
  comment?: string;
  descriptionOnly?: boolean;
}

// "2026-01-31T14:03:12.000-0300" → "2026-01-31 14:03", en la zona que da Jira.
function formatDate(value: string): string {
  return value.slice(0, 16).replace('T', ' ');
}

function formatComments(comments: JiraComment[]): string {
  if (comments.length === 0) return '## Comentarios\n_Sin comentarios._';
  return [
    `## Comentarios (${comments.length})`,
    ...comments.map((comment) =>
      [
        `### ${comment.author?.displayName ?? '_desconocido_'} · ${formatDate(comment.created)} · id ${comment.id}`,
        adfToMarkdown(comment.body) || '_Vacío._',
      ].join('\n\n'),
    ),
  ].join('\n\n');
}

function formatMarkdown(
  key: string,
  issue: JiraIssue,
  comments?: JiraComment[],
): string {
  const { fields } = issue;
  const description = adfToMarkdown(fields.description) || '_Sin descripción._';

  const summaryLine = [
    `**Tipo:** ${fields.issuetype.name}`,
    `**Estado:** ${fields.status.name}`,
  ];
  if (fields.priority)
    summaryLine.push(`**Prioridad:** ${fields.priority.name}`);

  const lines = [
    `# ${key}: ${fields.summary}`,
    '',
    `- ${summaryLine.join(' · ')}`,
    `- **Asignado:** ${fields.assignee?.displayName ?? '_sin asignar_'} · **Reporter:** ${fields.reporter?.displayName ?? '_desconocido_'}`,
  ];
  if (fields.labels.length > 0) {
    lines.push(`- **Labels:** ${fields.labels.join(', ')}`);
  }
  lines.push('', '## Descripción', description);
  if (comments) lines.push('', formatComments(comments));

  return lines.join('\n');
}

function formatJson(
  key: string,
  issue: JiraIssue,
  comments?: JiraComment[],
): string {
  const { fields } = issue;
  return JSON.stringify(
    {
      key,
      summary: fields.summary,
      status: fields.status.name,
      issueType: fields.issuetype.name,
      priority: fields.priority?.name ?? null,
      assignee: fields.assignee?.displayName ?? null,
      reporter: fields.reporter?.displayName ?? null,
      labels: fields.labels,
      description: adfToMarkdown(fields.description),
      ...(comments
        ? {
            comments: comments.map((comment) => ({
              id: comment.id,
              author: comment.author?.displayName ?? null,
              created: comment.created,
              updated: comment.updated,
              body: adfToMarkdown(comment.body),
            })),
          }
        : {}),
    },
    null,
    2,
  );
}

export function registerGetCommand(program: Command): void {
  program
    .command('get <key>')
    .description(
      'Obtiene el resumen y la descripción de un ticket (ej: WQM-136)',
    )
    .option(
      '--format <format>',
      'formato de salida: markdown o json',
      'markdown',
    )
    .option('--comments', 'incluye los comentarios, con su id')
    .option(
      '--comment <id>',
      'imprime solo ese comentario, listo para editar y volver a enviar con "comment --update"',
    )
    .option(
      '--description-only',
      'imprime solo la descripción, lista para editar y volver a enviar con "edit"',
    )
    .addHelpText(
      'after',
      `
Ejemplos:
  $ fi-jira get WQM-136
  $ fi-jira get wqm-136              # la key se normaliza a mayúsculas
  $ fi-jira get WQM-136 --format json
  $ fi-jira get WQM-136 --comments
  $ fi-jira get WQM-136 --description-only > descripcion.md

Exit codes: 0 ok · 2 uso inválido · 3 token inválido/expirado · 4 no encontrado/sin permiso · 5 error de red.`,
    )
    .action(async (rawKey: string, options: GetOptions) => {
      const key = normalizeIssueKey(rawKey);

      if (!isValidIssueKey(key)) {
        printError(
          `"${rawKey}" no tiene el formato de un ticket de Jira (ej: WQM-136).`,
        );
        process.exitCode = 2;
        return;
      }

      if (options.format !== 'markdown' && options.format !== 'json') {
        printError(
          `formato desconocido "${options.format}". Usá "markdown" o "json".`,
        );
        process.exitCode = 2;
        return;
      }

      // Las dos imprimen un único texto, sin nada alrededor.
      const isSingleText =
        options.descriptionOnly || options.comment !== undefined;
      if (
        (isSingleText && (options.comments || options.format !== 'markdown')) ||
        (options.descriptionOnly && options.comment !== undefined)
      ) {
        printError(
          '--description-only y --comment van solas: no se combinan entre sí, ni con --comments o --format json.',
        );
        process.exitCode = 2;
        return;
      }

      if (options.comment !== undefined && !/^\d+$/.test(options.comment)) {
        printError(
          `"${options.comment}" no es un id de comentario. Buscalo con "fi-jira get ${key} --comments".`,
        );
        process.exitCode = 2;
        return;
      }

      try {
        const settings = resolveJiraSettings();
        if (options.comment !== undefined) {
          const { body } = await getComment(settings, key, options.comment);
          console.log(adfToMarkdown(body));
          return;
        }
        const issue = await getIssue(settings, key);
        if (options.descriptionOnly) {
          const description = adfToMarkdown(issue.fields.description);
          if (description) console.log(description);
          return;
        }
        const comments = options.comments
          ? await listComments(settings, key)
          : undefined;
        console.log(
          options.format === 'json'
            ? formatJson(key, issue, comments)
            : formatMarkdown(key, issue, comments),
        );
      } catch (error) {
        reportIssueError(error, 'verlo');
      }
    });
}
