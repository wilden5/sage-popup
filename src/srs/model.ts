/**
 * SRS card data model: pure types + pure functions.
 *
 * A card references an existing collection entry by its key — the tracker
 * lemma for words, the normalized phrase text for phrases — and never
 * duplicates the entry itself. No chrome.*, no DOM, no network — storage
 * lives in storage.ts, the review math in scheduler.ts.
 */

export const SRS_SCHEMA_VERSION = 1;

export type SrsKind = "word" | "phrase";
export type SrsGrade = "forgot" | "hard" | "good";

export interface SrsCard {
  id: string; // == the entry key it references: tracker lemma (word) or normalized phrase (phrase)
  kind: SrsKind;
  due: number; // epoch ms
  interval: number; // whole days
  ease: number; // SM-2 ease factor
  repetitions: number; // consecutive successful reviews
  lapses: number; // total "forgot" ratings
  lastReviewed: number; // epoch ms
  createdAt: number; // epoch ms
}

export interface SrsCardCollection {
  schemaVersion: number;
  cards: Record<string, SrsCard>; // key = card id
}

export function emptySrsCards(): SrsCardCollection {
  return { schemaVersion: SRS_SCHEMA_VERSION, cards: {} };
}

/**
 * A brand-new card is immediately due: due = now, interval 0, ease 2.5
 * (DEFAULT_EASE in scheduler.ts), repetitions 0, lapses 0, never reviewed.
 */
export function makeSrsCard(id: string, kind: SrsKind, now: number): SrsCard {
  return {
    id,
    kind,
    due: now,
    interval: 0,
    ease: 2.5, // DEFAULT_EASE, kept literal to avoid a model -> scheduler import
    repetitions: 0,
    lapses: 0,
    lastReviewed: 0, // never reviewed
    createdAt: now,
  };
}
