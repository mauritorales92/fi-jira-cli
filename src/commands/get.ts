import { Command } from 'commander';
import { adfToMarkdown } from '../lib/adf.js';
import { isValidIssueKey, normalizeIssueKey } from '../lib/issue-key.js';
import {
  getIssue,
  JiraApiError,
  JiraIssue,
  resolveJiraSettings,
} from '../lib/jira-client.js';
import { printError, printHint, reportCommonJiraError } from '../lib/output.js';

function reportGetError(error: unknown): void {
  if (reportCommonJiraError(error)) return;
  if (error instanceof JiraApiError) {
    printError(error.message);
    switch (error.status) {
      case 401:
        printHint('Ejecutá "fi-jira auth login" para renovar el token.');
        process.exitCode = 3;
        break;
      case 403:
      case 404:
        printHint(
          'El ticket no existe, la key está mal escrita, no tenés permiso para verlo, o el token expiró ' +
            '(Jira responde 404 en los tres casos). Si dudás, probá "fi-jira auth login" o "fi-jira auth status".',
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

function formatMarkdown(key: string, issue: JiraIssue): string {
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

  return lines.join('\n');
}

function formatJson(key: string, issue: JiraIssue): string {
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
    .addHelpText(
      'after',
      `
Ejemplos:
  $ fi-jira get WQM-136
  $ fi-jira get wqm-136              # la key se normaliza a mayúsculas
  $ fi-jira get WQM-136 --format json

Exit codes: 0 ok · 2 uso inválido · 3 token inválido/expirado · 4 no encontrado/sin permiso · 5 error de red.`,
    )
    .action(async (rawKey: string, options: { format: string }) => {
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

      try {
        const settings = resolveJiraSettings();
        const issue = await getIssue(settings, key);
        console.log(
          options.format === 'json'
            ? formatJson(key, issue)
            : formatMarkdown(key, issue),
        );
      } catch (error) {
        reportGetError(error);
      }
    });
}
