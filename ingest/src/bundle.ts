// Writes the review data set for the static site, and the fixtures the Java tests load.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, loadData } from './catalog.ts';
import { buildReviewData, fixtureVersion } from './build.ts';

const data = buildReviewData();
const json = JSON.stringify(data, null, 2) + '\n';
const write = (path: string, text: string) => { mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, text); };

write(join(ROOT, 'out', 'review-data.json'), json);
write(join(ROOT, '..', 'web', 'public', 'review-data.json'), json);
write(join(ROOT, '..', 'review-api', 'src', 'test', 'resources', 'review-data.json'), json);

// Later versions of the fictional page, as the service would send them, plus one only the tests use.
const { sources, recorded } = loadData();
const lark = sources.find((s) => s.id === 'lark-security')!;
const testOnly = { ...lark, versions: [...(lark.versions ?? []),
  { label: 'v4', file: 'larkfield/security.v4-sentence-removed.html', change: 'Cited transit sentence removed (test only)' },
  { label: 'v5', file: 'larkfield/security.v5-qualifier-next-paragraph.html', change: 'A qualifier added in the paragraph right after the quoted one (test only)' }] };
const versions = ['v2', 'v3', 'v4', 'v5'].map((label) => ({ sourceId: lark.id, ...fixtureVersion(testOnly, label, recorded.proposals)! }));
write(join(ROOT, '..', 'review-api', 'src', 'test', 'resources', 'lark-security-versions.json'), JSON.stringify(versions, null, 2) + '\n');

console.log(`${data.proposals.length} proposals, ${data.sources.length} sources written for web and review-api tests`);
