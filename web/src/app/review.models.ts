// Shapes shared with the review API (review-api/.../Views.java). The static store builds the same shapes.

export type Status = 'found' | 'scope_unclear' | 'not_found' | 'conflicting';
export type EvidenceState = 'CURRENT' | 'OUTDATED' | 'NONE';
export type ReviewState = 'NOT_REVIEWED' | 'REVIEWED' | 'NEEDS_RE_REVIEW';

export interface Vendor { id: string; name: string; simulated: boolean }
export interface Question { id: string; text: string; order: number }
export interface Version { label: string; change: string; capturedAt: string | null; pageHash: string; documentDate: string | null }
export interface Source {
  id: string; vendorId: string; url: string; title: string; service: string; simulated: boolean;
  loaded: Version[]; available: { label: string; change: string }[];
}
export interface Passage { versionLabel: string; found: boolean; contextHash: string | null; context: string | null; before: string | null; after: string | null }
export interface Citation { index: number; sourceId: string; excerpt: string; scopeTerms: string[]; original: Passage; current: Passage }
export interface Basis { citationIndex: number; versionLabel: string; contextHash: string }
export interface Decision {
  id: number; proposalId: string; action: 'ACCEPT' | 'CORRECT'; answerText: string | null; author: string; createdAt: string;
  answerVersion: number; basis: Basis[];
}
export interface Item {
  proposalId: string; vendorId: string; questionId: string; status: Status; answer: 'yes' | 'no' | null; note: string;
  citations: Citation[]; evidenceState: EvidenceState; reviewState: ReviewState; version: number;
  decision: Decision | null; history: Decision[];
}
export interface Review {
  mode: 'static' | 'api'; viewer: { name: string; tenant: string };
  vendors: Vendor[]; questions: Question[]; sources: Source[]; items: Item[];
}
export interface VersionResult {
  sourceId: string; label: string; pageHashChanged: boolean; passagesChanged: number; passagesUnchanged: number; answersFlagged: number;
}

/** The bundle written by ingest/src/bundle.ts, read by the static store. */
export interface Bundle {
  recordedOn: string;
  questions: Question[];
  vendors: Vendor[];
  sources: {
    id: string; vendorId: string; url: string; title: string; service: string; simulated: boolean;
    versions: (Version & { checks: { proposalId: string; citationIndex: number; excerptFound: boolean; contextHash: string | null; context: string | null; before: string | null; after: string | null }[] })[];
  }[];
  proposals: {
    id: string; vendorId: string; questionId: string; status: Status; answer: 'yes' | 'no' | null; note: string;
    citations: { index: number; sourceId: string; excerpt: string; scopeTerms: string[]; sourceVersion: string; contextHash: string; context: string; before: string | null; after: string | null }[];
  }[];
}

export class DecisionError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
