import { AdfMark, AdfNode, adfToMarkdown } from './adf.js';
import { markdownToAdf } from './markdown-to-adf.js';

const KNOWN_NODES = new Set([
  'doc',
  'paragraph',
  'heading',
  'text',
  'hardBreak',
  'bulletList',
  'orderedList',
  'listItem',
  'taskList',
  'taskItem',
  'blockTaskItem',
  'codeBlock',
  'blockquote',
  'panel',
  'expand',
  'nestedExpand',
  'table',
  'tableRow',
  'tableHeader',
  'tableCell',
  'rule',
  'mention',
  'emoji',
  'status',
  'date',
  'inlineCard',
]);

const LOSSY_NODES: Record<string, string> = {
  extension: 'macros',
  bodiedExtension: 'macros',
  inlineExtension: 'macros',
  multiBodiedExtension: 'macros',
  extensionFrame: 'macros',
  syncBlock: 'bloques sincronizados',
  bodiedSyncBlock: 'bloques sincronizados',
  layoutSection: 'columnas',
  layoutColumn: 'columnas',
  decisionList: 'lista de decisiones (queda como lista común)',
  decisionItem: 'lista de decisiones (queda como lista común)',
  blockCard: 'tarjetas de enlace grandes (quedan como enlace)',
  embedCard: 'tarjetas de enlace grandes (quedan como enlace)',
  placeholder: 'textos de ayuda de una plantilla',
};

const KNOWN_MARKS = new Set([
  'strong',
  'em',
  'strike',
  'code',
  'link',
  'underline',
  'subsup',
]);

const LOSSY_MARKS: Record<string, string> = {
  textColor: 'color de texto',
  backgroundColor: 'resaltado de texto',
  alignment: 'alineación de párrafos',
  indentation: 'sangría de párrafos',
  annotation: 'comentarios en línea',
  fontSize: 'tamaño de texto',
};

const EXCERPT_LENGTH = 40;

const PANEL_TYPES = ['info', 'note', 'warning', 'error', 'success'];

function innerText(node: AdfNode): string {
  return node.text ?? (node.content ?? []).map(innerText).join('');
}

// Nombra el formato que se pierde y dónde está, para que quien edita pueda
// decidir si significaba algo.
function lossyMark(mark: AdfMark, node: AdfNode): string | undefined {
  const type = mark.type ?? '';
  if (KNOWN_MARKS.has(type)) return undefined;
  const label = LOSSY_MARKS[type] ?? `formato "${type}"`;
  const chars = [...innerText(node).replace(/\s+/g, ' ').trim()];
  if (chars.length === 0) return label;
  const excerpt =
    chars.length > EXCERPT_LENGTH
      ? `${chars.slice(0, EXCERPT_LENGTH).join('').trimEnd()}…`
      : chars.join('');
  return `${label} en "${excerpt}"`;
}

function inspectTable(table: AdfNode, found: Set<string>): void {
  const { isNumberColumnEnabled, width, layout } = table.attrs ?? {};
  if (isNumberColumnEnabled) found.add('columna numerada de una tabla');
  if (width || (layout && layout !== 'default')) {
    found.add('anchos de tabla');
  }
  (table.content ?? []).forEach((row, rowIndex) => {
    const cells = row.content ?? [];
    const headers = cells.filter((cell) => cell.type === 'tableHeader');
    if (
      headers.length > 0 &&
      (rowIndex > 0 || headers.length !== cells.length)
    ) {
      found.add('encabezados de tabla fuera de la primera fila');
    }
    for (const { attrs = {} } of cells) {
      if (Number(attrs.colspan ?? 1) > 1 || Number(attrs.rowspan ?? 1) > 1) {
        found.add('celdas combinadas');
      }
      if (attrs.background) found.add('color de fondo de celdas');
      if (attrs.colwidth) found.add('anchos de tabla');
    }
  });
}

function inspect(node: AdfNode, found: Set<string>): void {
  const type = node.type ?? '';
  // Los adjuntos no pasan por Markdown: `edit` reubica el nodo original.
  if (['mediaSingle', 'mediaGroup', 'mediaInline'].includes(type)) return;

  if (!KNOWN_NODES.has(type)) {
    found.add(LOSSY_NODES[type] ?? `elemento "${type}"`);
  }
  for (const mark of node.marks ?? []) {
    const label = lossyMark(mark, node);
    if (label) found.add(label);
  }
  if (type === 'panel') {
    if (!PANEL_TYPES.includes(String(node.attrs?.panelType))) {
      found.add('paneles personalizados (quedan como INFO)');
    }
  }
  if (type === 'emoji' && !node.attrs?.text) found.add('emojis propios');
  if (type === 'table') inspectTable(node, found);
  for (const child of node.content ?? []) inspect(child, found);
}

// Todo el texto visible de un documento, sin espacios, para comparar contenido
// sin que importe cómo quedó repartido en bloques.
function visibleText(node: AdfNode): string {
  if (['mediaSingle', 'mediaGroup', 'mediaInline'].includes(node.type ?? '')) {
    return '';
  }
  const { text, shortName, url, title, timestamp } = node.attrs ?? {};
  const day =
    node.type === 'date' ? Math.floor(Number(timestamp) / 86_400_000) : '';
  return [
    node.text,
    text ?? shortName,
    url,
    title,
    day,
    ...(node.content ?? []).map(visibleText),
  ]
    .join('')
    .replace(/\s+/g, '');
}

// Qué elementos de un documento ADF se pierden al pasarlo por Markdown
// (adfToMarkdown → markdownToAdf). Vacío si la ida y vuelta es fiel.
export function findLossyNodes(doc: unknown): string[] {
  if (!doc || typeof doc !== 'object') return [];
  const root = doc as AdfNode;
  const found = new Set<string>();
  inspect(root, found);

  // Red de seguridad: si con todo lo anterior en orden el texto igual cambia,
  // hay algo que no se contempló, y es mejor avisarlo que perderlo en silencio.
  if (found.size === 0) {
    const back = markdownToAdf(adfToMarkdown(root), {
      preserveMediaFrom: root,
    }).doc;
    if (visibleText(root) !== visibleText(back)) {
      found.add('parte del texto (revisalo en la vista previa)');
    }
  }
  return [...found];
}
