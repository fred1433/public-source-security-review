import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { htmlToLines } from './text.ts';
import type { Proposal, Vendor, Source } from './validate.ts';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (p: string) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));

export interface FixtureVersion { label: string; file: string; change: string }
export interface SourceDef extends Source { versions?: FixtureVersion[] }

export interface EvidenceFile {
  sourceId: string; url: string; capturedAt: string; pageHash: string; documentDate: string | null; lineCount: number;
  passages: { excerpt: string; context: string; contextHash: string; before: string | null; after: string | null }[];
}

export function loadData() {
  const { vendors, sources } = readJson('data/sources.json') as { vendors: Vendor[]; sources: SourceDef[] };
  const questions = readJson('data/questions.json') as { id: string; text: string }[];
  const recorded = readJson('data/proposals.recorded.json') as { recordedOn: string; drafter: string; proposals: Proposal[] };
  return { vendors, sources, questions, recorded };
}

export function fixtureLines(file: string): string[] {
  return htmlToLines(readFileSync(join(ROOT, 'fixtures', file), 'utf8'));
}

export function evidenceFor(sourceId: string): EvidenceFile | undefined {
  const p = join(ROOT, 'evidence', `${sourceId}.json`);
  return existsSync(p) ? (JSON.parse(readFileSync(p, 'utf8')) as EvidenceFile) : undefined;
}
