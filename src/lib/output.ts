import {
  InvalidCredentialsFileError,
  MissingCredentialsError,
} from './auth.js';
import { InvalidConfigFileError, MissingConfigError } from './config.js';
import { JiraApiError, JiraNetworkError } from './jira-client.js';

function isColorEnabled(): boolean {
  return Boolean(process.stderr.isTTY) && !process.env.NO_COLOR;
}

export function red(text: string): string {
  return isColorEnabled() ? `\x1b[31m${text}\x1b[0m` : text;
}

export function printError(message: string): void {
  console.error(red(`fi-jira: ${message}`));
}

export function printHint(message: string): void {
  console.error(message);
}

// Avisos sobre los datos (algo se pierde o se reubica): van por stderr y no los
// silencia --quiet, porque afectan lo que termina publicado.
export function printWarning(message: string): void {
  console.error(`fi-jira: aviso: ${message}`);
}

export function printInfo(message: string, quiet?: boolean): void {
  if (!quiet) console.log(message);
}

/**
 * Maneja los errores de config/credenciales (ausentes o con JSON inválido) y de red,
 * comunes a cualquier comando que hable con Jira. Devuelve true si `error` era de un
 * tipo conocido y ya se reportó (mensaje + exit code); false si el llamador debe
 * seguir intentando manejarlo (típicamente JiraApiError, cuyo significado por status
 * varía según el comando).
 */
export function reportCommonJiraError(error: unknown): boolean {
  if (
    error instanceof MissingConfigError ||
    error instanceof MissingCredentialsError ||
    error instanceof InvalidConfigFileError ||
    error instanceof InvalidCredentialsFileError
  ) {
    printError(error.message);
    process.exitCode = 2;
    return true;
  }
  if (error instanceof JiraNetworkError) {
    printError(error.message);
    printHint(
      'Revisá tu conexión a internet. Si el problema persiste, confirmá el site con "fi-jira config get site".',
    );
    process.exitCode = 5;
    return true;
  }
  return false;
}

/**
 * Reporta cualquier error de un comando que opera sobre un ticket: los comunes
 * (config, credenciales, red) y los que devuelve Jira, con el exit code que
 * documenta el README. `action` completa el mensaje ("...permiso para verlo").
 * Relanza lo que no reconoce.
 */
export function reportIssueError(
  error: unknown,
  action: 'verlo' | 'editarlo' | 'comentarlo',
): void {
  if (reportCommonJiraError(error)) return;
  if (!(error instanceof JiraApiError)) throw error;

  printError(error.message);
  switch (error.status) {
    case 400:
      // Al leer no hay datos propios que Jira pueda rechazar: es un error suyo.
      process.exitCode = action === 'verlo' ? 5 : 2;
      break;
    case 401:
      printHint('Ejecutá "fi-jira auth login" para renovar el token.');
      process.exitCode = 3;
      break;
    case 403:
    case 404:
      printHint(
        `El ticket no existe, la key está mal escrita, no tenés permiso para ${action}, o el token expiró ` +
          '(Jira responde 404 en varios de estos casos). Si dudás, probá "fi-jira auth login" o "fi-jira auth status".',
      );
      process.exitCode = 4;
      break;
    default:
      process.exitCode = 5;
  }
}
