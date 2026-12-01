import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixtureLines } from '../src/catalog.ts';
import { locate, pageHash } from '../src/evidence.ts';

const TRANSIT = 'Data in transit between the Larkfield apps and our servers is protected with TLS 1.2 or higher.';
const v1 = fixtureLines('larkfield/security.v1.html');
const v2 = fixtureLines('larkfield/security.v2.html');
const v3 = fixtureLines('larkfield/security.v3.html');
const v4 = fixtureLines('larkfield/security.v4-sentence-removed.html');

function hit(lines: string[], excerpt: string) {
  const r = locate(lines, excerpt);
  assert.ok(r.found, `expected to find: ${excerpt}`);
  return r;
}

test('a footer-only edit changes the page hash but not the cited passage', () => {
  assert.notEqual(pageHash(v1), pageHash(v2));
  assert.equal(hit(v1, TRANSIT).contextHash, hit(v2, TRANSIT).contextHash);
});

test('a qualifier added next to the cited sentence changes the passage hash, the sentence is still found', () => {
  const a = hit(v1, TRANSIT);
  const b = hit(v3, TRANSIT);
  assert.notEqual(a.contextHash, b.contextHash);
  assert.match(b.context, /legacy desktop sync clients/);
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
