# Public-source security review

[![CI](https://github.com/fred1433/public-source-security-review/actions/workflows/ci.yml/badge.svg)](https://github.com/fred1433/public-source-security-review/actions/workflows/ci.yml)

A vendor security review where each proposed answer sits beside the sentence it rests on, quoted word for word from the vendor's own public page, with the page version, the capture date and hashes. What the pages do not settle stays with the analyst.

Built with Angular, Node.js, Spring Boot and MySQL. Runs locally with Docker.

## What is real, recorded or simulated

| Part | Status |
| --- | --- |
| Atlassian and Slack pages | Real public pages, captured on 1 Dec 2026. `ingest/evidence/` keeps only the quoted passages, the line on each side and the hashes, not the full pages. |
| Answer proposals | Recorded. Drafted by Claude in a Claude Code session from the captured text, then passed through the gate below. Nothing calls a model at run time. Edited by hand before publication: one scope term lengthened for readability (`TLS) 1.2+` became `Transport Layer Security (TLS) 1.2+`) and one note reworded when the note rule was tightened. Edited by hand after an outside review: the Atlassian backup answer moved from a yes to Scope unclear (the sentence gives no retention period and does not say the backups hold customer data), and three notes were rewritten (Atlassian transit and background checks, Slack data residency). |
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

- **ingest/** (Node.js, no dependencies). Turns a page into text lines, finds each quoted sentence word for word, and hashes the page and each quoted passage. A passage is the line(s) holding the sentence plus the line on each side, so a qualifier added in the quoted paragraph or in the paragraph next to it changes the passage hash, while an edit elsewhere on the page does not. The gate (`src/validate.ts`) refuses a proposal whose sentence is not on the cited page, whose scope words are not in the sentence, whose source belongs to another vendor, whose sentence does not speak to the question's topic, whose "no" rests on no sentence that says no, or whose note carries a number or a name. The gate checks words and these few rules; whether a sentence truly supports the answer is the analyst's call. At start the service imports the checked data set into the review API; on `POST /sources/:id/versions/:label` it reads a stored version of a fictional page and reports, for each quoted sentence, whether it is still there and whether its passage changed. There is no free URL field: only pages listed in `data/sources.json` are read.
- **review-api/** (Spring Boot 4, Java 17, JDBC). `/api/**` takes a bearer token and derives the tenant from the user it identifies; `/internal/**` takes the service token shared with ingest. Each decision carries an idempotency key, a sha-256 fingerprint of the request (question, action, written answer, answer version), the answer version it was made on, and the passage hashes it stood on. The API only ever inserts decisions: there is no update or delete path besides the demo reset, and nothing in the database forbids one. A new page version flags a reviewed answer only when a quoted passage changed or disappeared, never on a page hash alone.
- **MySQL 8.4**, schema in `review-api/src/main/resources/db/migration/` (Flyway). Evidence state (`CURRENT`, `OUTDATED`, `NONE`) and review state (`NOT_REVIEWED`, `REVIEWED`, `NEEDS_RE_REVIEW`) are separate columns.
- **web/** (Angular 22). One page: questions, the proposed answer, the quoted passage with the sentence highlighted and what it does not establish in the margin, the decision. `<meta name="review-mode">` picks the static store or the API store.

### Ingest to API interface

`POST /internal/imports`, header `X-Service-Token`: the data set built by `ingest/src/build.ts` (`questions`, `vendors`, `sources` with versions and passage checks, `proposals` with citations). Idempotent: a proposal already imported is left as is.

`POST /internal/source-versions`, header `X-Service-Token`:

```json
{ "sourceId": "lark-security", "label": "v3", "change": "…", "pageHash": "…",
  "checks": [ { "proposalId": "lark-transit", "citationIndex": 0, "excerptFound": true,
                "contextHash": "…", "context": "…", "before": "…", "after": "…" } ] }
```

It must report on every sentence quoted from that page, and only those (422 otherwise). The answer says whether the page hash changed and how many reviewed answers now need re-review.

`POST /api/proposals/{id}/decisions`, header `Idempotency-Key`: the same key with the same request answers 200 with the decision first recorded (`Idempotent-Replay: true`); the same key with a different request answers 422.

## Run it

```sh
docker compose up --build
# open http://127.0.0.1:8088/            (Analyst A, tenant A)
# open http://127.0.0.1:8088/?analyst=b  (Analyst B, tenant B)
docker compose down
```

Published ports are bound to 127.0.0.1 (web 8088, review API 8081). MySQL is not published. Inside the containers the services listen on 0.0.0.0; run outside Docker they listen on 127.0.0.1 only.

## Tests

GitHub Actions runs all of them on every push (`.github/workflows/ci.yml`): the ingest tests on Node 22 and 24, the API tests on MySQL 8.4 through Testcontainers, and the end-to-end tests on a static build and on the Docker setup.

```sh
cd ingest && npm test                  # gate, passage hashing, text extraction (node --test, Node 22.18+)
cd review-api && ./mvnw test           # API against a real MySQL through Testcontainers (needs Docker)
cd web && npm ci && npx ng build       # static build in web/dist/web/browser
cd e2e && npm ci && npx playwright install chromium
E2E_BASE_URL=http://127.0.0.1:8791/ npm test                     # that static build served on 127.0.0.1:8791
E2E_MODE=api E2E_BASE_URL=http://127.0.0.1:8088/ npm test        # the Docker setup
```

With Colima, Testcontainers needs `DOCKER_HOST=unix://$HOME/.colima/default/docker.sock` and `TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE=/var/run/docker.sock`.

What the API tests try to break (`ReviewApiIntegrationTest`):

1. A decision sent from a stale answer version is refused with 409.
2. A new page version rewrites neither the proposal nor the earlier decision nor the passages it stood on.
3. The same request sent twice, including twice at the same moment, records one decision.
4. The same idempotency key reused for another question, or for another action on the same question, is refused with 422 and records nothing; the true repeat gets the first answer back, field for field; the same new key sent at once on two questions records one decision.
5. An analyst in tenant B cannot read tenant A's decision by id, and naming tenant A in the body changes nothing: the tenant comes from the token.
6. A footer-only edit changes the page hash and flags nothing.
7. A qualifier added in the paragraph right after the quoted one sends the reviewed answer back to review.
8. A quoted sentence that left the page cannot be accepted as is; the analyst can still write the answer.
9. Only a found public statement can be accepted as is.
10. The import refuses a quote that is not in its passage, and the internal endpoints refuse a missing or wrong service token.

The gate tests (`ingest/test/validate.test.ts`) feed it plausible wrong proposals: a swapped number (AES-128 for AES-256), two real sentences glued together, a scope wider than the sentence, a yes flipped to no on the same sentence, a true sentence about another topic, scope words that miss the question, a number in the note (as digits or words, zero included), a name in the note (mid-sentence or opening it), a sentence from another vendor's page, a real sentence attributed to the wrong page, a sentence that only exists in a later version, and a conflict quoting the same sentence twice. The passage tests (`ingest/test/evidence.test.ts`) check that a footer edit moves no passage, that a qualifier in the quoted paragraph or the next one does, and that the committed evidence hashes what it stores.

The end-to-end tests (`e2e/review-flow.spec.ts`) open a proposal and its sentence, accept it, reload, load a footer-only version (nothing flagged), load a version with a qualifier added next to the quoted sentence, and check "Needs re-review" with the earlier decision still readable. On the static build they also check that the answer and its highlighted sentence are both on the first screen at 1440 and 390 pixels wide, and that browser storage holding `null`, `{}` or anything malformed does not stop the page, that a write the browser refuses is said on screen, and that two tabs do not lose each other's decisions.

## Refreshing the captures

```sh
cd ingest
npm run capture   # fetches the live pages again; refuses and writes nothing if a quoted sentence is gone
npm run bundle    # rebuilds web/public/review-data.json and the API test fixtures
```

## A concurrency bug Claude Code wrote, and the test that caught it

This project was built with Claude Code. Two of its mistakes were caught by tests:

- **Idempotent decisions under concurrency.** Asked for an idempotent decision endpoint on MySQL, it checked the idempotency key with a plain read inside the transaction. The test that sends the same key twice at once failed: the second request waited for the answer row lock, then read the snapshot MySQL's default REPEATABLE READ isolation had taken before the wait, missed its twin's decision and answered 409. Its first fix, a locking read on the key, moved the failure to 404, because the decision itself was then read from the same old snapshot. `decide()` now runs at READ COMMITTED. The test fails at `c216658`; the fix is the `ReviewService` change in `e1827e6`, a commit that also binds the local servers and the test database to 127.0.0.1.
- **HTML source newlines.** The first text extraction split lines on raw newlines of the HTML source, so a sentence wrapped in the source would have become two lines and could no longer be quoted word for word. Caught by `test/text.test.ts`, failing at `4af46a1`, fixed in `b48645f`. The evidence committed at `4af46a1` had been captured with the faulty extractor; captured again after the fix, the pages hashed the same.

Three more were found by an outside review of the finished demo, not by a test, and each now has one:

- The passage hash covered only the lines holding the quoted sentence, so a qualifier added in its own paragraph right after it left a reviewed answer reviewed. It now covers the line on each side.
- An idempotency key was looked up by key alone, so reusing it for another question replayed the first decision and recorded nothing. Requests are now fingerprinted.
- The gate checked words only: a "yes" flipped to "no" on the same sentence passed, and so did a note opening with a name. It now checks the question's topic, the direction of a "no" and the opening word of a note.

## Notes

Vendor names belong to their owners. Quoted passages are short and kept for review purposes, with a link to the page they come from.
