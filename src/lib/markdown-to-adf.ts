import { randomUUID } from 'node:crypto';
import { Lexer, Marked, type Token, type Tokens } from 'marked';
import {
  AdfDoc,
  AdfMark,
  AdfNode,
  collectMediaBlocks,
  findMediaBlock,
  MediaBlock,
  mediaSingleFromUuid,
  mergeText,
  NewMedia,
} from './adf.js';

export interface MarkdownToAdfOptions {
  // Descripción/comentario ADF vigente, para conservar sus adjuntos embebidos.
  preserveMediaFrom?: unknown;
  // Adjuntos recién subidos que se quieren embeber.
  newMedia?: NewMedia[];
}

export interface MarkdownToAdfResult {
  doc: AdfDoc;
  // Todo lo que se tuvo que mover o degradar para respetar los límites de ADF.
  warnings: string[];
}

// --- Extensiones de sintaxis sobre Markdown -------------------------------

interface DetailsToken {
  type: 'details';
  raw: string;
  summary: string;
  tokens: Token[];
}

interface StatusToken {
  type: 'jiraStatus';
  raw: string;
  color: string;
  text: string;
}

interface DateToken {
  type: 'jiraDate';
  raw: string;
  date: string;
}

interface MediaRefToken {
  type: 'mediaRef';
  raw: string;
  label: string;
}

const DETAILS_OPEN =
  /^ {0,3}<details(?:\s[^>]*)?>\s*<summary>([\s\S]*?)<\/summary>/i;

