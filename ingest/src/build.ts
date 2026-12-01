// Builds the review data set from the recorded proposals, the committed evidence of live pages
// and the fixture pages of the fictional vendor. Used by the bundle CLI (static site) and by the
// service (import into the review API). Refuses to build if any proposal fails the gate.

import { loadData, fixtureLines, evidenceFor, type SourceDef } from './catalog.ts';
import { locate, pageHash, passageHash } from './evidence.ts';
import { validateAll, type Proposal } from './validate.ts';

export interface Check {
  proposalId: string; citationIndex: number; excerptFound: boolean;
  contextHash: string | null; context: string | null; before: string | null; after: string | null;
}
export interface SourceVersion {
  label: string; change: string; capturedAt: string | null; pageHash: string; documentDate: string | null; checks: Check[];
}

function citationsOn(proposals: Proposal[], sourceId: string) {
  return proposals.flatMap((p) => p.citations.map((c, i) => ({ p, c, i })).filter((x) => x.c.sourceId === sourceId));
}

export function checksFor(lines: string[], proposals: Proposal[], sourceId: string): Check[] {
  return citationsOn(proposals, sourceId).map(({ p, c, i }) => {
    const hit = locate(lines, c.excerpt);
    return hit.found
      ? { proposalId: p.id, citationIndex: i, excerptFound: true, contextHash: hit.contextHash, context: hit.context, before: hit.before, after: hit.after }
      : { proposalId: p.id, citationIndex: i, excerptFound: false, contextHash: null, context: null, before: null, after: null };
  });
}

export function fixtureVersion(src: SourceDef, label: string, proposals: Proposal[]): SourceVersion | undefined {
  const v = src.versions?.find((x) => x.label === label);
  if (!v) return undefined;
  const lines = fixtureLines(v.file);
  return { label: v.label, change: v.change, capturedAt: null, pageHash: pageHash(lines), documentDate: null, checks: checksFor(lines, proposals, src.id) };
}

export function buildReviewData() {
  const { vendors, sources, questions, recorded } = loadData();
  const proposals = recorded.proposals;

  const linesFor = (sourceId: string): string[] | undefined => {
    const src = sources.find((s) => s.id === sourceId);
    if (!src) return undefined;
    if (src.kind === 'fixture') return src.versions?.[0] ? fixtureLines(src.versions[0].file) : undefined;
    return evidenceFor(sourceId)?.passages.map((x) => x.context);
  };

  const problems = validateAll(proposals, { vendors, sources, questions, linesFor });
  if (problems.size > 0) {
    const text = [...problems].map(([id, errs]) => `${id}: ${errs.join('; ')}`).join('\n');
    throw new Error(`Recorded proposals refused by the gate:\n${text}`);
  }

  const sourceOut = sources.map((src) => {
    const vendor = vendors.find((v) => v.id === src.vendorId)!;
    let versions: SourceVersion[];
    if (src.kind === 'fixture') {
      versions = (src.versions ?? []).map((v) => fixtureVersion(src, v.label, proposals)!);
    } else {
      const ev = evidenceFor(src.id);
      if (!ev) throw new Error(`No evidence captured for ${src.id}; run npm run capture`);
      // Only the cited passages of a live page are kept, so their neighbours come from the evidence file,
      // and the hash stored there must be the hash of what it stores.
      for (const x of ev.passages) {
        if (x.contextHash !== passageHash(x.before, x.context, x.after)) throw new Error(`Evidence for ${src.id} does not hash what it stores: ${x.excerpt}`);
      }
      versions = [{ label: 'v1', change: 'Captured', capturedAt: ev.capturedAt, pageHash: ev.pageHash, documentDate: ev.documentDate,
        checks: checksFor(ev.passages.map((x) => x.context), proposals, src.id).map((c) => {
          const passage = ev.passages.find((x) => x.context === c.context);
          if (!c.excerptFound || !passage) return c;
          return { ...c, contextHash: passage.contextHash, before: passage.before, after: passage.after };
        }) }];
    }
    return { id: src.id, vendorId: src.vendorId, url: src.url, title: src.title, service: src.service, simulated: vendor.simulated, versions };
  });

  const proposalOut = proposals.map((p) => ({
    id: p.id, vendorId: p.vendorId, questionId: p.questionId, status: p.status, answer: p.answer, note: p.note,
    citations: p.citations.map((c, i) => {
      const first = sourceOut.find((s) => s.id === c.sourceId)!.versions[0];
      const check = first.checks.find((k) => k.proposalId === p.id && k.citationIndex === i)!;
      return { index: i, sourceId: c.sourceId, excerpt: c.excerpt, scopeTerms: c.scopeTerms, sourceVersion: first.label,
        contextHash: check.contextHash, context: check.context, before: check.before, after: check.after };
    }),
  }));

  return {
    recordedOn: recorded.recordedOn,
    drafter: recorded.drafter,
    questions: questions.map((q, i) => ({ id: q.id, text: q.text, order: i + 1 })),
    vendors,
    sources: sourceOut,
    proposals: proposalOut,
  };
}
