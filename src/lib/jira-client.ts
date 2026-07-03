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
    case 400:
      return 'Jira rechazó los datos enviados (400). Revisá el contenido de los campos.';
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

async function describeErrorBody(response: Response): Promise<string> {
  try {
    const body = (await response.clone().json()) as {
      errorMessages?: unknown;
      errors?: Record<string, unknown>;
    };
    if (Array.isArray(body.errorMessages) && body.errorMessages[0]) {
      return String(body.errorMessages[0]);
    }
    if (body.errors && typeof body.errors === 'object') {
      const [firstDetail] = Object.values(body.errors);
      if (firstDetail) return String(firstDetail);
    }
  } catch {
    // El body puede no ser JSON o venir vacío; se ignora y se usa el mensaje genérico.
  }
  return '';
}

function parseRetryAfterSeconds(response: Response): number | undefined {
  const header = response.headers.get('retry-after');
  if (!header) return undefined;
  const parsed = Number(header);
  return Number.isFinite(parsed) ? parsed : undefined;
}

interface JiraFetchOptions {
  method?: string;
  body?: unknown;
  timeoutMs?: number;
}

async function jiraFetch(
  settings: JiraSettings,
  path: string,
  options: JiraFetchOptions = {},
): Promise<unknown> {
  const { method = 'GET', body, timeoutMs = REQUEST_TIMEOUT_MS } = options;
  const url = `${settings.site}${path}`;
  const auth = Buffer.from(`${settings.email}:${settings.apiToken}`).toString(
    'base64',
  );

  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers: {
        Authorization: `Basic ${auth}`,
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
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
    const detail = await describeErrorBody(response);
    const message = describeErrorStatus(response.status, retryAfterSeconds);
    throw new JiraApiError(
      response.status,
      detail ? `${message} ${detail}` : message,
      retryAfterSeconds,
    );
  }

  if (response.status === 204) return undefined;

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
  return (await jiraFetch(settings, '/rest/api/3/myself', {
    timeoutMs,
  })) as JiraUser;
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
    { timeoutMs },
  )) as JiraIssue;
}

export interface JiraEditFields {
  summary?: string;
  description?: unknown;
}

export async function editIssue(
  settings: JiraSettings,
  key: string,
  fields: JiraEditFields,
  timeoutMs?: number,
): Promise<void> {
  await jiraFetch(settings, `/rest/api/3/issue/${encodeURIComponent(key)}`, {
    method: 'PUT',
    body: { fields },
    timeoutMs,
  });
}
