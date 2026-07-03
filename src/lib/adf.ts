export interface AdfMark {
  type?: string;
  attrs?: Record<string, unknown>;
}

export interface AdfNode {
  type?: string;
  text?: string;
  content?: AdfNode[];
  attrs?: Record<string, unknown>;
  marks?: AdfMark[];
}

// Marcador para el salto de línea "duro" de CommonMark (dos espacios + \n).
// Rendereado como placeholder y materializado recién al final (ver adfToMarkdown)
// porque la limpieza de espacios de fin de línea, más abajo, lo borraría si se
// emitiera como espacios reales desde el principio.
const HARD_BREAK_MARKER = '\u0000HARD_BREAK\u0000';

const PANEL_LABELS: Record<string, string> = {
  info: 'ℹ️ Info',
  note: '📝 Nota',
  warning: '⚠️ Advertencia',
  error: '🚫 Error',
  success: '✅ Listo',
};

function applyMarks(text: string, marks: AdfMark[] | undefined): string {
  if (!text || !marks || marks.length === 0) return text;

  // CommonMark no abre **/* pegado a un espacio: el espacio debe quedar afuera.
  const leading = /^\s*/.exec(text)?.[0] ?? '';
  const trailing = /\s*$/.exec(text)?.[0] ?? '';
  const core = text.slice(leading.length, text.length - trailing.length);
  if (!core) return text;

  const byType = new Map(marks.map((mark) => [mark.type, mark]));
  let result = core;
  if (byType.has('code')) result = `\`${result}\``;
  if (byType.has('em')) result = `*${result}*`;
  if (byType.has('strong')) result = `**${result}**`;
  if (byType.has('strike')) result = `~~${result}~~`;
  const link = byType.get('link');
  if (link && typeof link.attrs?.href === 'string') {
    result = `[${result}](${link.attrs.href})`;
  }
  return `${leading}${result}${trailing}`;
}

function indent(text: string, prefix: string): string {
  return text
    .split('\n')
    .map((line) => (line ? `${prefix}${line}` : line))
    .join('\n');
}

function renderChildren(nodes: AdfNode[] | undefined): string {
  if (!Array.isArray(nodes)) return '';
  return nodes.map(renderNode).join('');
}

function renderList(node: AdfNode, ordered: boolean): string {
  const start = Number(node.attrs?.order) || 1;
  const items = node.content ?? [];

  return items
    .map((item, index) => {
      const marker = ordered ? `${start + index}.` : '-';
      const body = renderChildren(item.content).trim();
      const [firstLine, ...rest] = body.split('\n');
      const restIndented = rest
        .map((line) => (line ? `  ${line}` : line))
        .join('\n');
      return rest.length > 0
        ? `${marker} ${firstLine}\n${restIndented}`
        : `${marker} ${firstLine}`;
    })
    .join('\n');
}

function renderTable(node: AdfNode): string {
  const rows = (node.content ?? []).filter((row) => row.type === 'tableRow');
  if (rows.length === 0) return '';

  const cellsOf = (row: AdfNode) =>
    (row.content ?? []).map((cell) =>
      renderChildren(cell.content).replace(/\n+/g, ' ').trim(),
    );

  const [headerRow, ...bodyRows] = rows;
  const header = headerRow ? cellsOf(headerRow) : [];
  const lines = [
    `| ${header.join(' | ')} |`,
    `| ${header.map(() => '---').join(' | ')} |`,
    ...bodyRows.map((row) => `| ${cellsOf(row).join(' | ')} |`),
  ];
  return lines.join('\n');
}

function renderMedia(node: AdfNode): string {
  const alt =
    typeof node.attrs?.alt === 'string' && node.attrs.alt
      ? node.attrs.alt
      : 'archivo adjunto';
  return `📎 _${alt}_`;
}

function renderNode(node: AdfNode): string {
  switch (node.type) {
    case 'text':
      return applyMarks(node.text ?? '', node.marks);
    case 'hardBreak':
      return HARD_BREAK_MARKER;
    case 'mention':
    case 'emoji':
      return typeof node.attrs?.text === 'string' ? node.attrs.text : '';
    case 'paragraph':
      return `${renderChildren(node.content)}\n\n`;
    case 'heading': {
      const level = Math.min(Math.max(Number(node.attrs?.level) || 1, 1), 6);
      return `${'#'.repeat(level)} ${renderChildren(node.content)}\n\n`;
    }
    case 'codeBlock': {
      const language =
        typeof node.attrs?.language === 'string' ? node.attrs.language : '';
      return `\`\`\`${language}\n${renderChildren(node.content)}\n\`\`\`\n\n`;
    }
    case 'blockquote':
      return `${indent(renderChildren(node.content).trim(), '> ')}\n\n`;
    case 'panel': {
      const label =
        PANEL_LABELS[String(node.attrs?.panelType)] ?? PANEL_LABELS.info;
      const body = `**${label}:** ${renderChildren(node.content).trim()}`;
      return `${indent(body, '> ')}\n\n`;
    }
    case 'bulletList':
      return `${renderList(node, false)}\n\n`;
    case 'orderedList':
      return `${renderList(node, true)}\n\n`;
    case 'table':
      return `${renderTable(node)}\n\n`;
    case 'rule':
      return '---\n\n';
    case 'mediaSingle':
      return `${renderChildren(node.content)}\n\n`;
    case 'media':
    case 'mediaInline':
      return renderMedia(node);
    case 'inlineCard':
    case 'blockCard':
    case 'embedCard': {
      const url = typeof node.attrs?.url === 'string' ? node.attrs.url : '';
      return url ? `[${url}](${url})` : '';
    }
    default:
      return renderChildren(node.content);
  }
}

