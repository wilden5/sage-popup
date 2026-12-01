import { describe, it, expect } from "vitest";
import { SRS_SCHEMA_VERSION, emptySrsCards, makeSrsCard } from "../../src/srs/model";
import type { SrsCard, SrsGrade } from "../../src/srs/model";
import {
  DAY_MS,
  MIN_EASE,
  MAX_EASE,
  DEFAULT_EASE,
  applyReview,
  previewDays,
  listDue,
} from "../../src/srs/scheduler";

const NOW = 1_700_000_000_000;
const GRADES: SrsGrade[] = ["forgot", "hard", "good"];

describe("srs model", () => {
  it("emptySrsCards returns schema version 1 and no cards", () => {
    expect(SRS_SCHEMA_VERSION).toBe(1);
    expect(emptySrsCards()).toEqual({ schemaVersion: 1, cards: {} });
  });

  it("makeSrsCard creates an immediately due, never reviewed card", () => {
    expect(makeSrsCard("run", "word", NOW)).toEqual({
      id: "run",
      kind: "word",
      due: NOW,
      interval: 0,
      ease: 2.5,
      repetitions: 0,
      lapses: 0,
      lastReviewed: 0,
      createdAt: NOW,
    });
    expect(makeSrsCard("take it easy", "phrase", NOW).kind).toBe("phrase");
  });

  it("exposes the SM-2 constants", () => {
    expect(DAY_MS).toBe(86_400_000);
    expect(MIN_EASE).toBe(1.3);
    expect(MAX_EASE).toBe(3.0);
    expect(DEFAULT_EASE).toBe(2.5);
  });
});

describe("applyReview — forgot", () => {
  it("resets repetitions, bumps lapses, sets interval 1 day, due tomorrow", () => {
    const card = makeSrsCard("run", "word", NOW);
    const reviewed = applyReview(card, "forgot", NOW + 5 * DAY_MS);
    expect(reviewed.repetitions).toBe(0);
    expect(reviewed.lapses).toBe(1);
    expect(reviewed.interval).toBe(1);
    expect(reviewed.due).toBe(NOW + 5 * DAY_MS + DAY_MS);
    expect(reviewed.lastReviewed).toBe(NOW + 5 * DAY_MS);
    expect(reviewed.ease).toBeCloseTo(2.18, 10);
  });

  it("floors the ease at MIN_EASE across repeated forgot ratings", () => {
    let card = makeSrsCard("run", "word", NOW);
    const eases: number[] = [];
    for (let i = 0; i < 5; i++) {
      card = applyReview(card, "forgot", NOW + i * DAY_MS);
      eases.push(card.ease);
    }
    expect(eases[0]).toBeCloseTo(2.18, 10);
    expect(eases[1]).toBeCloseTo(1.86, 10);
    expect(eases[2]).toBeCloseTo(1.54, 10);
    expect(eases[3]).toBe(MIN_EASE); // 1.54 - 0.32 = 1.22 clamps up to 1.3
    expect(eases[4]).toBe(MIN_EASE); // 1.3 - 0.32 = 0.98 clamps up to 1.3
    expect(card.lapses).toBe(5);
    expect(card.repetitions).toBe(0);
    expect(card.interval).toBe(1);
  });
});

describe("applyReview — good", () => {
  it("schedules 1 day, then 6 days, then round(prev * ease) from a new card", () => {
    let card = makeSrsCard("run", "word", NOW);
    card = applyReview(card, "good", NOW);
    expect(card.repetitions).toBe(1);
    expect(card.interval).toBe(1);
    expect(card.due).toBe(NOW + DAY_MS);
    expect(card.ease).toBeCloseTo(2.6, 10);

    card = applyReview(card, "good", NOW + DAY_MS);
    expect(card.repetitions).toBe(2);
    expect(card.interval).toBe(6);
    expect(card.due).toBe(NOW + DAY_MS + 6 * DAY_MS);
    expect(card.ease).toBeCloseTo(2.7, 10);

    card = applyReview(card, "good", NOW + 7 * DAY_MS);
    expect(card.repetitions).toBe(3);
    expect(card.interval).toBe(Math.round(6 * 2.8)); // 17
    expect(card.interval).toBe(17);
    expect(card.ease).toBeCloseTo(2.8, 10);

    card = applyReview(card, "good", NOW + 24 * DAY_MS);
    expect(card.repetitions).toBe(4);
    expect(card.interval).toBe(Math.round(17 * 2.9)); // 49
    expect(card.ease).toBeCloseTo(2.9, 10);
  });

  it("caps the ease at MAX_EASE and keeps multiplying with the capped ease", () => {
    let card = makeSrsCard("run", "word", NOW);
    for (let i = 0; i < 5; i++) card = applyReview(card, "good", NOW + i * DAY_MS);
    expect(card.ease).toBe(MAX_EASE); // 2.9 + 0.1 = 3.0, not above the cap
    expect(card.interval).toBe(Math.round(49 * 3.0)); // 147

    card = applyReview(card, "good", NOW + 200 * DAY_MS);
    expect(card.ease).toBe(MAX_EASE); // 3.0 + 0.1 clamps back to 3.0
    expect(card.interval).toBe(Math.round(147 * MAX_EASE)); // 441
    expect(card.repetitions).toBe(6);
    expect(card.lapses).toBe(0);
  });
});

