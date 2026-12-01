// The import gate for recorded model proposals. The model only picks a status, an answer,
// sentences it claims are on the page, words of those sentences as scope, and a short note.
// Everything shown as fact (vendor, service, URL, dates, hashes) is written by code, and
// every sentence and scope word the model picked must be found here, word for word.
// Beyond the words, the gate checks what can be checked without judgement: the quoted sentence
// speaks to the question's topic, and a "no" rests on a sentence that says no. Whether the
// sentence truly supports the answer stays the analyst's call.

import { locate } from './evidence.ts';
import { normalizeSpace } from './text.ts';

export type Status = 'found' | 'scope_unclear' | 'not_found' | 'conflicting';
export interface Citation { sourceId: string; excerpt: string; scopeTerms: string[] }
export interface Proposal {
  id: string; vendorId: string; questionId: string; status: Status;
  answer: 'yes' | 'no' | null; citations: Citation[]; note: string;
}
export interface Vendor { id: string; name: string; simulated: boolean }
export interface Source { id: string; vendorId: string; kind: 'live' | 'fixture'; url: string; title: string; service: string }

export interface Question { id: string; text: string; topic: string[] }

export interface Catalog {
  vendors: Vendor[];
  sources: Source[];
  questions: Question[];
  /** Text lines of the captured page a citation is checked against. */
  linesFor: (sourceId: string) => string[] | undefined;
}

const STATUSES: Status[] = ['found', 'scope_unclear', 'not_found', 'conflicting'];
// Capitalised words a note may use mid-sentence. Anything else capitalised reads as a name.
const NOTE_ALLOWED_CAPS = new Set<string>();
const NUMBER_WORDS = /\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundreds?|thousands?|millions?|billions?|dozens?|once|twice|half|single|double|triple|first|third|fourth|fifth)\b/i;
// A note opens with one of these words. Any other opening word could be a name, which only code may write.
const NOTE_OPENERS = new Set(['a', 'an', 'the', 'who', 'what', 'which', 'whether', 'how', 'when', 'where', 'why', 'that', 'this',
  'these', 'those', 'it', 'its', 'absence', 'traffic', 'both', 'neither', 'either', 'each', 'any', 'no', 'not', 'only', 'if']);
// Words that make a sentence say no. A "no" answer needs one of them in a quoted sentence.
const NEGATION = /\b(not|no|never|none|cannot|can't|don't|doesn't|isn't|aren't|won't|neither|nor|unencrypted)\b/i;

