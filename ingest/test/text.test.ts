import { test } from 'node:test';
import assert from 'node:assert/strict';
import { htmlToLines, decodeEntities } from '../src/text.ts';

test('scripts, styles and comments never reach the text', () => {
  const lines = htmlToLines('<head><title>t</title></head><p>Kept</p><script>var x = "<p>no</p>";</script><style>p{}</style><!-- <p>no</p> -->');
  assert.deepEqual(lines, ['Kept']);
});

test('block tags split lines, inline tags do not, spaces collapse', () => {
  assert.deepEqual(htmlToLines('<p>Data is <b>encrypted</b>\n   at rest.</p><li>Two</li>'), ['Data is encrypted at rest.', 'Two']);
});

test('entities decode to the characters the reader sees', () => {
  assert.equal(decodeEntities('Atlassian&rsquo;s &amp; &#8217; &#x2019; &nbsp;'), 'Atlassian’s & ’ ’  ');
  assert.equal(decodeEntities('&unknown;'), '&unknown;');
});
