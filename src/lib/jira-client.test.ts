import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, test } from 'node:test';
import {
  editIssue,
  getIssue,
  getMyself,
  JiraApiError,
  JiraNetworkError,
  resolveMediaUuid,
  type JiraSettings,
  uploadAttachment,
} from './jira-client.js';

/**
 * Levanta un servidor HTTP real en un puerto libre, corre `run` contra él con
 * un JiraSettings apuntando a ese puerto, y lo apaga al terminar. Se prefiere
 * un servidor real (en vez de mockear `fetch`) para ejercitar el comportamiento
 * real de headers/timeout/conexión que usa jira-client.
 */
async function withMockServer(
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

function respondJson(
  res: http.ServerResponse,
  status: number,
  body: unknown,
): void {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => resolve(raw));
    req.on('error', reject);
  });
}

describe('jira-client', () => {
  test('getMyself: 200 devuelve el usuario parseado', async () => {
    await withMockServer(
      (req, res) => {
        assert.equal(req.url, '/rest/api/3/myself');
        assert.match(req.headers.authorization ?? '', /^Basic /);
        respondJson(res, 200, {
          accountId: '1',
          displayName: 'Ana',
          emailAddress: 'ana@x.com',
        });
      },
      async (settings) => {
        const user = await getMyself(settings);
        assert.equal(user.displayName, 'Ana');
        assert.equal(user.emailAddress, 'ana@x.com');
      },
    );
  });

  test('getMyself: 401 lanza JiraApiError con status 401', async () => {
    await withMockServer(
      (_req, res) => respondJson(res, 401, { errorMessages: ['unauthorized'] }),
      async (settings) => {
        await assert.rejects(getMyself(settings), (err: unknown) => {
          assert.ok(err instanceof JiraApiError);
          assert.equal(err.status, 401);
          assert.match(err.message, /Credenciales inválidas/);
          return true;
        });
      },
    );
  });

  test('getMyself: 403 lanza JiraApiError con status 403', async () => {
    await withMockServer(
      (_req, res) => respondJson(res, 403, {}),
      async (settings) => {
        await assert.rejects(getMyself(settings), (err: unknown) => {
          assert.ok(err instanceof JiraApiError);
          assert.equal(err.status, 403);
          return true;
        });
      },
    );
  });

  test('getIssue: 404 lanza JiraApiError con status 404', async () => {
    await withMockServer(
      (_req, res) => respondJson(res, 404, {}),
      async (settings) => {
        await assert.rejects(getIssue(settings, 'WQM-1'), (err: unknown) => {
          assert.ok(err instanceof JiraApiError);
          assert.equal(err.status, 404);
          return true;
        });
      },
    );
  });

  test('getIssue: 429 con Retry-After expone retryAfterSeconds y lo menciona en el mensaje', async () => {
    await withMockServer(
      (_req, res) => {
        res.writeHead(429, {
          'Content-Type': 'application/json',
          'Retry-After': '30',
        });
        res.end(JSON.stringify({}));
      },
      async (settings) => {
        await assert.rejects(getIssue(settings, 'WQM-1'), (err: unknown) => {
          assert.ok(err instanceof JiraApiError);
          assert.equal(err.status, 429);
          assert.equal(err.retryAfterSeconds, 30);
          assert.match(err.message, /30s/);
          return true;
        });
      },
    );
  });

  test('getIssue: 429 sin Retry-After no rompe y deja retryAfterSeconds undefined', async () => {
    await withMockServer(
      (_req, res) => respondJson(res, 429, {}),
      async (settings) => {
        await assert.rejects(getIssue(settings, 'WQM-1'), (err: unknown) => {
          assert.ok(err instanceof JiraApiError);
          assert.equal(err.retryAfterSeconds, undefined);
          return true;
        });
      },
    );
  });

  test('getIssue: un status desconocido (500) cae al mensaje genérico', async () => {
    await withMockServer(
      (_req, res) => respondJson(res, 500, {}),
      async (settings) => {
        await assert.rejects(getIssue(settings, 'WQM-1'), (err: unknown) => {
          assert.ok(err instanceof JiraApiError);
          assert.equal(err.status, 500);
          assert.match(err.message, /error 500/);
          return true;
        });
      },
    );
  });

  test('getIssue: 200 devuelve el issue parseado', async () => {
    await withMockServer(
      (req, res) => {
        assert.match(req.url ?? '', /^\/rest\/api\/3\/issue\/WQM-1\?/);
        respondJson(res, 200, {
          key: 'WQM-1',
          fields: {
            summary: 'Título de prueba',
            description: null,
            status: { name: 'Abierto' },
            issuetype: { name: 'Tarea' },
            priority: null,
            assignee: null,
            reporter: null,
            labels: [],
          },
        });
      },
      async (settings) => {
        const issue = await getIssue(settings, 'WQM-1');
        assert.equal(issue.fields.summary, 'Título de prueba');
      },
    );
  });

  test('conexión rechazada produce JiraNetworkError', async () => {
    // Puerto privilegiado: normalmente nadie escucha ahí sin ser root.
    const settings: JiraSettings = {
      site: 'http://127.0.0.1:1',
      email: 'a@b.com',
      apiToken: 'x',
    };
    await assert.rejects(getMyself(settings), (err: unknown) => {
      assert.ok(err instanceof JiraNetworkError);
      assert.match(err.message, /No se pudo conectar/);
      return true;
    });
  });

  test('timeout produce JiraNetworkError con mensaje de tiempo agotado', async () => {
    await withMockServer(
      () => {
        // Nunca responde: fuerza a que el timeout (inyectado corto, ver abajo) dispare.
      },
      async (settings) => {
        await assert.rejects(
          getIssue(settings, 'WQM-1', 50),
          (err: unknown) => {
            assert.ok(err instanceof JiraNetworkError);
            assert.match(err.message, /Tiempo de espera agotado/);
            return true;
          },
        );
      },
    );
  });

  test('editIssue: 204 envía PUT con el body correcto y resuelve sin valor', async () => {
    await withMockServer(
      async (req, res) => {
        assert.equal(req.method, 'PUT');
        assert.equal(req.url, '/rest/api/3/issue/WQM-1');
        assert.match(req.headers.authorization ?? '', /^Basic /);
        assert.equal(req.headers['content-type'], 'application/json');
        const body = JSON.parse(await readBody(req));
        assert.deepEqual(body, { fields: { summary: 'Nuevo' } });
        res.writeHead(204);
        res.end();
      },
      async (settings) => {
        const result = await editIssue(settings, 'WQM-1', {
          summary: 'Nuevo',
        });
        assert.equal(result, undefined);
      },
    );
  });

  test('editIssue: envía la descripción como documento ADF', async () => {
    await withMockServer(
      async (req, res) => {
        const body = JSON.parse(await readBody(req)) as {
          fields: { description: { type: string; version: number } };
        };
        assert.equal(body.fields.description.type, 'doc');
        assert.equal(body.fields.description.version, 1);
        res.writeHead(204);
        res.end();
      },
      async (settings) => {
        await editIssue(settings, 'WQM-1', {
          description: { type: 'doc', version: 1, content: [] },
        });
      },
    );
  });

  test('editIssue: 400 lanza JiraApiError con status 400', async () => {
    await withMockServer(
      (_req, res) =>
        respondJson(res, 400, { errors: { summary: 'no puede tener saltos' } }),
      async (settings) => {
        await assert.rejects(
          editIssue(settings, 'WQM-1', { summary: 'x' }),
          (err: unknown) => {
            assert.ok(err instanceof JiraApiError);
            assert.equal(err.status, 400);
            assert.match(err.message, /rechazó los datos/);
            assert.match(err.message, /no puede tener saltos/);
            return true;
          },
        );
      },
    );
  });

  test('editIssue: 404 lanza JiraApiError con status 404', async () => {
    await withMockServer(
      (_req, res) => respondJson(res, 404, {}),
      async (settings) => {
        await assert.rejects(
          editIssue(settings, 'WQM-1', { summary: 'x' }),
          (err: unknown) => {
            assert.ok(err instanceof JiraApiError);
            assert.equal(err.status, 404);
            return true;
          },
        );
      },
    );
  });

  test('uploadAttachment: POST multipart con X-Atlassian-Token devuelve el adjunto', async () => {
    await withMockServer(
      (req, res) => {
        assert.equal(req.method, 'POST');
        assert.equal(req.url, '/rest/api/3/issue/WQM-1/attachments');
        assert.equal(req.headers['x-atlassian-token'], 'no-check');
        assert.match(
          req.headers['content-type'] ?? '',
          /^multipart\/form-data/,
        );
        respondJson(res, 200, [
          {
            id: '191784',
            filename: 'foto.png',
            content: `http://${req.headers.host}/rest/api/3/attachment/content/191784`,
            mimeType: 'image/png',
          },
        ]);
      },
      async (settings) => {
        const att = await uploadAttachment(
          settings,
          'WQM-1',
          'foto.png',
          new Uint8Array([1, 2, 3]),
          'image/png',
        );
        assert.equal(att.id, '191784');
        assert.equal(att.filename, 'foto.png');
        assert.match(att.content, /attachment\/content\/191784$/);
      },
    );
  });

  test('uploadAttachment: 403 lanza JiraApiError con status 403', async () => {
    await withMockServer(
      (_req, res) => respondJson(res, 403, {}),
      async (settings) => {
        await assert.rejects(
          uploadAttachment(
            settings,
            'WQM-1',
            'foto.png',
            new Uint8Array([1]),
            'image/png',
          ),
          (err: unknown) => {
            assert.ok(err instanceof JiraApiError);
            assert.equal(err.status, 403);
            return true;
          },
        );
      },
    );
  });

  test('resolveMediaUuid: extrae el UUID del redirect 303 (Location)', async () => {
    const uuid = 'edbebb2d-ae8c-497b-860b-6a7ddd07e944';
    await withMockServer(
      (req, res) => {
        assert.match(req.url ?? '', /\/attachment\/content\/191784$/);
        res.writeHead(303, {
          Location: `https://api.media.atlassian.com/file/${uuid}/binary?token=abc&client=xyz`,
        });
        res.end();
      },
      async (settings) => {
        const resolved = await resolveMediaUuid(
          settings,
          `${settings.site}/rest/api/3/attachment/content/191784`,
        );
        assert.equal(resolved, uuid);
      },
    );
  });

  test('resolveMediaUuid: 303 sin Location lanza JiraApiError explicativo', async () => {
    await withMockServer(
      (_req, res) => {
        res.writeHead(303);
        res.end();
      },
      async (settings) => {
        await assert.rejects(
          resolveMediaUuid(settings, `${settings.site}/x`),
          (err: unknown) => {
            assert.ok(err instanceof JiraApiError);
            assert.match(err.message, /no se pudo resolver/i);
            return true;
          },
        );
      },
    );
  });

  test('resolveMediaUuid: 401 se reporta como error de auth, no como "no resuelto"', async () => {
    await withMockServer(
      (_req, res) => respondJson(res, 401, {}),
      async (settings) => {
        await assert.rejects(
          resolveMediaUuid(settings, `${settings.site}/x`),
          (err: unknown) => {
            assert.ok(err instanceof JiraApiError);
            assert.equal(err.status, 401);
            return true;
          },
        );
      },
    );
  });
});
