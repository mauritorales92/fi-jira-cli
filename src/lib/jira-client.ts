import { resolveApiToken } from './auth.js';
import { resolveConfig } from './config.js';

export interface JiraSettings {
  site: string;
  email: string;
  apiToken: string;
}

export function resolveJiraSettings(): JiraSettings {
  const { site, email } = resolveConfig();
  const apiToken = resolveApiToken();
  return { site, email, apiToken };
}

export class JiraApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly retryAfterSeconds?: number,
  ) {
    super(message);
  }
}

export class JiraNetworkError extends Error {}

const REQUEST_TIMEOUT_MS = 15_000;

function describeErrorStatus(
  status: number,
  retryAfterSeconds?: number,
): string {
  switch (status) {
    case 401:
      return 'Credenciales inválidas (401). El API token puede ser incorrecto o haber expirado.';
    case 403:
      return 'Sin permiso (403) para acceder a este recurso en Jira.';
    case 404:
      return 'No encontrado (404).';
    case 429:
      return retryAfterSeconds
        ? `Límite de requests alcanzado (429). Reintentá en ${retryAfterSeconds}s.`
        : 'Límite de requests alcanzado (429). Esperá un momento y volvé a intentar.';
    default:
      return `Jira respondió con un error ${status}.`;
  }
}

function parseRetryAfterSeconds(response: Response): number | undefined {
  const header = response.headers.get('retry-after');
  if (!header) return undefined;
  const parsed = Number(header);
  return Number.isFinite(parsed) ? parsed : undefined;
}

async function jiraFetch(
  settings: JiraSettings,
  path: string,
  timeoutMs: number = REQUEST_TIMEOUT_MS,
): Promise<unknown> {
  const url = `${settings.site}${path}`;
  const auth = Buffer.from(`${settings.email}:${settings.apiToken}`).toString(
    'base64',
  );

  let response: Response;
  try {
    response = await fetch(url, {
      headers: {
        Authorization: `Basic ${auth}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') {
      throw new JiraNetworkError(
        `Tiempo de espera agotado al contactar ${settings.site}.`,
      );
    }
    throw new JiraNetworkError(
      `No se pudo conectar a ${settings.site}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  if (!response.ok) {
    const retryAfterSeconds = parseRetryAfterSeconds(response);
    throw new JiraApiError(
      response.status,
      describeErrorStatus(response.status, retryAfterSeconds),
      retryAfterSeconds,
    );
  }

  return response.json();
}

export interface JiraUser {
  accountId: string;
  displayName: string;
  emailAddress?: string;
}

export async function getMyself(
  settings: JiraSettings,
  timeoutMs?: number,
): Promise<JiraUser> {
  return (await jiraFetch(
    settings,
    '/rest/api/3/myself',
    timeoutMs,
  )) as JiraUser;
}

export interface JiraIssueFields {
  summary: string;
  description: unknown;
  status: { name: string };
  issuetype: { name: string };
  priority?: { name: string } | null;
  assignee?: { displayName: string } | null;
  reporter?: { displayName: string } | null;
  labels: string[];
}

export interface JiraIssue {
  key: string;
  fields: JiraIssueFields;
}

const ISSUE_FIELDS = [
  'summary',
  'description',
  'status',
  'issuetype',
  'priority',
  'assignee',
  'reporter',
  'labels',
];

export async function getIssue(
  settings: JiraSettings,
  key: string,
  timeoutMs?: number,
): Promise<JiraIssue> {
  const query = new URLSearchParams({ fields: ISSUE_FIELDS.join(',') });
  return (await jiraFetch(
    settings,
    `/rest/api/3/issue/${encodeURIComponent(key)}?${query.toString()}`,
    timeoutMs,
  )) as JiraIssue;
}