export interface AdfDoc {
  type: 'doc';
  version: 1;
  content: AdfNode[];
}

// Línea que referencia un adjunto embebido, con la misma forma en que lo
// imprime adfToMarkdown ("📎 _nombre_"), con o sin los guiones de itálica.
const MEDIA_PLACEHOLDER = /^📎\s*_?(.+?)_?$/u;

interface MediaBlock {
  node: AdfNode;
  label: string;
}

// Un adjunto recién subido, listo para embeberse: su UUID de media services y
// el nombre de archivo (que se usa como alt y como etiqueta del placeholder).
export interface NewMedia {
  uuid: string;
  filename: string;
}

// Nodo mediaSingle equivalente al que Jira genera para una imagen embebida.
function mediaSingleFromUuid(uuid: string, filename: string): AdfNode {
  return {
    type: 'mediaSingle',
    attrs: { layout: 'align-start' },
    content: [
      {
        type: 'media',
        attrs: { type: 'file', id: uuid, alt: filename, collection: '' },
      },
    ],
  };
}

function findFirstMedia(node: AdfNode): AdfNode | undefined {
  if (node.type === 'media' || node.type === 'mediaInline') return node;
  for (const child of node.content ?? []) {
    const found = findFirstMedia(child);
    if (found) return found;
  }
  return undefined;
}

// Junta los bloques de adjuntos (mediaSingle/mediaGroup) de un ADF, en orden
// de aparición y a cualquier profundidad (una imagen dentro de una tabla
// también se rescata). El label replica el placeholder de adfToMarkdown para
// que la salida de `get` sirva como referencia al editar.
function collectMediaBlocks(
  nodes: AdfNode[] | undefined,
  out: MediaBlock[],
): void {
  if (!Array.isArray(nodes)) return;
  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue;
    if (node.type === 'mediaSingle' || node.type === 'mediaGroup') {
      const media = findFirstMedia(node);
      const alt = typeof media?.attrs?.alt === 'string' ? media.attrs.alt : '';
      out.push({ node, label: alt || 'archivo adjunto' });
      continue;
    }
    collectMediaBlocks(node.content, out);
  }
}

// Conversión inversa mínima: texto plano → ADF. Cada línea en blanco separa
// párrafos; los saltos de línea simples dentro de un párrafo se preservan
// como hardBreak. No soporta Markdown ni ningún otro formato enriquecido.
//
// Si se pasa `preserveMediaFrom` (la descripción ADF vigente del ticket), los
// adjuntos/imágenes embebidos se conservan en vez de perderse. Y `newMedia`
// son adjuntos recién subidos que se quieren embeber. En ambos casos, una
// línea "📎 nombre-del-archivo" en el texto (tal como la imprime `fi-jira get`)
// posiciona el bloque en ese lugar, y los bloques no referenciados se agregan
// al final del documento. Los adjuntos nuevos tienen prioridad: si un nombre
// coincide con uno ya existente, el placeholder resuelve al recién subido.
export function textToAdf(
  text: string,
  preserveMediaFrom?: unknown,
  newMedia: NewMedia[] = [],
): AdfDoc {
  const mediaBlocks: MediaBlock[] = newMedia.map((media) => ({
    node: mediaSingleFromUuid(media.uuid, media.filename),
    label: media.filename,
  }));
  if (
    preserveMediaFrom &&
    typeof preserveMediaFrom === 'object' &&
    Array.isArray((preserveMediaFrom as AdfNode).content)
  ) {
    collectMediaBlocks((preserveMediaFrom as AdfNode).content, mediaBlocks);
  }

  const usedBlocks = new Set<number>();
  const content: AdfNode[] = [];
  let pendingLines: string[] = [];

  const flushParagraph = (): void => {
    if (pendingLines.length === 0) return;
    content.push({
      type: 'paragraph',
      content: pendingLines.flatMap((line, index) => {
        const nodes: AdfNode[] = index > 0 ? [{ type: 'hardBreak' }] : [];
        if (line.length > 0) nodes.push({ type: 'text', text: line });
        return nodes;
      }),
    });
    pendingLines = [];
  };

  const paragraphs = text
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph.length > 0);

  for (const paragraph of paragraphs) {
    for (const line of paragraph.split('\n')) {
      const label = MEDIA_PLACEHOLDER.exec(line.trim())?.[1];
      const blockIndex =
        label === undefined
          ? -1
          : mediaBlocks.findIndex(
              (block, index) => !usedBlocks.has(index) && block.label === label,
            );
      const block = blockIndex >= 0 ? mediaBlocks[blockIndex] : undefined;
      if (block) {
        flushParagraph();
        usedBlocks.add(blockIndex);
        content.push(block.node);
      } else {
        pendingLines.push(line);
      }
    }
    flushParagraph();
  }

  // Los adjuntos que el texto nuevo no referenció se conservan igual, al final.
  mediaBlocks.forEach((block, index) => {
    if (!usedBlocks.has(index)) content.push(block.node);
  });

  return { type: 'doc', version: 1, content };
}

// Conversión ADF → Markdown; nodos desconocidos degradan a su texto interno sin romper.
export function adfToMarkdown(doc: unknown): string {
  if (
    !doc ||
    typeof doc !== 'object' ||
    !Array.isArray((doc as AdfNode).content)
  ) {
    return '';
  }
  try {
    return renderNode(doc as AdfNode)
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
      .split(HARD_BREAK_MARKER)
      .join('  \n');
  } catch {
    return '';
  }
}
