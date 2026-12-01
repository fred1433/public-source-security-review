import { Injectable, signal } from '@angular/core';
import { DecisionError, type Bundle, type Decision, type Item, type Review, type VersionResult } from './review.models';
import { changedSince, evidenceState } from './review-rules';

export abstract class ReviewStore {
  readonly view = signal<Review | null>(null);
  readonly failure = signal<string | null>(null);
  abstract load(): Promise<void>;
  abstract decide(item: Item, action: 'ACCEPT' | 'CORRECT', text: string | null): Promise<void>;
  abstract loadVersion(sourceId: string, label: string): Promise<VersionResult>;
  abstract reset(): Promise<void>;
}

interface Saved {
  decisions: (Decision & { proposalId: string })[];
  answers: Record<string, { reviewState: Item['reviewState']; evidenceState: Item['evidenceState']; version: number; decisionId: number }>;
  loaded: Record<string, string[]>;
}

const KEY = 'public-source-review.v1';

/** Public page: recorded data, decisions kept in this browser's storage. */
@Injectable()
export class StaticReviewStore extends ReviewStore {
  private bundle: Bundle | null = null;
  private saved: Saved = { decisions: [], answers: {}, loaded: {} };

  async load() {
    const res = await fetch('review-data.json');
    this.bundle = (await res.json()) as Bundle;
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) this.saved = JSON.parse(raw) as Saved;
    } catch { /* storage blocked: the page still works, without memory */ }
    this.publish();
  }

  private persist() {
    try { localStorage.setItem(KEY, JSON.stringify(this.saved)); } catch { /* storage blocked */ }
  }

  private currentPassages(p: Bundle['proposals'][number]) {
    const b = this.bundle!;
    return p.citations.map((c) => {
      const src = b.sources.find((s) => s.id === c.sourceId)!;
      const labels = ['v1', ...(this.saved.loaded[src.id] ?? [])];
      const v = src.versions.find((x) => x.label === labels[labels.length - 1])!;
      const k = v.checks.find((x) => x.proposalId === p.id && x.citationIndex === c.index)!;
      return { index: c.index, versionLabel: v.label, found: k.excerptFound, contextHash: k.contextHash, context: k.context, before: k.before, after: k.after };
    });
  }

  private basis(p: Bundle['proposals'][number]): Map<number, string> {
    const a = this.saved.answers[p.id];
    if (a) {
      const d = this.saved.decisions.find((x) => x.id === a.decisionId)!;
      return new Map(d.basis.map((x) => [x.citationIndex, x.contextHash]));
    }
    return new Map(p.citations.map((c) => [c.index, c.contextHash]));
  }

  private publish() {
    const b = this.bundle!;
    const items: Item[] = b.proposals.map((p) => {
      const current = this.currentPassages(p);
      const a = this.saved.answers[p.id];
      const history = this.saved.decisions.filter((d) => d.proposalId === p.id).sort((x, y) => y.id - x.id);
      return {
        proposalId: p.id, vendorId: p.vendorId, questionId: p.questionId, status: p.status, answer: p.answer, note: p.note,
        citations: p.citations.map((c) => ({
          index: c.index, sourceId: c.sourceId, excerpt: c.excerpt, scopeTerms: c.scopeTerms,
          original: { versionLabel: c.sourceVersion, found: true, contextHash: c.contextHash, context: c.context, before: c.before, after: c.after },
          current: current.find((x) => x.index === c.index)!,
        })),
        evidenceState: a ? a.evidenceState : evidenceState(current, this.basis(p)),
        reviewState: a ? a.reviewState : 'NOT_REVIEWED',
        version: a ? a.version : 0,
        decision: a ? history.find((d) => d.id === a.decisionId) ?? null : null,
        history,
      };
    });
    this.view.set({
      mode: 'static', viewer: { name: 'You', tenant: 'this browser' },
      vendors: b.vendors, questions: b.questions,
      sources: b.sources.map((s) => {
        const labels = ['v1', ...(this.saved.loaded[s.id] ?? [])];
        return {
          id: s.id, vendorId: s.vendorId, url: s.url, title: s.title, service: s.service, simulated: s.simulated,
          loaded: s.versions.filter((v) => labels.includes(v.label)).map(({ checks: _c, ...v }) => v),
          available: s.versions.map((v) => ({ label: v.label, change: v.change })),
        };
      }),
      items,
    });
  }

  async decide(item: Item, action: 'ACCEPT' | 'CORRECT', text: string | null) {
    const p = this.bundle!.proposals.find((x) => x.id === item.proposalId)!;
    const live = this.view()!.items.find((x) => x.proposalId === item.proposalId)!;
    if (live.version !== item.version) throw new DecisionError(409, 'This answer changed since you opened it. Reload it and decide again.');
    const current = this.currentPassages(p);
    let answerText: string | null = null;
    if (action === 'ACCEPT') {
      if (p.status !== 'found') throw new DecisionError(422, 'Only a public statement can be accepted as is. Write the answer instead.');
      if (current.some((c) => !c.found)) throw new DecisionError(422, 'The quoted sentence is no longer on the page. Write the answer instead.');
    } else {
      answerText = (text ?? '').trim();
      if (!answerText || answerText.length > 2000) throw new DecisionError(422, 'Write the answer (1 to 2000 characters).');
    }
    const id = this.saved.decisions.reduce((m, d) => Math.max(m, d.id), 0) + 1;
    this.saved.decisions.push({
      id, proposalId: p.id, action, answerText, author: 'You (this browser)', createdAt: new Date().toISOString(), answerVersion: item.version,
      basis: current.filter((c) => c.found).map((c) => ({ citationIndex: c.index, versionLabel: c.versionLabel, contextHash: c.contextHash! })),
    });
    this.saved.answers[p.id] = {
      reviewState: 'REVIEWED',
      evidenceState: current.length === 0 ? 'NONE' : current.every((c) => c.found) ? 'CURRENT' : 'OUTDATED',
      version: item.version + 1, decisionId: id,
    };
    this.persist();
    this.publish();
  }

  async loadVersion(sourceId: string, label: string): Promise<VersionResult> {
    const b = this.bundle!;
    const src = b.sources.find((s) => s.id === sourceId)!;
    const loaded = (this.saved.loaded[sourceId] ??= []);
    if (label === 'v1' || loaded.includes(label)) throw new DecisionError(409, `Version ${label} is already loaded.`);
    const previous = src.versions.find((v) => v.label === (loaded[loaded.length - 1] ?? 'v1'))!;
    loaded.push(label);
    const next = src.versions.find((v) => v.label === label)!;
    let changed = 0, unchanged = 0, flagged = 0;
    for (const p of b.proposals.filter((x) => x.citations.some((c) => c.sourceId === sourceId))) {
      const current = this.currentPassages(p);
      for (const c of current) {
        const orig = p.citations.find((x) => x.index === c.index)!;
        if (c.found && c.contextHash === orig.contextHash) unchanged++; else changed++;
      }
      const a = this.saved.answers[p.id];
      if (a && changedSince(current, this.basis(p))) {
        a.evidenceState = 'OUTDATED';
        if (a.reviewState === 'REVIEWED') { a.reviewState = 'NEEDS_RE_REVIEW'; flagged++; }
        a.version += 1;
      }
    }
    this.persist();
    this.publish();
    return { sourceId, label, pageHashChanged: next.pageHash !== previous.pageHash, passagesChanged: changed, passagesUnchanged: unchanged, answersFlagged: flagged };
  }

  async reset() {
    this.saved = { decisions: [], answers: {}, loaded: {} };
    try { localStorage.removeItem(KEY); } catch { /* storage blocked */ }
    this.publish();
  }
}

