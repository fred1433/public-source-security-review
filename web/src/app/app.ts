import { Component, computed, inject, signal } from '@angular/core';
import { ReviewStore } from './review-store';
import { runs, type Run } from './review-rules';
import { DecisionError, type Citation, type Decision, type Item, type Source, type Status } from './review.models';

const REPO = 'https://github.com/fred1433/public-source-security-review';
// The fix commit, opened on the ReviewService hunk (GitHub anchors a file diff by the sha-256 of its path).
const FIX = `${REPO}/commit/e1827e6#diff-33984aa0d20648218b04e784fee43a84dadf9be73099edc203947c6da5cb65de`;
// A GitHub Actions run that passed, on the commit before the one that added this link.
const CI_RUN = { url: `${REPO}/actions/runs/46669028093`, label: 'passed on commit 56455d1, 1 Dec 2026' };

const STATUS: Record<Status, string> = {
  found: 'Public statement found',
  scope_unclear: 'Scope unclear',
  not_found: 'Not found in reviewed sources',
  conflicting: 'Conflicting',
};

const UNSAVED = 'Shown on this screen only: this browser refused to save it, so it will be gone after a reload.';

@Component({
  selector: 'app-root',
  templateUrl: './app.html',
})
export class App {
  protected readonly store = inject(ReviewStore);
  protected readonly view = this.store.view;
  protected readonly repo = REPO;
  protected readonly statusLabel = STATUS;
  protected readonly statusOrder: Status[] = ['found', 'scope_unclear', 'not_found', 'conflicting'];
  protected readonly fix = FIX;
  protected readonly ciRun = CI_RUN;

  protected readonly vendorId = signal('atlassian');
  protected readonly questionId = signal('q-transit');
  protected readonly litTerm = signal<string | null>(null);
  protected readonly correcting = signal(false);
  protected readonly draft = signal('');
  protected readonly notice = signal<{ kind: 'error' | 'warn' | 'info'; text: string } | null>(null);
  protected readonly versionNote = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly justStamped = signal<string | null>(null);

  protected readonly vendor = computed(() => this.view()?.vendors.find((v) => v.id === this.vendorId()));
  protected readonly vendorItems = computed(() => {
    const v = this.view();
    if (!v) return [];
    const order = new Map(v.questions.map((q) => [q.id, q.order]));
    return v.items.filter((i) => i.vendorId === this.vendorId()).sort((a, b) => order.get(a.questionId)! - order.get(b.questionId)!);
  });
  protected readonly item = computed(() => this.vendorItems().find((i) => i.questionId === this.questionId()) ?? this.vendorItems()[0]);
  protected readonly position = computed(() => this.vendorItems().findIndex((i) => i === this.item()));
  protected readonly vendorSources = computed(() => this.view()?.sources.filter((s) => s.vendorId === this.vendorId()) ?? []);
  protected readonly nextVersion = computed(() => {
    const s = this.vendorSources().find((x) => x.simulated && x.available.length > 1);
    if (!s) return null;
    const next = s.available.find((o) => !s.loaded.some((l) => l.label === o.label));
    return { source: s, next: next ?? null };
  });

  /** The fictional vendor's transit answer, the one the source-change simulation is about. */
  protected readonly simItem = computed(() => this.view()?.items.find((i) => i.proposalId === 'lark-transit'));

  constructor() {
    this.store.load().catch((e) => this.store.failure.set(`The review could not load (${String(e)}). Reload the page to try again.`));
  }

  /** Opens the fictional vendor on the transit question, where stored page versions can be loaded. */
  trySimulation() {
    this.pickVendor('larkfield');
    this.pickQuestion('q-transit');
    setTimeout(() => {
      const el = document.getElementById('sim');
      el?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
      el?.focus({ preventScroll: true });
    });
  }

  question(id: string) { return this.view()?.questions.find((q) => q.id === id); }
  source(id: string): Source | undefined { return this.view()?.sources.find((s) => s.id === id); }

  pickVendor(id: string) {
    if (id === this.vendorId()) return;
    this.vendorId.set(id);
    this.questionId.set(id === 'larkfield' ? 'q-transit' : this.questionId());
    this.resetPanel();
    this.versionNote.set(null);
  }

