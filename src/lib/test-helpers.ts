import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import type { AdfNode } from './adf.js';
import type { JiraSettings } from './jira-client.js';

// Soporte compartido por los tests; no lo importa ningún comando.

interface SchemaValidator {
  (data: unknown): boolean;
  errors?: { instancePath: string; message?: string }[] | null;
}

const require = createRequire(import.meta.url);
const { default: Ajv } = require('ajv-draft-04') as {
  default: new (options: object) => {
    compile(schema: object): SchemaValidator;
  };
};

// Esquema oficial de ADF, tal como lo publica Atlassian en
// @atlaskit/adf-schema (dist/json-schema/v1/full.json).
const schema = JSON.parse(
  readFileSync(
    new URL('../../test/fixtures/adf-schema.json', import.meta.url),
    'utf8',
  ),
) as object;
const validate = new Ajv({ strict: false }).compile(schema);

export function assertValidAdf(doc: unknown, context = ''): void {
  const ok = validate(doc);
  const detail = (validate.errors ?? [])
    .slice(-5)
    .map((error) => `${error.instancePath} ${error.message}`)
    .join('\n');
  assert.ok(ok, `ADF inválido ${context}\n${detail}\n${JSON.stringify(doc)}`);
}

// Quita lo que cambia en cada conversión sin afectar el contenido: ids locales,
// atributos vacíos y el orden de las marcas.
export function normalizeAdf(node: AdfNode): AdfNode {
  const attrs = { ...node.attrs };
  delete attrs.localId;
  return {
    type: node.type,
    ...(node.text !== undefined ? { text: node.text } : {}),
    ...(Object.keys(attrs).length > 0 ? { attrs } : {}),
    ...(node.marks?.length
      ? {
          marks: [...node.marks].sort((a, b) =>
            String(a.type).localeCompare(String(b.type)),
          ),
        }
      : {}),
    ...(node.content?.length
      ? { content: node.content.map(normalizeAdf) }
      : {}),
  };
}

/**
 * Levanta un servidor HTTP real en un puerto libre, corre `run` contra él con
 * un JiraSettings apuntando a ese puerto, y lo apaga al terminar. Se prefiere
 * un servidor real (en vez de mockear `fetch`) para ejercitar el comportamiento
 * real de headers/timeout/conexión que usa jira-client.
 */
export async function withMockServer(
  handler: http.RequestListener,
  run: (settings: JiraSettings) => Promise<void>,
): Promise<void> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address() as AddressInfo;
    const settings: JiraSettings = {
      site: `http://127.0.0.1:${port}`,
      email: 'test@example.com',
      apiToken: 'test-token',
    };
    await run(settings);
  } finally {
    server.closeAllConnections?.();
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
}

export function respondJson(
  res: http.ServerResponse,
  status: number,
  body: unknown,
): void {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

export function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => resolve(raw));
    req.on('error', reject);
  });
}

const cliPath = fileURLToPath(new URL('../index.js', import.meta.url));

export interface CliResult {
  code: number;
  stdout: string;
  stderr: string;
}

// Corre el CLI compilado como proceso aparte. Con `settings` apunta a ese Jira
// por variables de entorno, sin tocar la configuración de la máquina.
export function runCli(
  args: string[],
  options: {
    settings?: JiraSettings;
    stdin?: string;
    stdinDelayMs?: number;
  } = {},
): Promise<CliResult> {
  const { settings, stdin, stdinDelayMs = 0 } = options;
  return new Promise((resolve) => {
    const child = execFile(
      process.execPath,
      [cliPath, ...args],
      {
        env: {
          ...process.env,
          ...(settings
            ? {
                FI_JIRA_SITE: settings.site,
                FI_JIRA_EMAIL: settings.email,
                FI_JIRA_API_TOKEN: settings.apiToken,
              }
            : {}),
        },
      },
      (error, stdout, stderr) => {
        const code = typeof error?.code === 'number' ? error.code : 1;
        resolve({ code: error ? code : 0, stdout, stderr });
      },
    );
    setTimeout(() => child.stdin?.end(stdin ?? ''), stdinDelayMs);
  });
}
