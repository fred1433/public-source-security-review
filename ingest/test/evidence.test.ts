import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixtureLines } from '../src/catalog.ts';
import { locate, pageHash, passageHash } from '../src/evidence.ts';
import { evidenceFor } from '../src/catalog.ts';

const TRANSIT = 'Data in transit between the Larkfield apps and our servers is protected with TLS 1.2 or higher.';
const v1 = fixtureLines('larkfield/security.v1.html');
const v2 = fixtureLines('larkfield/security.v2.html');
const v3 = fixtureLines('larkfield/security.v3.html');
const v4 = fixtureLines('larkfield/security.v4-sentence-removed.html');
const v5 = fixtureLines('larkfield/security.v5-qualifier-next-paragraph.html');
const REST = 'All customer files are encrypted at rest with AES-256.';
const BACKUP = 'Customer data backups are retained for 30 days.';

function hit(lines: string[], excerpt: string) {
  const r = locate(lines, excerpt);
  assert.ok(r.found, `expected to find: ${excerpt}`);
  return r;
}

test('a footer-only edit changes the page hash but no cited passage', () => {
  assert.notEqual(pageHash(v1), pageHash(v2));
  for (const s of [TRANSIT, REST, BACKUP]) assert.equal(hit(v1, s).contextHash, hit(v2, s).contextHash, s);
});

test('a qualifier added in its own paragraph right after the cited sentence changes the passage hash', () => {
  // The case an outside review caught: the sentence and its paragraph are untouched, the next paragraph is new.
  const a = hit(v1, TRANSIT);
  const b = hit(v5, TRANSIT);
  assert.equal(a.context, b.context);
  assert.notEqual(pageHash(v1), pageHash(v5));
  assert.notEqual(a.contextHash, b.contextHash);
  assert.match(b.after ?? '', /legacy desktop sync clients/);
  // A passage two paragraphs away does not move.
  assert.equal(hit(v1, REST).contextHash, hit(v5, REST).contextHash);
});

test('the passage hash covers the line before, the quoted lines and the line after', () => {
  const r = hit(v1, TRANSIT);
  assert.equal(r.contextHash, passageHash(r.before, r.context, r.after));
  assert.notEqual(r.contextHash, passageHash(r.before, r.context, null));
  assert.notEqual(r.contextHash, passageHash(null, r.context, r.after));
});

test('the committed evidence of live pages hashes what it stores', () => {
  for (const id of ['atl-measures', 'atl-testing', 'slack-security']) {
    const ev = evidenceFor(id)!;
    assert.ok(ev.passages.length > 0, id);
    for (const p of ev.passages) assert.equal(p.contextHash, passageHash(p.before, p.context, p.after), `${id}: ${p.excerpt}`);
  }
});

test('a qualifier added next to the cited sentence changes the passage hash, the sentence is still found', () => {
  const a = hit(v1, TRANSIT);
  const b = hit(v3, TRANSIT);
  assert.notEqual(a.contextHash, b.contextHash);
  assert.match(b.context, /legacy desktop sync clients/);
  assert.equal(hit(v1, REST).contextHash, hit(v3, REST).contextHash);
});

test('a removed sentence is reported as not found, never matched loosely', () => {
  assert.equal(locate(v4, TRANSIT).found, false);
  assert.equal(locate(v4, 'Data in transit is protected with TLS 1.2 or higher.').found, false);
});

test('an excerpt can run over two lines and the context covers both', () => {
  const r = hit(['Compliance', 'SOC 2', '(Type Ⅱ)', 'Trust Services Principles', 'SOC 3'], 'SOC 2 (Type Ⅱ) Trust Services Principles');
  assert.equal(r.context, 'SOC 2 (Type Ⅱ) Trust Services Principles');
  assert.equal(r.before, 'Compliance');
  assert.equal(r.after, 'SOC 3');
});

test('matching is word for word: a different apostrophe or number does not match', () => {
  const lines = ['as set forth in Atlassian’s Data Processing Addendum'];
  assert.equal(locate(lines, "as set forth in Atlassian's Data Processing Addendum").found, false);
  assert.equal(locate(['using AES-256 at rest'], 'using AES-128 at rest').found, false);
});
