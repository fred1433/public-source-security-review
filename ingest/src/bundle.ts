// Writes the review data set for the static site and for inspection.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './catalog.ts';
import { buildReviewData } from './build.ts';

const data = buildReviewData();
const json = JSON.stringify(data, null, 2) + '\n';
mkdirSync(join(ROOT, 'out'), { recursive: true });
writeFileSync(join(ROOT, 'out', 'review-data.json'), json);
const webTarget = process.argv[2] ?? join(ROOT, '..', 'web', 'public', 'review-data.json');
writeFileSync(webTarget, json);
console.log(`${data.proposals.length} proposals, ${data.sources.length} sources -> ${webTarget}`);
