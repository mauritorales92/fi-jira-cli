import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const cliPath = fileURLToPath(new URL('../index.js', import.meta.url));

interface CliResult {
  code: number;
  stdout: string;
  stderr: string;
}

async function runCli(args: string[]): Promise<CliResult> {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [
      cliPath,
      ...args,
    ]);
    return { code: 0, stdout, stderr };
  } catch (error) {
    const err = error as { code?: number; stdout?: string; stderr?: string };
    return {
      code: err.code ?? 1,
      stdout: err.stdout ?? '',
      stderr: err.stderr ?? '',
    };
  }
}

// Estos casos cortan antes de resolver config/credenciales, así que no
// necesitan `fi-jira config`/`auth login` ni red — corren en cualquier entorno.
describe('edit command (CLI)', () => {
  test('sin --summary ni --description sale con exit code 2', async () => {
    const { code, stderr } = await runCli(['edit', 'WQM-1']);
    assert.equal(code, 2);
    assert.match(stderr, /nada para editar/);
  });

  test('key con formato inválido sale con exit code 2', async () => {
    const { code, stderr } = await runCli([
      'edit',
      'not-a-key',
      '--summary',
      'x',
    ]);
    assert.equal(code, 2);
    assert.match(stderr, /no tiene el formato/);
  });

  test('--summary vacío/solo espacios sale con exit code 2', async () => {
    const { code, stderr } = await runCli([
      'edit',
      'WQM-1',
      '--summary',
      '   ',
    ]);
    assert.equal(code, 2);
    assert.match(stderr, /no puede estar vacío/);
  });

  test('--summary con salto de línea sale con exit code 2', async () => {
    const { code, stderr } = await runCli([
      'edit',
      'WQM-1',
      '--summary',
      'línea 1\nlínea 2',
    ]);
    assert.equal(code, 2);
    assert.match(stderr, /una sola línea/);
  });

  test('--description vacía/solo espacios sale con exit code 2', async () => {
    const { code, stderr } = await runCli([
      'edit',
      'WQM-1',
      '--description',
      '   ',
    ]);
    assert.equal(code, 2);
    assert.match(stderr, /no puede estar vacía/);
  });

  test('--replace-all sin --description sale con exit code 2', async () => {
    const { code, stderr } = await runCli([
      'edit',
      'WQM-1',
      '--summary',
      'x',
      '--replace-all',
    ]);
    assert.equal(code, 2);
    assert.match(stderr, /--replace-all solo aplica/);
  });

  test('--attach sin --description sale con exit code 2', async () => {
    const { code, stderr } = await runCli([
      'edit',
      'WQM-1',
      '--attach',
      'foo.png',
    ]);
    assert.equal(code, 2);
    assert.match(stderr, /--attach requiere --description/);
  });

  test('--attach con archivo inexistente sale con exit code 2', async () => {
    const { code, stderr } = await runCli([
      'edit',
      'WQM-1',
      '--description',
      'texto',
      '--attach',
      '/ruta/que/no/existe/xyz.png',
    ]);
    assert.equal(code, 2);
    assert.match(stderr, /no se pudo leer el archivo/);
  });
});
