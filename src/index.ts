#!/usr/bin/env node
import { createRequire } from 'node:module';
import { Command, CommanderError } from 'commander';
import { registerAuthCommand } from './commands/auth.js';
import { registerCommentCommand } from './commands/comment.js';
import { registerConfigCommand } from './commands/config.js';
import { registerEditCommand } from './commands/edit.js';
import { registerGetCommand } from './commands/get.js';
import { printError, red } from './lib/output.js';

const require = createRequire(import.meta.url);
const packageJson = require('../package.json') as { version: string };

const program = new Command();

program
  .name('fi-jira')
  .description(
    'Lee tickets de Jira Cloud, edita su resumen y descripción, y agrega comentarios, con formato enriquecido',
  )
  .version(packageJson.version)
  .option(
    '-q, --quiet',
    'suprime mensajes informativos (deja solo datos y errores)',
  )
  .configureOutput({
    outputError: (str, write) => write(red(str)),
  })
  .addHelpText(
    'after',
    `
Ejemplos:
  $ fi-jira config set site https://tuempresa.atlassian.net
  $ fi-jira config set email vos@tuempresa.com
  $ fi-jira auth login
  $ fi-jira get WQM-136
  $ fi-jira get WQM-136 --format json
  $ fi-jira edit WQM-136 --summary "Nuevo título"
  $ fi-jira edit WQM-136 --description-file spec.md --dry-run
  $ fi-jira comment WQM-136 --body "Listo para **revisar**"

Ayuda de un subcomando específico:
  $ fi-jira get --help
  $ fi-jira edit --help
  $ fi-jira comment --help
  $ fi-jira auth --help
  $ fi-jira config --help`,
  )
  // Sin esto, commander llama a process.exit() directo ante un uso inválido
  // (comando desconocido, argumento faltante, etc.) con exit code 1 propio,
  // sin pasar por nuestro catch de abajo — y el contrato del CLI pide 2 (uso
  // inválido) para esos casos, no 1 (genérico). exitOverride() hace que tire
  // un CommanderError en su lugar, ya con el mensaje impreso a stderr.
  .exitOverride();

registerConfigCommand(program);
registerAuthCommand(program);
registerGetCommand(program);
registerEditCommand(program);
registerCommentCommand(program);

program.parseAsync(process.argv).catch((error: unknown) => {
  if (error instanceof CommanderError) {
    process.exitCode = error.exitCode === 0 ? 0 : 2;
    return;
  }
  printError(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
