import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  InvalidCredentialsFileError,
  MissingCredentialsError,
  resolveApiToken,
  saveApiToken,
} from './auth.js';
import { getConfigDir } from './config.js';

const ENV_KEYS = ['XDG_CONFIG_HOME', 'FI_JIRA_API_TOKEN'] as const;

describe('auth (credenciales)', () => {
  let tmpDir: string;
  const originalEnv: Partial<Record<(typeof ENV_KEYS)[number], string>> = {};

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'fi-jira-auth-test-'));
    for (const key of ENV_KEYS) {
      originalEnv[key] = process.env[key];
      delete process.env[key];
    }
    process.env.XDG_CONFIG_HOME = tmpDir;
  });

  afterEach(() => {
    for (const key of ENV_KEYS) {
      const value = originalEnv[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(tmpDir, { recursive: true, force: true });
  });

  test('resolveApiToken lanza MissingCredentialsError si no hay nada configurado', () => {
    assert.throws(() => resolveApiToken(), MissingCredentialsError);
  });

  test('saveApiToken persiste el token y resolveApiToken lo recupera', () => {
    saveApiToken('mi-token-secreto');
    assert.equal(resolveApiToken(), 'mi-token-secreto');
  });

  test('resolveApiToken prioriza FI_JIRA_API_TOKEN sobre el archivo', () => {
    saveApiToken('token-de-archivo');
    process.env.FI_JIRA_API_TOKEN = 'token-de-env';
    assert.equal(resolveApiToken(), 'token-de-env');
  });

  test('saveApiToken escribe credentials.json con permisos 600', () => {
    saveApiToken('mi-token-secreto');
    const path = join(getConfigDir(), 'credentials.json');
    const mode = statSync(path).mode & 0o777;
    assert.equal(mode, 0o600);
  });

  test('resolveApiToken lanza InvalidCredentialsFileError con JSON corrupto', () => {
    mkdirSync(getConfigDir(), { recursive: true });
    writeFileSync(join(getConfigDir(), 'credentials.json'), 'no es json');
    assert.throws(() => resolveApiToken(), InvalidCredentialsFileError);
  });
});
