import { createHash } from 'node:crypto';
import { normalizeSpace } from './text.ts';

export function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

export function pageHash(lines: string[]): string {
  return sha256(lines.join('\n'));
}

export interface Located {
  found: true;
  firstLine: number;
  lastLine: number;
  /** The line(s) that contain the excerpt: the passage whose change forces a re-review. */
  context: string;
  contextHash: string;
  before: string | null;
  after: string | null;
}

/**
 * Finds an excerpt, word for word, in the page lines. An excerpt may run over several lines
 * (a heading and its label, for instance); lines are joined with one space for the search.
 */
export function locate(lines: string[], excerpt: string): Located | { found: false } {
  const needle = normalizeSpace(excerpt);
  if (needle.length === 0) return { found: false };
  const starts: number[] = [];
  let flat = '';
  lines.forEach((line, i) => {
    starts.push(flat.length + (i === 0 ? 0 : 1));
    flat += (i === 0 ? '' : ' ') + line;
  });
  const at = flat.indexOf(needle);
  if (at < 0) return { found: false };
  const end = at + needle.length - 1;
  const lineOf = (pos: number) => {
    let lo = 0;
    for (let i = 0; i < starts.length; i++) if (starts[i] <= pos) lo = i;
    return lo;
  };
  const firstLine = lineOf(at);
  const lastLine = lineOf(end);
  const context = lines.slice(firstLine, lastLine + 1).join(' ');
  return {
    found: true,
    firstLine,
    lastLine,
    context,
    contextHash: sha256(context),
    before: firstLine > 0 ? lines[firstLine - 1] : null,
    after: lastLine < lines.length - 1 ? lines[lastLine + 1] : null,
  };
}
