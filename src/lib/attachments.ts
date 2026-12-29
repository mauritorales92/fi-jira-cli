import { readFileSync } from 'node:fs';
import { basename, extname } from 'node:path';
import { NewMedia } from './adf.js';
import {
  JiraSettings,
  resolveMediaUuid,
  uploadAttachment,
} from './jira-client.js';
import { InvalidInputError } from './rich-text.js';

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
};

function mimeTypeFor(filename: string): string {
  return (
    MIME_BY_EXT[extname(filename).toLowerCase()] ?? 'application/octet-stream'
  );
}

// Un archivo de --attach ya leído, todavía sin subir.
export interface PendingAttachment {
  filename: string;
  data: Buffer;
  mimeType: string;
}

// Acumulador de commander para que --attach se pueda repetir.
export function collectAttach(
  value: string,
  previous: string[] = [],
): string[] {
  return previous.concat([value]);
}

// Se leen antes de tocar la red, para fallar rápido y claro si alguno no existe
// o no se puede leer.
export function readAttachments(paths: string[] = []): PendingAttachment[] {
  return paths.map((path) => {
    const filename = basename(path);
    try {
      return {
        filename,
        data: readFileSync(path),
        mimeType: mimeTypeFor(filename),
      };
    } catch (error) {
      throw new InvalidInputError(
        `no se pudo leer el archivo "${path}": ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  });
}

// Lo mismo que devuelve uploadAttachments, pero sin subir nada (--dry-run).
export function previewMedia(attachments: PendingAttachment[]): NewMedia[] {
  return attachments.map(({ filename }) => ({
    uuid: 'vista-previa',
    filename,
  }));
}

// Sube cada archivo y resuelve su UUID de media, que hace falta para embeberlo.
// Conserva el orden.
export async function uploadAttachments(
  settings: JiraSettings,
  key: string,
  attachments: PendingAttachment[],
): Promise<NewMedia[]> {
  const media: NewMedia[] = [];
  for (const { filename, data, mimeType } of attachments) {
    const { content } = await uploadAttachment(
      settings,
      key,
      filename,
      data,
      mimeType,
    );
    media.push({ uuid: await resolveMediaUuid(settings, content), filename });
  }
  return media;
}

// "1 adjunto", "2 adjuntos"
export function countAttachments(attachments: PendingAttachment[]): string {
  return `${attachments.length} adjunto${attachments.length > 1 ? 's' : ''}`;
}
