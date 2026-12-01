// Turns an HTML page into the list of text lines an analyst would read.
// No dependency on purpose: the rules are short and the tests pin them down.

const SKIP = ['script', 'style', 'noscript', 'svg', 'template', 'head'];
const BLOCK = new Set(['p', 'div', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'tr', 'td', 'th', 'section', 'article',
  'br', 'ul', 'ol', 'table', 'header', 'footer', 'main', 'nav', 'dd', 'dt', 'blockquote', 'title']);

const NAMED: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”',
  mdash: '\u2014', ndash: '–', hellip: '…', copy: '©', reg: '®', trade: '™', middot: '·', bull: '•',
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, code: string) => {
    if (code[0] === '#') {
      const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return NAMED[code.toLowerCase()] ?? m;
  });
}

export function normalizeSpace(s: string): string {
  return s.replace(/[\s ​]+/g, ' ').trim();
}

export function htmlToLines(html: string): string[] {
  // HTML source newlines are plain spaces to a reader: collapse them before blocks become lines.
  let s = html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/\s+/g, ' ');
  for (const tag of SKIP) {
    s = s.replace(new RegExp(`<${tag}\\b[\\s\\S]*?</${tag}\\s*>`, 'gi'), '\n');
  }
  s = s.replace(/<\/?([a-zA-Z][a-zA-Z0-9-]*)\b[^>]*>/g, (_m, name: string) => (BLOCK.has(name.toLowerCase()) ? '\n' : ''));
  s = decodeEntities(s);
  return s.split('\n').map(normalizeSpace).filter((l) => l.length > 0);
}