// Busca el </details> que cierra el bloque ya abierto, contando los anidados e
// ignorando los que aparezcan escapados o dentro de código. Devuelve el
// índice donde empieza y donde termina el cierre, o undefined si no cierra.
function findDetailsEnd(
  src: string,
  from: number,
): { start: number; end: number } | undefined {
  const scanner =
    /^[ \t>]*(`{3,}|~{3,})[^`\n]*$|(?<![`\\])(`+)(?!`)[^\n]*?(?<!`)\2(?!`)|(?<!\\)<details[\s>]|(?<!\\)<\/details>/gim;
  scanner.lastIndex = from;
  let depth = 1;
  let fence: string | undefined;
  for (
    let match = scanner.exec(src);
    match !== null;
    match = scanner.exec(src)
  ) {
    const marker = match[1];
    if (marker !== undefined) {
      if (fence === undefined) fence = marker;
      else if (marker.startsWith(fence)) fence = undefined;
      continue;
    }
    if (fence !== undefined || match[2] !== undefined) continue;
    depth += match[0].startsWith('</') ? -1 : 1;
    if (depth === 0) {
      return { start: match.index, end: match.index + match[0].length };
    }
  }
  return undefined;
}

const JIRA_STATUS = /^\{status:([^:}\s]+):((?:\\.|[^}\\\n])+)\}/;
const JIRA_DATE = /^\{date:(\d{4}-\d{2}-\d{2})\}/;
const MEDIA_REF = /^📎\s*_([^\n]+?)_(?=$|[\s.,;:)])/u;

const markdown = new Marked({ gfm: true });
markdown.use({
  extensions: [
    {
      name: 'details',
      level: 'block',
      start: (src: string) => {
        const index = src.search(/^ {0,3}<details[\s>]/im);
        return index < 0 ? undefined : index;
      },
      tokenizer(src: string) {
        const open = DETAILS_OPEN.exec(src);
        if (!open) return undefined;
        const close = findDetailsEnd(src, open[0].length);
        if (!close) return undefined;
        const inner = src.slice(open[0].length, close.start);
        return {
          type: 'details',
          raw: src.slice(0, close.end),
          summary: (open[1] ?? '').trim(),
          tokens: this.lexer.blockTokens(inner, []),
        };
      },
    },
    {
      name: 'jiraInline',
      level: 'inline',
      start: (src: string) => {
        const index = src.search(/\{(?:status|date):|📎/u);
        return index < 0 ? undefined : index;
      },
      tokenizer(src: string) {
        const status = JIRA_STATUS.exec(src);
        if (status) {
          return {
            type: 'jiraStatus',
            raw: status[0],
            color: status[1] ?? '',
            text: (status[2] ?? '').replace(/\\(.)/g, '$1').trim(),
          };
        }
        const date = JIRA_DATE.exec(src);
        if (date) return { type: 'jiraDate', raw: date[0], date: date[1] };
        const media = MEDIA_REF.exec(src);
        if (media) return { type: 'mediaRef', raw: media[0], label: media[1] };
        return undefined;
      },
    },
  ],
});

// --- Reglas de anidamiento de ADF -----------------------------------------

type Container =
  'panel' | 'blockquote' | 'listItem' | 'cell' | 'expand' | 'nestedExpand';

const COMMON = ['paragraph', 'bulletList', 'orderedList', 'codeBlock'];
const MEDIA = ['mediaSingle', 'mediaGroup'];

// Qué bloques acepta cada contenedor, según el esquema oficial de ADF. Lo que
// no entra se saca del contenedor (ver splitContainer), nunca se descarta.
const ALLOWED: Record<Container, ReadonlySet<string>> = {
  panel: new Set([...COMMON, ...MEDIA, 'heading', 'taskList', 'rule']),
  blockquote: new Set([...COMMON, ...MEDIA]),
  listItem: new Set([...COMMON, 'mediaSingle', 'taskList']),
  cell: new Set([
    ...COMMON,
    ...MEDIA,
    'heading',
    'taskList',
    'rule',
    'panel',
    'blockquote',
    'nestedExpand',
  ]),
  expand: new Set([
    ...COMMON,
    ...MEDIA,
    'heading',
    'taskList',
    'rule',
    'panel',
    'blockquote',
    'table',
    'nestedExpand',
  ]),
  nestedExpand: new Set([
    ...COMMON,
    ...MEDIA,
    'heading',
    'taskList',
    'rule',
    'panel',
    'blockquote',
  ]),
};

const CONTAINER_NAMES: Record<Container, string> = {
  panel: 'un panel',
  blockquote: 'una cita',
  listItem: 'una lista',
  cell: 'una celda',
  expand: 'un desplegable',
  nestedExpand: 'un desplegable anidado',
};

const NODE_NAMES: Record<string, string> = {
  table: 'una tabla',
  panel: 'un panel',
  expand: 'un desplegable',
  nestedExpand: 'un desplegable',
  rule: 'un separador',
  taskList: 'un checklist',
  mediaGroup: 'un grupo de adjuntos',
  heading: 'un título',
  blockquote: 'una cita',
};

const PANEL_TYPES: Record<string, string> = {
  INFO: 'info',
  NOTE: 'note',
  SUCCESS: 'success',
  WARNING: 'warning',
  ERROR: 'error',
  // Equivalencias con los avisos de GitHub.
  TIP: 'success',
  IMPORTANT: 'note',
  CAUTION: 'error',
};

const STATUS_COLOR = /^(?:neutral|purple|blue|red|yellow|green|#[0-9a-f]{6})$/i;

const HTML_MARKS: Record<string, AdfMark> = {
  strong: { type: 'strong' },
  b: { type: 'strong' },
  em: { type: 'em' },
  i: { type: 'em' },
  del: { type: 'strike' },
  s: { type: 'strike' },
  u: { type: 'underline' },
  sub: { type: 'subsup', attrs: { type: 'sub' } },
  sup: { type: 'subsup', attrs: { type: 'sup' } },
};

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
};

function decodeEntities(text: string): string {
  return text.replace(
    /&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|(\w+));/g,
    (whole, dec?: string, hex?: string, name?: string) => {
      if (name !== undefined) return NAMED_ENTITIES[name] ?? whole;
      const code = dec !== undefined ? Number(dec) : parseInt(hex ?? '', 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    },
  );
}

function addMark(marks: AdfMark[], mark: AdfMark): AdfMark[] {
  return marks.some((existing) => existing.type === mark.type)
    ? marks
    : [...marks, mark];
}

function textNode(text: string, marks: AdfMark[]): AdfNode {
  return marks.length > 0
    ? { type: 'text', text, marks }
    : { type: 'text', text };
}

// Texto → nodos, con cada salto de línea como hardBreak (igual que GitHub en
// issues y comentarios, y que el modo de texto plano de este CLI).
function textWithBreaks(text: string, marks: AdfMark[]): AdfNode[] {
  return text.split('\n').flatMap((line, index) => {
    const nodes: AdfNode[] = index > 0 ? [{ type: 'hardBreak' }] : [];
    if (line) nodes.push(textNode(line, marks));
    return nodes;
  });
}

// Une textos contiguos con las mismas marcas y recorta los espacios que
// quedan pegados a un salto de línea o a los bordes del bloque.
function tidyInline(nodes: AdfNode[]): AdfNode[] {
  const merged = mergeText(nodes);
  const isEdge = (node: AdfNode | undefined) =>
    node === undefined || node.type === 'hardBreak';
  const trimmed = merged
    .map((node, index) => {
      if (node.type !== 'text') return node;
      let text = node.text ?? '';
      if (isEdge(merged[index - 1])) text = text.replace(/^[ \t]+/, '');
      if (isEdge(merged[index + 1])) text = text.replace(/[ \t]+$/, '');
      return { ...node, text };
    })
    .filter((node) => node.type !== 'text' || node.text !== '');

  while (trimmed[0]?.type === 'hardBreak') trimmed.shift();
  while (trimmed.at(-1)?.type === 'hardBreak') trimmed.pop();
  return trimmed;
}

function plainText(nodes: AdfNode[]): string {
  return nodes
    .map((node) => {
      if (node.type === 'hardBreak') return ' ';
      if (typeof node.attrs?.text === 'string') return node.attrs.text;
      return node.text ?? plainText(node.content ?? []);
    })
    .join('');
}

function fileNameFromHref(href: string): string {
  const base = href.split('/').at(-1) ?? href;
  try {
    return decodeURIComponent(base);
  } catch {
    return base;
  }
}

const IMAGE_LINE = /^!\[[^\]]*\]\(\s*(?:<([^>]+)>|([^)\s]+))(?:\s+"[^"]*")?\)$/;
const WEB_URL = /^https?:\/\//i;

class Converter {
  readonly warnings = new Set<string>();
  private readonly lexer = new Lexer(markdown.defaults);
  private readonly used = new Set<number>();

  constructor(private readonly media: MediaBlock[]) {}

  convert(source: string): AdfNode[] {
    const tokens = this.lexer.lex(source.replace(/\r\n?/g, '\n'));
    const content = this.blocks(tokens);
    // Los adjuntos que el texto no referenció se conservan igual, al final.
    this.media.forEach((block, index) => {
      if (!this.used.has(index)) content.push(block.node);
    });
    return content;
  }

  private warn(message: string): void {
    this.warnings.add(message);
  }

  // --- Bloques ---

  private blocks(tokens: Token[]): AdfNode[] {
    return tokens.flatMap((token) => this.block(token));
  }

  private block(token: Token): AdfNode[] {
    switch (token.type) {
      case 'space':
      case 'def':
      case 'checkbox':
        return [];
      case 'paragraph':
      case 'text':
        return this.paragraph(token.raw);
      case 'heading': {
        const heading = token as Tokens.Heading;
        return [
          {
            type: 'heading',
            attrs: { level: heading.depth },
            content: tidyInline(this.inline(heading.tokens, [])),
          },
        ];
      }
      case 'code':
        return [this.codeBlock(token as Tokens.Code)];
      case 'hr':
        return [{ type: 'rule' }];
      case 'blockquote':
        return this.blockquote(token as Tokens.Blockquote);
      case 'list':
        return this.list(token as Tokens.List);
      case 'table':
        return this.table(token as Tokens.Table);
      case 'details':
        return this.details(token as unknown as DetailsToken);
      default:
        // HTML suelto y cualquier otra cosa: se procesa como texto, así las
        // etiquetas que no se reconocen quedan a la vista y no se pierden.
        return this.paragraph(token.raw);
    }
  }

  // Convierte un párrafo a partir de su Markdown. Las líneas que referencian un
  // adjunto conocido ("📎 nombre" o "![](nombre)") lo cortan y quedan como
  // bloque; el resto se convierte como texto con formato.
  private paragraph(raw: string): AdfNode[] {
    const out: AdfNode[] = [];
    let pending: string[] = [];
    const flush = () => {
      const source = pending.join('\n').trim();
      pending = [];
      if (!source) return;
      const inlineMedia: AdfNode[] = [];
      const content = tidyInline(
        this.inline(this.lexer.inlineTokens(source, []), [], inlineMedia),
      );
      if (content.length > 0) out.push({ type: 'paragraph', content });
      out.push(...inlineMedia);
    };

    for (const line of raw.split('\n')) {
      const block = this.mediaFromLine(line.trim());
      if (block) {
        flush();
        out.push(block);
      } else {
        pending.push(line);
      }
    }
    flush();
    return out;
  }

  private mediaFromLine(line: string): AdfNode | undefined {
    if (line.startsWith('📎')) {
      const block = this.takeMedia(line);
      if (!block && !/^📎\s*_archivo adjunto_/.test(line)) {
        this.warn(
          `"${line}" no coincide con ningún adjunto: queda como texto. Para subirlo usá --attach.`,
        );
      }
      return block;
    }
    const image = IMAGE_LINE.exec(line);
    const href = image?.[1] ?? image?.[2];
    return href && !WEB_URL.test(href)
      ? this.takeMedia(`📎 ${fileNameFromHref(href)}`)
      : undefined;
  }

  private takeMedia(line: string): AdfNode | undefined {
    const index = findMediaBlock(line, this.media, this.used);
    if (index < 0) return undefined;
    this.used.add(index);
    return this.media[index]?.node;
  }

  private codeBlock(token: Tokens.Code): AdfNode {
    const language = token.lang?.trim().split(/\s+/)[0];
    return {
      type: 'codeBlock',
      ...(language ? { attrs: { language } } : {}),
      ...(token.text ? { content: [textNode(token.text, [])] } : {}),
    };
  }

  private blockquote(token: Tokens.Blockquote): AdfNode[] {
    const tokens = token.tokens.filter((child) => child.type !== 'space');
    const first = tokens[0];
    const header =
      first?.type === 'paragraph'
        ? /^\[!(\w+)\][ \t]*\n?/.exec(first.raw)
        : null;

    if (!first || !header) {
      return this.splitContainer(
        'blockquote',
        this.blocks(tokens),
        (content) => ({ type: 'blockquote', content }),
      );
    }

    const name = (header[1] ?? '').toUpperCase();
    const panelType = PANEL_TYPES[name];
    if (!panelType) {
      this.warn(`el tipo de panel "${name}" no existe: se usa INFO.`);
    }
    const children = [
      ...this.paragraph(first.raw.slice(header[0].length)),
      ...this.blocks(tokens.slice(1)),
    ];
    return this.splitContainer(
      'panel',
      children.length > 0 ? children : [{ type: 'paragraph', content: [] }],
      (content) => ({
        type: 'panel',
        attrs: { panelType: panelType ?? 'info' },
        content,
      }),
    );
  }

  private details(token: DetailsToken): AdfNode[] {
    const title = plainText(
      tidyInline(this.inline(this.lexer.inlineTokens(token.summary, []), [])),
    );
    const children = this.blocks(token.tokens);
    return this.splitContainer(
      'expand',
      children.length > 0 ? children : [{ type: 'paragraph', content: [] }],
      (content) => ({ type: 'expand', attrs: { title }, content }),
    );
  }

  private list(token: Tokens.List): AdfNode[] {
    const out: AdfNode[] = [];
    const start = token.ordered ? Number(token.start) || 1 : 1;
    let items: AdfNode[] = [];
    let itemsStart = start;
    let isTaskGroup = false;

    const flush = () => {
      if (items.length === 0) return;
      if (isTaskGroup) {
        out.push({
          type: 'taskList',
          attrs: { localId: randomUUID() },
          content: items,
        });
      } else if (token.ordered) {
        out.push({
          type: 'orderedList',
          ...(itemsStart !== 1 ? { attrs: { order: itemsStart } } : {}),
          content: items,
        });
      } else {
        out.push({ type: 'bulletList', content: items });
      }
      items = [];
    };

    token.items.forEach((item, index) => {
      // Una lista puede mezclar ítems comunes y de checklist; en ADF son
      // nodos distintos, así que cada tramo va en su propia lista.
      if (item.task !== isTaskGroup) {
        flush();
        isTaskGroup = item.task;
      }
      if (items.length === 0) itemsStart = start + index;

      const { fitting, outside } = item.task
        ? this.taskItem(item)
        : this.listItem(item);
      items.push(...fitting);
      if (outside.length > 0) {
        flush();
        out.push(...outside);
      }
    });
    flush();
    return out;
  }

  private listItem(item: Tokens.ListItem): {
    fitting: AdfNode[];
    outside: AdfNode[];
  } {
    const { inside, outside } = this.fit('listItem', this.blocks(item.tokens));
    // Un ítem sin nada propio solo se omite si su contenido quedó afuera.
    if (inside.length === 0 && outside.length > 0) {
      return { fitting: [], outside };
    }
    const content =
      inside.length > 0 ? inside : [{ type: 'paragraph', content: [] }];
    return { fitting: [{ type: 'listItem', content }], outside };
  }

  // Un ítem de checklist solo acepta texto: los párrafos extra se unen con
  // saltos de línea, los sub-checklists van anidados a continuación y
  // cualquier otro bloque queda después de la lista.
  private taskItem(item: Tokens.ListItem): {
    fitting: AdfNode[];
    outside: AdfNode[];
  } {
    let stripped = false;
    const children = item.tokens.flatMap((token) => {
      if (!stripped && (token.type === 'paragraph' || token.type === 'text')) {
        stripped = true;
        return this.paragraph(token.raw.replace(/^\[[ xX]\]\s+/, ''));
      }
      return this.block(token);
    });

    const text: AdfNode[] = [];
    const nested: AdfNode[] = [];
    const outside: AdfNode[] = [];
    for (const child of children) {
      if (child.type === 'paragraph') {
        if (text.length > 0) text.push({ type: 'hardBreak' });
        text.push(...(child.content ?? []));
      } else if (child.type === 'taskList' && outside.length === 0) {
        nested.push(child);
      } else {
        outside.push(child);
      }
    }
    if (outside.length > 0) {
      this.warn(
        'Jira solo admite texto dentro de un ítem de checklist: el contenido anidado queda a continuación.',
      );
    }
    return {
      fitting: [
        {
          type: 'taskItem',
          attrs: {
            localId: randomUUID(),
            state: item.checked ? 'DONE' : 'TODO',
          },
          ...(text.length > 0 ? { content: text } : {}),
        },
        ...nested,
      ],
      outside,
    };
  }

  private table(token: Tokens.Table): AdfNode[] {
    if (token.align.some((align) => align === 'center' || align === 'right')) {
      this.warn('la alineación de columnas de una tabla no se aplica en Jira.');
    }
    const outside: AdfNode[] = [];
    const row = (cells: Tokens.TableCell[], type: string): AdfNode => ({
      type: 'tableRow',
      content: cells.map((cell) => {
        const fitted = this.fit('cell', this.cell(cell.text));
        outside.push(...fitted.outside);
        return {
          type,
          attrs: {},
          content:
            fitted.inside.length > 0
              ? fitted.inside
              : [{ type: 'paragraph', content: [] }],
        };
      }),
    });

    const rows = token.rows.map((cells) => row(cells, 'tableCell'));
    // Encabezado vacío = tabla sin encabezado: así la escribe adfToMarkdown,
    // porque en Markdown la fila de encabezado es obligatoria.
    const hasHeader =
      rows.length === 0 || token.header.some((cell) => cell.text.trim());
    if (hasHeader) rows.unshift(row(token.header, 'tableHeader'));
    return [{ type: 'table', content: rows }, ...outside];
  }

  // Una celda sin <br> es texto con formato, como en cualquier Markdown. Con
  // <br>, cada uno cuenta como fin de línea y la celda admite bloques: listas,
  // varios párrafos, código.
  private cell(text: string): AdfNode[] {
    if (!/<br\s*\/?>/i.test(text)) return this.paragraph(text);
    const source = text.replace(/<br\s*\/?>/gi, '\n');
    return this.blocks(new Lexer(markdown.defaults).lex(source));
  }

  // --- Anidamiento ---

  // Adapta un bloque a un contenedor que no lo acepta tal cual, cuando hay un
  // equivalente que conserva el contenido.
  private adapt(container: Container, node: AdfNode): AdfNode[] {
    if (ALLOWED[container].has(node.type ?? '')) return [node];

    if (node.type === 'expand' && ALLOWED[container].has('nestedExpand')) {
      return this.splitContainer(
        'nestedExpand',
        node.content ?? [],
        (content) => ({ type: 'nestedExpand', attrs: node.attrs, content }),
      );
    }
    if (node.type === 'heading') {
      this.warn(
        `Jira no admite un título dentro de ${CONTAINER_NAMES[container]}: queda en negrita.`,
      );
      return [
        {
          type: 'paragraph',
          content: (node.content ?? []).map((child) =>
            child.type === 'text' &&
            !child.marks?.some((mark) => mark.type === 'code')
              ? {
                  ...child,
                  marks: addMark(child.marks ?? [], { type: 'strong' }),
                }
              : child,
          ),
        },
      ];
    }
    if (node.type === 'blockquote') {
      this.warn(
        `Jira no admite una cita dentro de ${CONTAINER_NAMES[container]}: queda como texto común.`,
      );
      return (node.content ?? []).flatMap((child) =>
        this.adapt(container, child),
      );
    }
    return [node];
  }

  private fit(
    container: Container,
    children: AdfNode[],
  ): { inside: AdfNode[]; outside: AdfNode[] } {
    const inside: AdfNode[] = [];
    const outside: AdfNode[] = [];
    for (const child of children.flatMap((node) =>
      this.adapt(container, node),
    )) {
      if (ALLOWED[container].has(child.type ?? '')) inside.push(child);
      else {
        this.warnMovedOut(container, child);
        outside.push(child);
      }
    }
    return { inside, outside };
  }

  // Arma un contenedor con sus hijos. Si alguno no puede ir adentro, lo ubica
  // en su lugar y parte el contenedor en dos, para respetar el orden de lectura.
  private splitContainer(
    container: Container,
    children: AdfNode[],
    wrap: (content: AdfNode[]) => AdfNode,
  ): AdfNode[] {
    const out: AdfNode[] = [];
    let inside: AdfNode[] = [];
    const flush = () => {
      if (inside.length > 0) out.push(wrap(inside));
      inside = [];
    };
    for (const child of children.flatMap((node) =>
      this.adapt(container, node),
    )) {
      if (ALLOWED[container].has(child.type ?? '')) {
        inside.push(child);
      } else {
        this.warnMovedOut(container, child);
        flush();
        out.push(child);
      }
    }
    flush();
    return out;
  }

  private warnMovedOut(container: Container, node: AdfNode): void {
    const name = NODE_NAMES[node.type ?? ''] ?? `"${node.type}"`;
    this.warn(
      `Jira no admite ${name} dentro de ${CONTAINER_NAMES[container]}: queda afuera.`,
    );
  }

  // --- Texto con formato ---

  // `blockMedia` recibe las imágenes que aparecen en medio de una línea: Jira
  // las muestra como bloque, así que quedan después del párrafo.
  private inline(
    tokens: Token[],
    marks: AdfMark[],
    blockMedia?: AdfNode[],
  ): AdfNode[] {
    const out: AdfNode[] = [];
    for (let index = 0; index < tokens.length; index++) {
      const token = tokens[index] as Token;

      if (token.type === 'html') {
        const mark = this.htmlMark(tokens, index);
        if (mark) {
          out.push(
            ...this.inline(
              tokens.slice(index + 1, mark.closeIndex),
              addMark(marks, mark.mark),
              blockMedia,
            ),
          );
          index = mark.closeIndex;
          continue;
        }
      }
      out.push(...this.inlineToken(token, marks, blockMedia));
    }
    return out;
  }

  // Si el token abre una etiqueta de formato conocida y su cierre está más
  // adelante, devuelve la marca equivalente y dónde cierra.
  private htmlMark(
    tokens: Token[],
    index: number,
  ): { mark: AdfMark; closeIndex: number } | undefined {
    const tag = /^<(\w+)>$/.exec(tokens[index]?.raw ?? '')?.[1]?.toLowerCase();
    const mark = tag ? HTML_MARKS[tag] : undefined;
    if (!tag || !mark) return undefined;
    let depth = 1;
    for (let i = index + 1; i < tokens.length; i++) {
      if (tokens[i]?.type !== 'html') continue;
      const raw = tokens[i]?.raw.toLowerCase();
      if (raw === `<${tag}>`) depth++;
      if (raw === `</${tag}>` && --depth === 0) return { mark, closeIndex: i };
    }
    return undefined;
  }

  private inlineToken(
    token: Token,
    marks: AdfMark[],
    blockMedia?: AdfNode[],
  ): AdfNode[] {
    switch (token.type) {
      case 'escape':
        return [textNode((token as Tokens.Escape).text, marks)];
      case 'strong':
        return this.inline(
          (token as Tokens.Strong).tokens,
          addMark(marks, { type: 'strong' }),
          blockMedia,
        );
      case 'em':
        return this.inline(
          (token as Tokens.Em).tokens,
          addMark(marks, { type: 'em' }),
          blockMedia,
        );
      case 'del':
        return this.inline(
          (token as Tokens.Del).tokens,
          addMark(marks, { type: 'strike' }),
          blockMedia,
        );
      case 'codespan': {
        // En ADF, "code" solo se puede combinar con un enlace.
        const text = (token as Tokens.Codespan).text;
        const link = marks.filter((mark) => mark.type === 'link');
        return text ? [textNode(text, [{ type: 'code' }, ...link])] : [];
      }
      case 'br':
        return [{ type: 'hardBreak' }];
      case 'link':
        return this.link(token as Tokens.Link, marks, blockMedia);
      case 'image':
        return this.image(token as Tokens.Image, marks, blockMedia);
      case 'html':
        return this.inlineHtml(token.raw, marks);
      case 'jiraStatus':
        return this.status(token as unknown as StatusToken, marks);
      case 'jiraDate': {
        const { date, raw } = token as unknown as DateToken;
        const timestamp = Date.parse(`${date}T00:00:00Z`);
        return Number.isNaN(timestamp)
          ? [textNode(raw, marks)]
          : [{ type: 'date', attrs: { timestamp: String(timestamp) } }];
      }
      case 'mediaRef':
        return this.mediaRef(token as unknown as MediaRefToken, marks);
      default: {
        const nested = (token as Tokens.Text).tokens;
        return nested
          ? this.inline(nested, marks, blockMedia)
          : textWithBreaks(decodeEntities(token.raw), marks);
      }
    }
  }

  private inlineHtml(raw: string, marks: AdfMark[]): AdfNode[] {
    if (/^<br\s*\/?>$/i.test(raw.trim())) return [{ type: 'hardBreak' }];
    if (raw.startsWith('<!--')) {
      this.warn('los comentarios HTML (<!-- … -->) no se publican.');
      return [];
    }
    return textWithBreaks(raw, marks);
  }

  private link(
    token: Tokens.Link,
    marks: AdfMark[],
    blockMedia?: AdfNode[],
  ): AdfNode[] {
    const href = decodeEntities(token.href);

    // GFM convierte en enlace cualquier email suelto; acá suele ser un usuario
    // o un paquete con versión, así que solo se respeta si se lo pidió con <>.
    if (href.startsWith('mailto:') && token.raw === token.text) {
      return [textNode(token.text, marks)];
    }
    if (href.startsWith('mention:')) {
      const text = plainText(this.inline(token.tokens, []));
      return [
        {
          type: 'mention',
          attrs: { id: decodeURIComponent(href.slice(8)), text },
        },
      ];
    }
    if (token.title === 'card' && WEB_URL.test(href)) {
      return [{ type: 'inlineCard', attrs: { url: href } }];
    }

    const isSafe =
      /^(?:[a-z][a-z0-9+.-]*:|[/#])/i.test(href) &&
      !/^(?:javascript|data|vbscript):/i.test(href);
    if (!isSafe) {
      this.warn(
        `"${href}" no es una dirección que se pueda abrir desde Jira: queda como texto.`,
      );
      const label = this.inline(token.tokens, marks, blockMedia);
      return href && plainText(label) !== href
        ? [...label, textNode(` (${href})`, marks)]
        : label;
    }
    return this.inline(
      token.tokens,
      addMark(marks, { type: 'link', attrs: { href } }),
      blockMedia,
    );
  }

  private image(
    token: Tokens.Image,
    marks: AdfMark[],
    blockMedia?: AdfNode[],
  ): AdfNode[] {
    const href = decodeEntities(token.href);
    if (WEB_URL.test(href)) {
      this.warn(
        `la imagen externa ${href} queda como enlace. Para mostrarla, descargala y usá --attach.`,
      );
      return [
        textNode(
          token.text || href,
          addMark(marks, { type: 'link', attrs: { href } }),
        ),
      ];
    }
    const name = fileNameFromHref(href);
    const block = blockMedia ? this.takeMedia(`📎 ${name}`) : undefined;
    if (block) {
      blockMedia?.push(block);
      return [];
    }
    this.warn(
      `la imagen "${name}" no coincide con ningún adjunto: queda como texto. Para subirla usá --attach.`,
    );
    return [
      textNode(token.text ? `${token.text} (${name})` : `📎 ${name}`, marks),
    ];
  }

  private status(token: StatusToken, marks: AdfMark[]): AdfNode[] {
    if (!token.text) return [textNode(token.raw, marks)];
    const valid = STATUS_COLOR.test(token.color);
    if (!valid) {
      this.warn(
        `el color de estado "${token.color}" no existe: se usa neutral. ` +
          'Colores: neutral, purple, blue, red, yellow, green.',
      );
    }
    return [
      {
        type: 'status',
        attrs: {
          text: token.text,
          color: valid ? token.color.toLowerCase() : 'neutral',
        },
      },
    ];
  }

  // Adjunto en medio de una línea: solo se reconstruye si en el original
  // también era un adjunto en línea (mediaInline).
  private mediaRef(token: MediaRefToken, marks: AdfMark[]): AdfNode[] {
    const index = this.media.findIndex(
      (block, i) =>
        !this.used.has(i) && block.inline && block.label === token.label,
    );
    const inline = this.media[index]?.inline;
    if (inline) {
      this.used.add(index);
      return [inline];
    }
    return [
      textNode('📎 ', marks),
      textNode(token.label, addMark(marks, { type: 'em' })),
    ];
  }
}

// Markdown → ADF. Además de Markdown estándar entiende la sintaxis que imprime
// adfToMarkdown: paneles (> [!INFO]), checklists, desplegables (<details>),
// estados ({status:green:Listo}), fechas ({date:2026-01-31}), menciones
// ([@Nombre](mention:id)) y adjuntos (📎 nombre). Nunca descarta contenido: lo
// que ADF no permite se reubica o se degrada a texto, y queda en `warnings`.
export function markdownToAdf(
  source: string,
  options: MarkdownToAdfOptions = {},
): MarkdownToAdfResult {
  const media: MediaBlock[] = (options.newMedia ?? []).map((item) => ({
    node: mediaSingleFromUuid(item.uuid, item.filename),
    label: item.filename,
  }));
  const original = options.preserveMediaFrom as AdfNode | null | undefined;
  if (original && typeof original === 'object') {
    collectMediaBlocks(original.content, media);
  }

  const converter = new Converter(media);
  const content = converter.convert(source);
  return {
    doc: { type: 'doc', version: 1, content },
    warnings: [...converter.warnings],
  };
}
