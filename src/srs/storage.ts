/**
 * chrome.storage.local persistence for the SRS cards.
 *
 * This is the only SRS storage file that touches chrome.* — everything
 * else stays pure (model.ts, scheduler.ts) or lives in settings.ts.
 */

import { SRS_SCHEMA_VERSION, emptySrsCards } from "./model";
import type { SrsCard, SrsCardCollection } from "./model";

export const SRS_CARDS_KEY = "srsCards";

/**
 * Read the SRS card collection. Missing key, non-object value, or a
 * schema version mismatch all yield a fresh empty collection — corrupt
 * data must never throw here.
 */
export async function readSrsCards(): Promise<SrsCardCollection> {
  const result = await chrome.storage.local.get(SRS_CARDS_KEY);
  const value = result[SRS_CARDS_KEY];
  if (
    !value ||
    typeof value !== "object" ||
    (value as SrsCardCollection).schemaVersion !== SRS_SCHEMA_VERSION
  ) {
    return emptySrsCards();
  }
  return value as SrsCardCollection;
}

export async function writeSrsCards(data: SrsCardCollection): Promise<void> {
  await chrome.storage.local.set({ [SRS_CARDS_KEY]: data });
}

/** Insert or replace the card keyed by its id (the referenced entry key). */
export async function upsertCard(card: SrsCard): Promise<void> {
  const data = await readSrsCards();
  data.cards[card.id] = card;
  await writeSrsCards(data);
}

/** Remove the card with `id`; a no-op when absent. */
export async function deleteSrsCard(id: string): Promise<void> {
  const data = await readSrsCards();
  if (!data.cards[id]) return;
  delete data.cards[id];
  await writeSrsCards(data);
}
