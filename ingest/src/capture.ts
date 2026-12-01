// Captures the live public pages once, checks every recorded proposal against the full text,
// and keeps only the cited passages (with hashes) in evidence/. The full text stays local.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, loadData, fixtureLines } from './catalog.ts';
import { htmlToLines } from './text.ts';
import { locate, pageHash } from './evidence.ts';
import { validateAll } from './validate.ts';

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const { vendors, sources, questions, recorded } = loadData();
const live = sources.filter((s) => s.kind === 'live');
const captured = new Map<string, { lines: string[]; at: string }>();

for (const src of live) {
  const res = await fetch(src.url, { headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' }, redirect: 'follow' });
  if (!res.ok) throw new Error(`${src.url} answered ${res.status}`);
  const lines = htmlToLines(await res.text());
  captured.set(src.id, { lines, at: new Date().toISOString() });
  mkdirSync(join(ROOT, 'captures'), { recursive: true });
  writeFileSync(join(ROOT, 'captures', `${src.id}.txt`), lines.join('\n') + '\n');
  console.log(`${src.id}: ${lines.length} lines from ${src.url}`);
}

const linesFor = (id: string) => {
  const src = sources.find((s) => s.id === id);
  if (src?.kind === 'fixture') return src.versions?.[0] ? fixtureLines(src.versions[0].file) : undefined;
  return captured.get(id)?.lines;
};
const problems = validateAll(recorded.proposals, { vendors, sources, questionIds: questions.map((q) => q.id), linesFor });
if (problems.size) {
  for (const [id, errs] of problems) console.error(`REFUSED ${id}: ${errs.join('; ')}`);
  process.exit(1);
}

mkdirSync(join(ROOT, 'evidence'), { recursive: true });
for (const src of live) {
  const { lines, at } = captured.get(src.id)!;
  const excerpts = [...new Set(recorded.proposals.flatMap((p) => p.citations.filter((c) => c.sourceId === src.id).map((c) => c.excerpt)))];
  const passages = new Map<string, object>();
  for (const e of excerpts) {
    const hit = locate(lines, e);
    if (hit.found) passages.set(hit.context, { excerpt: e, context: hit.context, contextHash: hit.contextHash, before: hit.before, after: hit.after });
  }
  const dateLine = lines.find((l) => /^Effective starting:/i.test(l));
  const out = { sourceId: src.id, url: src.url, capturedAt: at, pageHash: pageHash(lines), documentDate: dateLine ?? null,
    lineCount: lines.length, passages: [...passages.values()] };
  writeFileSync(join(ROOT, 'evidence', `${src.id}.json`), JSON.stringify(out, null, 2) + '\n');
}
console.log(`All ${recorded.proposals.length} proposals passed the gate.`);
