import {
  InvalidCredentialsFileError,
  MissingCredentialsError,
} from './auth.js';
import { InvalidConfigFileError, MissingConfigError } from './config.js';
import { JiraNetworkError } from './jira-client.js';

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
