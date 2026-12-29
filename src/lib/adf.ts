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

// panelType de ADF → nombre con el que se escribe en Markdown (> [!INFO]).
const PANEL_NAMES: Record<string, string> = {
  info: 'INFO',
  note: 'NOTE',
  warning: 'WARNING',
  error: 'ERROR',
  success: 'SUCCESS',
};

const INLINE_TYPES = new Set([
  'text',
  'hardBreak',
  'mention',
  'emoji',
  'status',
  'date',
  'inlineCard',
  'mediaInline',
  'inlineExtension',
  'placeholder',
]);

function stringAttr(node: AdfNode, name: string): string {
  const value = node.attrs?.[name];
  return typeof value === 'string' ? value : '';
}

// --- Escape ---------------------------------------------------------------

const BARE_URL = /(https?:\/\/[^\s<>]*[^\s<>?!.,:;*_'"~()&\\`])/i;
const PUNCTUATION = /[!-/:-@[-`{-~\p{P}\p{S}]/u;

// Escapa solo lo que Markdown interpretaría como formato, para que el texto
// se siga leyendo limpio: "user_id" o "2 * 3" quedan como están. Las URL sueltas
// no se escapan, porque Markdown las toma literales; si les sigue algo pegado van
// entre <> para que se sepa dónde terminan (`endsClean`: después del texto hay un
// espacio o nada).
function escapeText(
  text: string,
  insideLink: boolean,
  escapeTildes = /~[^~]*~/.test(text),
  endsClean = true,
): string {
  if (!insideLink && BARE_URL.test(text)) {
    const parts = text.split(BARE_URL);
    return parts
      .map((part, index) => {
        if (index % 2 === 0) return escapeText(part, false, escapeTildes);
        const rest = parts.slice(index + 1).join('');
        const isClean = rest ? /^[.,;:]*\s/.test(rest) : endsClean;
        return isClean ? part : `<${part}>`;
      })
      .join('');
  }
  let result = text
    .replace(/\\(?=[!-/:-@[-`{-~]|$)/g, '\\\\')
    .replace(/`/g, '\\`')
    .replace(/(?<!\s)\*|\*(?!\s)/g, '\\*')
    .replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, '\\_')
    .replace(/<(?=[a-z/!?])/gi, '\\<')
    .replace(/&(?=#?\w+;)/g, '\\&')
    .replace(/\{(?=(?:status|date):)/g, '\\{')
    .replace(
      insideLink ? /[[\]]/g : /\[(?=[^\]]*\][([])/g,
      (bracket) => `\\${bracket}`,
    );
  if (escapeTildes) result = result.replace(/~/g, '\\~');
  return result;
}

// Al principio de una línea hay símbolos que abren un bloque (título, lista,
// cita, separador, tabla) y que en medio del texto son inofensivos.
function escapeLineStart(line: string): string {
  if (/^[\s|:-]*-[\s|:-]*$/.test(line) || /^=+\s*$/.test(line)) {
    return `\\${line}`;
  }
  return line
    .replace(/^(\d+)([.)])(?=\s|$)/, '$1\\$2')
    .replace(
      /^(?=(?:#{1,6}|[-+*])(?:\s|$)|>|~~~|\[!\w+\](?!\()|\[[ xX]\]\s|\[(?:[^\]\\]|\\.)+\]:)/,
      '\\',
    );
}

// --- Texto con formato ----------------------------------------------------

const HTML_TAGS: Record<string, string> = {
  strong: 'strong',
  em: 'em',
  strike: 'del',
};
const DELIMITERS: Record<string, string> = {
  em: '*',
  strong: '**',
  strike: '~~',
};

function codeSpan(text: string): string {
  const longest = Math.max(
    0,
    ...(text.match(/`+/g) ?? []).map((run) => run.length),
  );
  const fence = '`'.repeat(longest + 1);
  const pad = longest > 0 ? ' ' : '';
  return `${fence}${pad}${text}${pad}${fence}`;
}

function linkDestination(href: string): string {
  const encoded = href
    .replace(/[<>]/g, encodeURIComponent)
    .replace(/\n/g, '%0A');
  return /[\s()]/.test(encoded) ? `<${encoded}>` : encoded;
}

function hasEmphasis(node: AdfNode | undefined): boolean {
  return Boolean(node?.marks?.some((mark) => (mark.type ?? '') in DELIMITERS));
}

// Primer o último carácter visible de un nodo vecino; un borde de línea cuenta
// como espacio y un nodo sin texto propio (mención, estado) como puntuación.
function edgeChar(node: AdfNode | undefined, side: 'start' | 'end'): string {
  if (!node || node.type === 'hardBreak') return ' ';
  if (node.type !== 'text' || !node.text) return ')';
  const chars = [...node.text];
  return (side === 'start' ? chars[0] : chars.at(-1)) ?? ' ';
}

function renderText(
  node: AdfNode,
  previous: AdfNode | undefined,
  next: AdfNode | undefined,
  escapeTildes: boolean,
): string {
  const text = node.text ?? '';
  const marks = node.marks ?? [];
  const byType = new Map(marks.map((mark) => [mark.type, mark]));
  const href = byType.get('link')?.attrs?.href;
  const isLink = typeof href === 'string';
  if (!text || marks.length === 0) {
    return escapeText(
      text,
      false,
      escapeTildes,
      /\s/.test(edgeChar(next, 'start')),
    );
  }

  // Markdown no abre **/* pegado a un espacio: el espacio queda afuera.
  const leading = /^\s*/.exec(text)?.[0] ?? '';
  const trailing = /\s*$/.exec(text)?.[0] ?? '';
  const core = text.slice(leading.length, text.length - trailing.length);
  if (!core) return text;

  let result = byType.has('code')
    ? codeSpan(core)
    : escapeText(core, isLink, escapeTildes, false);

  // Los delimitadores de Markdown no funcionan en cualquier lado: "**Nota:**x"
  // o dos formatos distintos pegados no se interpretan. Ahí se usa HTML.
  const before = leading ? ' ' : edgeChar(previous, 'end');
  const after = trailing ? ' ' : edgeChar(next, 'start');
  const isOpenEdge = (char: string) =>
    /\s/.test(char) || PUNCTUATION.test(char);
  // Con dos delimitadores distintos, lo que toca al de afuera es el de adentro.
  const isNested =
    byType.has('strike') && (byType.has('em') || byType.has('strong'));
  const chars = isNested ? ['*'] : [...result];
  const needsHtml =
    !isLink &&
    !byType.has('underline') &&
    !byType.has('subsup') &&
    ((!leading && hasEmphasis(previous)) ||
      (!trailing && hasEmphasis(next)) ||
      (PUNCTUATION.test(chars[0] ?? '') && !isOpenEdge(before)) ||
      (PUNCTUATION.test(chars.at(-1) ?? '') && !isOpenEdge(after)));
  for (const type of ['em', 'strong', 'strike']) {
    if (!byType.has(type)) continue;
    result = needsHtml
      ? `<${HTML_TAGS[type]}>${result}</${HTML_TAGS[type]}>`
      : `${DELIMITERS[type]}${result}${DELIMITERS[type]}`;
  }
  if (byType.has('underline')) result = `<u>${result}</u>`;
  const script = byType.get('subsup')?.attrs?.type;
  if (script === 'sub' || script === 'sup') {
    result = `<${script}>${result}</${script}>`;
  }
  if (isLink) result = `[${result}](${linkDestination(href)})`;
  return `${leading}${result}${trailing}`;
}

function renderDate(node: AdfNode): string {
  const date = new Date(Number(node.attrs?.timestamp));
  return node.attrs?.timestamp === undefined || Number.isNaN(date.getTime())
    ? ''
    : `{date:${date.toISOString().slice(0, 10)}}`;
}

// Jira a veces guarda un mismo texto partido en varios nodos iguales. Unirlos
// evita delimitadores pegados ("**a****b**"), que Markdown no interpreta.
export function mergeText(nodes: AdfNode[]): AdfNode[] {
  const merged: AdfNode[] = [];
  for (const node of nodes) {
    const last = merged.at(-1);
    if (
      node.type === 'text' &&
      last?.type === 'text' &&
      JSON.stringify(last.marks ?? []) === JSON.stringify(node.marks ?? [])
    ) {
      merged[merged.length - 1] = {
        ...last,
        text: `${last.text ?? ''}${node.text ?? ''}`,
      };
    } else {
      merged.push(node);
    }
  }
  return merged;
}

// Los saltos de línea duros salen como "\n"; renderLines les da su forma final.
function renderInline(children: AdfNode[] | undefined): string {
  if (!Array.isArray(children)) return '';
  const nodes = mergeText(children);
  // Un "~" solo ("~5 minutos") es inofensivo; con otro en el mismo texto, o
  // con algo tachado, Markdown podría leerlos como un par.
  const tildes = nodes.map((node) => node.text ?? '').join('');
  const escapeTildes =
    /~[^~]*~/.test(tildes) ||
    nodes.some((node) => node.marks?.some((mark) => mark.type === 'strike'));
  return nodes
    .map((node, index) => {
      switch (node.type) {
        case 'text': {
          const rendered = renderText(
            node,
            nodes[index - 1],
            nodes[index + 1],
            escapeTildes,
          );
          // "!" pegado a un enlace o a una mención se leería como imagen.
          const next = nodes[index + 1];
          const opensBracket =
            next?.type === 'mention' ||
            next?.type === 'inlineCard' ||
            next?.marks?.some((mark) => mark.type === 'link');
          return opensBracket ? rendered.replace(/!$/, '\\!') : rendered;
        }
        case 'hardBreak':
          return '\n';
        case 'mention': {
          const id = stringAttr(node, 'id');
          const text = stringAttr(node, 'text');
          return id
            ? `[${escapeText(text || '@usuario', true)}](mention:${encodeURIComponent(id).replace(/%3A/g, ':')})`
            : text;
        }
        case 'emoji':
          return stringAttr(node, 'text') || stringAttr(node, 'shortName');
        case 'status': {
          const text = stringAttr(node, 'text').replace(/[\\}`<~*]/g, '\\$&');
          return text
            ? `{status:${stringAttr(node, 'color') || 'neutral'}:${text}}`
            : '';
        }
        case 'date':
          return renderDate(node);
        case 'media':
        case 'mediaInline':
          return mediaPlaceholder([node]);
        case 'inlineCard':
        case 'blockCard':
        case 'embedCard': {
          const url = stringAttr(node, 'url');
          return url
            ? `[${escapeText(url, true)}](${linkDestination(url)} "card")`
            : '';
        }
        default:
          return renderInline(node.content);
      }
    })
    .join('');
}

// Un salto simple es "dos espacios + \n"; cada salto extra va como <br>, porque
// una línea en blanco cortaría el párrafo.
function renderLines(nodes: AdfNode[] | undefined): string {
  return renderInline(nodes)
    .trim()
    .split(/((?:[ \t]*\n)+)/)
    .map((part, index) => {
      if (index % 2 === 0) return escapeLineStart(part.trim());
      const breaks = part.split('\n').length - 1;
      return `${'<br>'.repeat(breaks - 1)}  \n`;
    })
    .join('');
}

// --- Bloques --------------------------------------------------------------

function indent(text: string, prefix: string): string {
  return text
    .split('\n')
    .map((line) => (line ? `${prefix}${line}` : line))
    .join('\n');
}

function quote(text: string): string {
  return text
    .split('\n')
    .map((line) => (line ? `> ${line}` : '>'))
    .join('\n');
}

function listItemWithMarker(marker: string, body: string): string {
  // El contenido anidado se alinea con el texto, no con el marcador: con menos
  // sangría, una sublista dentro de "1." quedaría como lista aparte.
  const [firstLine = '', ...rest] = body.split('\n');
  const head = `${marker} ${firstLine}`.trimEnd();
  if (rest.length === 0) return head;
  return `${head}\n${indent(rest.join('\n'), ' '.repeat(marker.length + 1))}`;
}

function renderList(node: AdfNode, alternate: boolean): string {
  const ordered = node.type === 'orderedList';
  const start = Number(node.attrs?.order ?? 1) || 1;
  return (node.content ?? [])
    .map((item, index) => {
      const marker = ordered
        ? `${start + index}${alternate ? ')' : '.'}`
        : alternate
          ? '*'
          : '-';
      return listItemWithMarker(marker, renderBlocks(item.content, true));
    })
    .join('\n');
}

function renderTaskList(node: AdfNode, alternate: boolean): string {
  return (node.content ?? [])
    .map((item) => {
      if (item.type === 'taskList') {
        return indent(renderTaskList(item, alternate), '  ');
      }
      const box = item.attrs?.state === 'DONE' ? '[x]' : '[ ]';
      const isInline = (item.content ?? []).every((child) =>
        INLINE_TYPES.has(child.type ?? ''),
      );
      const body = isInline
        ? renderLines(item.content)
        : renderBlocks(item.content, true);
      return listItemWithMarker(alternate ? '*' : '-', `${box} ${body}`);
    })
    .join('\n');
}

function renderCell(cell: AdfNode): string {
  const blocks = cell.content ?? [];
  const body = renderBlocks(blocks)
    .replace(/ *\n/g, '<br>')
    .replace(/\|/g, '\\|');
  // Sin ningún <br>, `edit` lee la celda como texto simple: uno al final le
  // indica que tiene un bloque (ej. una lista de un solo ítem).
  const isPlain = blocks.every(
    (block) => block.type === 'paragraph' || block.type === 'mediaSingle',
  );
  return isPlain || !body || body.includes('<br>') ? body : `${body}<br>`;
}

function renderTable(node: AdfNode): string {
  const rows = (node.content ?? []).filter((row) => row.type === 'tableRow');
  if (rows.length === 0) return '';

  const width = Math.max(...rows.map((row) => row.content?.length ?? 0));
  const line = (cells: string[]) =>
    `| ${[...cells, ...Array<string>(width - cells.length).fill('')].join(' | ')} |`;
  const lines = rows.map((row) => line((row.content ?? []).map(renderCell)));

  // En Markdown el encabezado es obligatorio: si la tabla no tiene, va vacío.
  const hasHeader = rows[0]?.content?.some(
    (cell) => cell.type === 'tableHeader',
  );
  if (!hasHeader) lines.unshift(line([]));
  lines.splice(1, 0, line(Array<string>(width).fill('---')));
  return lines.join('\n');
}

function mediaLabel(node: AdfNode | undefined): string {
  return (node && stringAttr(node, 'alt')) || 'archivo adjunto';
}

// Placeholder de un adjunto. Lo que sigue a " — " es informativo (otros
// archivos del grupo, leyenda): al editar solo importa el primer nombre.
function mediaPlaceholder(nodes: AdfNode[], caption = ''): string {
  const media = nodes.filter((node) => node.type?.startsWith('media'));
  const others = media.slice(1).map(mediaLabel).join(', ');
  const notes = [others && `junto con: ${others}`, caption].filter(Boolean);
  const suffix = notes.length > 0 ? ` — ${notes.join(' · ')}` : '';
  return `📎 _${mediaLabel(media[0])}_${suffix}`;
}

function renderCodeBlock(node: AdfNode): string {
  const code = (node.content ?? []).map((child) => child.text ?? '').join('');
  const longest = Math.max(
    2,
    ...(code.match(/`{3,}/g) ?? []).map((run) => run.length),
  );
  const fence = '`'.repeat(longest + 1);
  return `${fence}${stringAttr(node, 'language')}\n${code}\n${fence}`;
}

function renderBlock(node: AdfNode, alternate = false): string {
  switch (node.type) {
    case 'paragraph':
      return renderLines(node.content);
    case 'heading': {
      const level = Math.min(Math.max(Number(node.attrs?.level) || 1, 1), 6);
      const text = renderInline(node.content)
        .replace(/\s*\n\s*/g, ' ')
        .replace(/(\s)(#+\s*)$/, '$1\\$2');
      return `${'#'.repeat(level)} ${text.trim()}`;
    }
    case 'codeBlock':
      return renderCodeBlock(node);
    case 'blockquote':
      return quote(renderBlocks(node.content));
    case 'panel': {
      const name = PANEL_NAMES[stringAttr(node, 'panelType')] ?? 'INFO';
      const isText = node.content?.[0]?.type === 'paragraph';
      return quote(
        `[!${name}]\n${isText ? '' : '\n'}${renderBlocks(node.content)}`,
      );
    }
    case 'expand':
    case 'nestedExpand': {
      const title = escapeText(stringAttr(node, 'title'), false);
      return `<details><summary>${title}</summary>\n\n${renderBlocks(node.content)}\n\n</details>`;
    }
    case 'bulletList':
    case 'orderedList':
    case 'decisionList':
      return renderList(node, alternate);
    case 'taskList':
      return renderTaskList(node, alternate);
    case 'table':
      return renderTable(node);
    case 'rule':
      return '---';
    case 'mediaSingle':
    case 'mediaGroup': {
      const caption = node.content?.find((child) => child.type === 'caption');
      return mediaPlaceholder(
        node.content ?? [],
        renderInline(caption?.content).replace(/\s+/g, ' ').trim(),
      );
    }
    case 'media':
    case 'blockCard':
    case 'embedCard':
      return renderInline([node]);
    default:
      if (INLINE_TYPES.has(node.type ?? '')) return renderLines([node]);
      return renderBlocks(node.content);
  }
}

// Dos listas seguidas del mismo tipo se leerían como una sola: la segunda usa
// el marcador alternativo (* en vez de -, 1) en vez de 1.).
const listFamily = (node: AdfNode | undefined): string | undefined => {
  if (node?.type === 'orderedList') return 'ordered';
  return ['bulletList', 'taskList', 'decisionList'].includes(node?.type ?? '')
    ? 'bullet'
    : undefined;
};

// `tight`: dentro de un ítem de lista, una sublista va pegada a su párrafo.
function renderBlocks(nodes: AdfNode[] | undefined, tight = false): string {
  if (!Array.isArray(nodes)) return '';
  // Un nodo desconocido puede traer texto suelto en vez de bloques.
  if (nodes.length > 0 && nodes.every((n) => INLINE_TYPES.has(n.type ?? ''))) {
    return renderLines(nodes);
  }
  let result = '';
  let previous: AdfNode | undefined;
  let alternate = false;
  for (const node of nodes) {
    const family = listFamily(node);
    alternate =
      Boolean(family) && family === listFamily(previous) && !alternate;
    const block = renderBlock(node, alternate);
    if (!block) continue;
    // Markdown no reconoce ahí una numeración que no empieza en 1 ni un primer
    // ítem vacío: esas sublistas necesitan la línea en blanco.
    const isTight =
      tight &&
      previous?.type === 'paragraph' &&
      Boolean(family) &&
      /^(?:- |1\. )\S/.test(block);
    if (result) result += isTight ? '\n' : '\n\n';
    result += block;
    previous = node;
  }
  return result;
}

export interface AdfDoc {
  type: 'doc';
  version: 1;
  content: AdfNode[];
}

// --- Adjuntos embebidos ---------------------------------------------------

// Línea que referencia un adjunto embebido, con la misma forma en que lo
// imprime adfToMarkdown ("📎 _nombre_"), con o sin los guiones de itálica.
const MEDIA_PLACEHOLDER = /^📎\s*_?(.+?)_?$/u;

export interface MediaBlock {
  node: AdfNode;
  label: string;
  // Nodo original, si el adjunto estaba en medio de un texto (mediaInline).
  inline?: AdfNode;
}

// Un adjunto recién subido, listo para embeberse: su UUID de media services y
// el nombre de archivo (que se usa como alt y como etiqueta del placeholder).
export interface NewMedia {
  uuid: string;
  filename: string;
}

// Nodo mediaSingle equivalente al que Jira genera para una imagen embebida.
export function mediaSingleFromUuid(uuid: string, filename: string): AdfNode {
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
export function collectMediaBlocks(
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
    if (node.type === 'mediaInline') {
      out.push({
        node: { type: 'paragraph', content: [node] },
        label: mediaLabel(node),
        inline: node,
      });
      continue;
    }
    collectMediaBlocks(node.content, out);
  }
}

// Índice del primer adjunto sin usar que referencia la línea, o -1. Primero se
// busca el nombre completo; si no está, se ignora la nota que sigue a " — ".
export function findMediaBlock(
  line: string,
  blocks: MediaBlock[],
  used: ReadonlySet<number>,
): number {
  const candidates = [line, line.replace(/\s+—\s.*$/u, '')];
  for (const candidate of candidates) {
    const label = MEDIA_PLACEHOLDER.exec(candidate)?.[1];
    if (label === undefined) return -1;
    const index = blocks.findIndex(
      (block, i) => !used.has(i) && block.label === label,
    );
    if (index >= 0) return index;
  }
  return -1;
}

// Conversión de texto plano → ADF (`--plain`). Cada línea en blanco separa
// párrafos; los saltos de línea simples dentro de un párrafo se preservan
// como hardBreak. No interpreta Markdown: para eso está markdownToAdf.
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
      const blockIndex = findMediaBlock(line.trim(), mediaBlocks, usedBlocks);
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

// Conversión ADF → Markdown. La salida se puede volver a pasar por
// markdownToAdf y da un documento equivalente; lo que Markdown no puede
// representar lo informa findLossyNodes (adf-loss.ts). Los nodos desconocidos
// degradan a su texto interno sin romper.
export function adfToMarkdown(doc: unknown): string {
  if (
    !doc ||
    typeof doc !== 'object' ||
    !Array.isArray((doc as AdfNode).content)
  ) {
    return '';
  }
  try {
    return renderBlocks((doc as AdfNode).content).trim();
  } catch {
    return '';
  }
}
