import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  getConfigDir,
  InvalidConfigFileError,
  InvalidConfigValueError,
  isConfigKey,
  MissingConfigError,
  readConfigFile,
  resolveConfig,
  setConfigValue,
} from './config.js';

const ENV_KEYS = ['XDG_CONFIG_HOME', 'FI_JIRA_SITE', 'FI_JIRA_EMAIL'] as const;

describe('config', () => {
  let tmpDir: string;
  const originalEnv: Partial<Record<(typeof ENV_KEYS)[number], string>> = {};

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'fi-jira-config-test-'));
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

  test('isConfigKey reconoce claves válidas e inválidas', () => {
    assert.equal(isConfigKey('site'), true);
    assert.equal(isConfigKey('email'), true);
    assert.equal(isConfigKey('token'), false);
    assert.equal(isConfigKey(''), false);
  });

  test('getConfigDir respeta XDG_CONFIG_HOME', () => {
    assert.equal(getConfigDir(), join(tmpDir, 'fi-jira'));
  });

  test('readConfigFile devuelve {} si el archivo no existe todavía', () => {
    assert.deepEqual(readConfigFile(), {});
  });

  test('readConfigFile lanza InvalidConfigFileError con JSON corrupto', () => {
    mkdirSync(getConfigDir(), { recursive: true });
    writeFileSync(join(getConfigDir(), 'config.json'), '{ esto no es json ');
    assert.throws(() => readConfigFile(), InvalidConfigFileError);
  });

  test('setConfigValue normaliza el site (quita barra final)', () => {
    const normalized = setConfigValue('site', 'https://acme.atlassian.net/');
    assert.equal(normalized, 'https://acme.atlassian.net');
    assert.deepEqual(readConfigFile(), { site: 'https://acme.atlassian.net' });
  });

  test('setConfigValue rechaza site sin https', () => {
    assert.throws(
      () => setConfigValue('site', 'http://acme.atlassian.net'),
      InvalidConfigValueError,
    );
  });

  test('setConfigValue rechaza una URL de site inválida', () => {
    assert.throws(
      () => setConfigValue('site', 'no-es-una-url'),
      InvalidConfigValueError,
    );
  });

  test('setConfigValue valida el formato de email y recorta espacios', () => {
    assert.throws(
      () => setConfigValue('email', 'no-es-un-email'),
      InvalidConfigValueError,
    );
    assert.equal(setConfigValue('email', ' dev@acme.com '), 'dev@acme.com');
  });

  test('setConfigValue conserva valores previos al setear una clave distinta', () => {
    setConfigValue('site', 'https://acme.atlassian.net');
    setConfigValue('email', 'dev@acme.com');
    assert.deepEqual(readConfigFile(), {
      site: 'https://acme.atlassian.net',
      email: 'dev@acme.com',
    });
  });

  test('resolveConfig lanza MissingConfigError listando las claves faltantes', () => {
    assert.throws(
      () => resolveConfig(),
      (err: unknown) => {
        assert.ok(err instanceof MissingConfigError);
        assert.deepEqual(err.missing, ['site', 'email']);
        return true;
      },
    );
  });

  test('resolveConfig: variables de entorno tienen precedencia sobre el archivo', () => {
    setConfigValue('site', 'https://from-file.atlassian.net');
    setConfigValue('email', 'file@acme.com');
    process.env.FI_JIRA_SITE = 'https://from-env.atlassian.net';
    process.env.FI_JIRA_EMAIL = 'env@acme.com';
    assert.deepEqual(resolveConfig(), {
      site: 'https://from-env.atlassian.net',
      email: 'env@acme.com',
    });
  });
});
