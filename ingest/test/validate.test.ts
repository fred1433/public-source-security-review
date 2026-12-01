// The gate between recorded model proposals and the review API.
// Each "plausible wrong" case below is a sentence a model could produce that reads right.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadData, fixtureLines, evidenceFor } from '../src/catalog.ts';
import { validateProposal, validateAll, type Proposal, type Catalog } from '../src/validate.ts';
import { buildReviewData } from '../src/build.ts';

const { vendors, sources, questions, recorded } = loadData();
const catalog: Catalog = {
  vendors, sources, questions,
  linesFor: (id) => {
    const s = sources.find((x) => x.id === id);
    if (s?.kind === 'fixture') return fixtureLines(s.versions![0].file);
    return evidenceFor(id)?.passages.map((p) => p.context);
  },
};
const byId = (id: string) => structuredClone(recorded.proposals.find((p) => p.id === id)!) as Proposal;
const refused = (p: Proposal, pattern: RegExp) => {
  const errs = validateProposal(p, catalog);
  assert.ok(errs.some((e) => pattern.test(e)), `expected ${pattern} in ${JSON.stringify(errs)}`);
};

test('every recorded proposal passes the gate and the data set builds', () => {
  assert.equal(validateAll(recorded.proposals, catalog).size, 0);
  const data = buildReviewData();
  assert.equal(data.proposals.length, vendors.length * questions.length);
});

test('a number swapped inside the quoted sentence is refused (AES-128 for AES-256)', () => {
  const p = byId('atl-rest');
  p.citations[0].excerpt = 'encryption of Customer Data at rest using AES-128';
  p.citations[0].scopeTerms = ['at rest'];
  refused(p, /not found word for word/);
});

test('two real sentences glued into one are refused', () => {
  const p = byId('atl-rest');
  p.citations[0].excerpt = 'encryption of Customer Data at rest using AES-256 employed for data drives on servers and databases';
  refused(p, /not found word for word/);
});

test('a scope wider than the quoted sentence is refused', () => {
  const p = byId('atl-transit');
  p.citations[0].scopeTerms = ['in transit', 'including internal networks'];
  refused(p, /scope "including internal networks" is not in the quoted sentence/);
});

test('a number in the model note is refused, digits or words', () => {
  const p = byId('atl-transit');
  p.note = 'Only TLS 1.3 is enforced internally.';
  refused(p, /note contains a number/);
  p.note = 'Customers are notified within seventy hours.';
  refused(p, /note contains a number/);
});

test('a vendor name in the model note is refused, including another vendor', () => {
  const p = byId('atl-rest');
  p.note = 'Unlike slack, keys are not described.';
  refused(p, /note names "Slack"/);
  p.note = 'Keys are managed through Bugcrowd.';
  refused(p, /name-like word "Bugcrowd"/);
});

test("a sentence quoted from another vendor's page is refused", () => {
  const p = byId('atl-rest');
  p.citations = [{ sourceId: 'slack-security', excerpt: 'In Slack, customer data is encrypted at rest and in transit by default.', scopeTerms: ['at rest'] }];
  refused(p, /belongs to another vendor/);
});

test('a real sentence attributed to the wrong page of the same vendor is refused', () => {
  const p = byId('atl-bounty');
  p.citations[0].sourceId = 'atl-measures';
  refused(p, /not found word for word on https:\/\/www.atlassian.com\/legal\/security-measures/);
});

test('a sentence that only exists in a later page version is refused against the captured one', () => {
  const p = byId('lark-transit');
  p.citations[0].excerpt = 'Connections from legacy desktop sync clients may still use TLS 1.0 until they are retired.';
  p.citations[0].scopeTerms = ['legacy desktop sync clients'];
  refused(p, /not found word for word/);
});

test('conflicting needs two different sentences, not the same one twice', () => {
  const p = byId('lark-backup');
  p.citations[1] = structuredClone(p.citations[0]);
  refused(p, /two different quoted sentences/);
});

test('a found answer without a sentence, or a not-found with one, is refused', () => {
  const a = byId('atl-rest');
  a.citations = [];
  refused(a, /needs at least one quoted sentence/);
  const b = byId('atl-keys');
  b.citations = [{ sourceId: 'atl-measures', excerpt: 'encryption of Customer Data at rest using AES-256', scopeTerms: ['at rest'] }];
  refused(b, /not found cannot quote a sentence/);
});

test('a yes flipped to no on the same sentence is refused (the sentence says yes)', () => {
  const p = byId('atl-transit');
  p.answer = 'no';
  refused(p, /a "no" needs a quoted sentence that says no/);
});

test('a no that rests on a sentence saying no passes the direction check', () => {
  const lines = ['Customer-managed encryption keys are not supported at this time.'];
  const cat: Catalog = { ...catalog, linesFor: (id) => (id === 'atl-measures' ? lines : catalog.linesFor(id)) };
  const p = byId('atl-keys');
  Object.assign(p, { status: 'found', answer: 'no', citations: [{ sourceId: 'atl-measures', excerpt: lines[0], scopeTerms: ['Customer-managed encryption keys'] }] });
  assert.deepEqual(validateProposal(p, cat), []);
});

test('a true sentence about another topic is refused (the at-rest sentence quoted for transit)', () => {
  const p = byId('slack-transit');
  p.citations = [{ sourceId: 'slack-security', excerpt: 'Data residency for Slack lets organizations choose the country or region where they want to store their encrypted data at rest.', scopeTerms: ['data at rest'] }];
  refused(p, /no quoted sentence speaks to the question/);
});

test('a found answer whose scope words miss the question is refused', () => {
  const p = byId('atl-transit');
  p.citations[0].scopeTerms = ['Perfect Forward Secrecy (PFS)'];
  refused(p, /no scope word speaks to the question/);
});

test('a note that opens with a name or says zero is refused', () => {
  const p = byId('atl-transit');
  p.note = 'Google provides zero guarantees.';
  refused(p, /opens a sentence with "Google"/);
  refused(p, /note contains a number/);
  p.note = 'Keys rotate. Okta holds them.';
  refused(p, /opens a sentence with "Keys"/);
  refused(p, /opens a sentence with "Okta"/);
});

test('scope unclear cannot carry a yes', () => {
  const p = byId('slack-keys');
  p.answer = 'yes';
  refused(p, /cannot carry an answer/);
});