  pickQuestion(id: string) {
    this.questionId.set(id);
    this.resetPanel();
  }

  step(delta: number) {
    const list = this.vendorItems();
    const i = Math.min(list.length - 1, Math.max(0, this.position() + delta));
    this.pickQuestion(list[i].questionId);
  }

  resetPanel() {
    this.correcting.set(false);
    this.draft.set('');
    this.notice.set(null);
    this.litTerm.set(null);
  }

  runsFor(c: Citation, which: 'current' | 'original'): Run[] {
    const p = c[which];
    return p.context ? runs(p.context, c.excerpt, c.scopeTerms) : [];
  }

  termKey(c: Citation, t: number) { return `${c.index}:${t}`; }

  canAccept(item: Item) {
    return item.status === 'found' && item.citations.every((c) => c.current.found);
  }

  async accept(item: Item) { await this.send(item, 'ACCEPT', null); }

  startCorrect(item: Item) {
    this.correcting.set(true);
    this.draft.set(item.decision?.answerText ?? (item.answer === 'yes' ? 'Yes. ' : ''));
    this.notice.set(null);
  }

  async saveCorrection(item: Item) { await this.send(item, 'CORRECT', this.draft()); }

  private async send(item: Item, action: 'ACCEPT' | 'CORRECT', text: string | null) {
    this.busy.set(true);
    this.notice.set(null);
    try {
      const r = await this.store.decide(item, action, text);
      this.correcting.set(false);
      this.justStamped.set(item.proposalId);
      if (!r.stored) this.notice.set({ kind: 'warn', text: UNSAVED });
    } catch (e) {
      this.notice.set({ kind: 'error', text: e instanceof DecisionError ? e.message : String(e) });
    } finally {
      this.busy.set(false);
    }
  }

  async loadNext() {
    const nv = this.nextVersion();
    if (!nv?.next) return;
    this.busy.set(true);
    try {
      const r = await this.store.loadVersion(nv.source.id, nv.next.label);
      const page = r.pageHashChanged ? 'The page hash changed.' : 'The page hash did not change.';
      const passages = r.passagesChanged === 0
        ? 'Every quoted passage is unchanged, so no answer needs re-review.'
        : `${r.passagesChanged} quoted passage${r.passagesChanged > 1 ? 's' : ''} changed; ${r.answersFlagged} reviewed answer${r.answersFlagged === 1 ? '' : 's'} now need${r.answersFlagged === 1 ? 's' : ''} re-review.`;
      this.versionNote.set(`Loaded ${r.label}. ${page} ${passages}${r.stored ? '' : ` ${UNSAVED}`}`);
    } catch (e) {
      this.versionNote.set(e instanceof DecisionError ? e.message : String(e));
    } finally {
      this.busy.set(false);
    }
  }

  async resetBrowser() {
    await this.store.reset();
    this.resetPanel();
    this.versionNote.set(null);
  }

  host(url: string) { return url.replace(/^https?:\/\//, '').replace(/\/$/, ''); }
  short(hash: string | null) { return hash ? `${hash.slice(0, 8)}…${hash.slice(-4)}` : ''; }
  day(iso: string | null) {
    return iso ? new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(iso)) : '';
  }
  when(iso: string) {
    return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
  }
  serviceFor(it: Item) {
    const id = it.citations[0]?.sourceId ?? this.vendorSources()[0]?.id;
    return id ? this.source(id)?.service ?? '' : '';
  }
  stampLine(d: Decision) {
    const what = d.action === 'ACCEPT' ? 'Proposal accepted' : 'Answer written';
    const on = d.basis.length ? `, on source ${d.basis[0].versionLabel}` : '';
    return `${what} by ${d.author}, ${this.when(d.createdAt)}${on}`;
  }
  historyLine(h: Decision) {
    const what = h.action === 'ACCEPT' ? 'Accepted the proposal' : `Wrote “${h.answerText}”`;
    const on = h.basis.length ? `, standing on source ${h.basis[0].versionLabel}, passage` : '';
    return `${what}, ${h.author}, ${this.when(h.createdAt)}${on}`;
  }
  latest(s: Source) { return s.loaded[s.loaded.length - 1]; }
  version(s: Source, label: string) { return s.loaded.find((v) => v.label === label); }
}
