# Public-source security review

A vendor security review where every proposed answer sits beside the sentence it rests on, quoted word for word from the vendor's own public page, with the page version, the capture date and hashes. What the pages do not settle stays with the analyst.

Built with Angular, Node.js, Spring Boot and MySQL. Runs locally with Docker.

## What is real, recorded or simulated

| Part | Status |
| --- | --- |
| Atlassian and Slack pages | Real public pages, captured on 1 Dec 2026. `ingest/evidence/` keeps only the quoted passages, their neighbours and the hashes, not the full pages. |
| Answer proposals | Recorded. Drafted by an AI model (Claude, in a Claude Code session on a subscription, no API key) from the captured text, then passed through the gate below. Nothing calls a model at run time. Before publication, one scope term was lengthened by hand for readability (`TLS) 1.2+` became `Transport Layer Security (TLS) 1.2+`) and one note was reworded when the note rule was tightened to refuse roman numerals. The gate refused no proposal. |
| Larkfield Docs | A fictional vendor. Its pages (`ingest/fixtures/larkfield/`) exist only to show a page changing and two pages disagreeing. Labelled fictional everywhere. |
| Questions | Ten original questions, written for this project. No text from any licensed questionnaire. |
| Review actions | Live in the Docker setup (Angular, Spring Boot, MySQL). On a static build of the page, kept in the browser's storage. |
| Users | Two demo analysts in two fictional tenants, with demo tokens (`demo-analyst-a`, `demo-analyst-b`). Not a login system. |

## The parts

```
public pages ──> ingest (Node.js) ──POST /internal/imports──────────> review-api (Spring Boot) ──> MySQL
fixture pages ─┘     gate, hashes  ──POST /internal/source-versions──┘   tenants, decisions       Flyway
                                                                              ^
                                                     web (Angular) ──/api────┘
```

- **ingest/** (Node.js, no dependencies). Turns a page into text lines, finds each quoted sentence word for word, and hashes the page and the passage around the sentence. The gate (`src/validate.ts`) refuses a proposal whose sentence is not on the cited page, whose scope words are not in the sentence, whose source belongs to another vendor, or whose note carries a number or a name. At start it imports the checked data set into the review API; on `POST /sources/:id/versions/:label` it reads a stored version of a fictional page and reports, for each quoted sentence, whether it is still there and whether its passage changed. There is no free URL field: only pages listed in `data/sources.json` are read.
- **review-api/** (Spring Boot 4, Java 17, JDBC). `/api/**` takes a bearer token and derives the tenant from it; `/internal/**` takes the service token shared with ingest. Decisions are append-only, each with an idempotency key, the answer version it was made on, and the passage hashes it stood on. A new page version flags a reviewed answer only when a quoted passage changed or disappeared, never on a page hash alone.
- **MySQL 8.4**, schema in `review-api/src/main/resources/db/migration/` (Flyway). Evidence state (`CURRENT`, `OUTDATED`, `NONE`) and review state (`NOT_REVIEWED`, `REVIEWED`, `NEEDS_RE_REVIEW`) are separate columns.
- **web/** (Angular 22). One page: questions, the proposed answer and its limits, the quoted passage with the sentence highlighted, the decision. `<meta name="review-mode">` picks the static store or the API store.

### Ingest to API interface

`POST /internal/imports`, header `X-Service-Token`: the data set built by `ingest/src/build.ts` (`questions`, `vendors`, `sources` with versions and passage checks, `proposals` with citations). Idempotent: a proposal already imported is left as is.

`POST /internal/source-versions`, header `X-Service-Token`:

```json
{ "sourceId": "lark-security", "label": "v3", "change": "…", "pageHash": "…",
  "checks": [ { "proposalId": "lark-transit", "citationIndex": 0, "excerptFound": true,
                "contextHash": "…", "context": "…", "before": "…", "after": "…" } ] }
```

It must report on every sentence quoted from that page, and only those (422 otherwise). The answer says whether the page hash changed and how many reviewed answers now need re-review.

## Run it

```sh
docker compose up --build
# open http://127.0.0.1:8088/            (Analyst A, tenant A)
# open http://127.0.0.1:8088/?analyst=b  (Analyst B, tenant B)
docker compose down
```

Published ports are bound to 127.0.0.1 (web 8088, review API 8081). MySQL is not published. Inside the containers the services listen on 0.0.0.0; run outside Docker they listen on 127.0.0.1 only.

## Tests

```sh
cd ingest && npm test                  # gate, passage hashing, text extraction (node --test, Node 22.18+)
cd review-api && ./mvnw test           # API against a real MySQL through Testcontainers (needs Docker)
cd e2e && npm install && npx playwright install chromium
E2E_BASE_URL=http://127.0.0.1:8791/ npm test                     # a static build of web/ served on that port
E2E_MODE=api E2E_BASE_URL=http://127.0.0.1:8088/ npm test        # the Docker setup
```

With Colima, Testcontainers needs `DOCKER_HOST=unix://$HOME/.colima/default/docker.sock` and `TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE=/var/run/docker.sock`.

What the API tests try to break (`ReviewApiIntegrationTest`):

1. A decision sent from a stale answer version is refused with 409.
2. A new page version rewrites neither the proposal nor the earlier decision nor the passages it stood on.
3. The same request sent twice, including twice at the same moment, records one decision.
4. Analyst B cannot read Analyst A's decision by id, and naming tenant A in the body changes nothing: the tenant comes from the token.
5. A footer-only edit changes the page hash and flags nothing.
6. A quoted sentence that left the page cannot be accepted as is; the analyst can still write the answer.
7. Only a found public statement can be accepted as is.
8. The import refuses a quote that is not in its passage, and the internal endpoints refuse a missing or wrong service token.

The gate tests (`ingest/test/validate.test.ts`) feed it plausible wrong proposals: a swapped number (AES-128 for AES-256), two real sentences glued together, a scope wider than the sentence, a number in the note (as digits or words), a vendor name in the note, a sentence from another vendor's page, a real sentence attributed to the wrong page, a sentence that only exists in a later version, and a conflict quoting the same sentence twice.

The end-to-end test (`e2e/review-flow.spec.ts`) opens a proposal and its sentence, accepts it, reloads, loads a footer-only version (nothing flagged), loads a version with a qualifier added next to the quoted sentence, and checks "Needs re-review" with the earlier decision still readable.

## Refreshing the captures

```sh
cd ingest
npm run capture   # fetches the live pages again; refuses and writes nothing if a quoted sentence is gone
npm run bundle    # rebuilds web/public/review-data.json and the API test fixtures
```

## Where the AI coding tool got it wrong

This project was written with Claude Code. Two of its mistakes were caught by tests:

- **Idempotent decisions under concurrency.** Asked for an idempotent decision endpoint on MySQL, it checked the idempotency key with a plain read inside the transaction. The test that sends the same key twice at once failed: the second request waited for the answer row lock, then read the snapshot MySQL's default REPEATABLE READ isolation had taken before the wait, missed its twin's decision and answered 409. Its first fix, a locking read on the key, moved the failure to 404, because the decision itself was then read from the same old snapshot. `decide()` now runs at READ COMMITTED. Failing at `c216658`, fixed in `e1827e6`.
- **HTML source newlines.** The first text extraction split lines on raw newlines of the HTML source, so a sentence wrapped in the source would have become two lines and could no longer be quoted word for word. Caught by `test/text.test.ts` before any capture was kept. Failing at `4af46a1`, fixed in `b48645f`.

## Notes

Vendor names belong to their owners. Quoted passages are short and kept for review purposes, with a link to the page they come from.
