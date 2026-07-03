import { Command } from 'commander';
import {
  CONFIG_KEYS,
  InvalidConfigValueError,
  isConfigKey,
  readConfigFile,
  setConfigValue,
} from '../lib/config.js';
import { printError, printInfo, reportCommonJiraError } from '../lib/output.js';

interface GlobalOptions {
  quiet?: boolean;
}

export function registerConfigCommand(program: Command): void {
  const config = program
    .command('config')
    .description('Gestiona la configuración de fi-jira (site, email)');

  config
    .command('set <key> <value>')
    .description(`Define un valor de configuración (${CONFIG_KEYS.join(', ')})`)
    .action(
      (key: string, value: string, _options: unknown, command: Command) => {
        const { quiet } = command.optsWithGlobals<GlobalOptions>();
        if (!isConfigKey(key)) {
          printError(
            `clave desconocida "${key}". Claves válidas: ${CONFIG_KEYS.join(', ')}.`,
          );
          process.exitCode = 2;
          return;
        }
        try {
          const normalized = setConfigValue(key, value);
          printInfo(`${key} = ${normalized}`, quiet);
        } catch (error) {
          if (error instanceof InvalidConfigValueError) {
            printError(error.message);
            process.exitCode = 2;
            return;
          }
          throw error;
        }
      },
    );

  config
    .command('get <key>')
    .description('Muestra un valor de configuración')
    .action((key: string) => {
      if (!isConfigKey(key)) {
        printError(
          `clave desconocida "${key}". Claves válidas: ${CONFIG_KEYS.join(', ')}.`,
        );
        process.exitCode = 2;
        return;
      }
      try {
        const value = readConfigFile()[key];
        if (value === undefined) {
          printError(`"${key}" no está configurado.`);
          process.exitCode = 2;
          return;
        }
        console.log(value);
      } catch (error) {
        if (reportCommonJiraError(error)) return;
        throw error;
      }
    });

  config
    .command('list')
    .description('Lista toda la configuración')
    .action(() => {
      try {
        const current = readConfigFile();
        for (const key of CONFIG_KEYS) {
          console.log(`${key} = ${current[key] ?? '(sin definir)'}`);
        }
      } catch (error) {
        if (reportCommonJiraError(error)) return;
        throw error;
      }
    });
}
