import { password } from '@inquirer/prompts';
import { Command } from 'commander';
import { saveApiToken } from '../lib/auth.js';
import {
  getMyself,
  JiraApiError,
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

function reportAuthError(error: unknown): void {
  if (reportCommonJiraError(error)) return;
  if (error instanceof JiraApiError) {
    printError(error.message);
    switch (error.status) {
      case 401:
        printHint('Ejecutá "fi-jira auth login" para renovar el token.');
        process.exitCode = 3;
        break;
      case 403:
        printHint(
          'El token es válido pero la cuenta no tiene permiso. Consultá a un administrador de Jira.',
        );
        process.exitCode = 3;
        break;
      case 404:
        printHint(
          'Revisá la URL con "fi-jira config set site <url>": probablemente esté mal escrita.',
        );
        process.exitCode = 2;
        break;
      default:
        process.exitCode = 5;
    }
    return;
  }
  throw error;
}

export function registerAuthCommand(program: Command): void {
  const auth = program
    .command('auth')
    .description('Gestiona la autenticación con Jira Cloud');

  auth
    .command('login')
    .description('Guarda el API token de Jira de forma segura')
    .option('--token <token>', 'API token (para uso no interactivo/scripts)')
    .action(async (options: { token?: string }, command: Command) => {
      const { quiet } = command.optsWithGlobals<GlobalOptions>();
      let token = options.token?.trim();

      if (!token) {
        if (!process.stdin.isTTY) {
          printError(
            'no se detectó una terminal interactiva. Usá "fi-jira auth login --token <TOKEN>".',
          );
          process.exitCode = 2;
          return;
        }
        token = (
          await password({
            message:
              'API token de Jira (https://id.atlassian.com/manage-profile/security/api-tokens):',
            mask: '*',
          })
        ).trim();
      }

      if (!token) {
        printError('el token no puede estar vacío.');
        process.exitCode = 2;
        return;
      }

      saveApiToken(token);

      try {
        const settings = resolveJiraSettings();
        const user = await getMyself(settings);
        printInfo(
          `Token guardado. Autenticado como ${user.displayName} (${user.emailAddress ?? settings.email}).`,
          quiet,
        );
      } catch (error) {
        printInfo(
          'Token guardado, pero no se pudo validar contra Jira todavía:',
          quiet,
        );
        reportAuthError(error);
      }
    });

  auth
    .command('status')
    .description('Verifica las credenciales configuradas')
    .action(async (_options: unknown, command: Command) => {
      const { quiet } = command.optsWithGlobals<GlobalOptions>();
      try {
        const settings = resolveJiraSettings();
        const user = await getMyself(settings);
        printInfo(
          `Autenticado como ${user.displayName} (${user.emailAddress ?? settings.email}) en ${settings.site}.`,
          quiet,
        );
      } catch (error) {
        reportAuthError(error);
      }
    });
}
