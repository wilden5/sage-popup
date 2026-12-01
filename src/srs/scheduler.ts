/**
 * Classic SM-2 scheduler with a three-button mapping (forgot / hard /
 * good). Pure and deterministic: `now` is always a parameter, never read
 * from the clock. No chrome.*, no DOM.
 */

import type { SrsCard, SrsGrade } from "./model";

export const DAY_MS = 24 * 60 * 60 * 1000;
export const MIN_EASE = 1.3;
export const MAX_EASE = 3.0;
export const DEFAULT_EASE = 2.5;

/** Clamp an ease factor into [MIN_EASE, MAX_EASE]. */
function clampEase(ease: number): number {
  return Math.min(MAX_EASE, Math.max(MIN_EASE, ease));
}

/**
 * The interval in whole days that reviewing `card` with `grade` produces.
 * Shared by applyReview and previewDays so the two can never drift apart.
 */
function intervalFor(card: SrsCard, grade: SrsGrade): number {
  if (grade === "forgot") return 1;
  const repetitions = card.repetitions + 1;
  if (grade === "hard") {
    return repetitions === 1 ? 1 : Math.max(1, Math.round(card.interval * 1.2));
  }
  // "good": the NEW ease (after +0.1, clamped) multiplies the interval.
  if (repetitions === 1) return 1;
  if (repetitions === 2) return 6;
  return Math.round(card.interval * clampEase(card.ease + 0.1));
}

/**
 * Apply one review; returns a NEW card, never mutates the input.
 *
 * - "forgot": repetitions reset to 0, lapses + 1, interval 1 day,
 *   ease - 0.32 (floored at MIN_EASE), due tomorrow.
 * - "hard": repetitions + 1, interval = 1 on the first success else
 *   max(1, round(prev * 1.2)), ease unchanged, due now + interval days.
 * - "good": repetitions + 1, ease + 0.1 (capped at MAX_EASE), interval =
 *   1, then 6, then round(prev * new ease), due now + interval days.
 */
export function applyReview(card: SrsCard, grade: SrsGrade, now: number): SrsCard {
  const repetitions = grade === "forgot" ? 0 : card.repetitions + 1;
  const lapses = grade === "forgot" ? card.lapses + 1 : card.lapses;
  const ease =
    grade === "forgot" ? clampEase(card.ease - 0.32) : grade === "good" ? clampEase(card.ease + 0.1) : card.ease;
  const interval = intervalFor(card, grade);
  return {
    ...card,
    due: now + interval * DAY_MS,
    interval,
    ease,
    repetitions,
    lapses,
    lastReviewed: now,
  };
}

/**
 * Days until the next review for each grade, WITHOUT mutating the card —
 * drives the forecast labels on the review buttons ("today", "in 2
 * days", "in 7 days"). Always consistent with applyReview's interval.
 */
export function previewDays(card: SrsCard, grade: SrsGrade): number {
  return intervalFor(card, grade);
}

/** Cards due at `now` (due <= now), sorted by due ascending. Pure. */
export function listDue(cards: SrsCard[], now: number): SrsCard[] {
  return cards.filter((card) => card.due <= now).sort((a, b) => a.due - b.due);
}