describe("applyReview — hard", () => {
  it("keeps the ease and schedules 1 day on the first success", () => {
    const card = applyReview(makeSrsCard("run", "word", NOW), "hard", NOW);
    expect(card.repetitions).toBe(1);
    expect(card.interval).toBe(1);
    expect(card.due).toBe(NOW + DAY_MS);
    expect(card.ease).toBe(DEFAULT_EASE); // unchanged
    expect(card.lapses).toBe(0);
    expect(card.lastReviewed).toBe(NOW);
  });

  it("uses max(1, round(prev * 1.2)) after the first success", () => {
    let card = applyReview(makeSrsCard("run", "word", NOW), "hard", NOW);
    card = applyReview(card, "hard", NOW + DAY_MS);
    expect(card.repetitions).toBe(2);
    expect(card.interval).toBe(Math.max(1, Math.round(1 * 1.2))); // 1
    expect(card.ease).toBe(DEFAULT_EASE);

    const wide: SrsCard = { ...card, interval: 6, repetitions: 2 };
    const next = applyReview(wide, "hard", NOW + 2 * DAY_MS);
    expect(next.repetitions).toBe(3);
    expect(next.interval).toBe(Math.max(1, Math.round(6 * 1.2))); // 7
    expect(next.due).toBe(NOW + 2 * DAY_MS + 7 * DAY_MS);
    expect(next.ease).toBe(DEFAULT_EASE);
  });
});

describe("applyReview purity", () => {
  it("never mutates its input card", () => {
    const card = makeSrsCard("run", "word", NOW);
    const snapshot = JSON.parse(JSON.stringify(card)) as SrsCard;
    for (const grade of GRADES) {
      applyReview(card, grade, NOW + DAY_MS);
    }
    expect(card).toEqual(snapshot);
  });
});

describe("previewDays", () => {
  it("matches applyReview's interval for every grade on every card state", () => {
    const states: SrsCard[] = [
      makeSrsCard("run", "word", NOW),
      applyReview(makeSrsCard("run", "word", NOW), "good", NOW),
      applyReview(applyReview(makeSrsCard("run", "word", NOW), "good", NOW), "good", NOW + DAY_MS),
      applyReview(makeSrsCard("run", "word", NOW), "hard", NOW),
      applyReview(makeSrsCard("run", "word", NOW), "forgot", NOW),
      { ...makeSrsCard("run", "word", NOW), interval: 6, repetitions: 2, ease: 2.2, lapses: 1 },
    ];
    for (const card of states) {
      for (const grade of GRADES) {
        expect(previewDays(card, grade)).toBe(applyReview(card, grade, NOW).interval);
      }
    }
  });

  it("previews 1 day for the first good and 6 days for the second", () => {
    const fresh = makeSrsCard("run", "word", NOW);
    expect(previewDays(fresh, "good")).toBe(1);
    expect(previewDays(applyReview(fresh, "good", NOW), "good")).toBe(6);
    expect(previewDays(fresh, "hard")).toBe(1);
    expect(previewDays(fresh, "forgot")).toBe(1);
  });
});

describe("listDue", () => {
  it("returns only cards with due <= now, sorted by due ascending", () => {
    const cards: SrsCard[] = [
      { ...makeSrsCard("late", "word", NOW), due: NOW + DAY_MS },
      { ...makeSrsCard("now", "word", NOW), due: NOW },
      { ...makeSrsCard("old", "word", NOW), due: NOW - 2 * DAY_MS },
      { ...makeSrsCard("mid", "phrase", NOW), due: NOW - DAY_MS },
    ];
    const due = listDue(cards, NOW);
    expect(due.map((c) => c.id)).toEqual(["old", "mid", "now"]);
  });

  it("returns an empty list when nothing is due and does not mutate the input", () => {
    const cards: SrsCard[] = [
      { ...makeSrsCard("b", "word", NOW), due: NOW + 2 * DAY_MS },
      { ...makeSrsCard("a", "word", NOW), due: NOW + DAY_MS },
    ];
    expect(listDue(cards, NOW)).toEqual([]);
    const ordered: SrsCard[] = [
      { ...makeSrsCard("z", "word", NOW), due: NOW },
      { ...makeSrsCard("a", "word", NOW), due: NOW - DAY_MS },
    ];
    listDue(ordered, NOW);
    expect(ordered.map((c) => c.id)).toEqual(["z", "a"]); // input order untouched
  });
});
