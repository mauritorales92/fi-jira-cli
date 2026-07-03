import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isValidIssueKey, normalizeIssueKey } from './lib/issue-key.js';
import { getIssue, type JiraSettings } from './lib/jira-client.js';

// Test de humo manual/CI contra la Jira real. No corre en `npm test` por
// defecto: hace falta optar explícitamente (para no pegarle a la API real
// solo porque el dev tiene FI_JIRA_* seteadas para uso interactivo).
//
//   FI_JIRA_RUN_SMOKE_TEST=1 FI_JIRA_SITE=... FI_JIRA_EMAIL=... \
//     FI_JIRA_API_TOKEN=... npm test
//
// `FI_JIRA_SMOKE_KEY` es opcional (default: WQM-136, el ticket de referencia
// usado a lo largo de este proyecto).
const shouldRun = process.env.FI_JIRA_RUN_SMOKE_TEST === '1';

test(
  'smoke: get contra un ticket real de Jira',
  {
    skip: shouldRun
      ? false
      : 'seteá FI_JIRA_RUN_SMOKE_TEST=1 (+ FI_JIRA_SITE/EMAIL/API_TOKEN) para correr este test',
  },
  async () => {
    const site = process.env.FI_JIRA_SITE;
    const email = process.env.FI_JIRA_EMAIL;
    const apiToken = process.env.FI_JIRA_API_TOKEN;
    assert.ok(
      site && email && apiToken,
      'faltan FI_JIRA_SITE/FI_JIRA_EMAIL/FI_JIRA_API_TOKEN',
    );

    const key = normalizeIssueKey(process.env.FI_JIRA_SMOKE_KEY ?? 'WQM-136');
    assert.ok(isValidIssueKey(key), `key inválida: ${key}`);

    const settings: JiraSettings = { site, email, apiToken };
    const issue = await getIssue(settings, key);

    assert.equal(issue.key, key);
    assert.ok(issue.fields.summary.length > 0, 'summary vacío');
    assert.ok(issue.fields.status.name.length > 0, 'status vacío');
    assert.ok(issue.fields.issuetype.name.length > 0, 'issuetype vacío');
  },
);
