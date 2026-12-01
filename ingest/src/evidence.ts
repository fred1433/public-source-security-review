import { createHash } from 'node:crypto';
import { normalizeSpace } from './text.ts';

export function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

export function pageHash(lines: string[]): string {
  return sha256(lines.join('\n'));
}

/**
 * The unit of evidence an analyst reads: the line before, the line(s) holding the quoted sentence, and the line after.
 * Its hash is what a later page version is compared on, so a qualifier added in the quoted paragraph or in the
 * paragraph right next to it sends a reviewed answer back to review, while an edit elsewhere on the page does not.
 */
export function passageHash(before: string | null, context: string, after: string | null): string {
  return sha256([before ?? '', context, after ?? ''].join('\n'));
}

export interface Located {
  found: true;
  firstLine: number;
  lastLine: number;
  /** The line(s) that contain the excerpt. */
  context: string;
  /** passageHash of the line before, the context and the line after. */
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
  const before = firstLine > 0 ? lines[firstLine - 1] : null;
  const after = lastLine < lines.length - 1 ? lines[lastLine + 1] : null;
  return { found: true, firstLine, lastLine, context, contextHash: passageHash(before, context, after), before, after };
}