/** Docker setup: Spring Boot API for reviews, Node ingest service for page versions. */
@Injectable()
export class ApiReviewStore extends ReviewStore {
  private token = new URLSearchParams(location.search).get('analyst') === 'b' ? 'demo-analyst-b' : 'demo-analyst-a';

  private async call(path: string, init: RequestInit = {}) {
    const res = await fetch(path, { ...init, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.token}`, ...(init.headers ?? {}) } });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new DecisionError(res.status, body.error ?? `Request failed (${res.status}).`);
    return body;
  }

  async load() { this.view.set(await this.call('api/review')); }

  async decide(item: Item, action: 'ACCEPT' | 'CORRECT', text: string | null) {
    try {
      await this.call(`api/proposals/${encodeURIComponent(item.proposalId)}/decisions`, {
        method: 'POST', headers: { 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ action, answerText: text, expectedVersion: item.version }),
      });
    } finally {
      await this.load();
    }
  }

  async loadVersion(sourceId: string, label: string): Promise<VersionResult> {
    const res = await fetch(`ingest/sources/${encodeURIComponent(sourceId)}/versions/${encodeURIComponent(label)}`, { method: 'POST' });
    const body = await res.json().catch(() => ({}));
    await this.load();
    if (!res.ok) throw new DecisionError(res.status, body.error ?? 'Loading the version failed.');
    return body as VersionResult;
  }

  async reset() { /* decisions live in MySQL; nothing to clear from the page */ }
}
