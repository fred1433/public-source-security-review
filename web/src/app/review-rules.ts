import type { Passage, EvidenceState } from './review.models';

// Same rules as review-api Passages.java, for the static page.

export function changedSince(current: (Passage & { index: number })[], basis: Map<number, string>): boolean {
  return current.some((c) => (c.found ? c.contextHash !== basis.get(c.index) : basis.has(c.index)));
}

export function evidenceState(current: (Passage & { index: number })[], basis: Map<number, string>): EvidenceState {
  if (current.length === 0) return 'NONE';
  return current.every((c) => c.found) && !changedSince(current, basis) ? 'CURRENT' : 'OUTDATED';
}

/** Splits a passage into text runs so the quoted sentence and its scope words can be marked. */
export interface Run { text: string; quote: boolean; term: number | null }

export function runs(context: string, excerpt: string, terms: string[]): Run[] {
  const at = context.indexOf(excerpt);
  if (at < 0) return [{ text: context, quote: false, term: null }];
  const out: Run[] = [];
  if (at > 0) out.push({ text: context.slice(0, at), quote: false, term: null });
  const marks: { start: number; end: number; term: number }[] = [];
  terms.forEach((t, i) => {
    const s = excerpt.indexOf(t);
    if (s >= 0 && !marks.some((m) => s < m.end && s + t.length > m.start)) marks.push({ start: s, end: s + t.length, term: i });
  });
  marks.sort((a, b) => a.start - b.start);
  let pos = 0;
  for (const m of marks) {
    if (m.start > pos) out.push({ text: excerpt.slice(pos, m.start), quote: true, term: null });
    out.push({ text: excerpt.slice(m.start, m.end), quote: true, term: m.term });
    pos = m.end;
  }
  if (pos < excerpt.length) out.push({ text: excerpt.slice(pos), quote: true, term: null });
  const tail = context.slice(at + excerpt.length);
  if (tail) out.push({ text: tail, quote: false, term: null });
  return out;
}