export function noteProblems(note: unknown, vendorNames: string[]): string[] {
  if (typeof note !== 'string' || normalizeSpace(note).length < 8) return ['note is missing'];
  const out: string[] = [];
  if (note.length > 240) out.push('note is longer than 240 characters');
  if (/\d/.test(note) || NUMBER_WORDS.test(note)) out.push('note contains a number; numbers must come from a quoted sentence');
  for (const name of vendorNames) {
    if (note.toLowerCase().includes(name.toLowerCase())) out.push(`note names "${name}"; names must come from code`);
  }
  // Mid-sentence capitalised words are treated as names; a sentence must open with a common word.
  for (const sentence of note.split(/(?<=[.!?:])\s+/)) {
    const all = sentence.split(/\s+/).map((w) => w.replace(/^[^\p{L}]+|[^\p{L}']+$/gu, ''));
    const opener = all[0] ?? '';
    if (opener && !NOTE_OPENERS.has(opener.toLowerCase())) out.push(`note opens a sentence with "${opener}", which could be a name; open with a common word`);
    for (const bare of all.slice(1)) {
      if (bare && /^\p{Lu}/u.test(bare) && !NOTE_ALLOWED_CAPS.has(bare)) out.push(`note contains the name-like word "${bare}"`);
    }
  }
  return out;
}

export function validateProposal(p: Proposal, cat: Catalog): string[] {
  const errs: string[] = [];
  const vendor = cat.vendors.find((v) => v.id === p.vendorId);
  if (!vendor) errs.push(`unknown vendor ${p.vendorId}`);
  const question = cat.questions.find((q) => q.id === p.questionId);
  if (!question) errs.push(`unknown question ${p.questionId}`);
  if (!STATUSES.includes(p.status)) errs.push(`unknown status ${p.status}`);
  const cits = Array.isArray(p.citations) ? p.citations : [];

  if (p.status === 'found') {
    if (p.answer !== 'yes' && p.answer !== 'no') errs.push('a found statement needs an answer');
    if (cits.length < 1) errs.push('a found statement needs at least one quoted sentence');
  } else if (p.answer !== null) {
    errs.push(`status ${p.status} cannot carry an answer`);
  }
  if (p.status === 'scope_unclear' && cits.length < 1) errs.push('scope unclear needs the sentence that is unclear');
  if (p.status === 'not_found' && cits.length > 0) errs.push('not found cannot quote a sentence');
  if (p.status === 'conflicting') {
    const distinct = new Set(cits.map((c) => normalizeSpace(c.excerpt ?? '')));
    if (cits.length < 2 || distinct.size < 2) errs.push('conflicting needs two different quoted sentences');
  }

  cits.forEach((c, i) => {
    const where = `citation ${i + 1}`;
    const src = cat.sources.find((s) => s.id === c.sourceId);
    if (!src) { errs.push(`${where}: unknown source ${c.sourceId}`); return; }
    if (src.vendorId !== p.vendorId) errs.push(`${where}: source ${src.id} belongs to another vendor`);
    const excerpt = normalizeSpace(c.excerpt ?? '');
    if (excerpt.length < 12) errs.push(`${where}: excerpt too short to stand on`);
    const lines = cat.linesFor(src.id);
    if (!lines) errs.push(`${where}: no capture for ${src.id}`);
    else if (!locate(lines, excerpt).found) errs.push(`${where}: sentence not found word for word on ${src.url}`);
    if (!Array.isArray(c.scopeTerms) || c.scopeTerms.length === 0) errs.push(`${where}: scope is empty`);
    for (const term of c.scopeTerms ?? []) {
      if (!excerpt.includes(normalizeSpace(term))) errs.push(`${where}: scope "${term}" is not in the quoted sentence`);
    }
  });

  // The quoted sentence must speak to the question, and for a found statement so must the scope shown as
  // "as far as the sentence goes". A true sentence about another topic is the easiest wrong citation to miss.
  const onTopic = (text: string) => question?.topic.some((t) => text.toLowerCase().includes(t.toLowerCase())) ?? false;
  if (question && cits.length > 0 && !cits.some((c) => onTopic(c.excerpt ?? ''))) {
    errs.push(`no quoted sentence speaks to the question (${question.topic.join(', ')})`);
  }
  if (question && p.status === 'found' && cits.length > 0 && !cits.some((c) => (c.scopeTerms ?? []).some(onTopic))) {
    errs.push(`no scope word speaks to the question (${question.topic.join(', ')})`);
  }
  // The answer's direction. A "no" resting on sentences that only say yes is a flipped answer.
  if (p.status === 'found' && p.answer === 'no' && !cits.some((c) => NEGATION.test(c.excerpt ?? ''))) {
    errs.push('a "no" needs a quoted sentence that says no');
  }

  for (const n of noteProblems(p.note, cat.vendors.map((v) => v.name))) errs.push(n);
  return errs;
}

export function validateAll(proposals: Proposal[], cat: Catalog): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const seen = new Set<string>();
  for (const p of proposals) {
    const errs = validateProposal(p, cat);
    const key = `${p.vendorId}/${p.questionId}`;
    if (seen.has(key)) errs.push(`second proposal for ${key}`);
    seen.add(key);
    if (errs.length) out.set(p.id, errs);
  }
  return out;
}
