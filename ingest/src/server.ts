// Ingestion service. Two jobs:
//  1. at start, import the checked proposals into the review API (POST /internal/imports);
//  2. on request, load a stored version of a fictional vendor page, compute which cited
//     passages still stand, and send that to the review API (POST /internal/source-versions).
// There is no free URL field: only the pages listed in data/sources.json can be read.
import { createServer } from 'node:http';
import { loadData } from './catalog.ts';
import { buildReviewData, fixtureVersion } from './build.ts';

const PORT = Number(process.env.PORT ?? 4000);
// Loopback by default; the compose file sets HOST=0.0.0.0 inside the container only.
const HOST = process.env.HOST ?? '127.0.0.1';
const API = process.env.REVIEW_API_URL ?? 'http://localhost:8081';
const TOKEN = process.env.SERVICE_TOKEN ?? '';
if (!TOKEN) { console.error('SERVICE_TOKEN is required'); process.exit(1); }

async function toApi(path: string, body: unknown) {
  const res = await fetch(`${API}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Service-Token': TOKEN }, body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.text() };
}

async function importWithRetry() {
  const data = buildReviewData();
  for (let attempt = 1; attempt <= 90; attempt++) {
    try {
      const r = await toApi('/internal/imports', data);
      if (r.status < 300) { console.log(`import accepted: ${r.body}`); return; }
      console.error(`import refused (${r.status}): ${r.body}`); process.exit(1);
    } catch { /* API not up yet */ }
    await new Promise((ok) => setTimeout(ok, 2000));
  }
  console.error('review API never answered'); process.exit(1);
}

const server = createServer(async (req, res) => {
  const send = (status: number, body: string) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(body); };
  try {
    if (req.method === 'GET' && req.url === '/health') return send(200, '{"ok":true}');
    const m = /^\/sources\/([a-z0-9-]+)\/versions\/(v\d+)$/.exec(req.url ?? '');
    if (req.method === 'POST' && m) {
      const { sources, recorded } = loadData();
      const src = sources.find((s) => s.id === m[1]);
      if (!src || src.kind !== 'fixture') return send(404, '{"error":"Only the stored versions of the fictional vendor can be loaded."}');
      const version = fixtureVersion(src, m[2], recorded.proposals);
      if (!version) return send(404, '{"error":"No such version."}');
      const r = await toApi('/internal/source-versions', { sourceId: src.id, simulated: true, ...version });
      return send(r.status, r.body);
    }
    send(404, '{"error":"Not found"}');
  } catch (e) {
    send(500, JSON.stringify({ error: String(e) }));
  }
});

server.listen(PORT, HOST, () => console.log(`ingest listening on ${HOST}:${PORT}`));
importWithRetry();
