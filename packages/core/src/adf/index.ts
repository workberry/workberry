/**
 * Atlassian Document Format, the minimum Workberry needs: render any document to plain text for
 * lists and previews, and build a document from the plain text a person types into a comment box.
 */

export interface AdfNode {
  type: string;
  text?: string;
  attrs?: Record<string, unknown>;
  content?: AdfNode[];
  marks?: Array<{ type: string; attrs?: Record<string, unknown> }>;
}

export interface AdfDocument extends AdfNode {
  type: 'doc';
  version: 1;
  content: AdfNode[];
}

const BLOCKS = new Set([
  'paragraph',
  'heading',
  'blockquote',
  'codeBlock',
  'listItem',
  'tableRow',
  'rule',
  'panel',
  'mediaSingle',
]);

function renderNode(node: AdfNode, out: string[], depth: number): void {
  switch (node.type) {
    case 'text':
      out.push(node.text ?? '');
      return;
    case 'hardBreak':
      out.push('\n');
      return;
    case 'mention':
      out.push(String(node.attrs?.text ?? `@${String(node.attrs?.id ?? 'user')}`));
      return;
    case 'emoji':
      out.push(String(node.attrs?.text ?? node.attrs?.shortName ?? ''));
      return;
    case 'date': {
      const ts = Number(node.attrs?.timestamp);
      out.push(Number.isFinite(ts) ? new Date(ts).toISOString().slice(0, 10) : '');
      return;
    }
    case 'status':
      out.push(`[${String(node.attrs?.text ?? '')}]`);
      return;
    case 'inlineCard':
      out.push(String(node.attrs?.url ?? ''));
      return;
    case 'rule':
      out.push('---\n\n');
      return;
    case 'bulletList':
    case 'orderedList': {
      (node.content ?? []).forEach((item, index) => {
        const marker = node.type === 'orderedList' ? `${index + 1}. ` : '- ';
        out.push('  '.repeat(depth) + marker);
        const inner: string[] = [];
        for (const child of item.content ?? []) renderNode(child, inner, depth + 1);
        out.push(inner.join('').replace(/\n+$/, '') + '\n');
      });
      // A blank line closes the list; nested lists are trimmed by their parent item.
      out.push('\n');
      return;
    }
    default: {
      for (const child of node.content ?? []) renderNode(child, out, depth);
      // Blocks end with a blank line; runs of three or more newlines collapse at the end.
      if (BLOCKS.has(node.type)) out.push('\n\n');
    }
  }
}

/** Plain text with one line per block; unknown nodes contribute their text content. */
export function adfToText(doc: unknown): string {
  if (!doc || typeof doc !== 'object') return typeof doc === 'string' ? doc : '';
  const out: string[] = [];
  renderNode(doc as AdfNode, out, 0);
  return out
    .join('')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export interface MentionTarget {
  accountId: string;
  displayName: string;
}

export interface TextToAdfOptions {
  /** People whose `@Display Name` in the text becomes a mention node. */
  mentions?: readonly MentionTarget[];
}

/**
 * Paragraphs split on blank lines; consecutive lines starting with `- ` or `* ` become a bullet
 * list; `@Display Name` becomes a mention when the name is in `options.mentions`.
 */
export function textToAdf(text: string, options: TextToAdfOptions = {}): AdfDocument {
  const content: AdfNode[] = [];
  const mentions = mentionMatcher(options.mentions ?? []);
  const blocks = text.replace(/\r\n?/g, '\n').trim().split(/\n{2,}/);
  for (const block of blocks) {
    if (!block.trim()) continue;
    const lines = block.split('\n');
    const bullets = lines.every((line) => /^\s*[-*]\s+/.test(line));
    if (bullets) {
      content.push({
        type: 'bulletList',
        content: lines.map((line) => ({
          type: 'listItem',
          content: [paragraph(line.replace(/^\s*[-*]\s+/, ''), mentions)],
        })),
      });
    } else {
      content.push(paragraph(lines.join('\n'), mentions));
    }
  }
  return { type: 'doc', version: 1, content: content.length ? content : [paragraph('', mentions)] };
}

interface MentionMatcher {
  regex: RegExp | null;
  byName: Map<string, MentionTarget>;
}

function mentionMatcher(targets: readonly MentionTarget[]): MentionMatcher {
  const byName = new Map<string, MentionTarget>();
  for (const t of targets) if (t.displayName.trim()) byName.set(t.displayName.toLowerCase(), t);
  if (byName.size === 0) return { regex: null, byName };
  // Longest names first so "Maya Lindholm" wins over "Maya".
  const names = [...byName.keys()].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return { regex: new RegExp(`@(${names.join('|')})(?![\\w])`, 'gi'), byName };
}

function inlineNodes(text: string, mentions: MentionMatcher): AdfNode[] {
  if (!text) return [];
  if (!mentions.regex) return [{ type: 'text', text }];
  const out: AdfNode[] = [];
  let last = 0;
  for (const match of text.matchAll(mentions.regex)) {
    const index = match.index ?? 0;
    const target = mentions.byName.get(match[1]!.toLowerCase());
    if (!target) continue;
    if (index > last) out.push({ type: 'text', text: text.slice(last, index) });
    out.push({ type: 'mention', attrs: { id: target.accountId, text: `@${target.displayName}` } });
    last = index + match[0].length;
  }
  if (last < text.length) out.push({ type: 'text', text: text.slice(last) });
  return out;
}

function paragraph(text: string, mentions: MentionMatcher): AdfNode {
  const parts = text.split('\n');
  const inline: AdfNode[] = [];
  parts.forEach((part, index) => {
    if (index > 0) inline.push({ type: 'hardBreak' });
    inline.push(...inlineNodes(part, mentions));
  });
  return { type: 'paragraph', content: inline };
}

/** Account ids mentioned anywhere in a document. */
export function adfMentionIds(doc: unknown): string[] {
  const ids = new Set<string>();
  const walk = (node: AdfNode) => {
    if (node.type === 'mention' && typeof node.attrs?.id === 'string') ids.add(node.attrs.id);
    for (const child of node.content ?? []) walk(child);
  };
  if (doc && typeof doc === 'object') walk(doc as AdfNode);
  return [...ids];
}
