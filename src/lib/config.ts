import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export interface JiraConfig {
  site?: string;
  email?: string;
}

export const CONFIG_KEYS = ['site', 'email'] as const;
export type ConfigKey = (typeof CONFIG_KEYS)[number];

export function isConfigKey(key: string): key is ConfigKey {
  return (CONFIG_KEYS as readonly string[]).includes(key);
}

export function getConfigDir(): string {
  const xdgConfigHome = process.env.XDG_CONFIG_HOME;
  const base = xdgConfigHome?.trim()
    ? xdgConfigHome
    : join(homedir(), '.config');
  return join(base, 'fi-jira');
}

function getConfigPath(): string {
  return join(getConfigDir(), 'config.json');
}

export class InvalidConfigFileError extends Error {}

export class InvalidConfigValueError extends Error {}

export class MissingConfigError extends Error {
  constructor(public readonly missing: ConfigKey[]) {
    super(
      `Falta configurar: ${missing.join(', ')}. Ejecutá "fi-jira config set <clave> <valor>".`,
    );
  }
}

export function readConfigFile(): JiraConfig {
  let raw: string;
  try {
    raw = readFileSync(getConfigPath(), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw error;
  }
  try {
    return JSON.parse(raw) as JiraConfig;
  } catch {
    throw new InvalidConfigFileError(
      `El archivo de configuración (${getConfigPath()}) tiene un JSON inválido. Corregilo o borralo y volvé a ejecutar "fi-jira config set".`,
    );
  }
}

function writeConfigFile(config: JiraConfig): void {
  mkdirSync(getConfigDir(), { recursive: true, mode: 0o700 });
  writeFileSync(getConfigPath(), JSON.stringify(config, null, 2) + '\n', {
    mode: 0o600,
  });
}

function normalizeSite(site: string): string {
  return site.trim().replace(/\/+$/, '');
}

function normalizeConfigValue(key: ConfigKey, value: string): string {
  const trimmed = value.trim();
  if (key === 'site') {
    let url: URL;
    try {
      url = new URL(trimmed);
    } catch {
      throw new InvalidConfigValueError(
        `"${value}" no es una URL válida. Ejemplo: https://tuempresa.atlassian.net`,
      );
    }
    if (url.protocol !== 'https:') {
      throw new InvalidConfigValueError(
        'El site debe usar https:// (Jira Cloud no sirve por HTTP).',
      );
    }
    return normalizeSite(trimmed);
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
    throw new InvalidConfigValueError(`"${value}" no parece un email válido.`);
  }
  return trimmed;
}

export function setConfigValue(key: ConfigKey, value: string): string {
  const normalized = normalizeConfigValue(key, value);
  const config = readConfigFile();
  config[key] = normalized;
  writeConfigFile(config);
  return normalized;
}

export function resolveConfig(): { site: string; email: string } {
  const file = readConfigFile();
  const site = process.env.FI_JIRA_SITE?.trim() || file.site;
  const email = process.env.FI_JIRA_EMAIL?.trim() || file.email;

  if (!site || !email) {
    const missing: ConfigKey[] = [];
    if (!site) missing.push('site');
    if (!email) missing.push('email');
    throw new MissingConfigError(missing);
  }

  return { site: normalizeSite(site), email: email.trim() };
}
