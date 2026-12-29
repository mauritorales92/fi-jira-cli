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

function authHeader(settings: JiraSettings): string {
  const auth = Buffer.from(`${settings.email}:${settings.apiToken}`).toString(
    'base64',
  );
  return `Basic ${auth}`;
}

// Ejecuta un fetch mapeando cualquier fallo de conexión/timeout a JiraNetworkError.
// No interpreta el status HTTP: eso queda a cargo del llamador (una respuesta 3xx,
// por ejemplo, es válida al resolver el redirect de un adjunto).
async function runFetch(
  settings: JiraSettings,
  url: string,
  init: RequestInit,
  timeoutMs: number = REQUEST_TIMEOUT_MS,
): Promise<Response> {
  try {
    return await fetch(url, {
      ...init,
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
}

async function throwForStatus(response: Response): Promise<void> {
  const retryAfterSeconds = parseRetryAfterSeconds(response);
  const detail = await describeErrorBody(response);
  const message = describeErrorStatus(response.status, retryAfterSeconds);
  throw new JiraApiError(
    response.status,
    detail ? `${message} ${detail}` : message,
    retryAfterSeconds,
  );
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
  const { method = 'GET', body, timeoutMs } = options;
  const response = await runFetch(
    settings,
    `${settings.site}${path}`,
    {
      method,
      headers: {
        Authorization: authHeader(settings),
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    },
    timeoutMs,
  );

  if (!response.ok) await throwForStatus(response);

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

export interface JiraComment {
  id: string;
  author?: { displayName: string } | null;
  created: string;
  updated: string;
  body: unknown;
}

const COMMENTS_PAGE_SIZE = 100;

function commentPath(key: string, id?: string): string {
  const base = `/rest/api/3/issue/${encodeURIComponent(key)}/comment`;
  return id === undefined ? base : `${base}/${encodeURIComponent(id)}`;
}

// Todos los comentarios del ticket, del más viejo al más nuevo.
export async function listComments(
  settings: JiraSettings,
  key: string,
  timeoutMs?: number,
): Promise<JiraComment[]> {
  const comments: JiraComment[] = [];
  for (;;) {
    const query = new URLSearchParams({
      startAt: String(comments.length),
      maxResults: String(COMMENTS_PAGE_SIZE),
      orderBy: 'created',
    });
    const page = (await jiraFetch(
      settings,
      `${commentPath(key)}?${query.toString()}`,
      { timeoutMs },
    )) as { comments: JiraComment[]; total: number };
    comments.push(...page.comments);
    // Una página vacía corta aunque "total" diga otra cosa (ej. si borraron
    // comentarios mientras se paginaba).
    if (page.comments.length === 0 || comments.length >= page.total) {
      return comments;
    }
  }
}

export async function getComment(
  settings: JiraSettings,
  key: string,
  id: string,
  timeoutMs?: number,
): Promise<JiraComment> {
  return (await jiraFetch(settings, commentPath(key, id), {
    timeoutMs,
  })) as JiraComment;
}

export async function addComment(
  settings: JiraSettings,
  key: string,
  body: unknown,
  timeoutMs?: number,
): Promise<JiraComment> {
  return (await jiraFetch(settings, commentPath(key), {
    method: 'POST',
    body: { body },
    timeoutMs,
  })) as JiraComment;
}

export async function updateComment(
  settings: JiraSettings,
  key: string,
  id: string,
  body: unknown,
  timeoutMs?: number,
): Promise<JiraComment> {
  return (await jiraFetch(settings, commentPath(key, id), {
    method: 'PUT',
    body: { body },
    timeoutMs,
  })) as JiraComment;
}

export interface JiraAttachment {
  id: string;
  filename: string;
  content: string;
  mimeType: string;
}

// Sube un archivo como adjunto del ticket. El adjunto aparece en la sección
// "Adjuntos"; para embeberlo en la descripción hace falta resolver su UUID de
// media services con resolveMediaUuid() y armar el nodo ADF correspondiente.
export async function uploadAttachment(
  settings: JiraSettings,
  key: string,
  filename: string,
  data: Uint8Array,
  mimeType: string,
  timeoutMs?: number,
): Promise<JiraAttachment> {
  const form = new FormData();
  // Uint8Array.from produce un buffer propio (ArrayBuffer, no SharedArrayBuffer),
  // que es lo que Blob acepta como BlobPart sin quejarse el tipado.
  const blob = new Blob([Uint8Array.from(data)], { type: mimeType });
  form.append('file', blob, filename);

  const response = await runFetch(
    settings,
    `${settings.site}/rest/api/3/issue/${encodeURIComponent(key)}/attachments`,
    {
      method: 'POST',
      headers: {
        Authorization: authHeader(settings),
        Accept: 'application/json',
        // Jira exige este header para aceptar el upload (protección XSRF).
        'X-Atlassian-Token': 'no-check',
      },
      body: form,
    },
    timeoutMs,
  );

  if (!response.ok) await throwForStatus(response);

  const uploaded = (await response.json()) as JiraAttachment[];
  const attachment = uploaded[0];
  if (!attachment) {
    throw new JiraApiError(
      response.status,
      'Jira aceptó el upload pero no devolvió datos del adjunto.',
    );
  }
  return attachment;
}

// Resuelve el UUID de media services de un adjunto a partir de su "content" URL.
// El endpoint de contenido responde con un redirect (303) hacia
// api.media.atlassian.com/file/{uuid}/... — de ahí se extrae el UUID que usan
// los nodos `media` del ADF. No está documentado por Atlassian; se valida contra
// la instancia antes de confiar en él.
export async function resolveMediaUuid(
  settings: JiraSettings,
  contentUrl: string,
  timeoutMs?: number,
): Promise<string> {
  const response = await runFetch(
    settings,
    contentUrl,
    {
      method: 'GET',
      headers: { Authorization: authHeader(settings) },
      redirect: 'manual',
    },
    timeoutMs,
  );

  const location = response.headers.get('location');
  const uuid = location
    ? /\/file\/([0-9a-f-]{36})/i.exec(location)?.[1]
    : undefined;

  if (!uuid) {
    // Un status de error real (auth/permiso/404) se reporta como tal; un 3xx
    // sin Location cae al mensaje específico de más abajo.
    if (response.status >= 400) await throwForStatus(response);
    throw new JiraApiError(
      response.status,
      'No se pudo resolver el identificador de media del adjunto ' +
        '(Jira no devolvió el redirect esperado). El adjunto se subió igual, ' +
        'pero no se pudo embeber en la descripción.',
    );
  }

  return uuid;
}
