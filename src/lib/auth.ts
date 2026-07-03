import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { getConfigDir } from './config.js';

interface CredentialsFile {
  apiToken?: string;
}

function getCredentialsPath(): string {
  return join(getConfigDir(), 'credentials.json');
}

export class InvalidCredentialsFileError extends Error {}

export class MissingCredentialsError extends Error {
  constructor() {
    super('No hay un API token configurado. Ejecutá "fi-jira auth login".');
  }
}

function readCredentialsFile(): CredentialsFile {
  let raw: string;
  try {
    raw = readFileSync(getCredentialsPath(), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw error;
  }
  try {
    return JSON.parse(raw) as CredentialsFile;
  } catch {
    throw new InvalidCredentialsFileError(
      `El archivo de credenciales (${getCredentialsPath()}) tiene un JSON inválido. Ejecutá "fi-jira auth login" de nuevo.`,
    );
  }
}

export function saveApiToken(apiToken: string): void {
  mkdirSync(getConfigDir(), { recursive: true, mode: 0o700 });
  const path = getCredentialsPath();
  writeFileSync(path, JSON.stringify({ apiToken }, null, 2) + '\n', {
    mode: 0o600,
  });
  // writeFileSync solo aplica `mode` si crea el archivo; si ya existía con otros
  // permisos, forzamos 600 explícitamente.
  chmodSync(path, 0o600);
}

export function resolveApiToken(): string {
  const envToken = process.env.FI_JIRA_API_TOKEN?.trim();
  if (envToken) return envToken;
  const token = readCredentialsFile().apiToken;
  if (!token) throw new MissingCredentialsError();
  return token;
}
