import { describe, it, expect, beforeEach } from "vitest";
import {
  SRS_CARDS_KEY,
  deleteSrsCard,
  readSrsCards,
  upsertCard,
  writeSrsCards,
} from "../../src/srs/storage";
import { SRS_SCHEMA_VERSION, emptySrsCards, makeSrsCard } from "../../src/srs/model";
import type { SrsCard } from "../../src/srs/model";
import {
  DEFAULT_SESSION_LENGTH,
  MAX_SESSION_LENGTH,
  MIN_SESSION_LENGTH,
  SRS_SETTINGS_KEY,
  SRS_SETTINGS_SCHEMA_VERSION,
  clampSessionLength,
  defaultSrsSettings,
  readSrsSettings,
  writeSrsSettings,
} from "../../src/srs/settings";

/** Tiny in-memory chrome.storage.local installed on globalThis before each test. */
function installChromeMock(store: Map<string, unknown>) {
  (globalThis as Record<string, unknown>).chrome = {
    storage: {
      local: {
        get: async (key: string | null) => {
          if (key === null) {
            const all: Record<string, unknown> = {};
            for (const [k, v] of store) all[k] = v;
            return all;
          }
          return store.has(key) ? { [key]: store.get(key) } : {};
        },
        set: async (items: Record<string, unknown>) => {
          for (const [k, v] of Object.entries(items)) store.set(k, v);
        },
      },
    },
  };
}

describe("readSrsCards", () => {
  let store: Map<string, unknown>;

  beforeEach(() => {
    store = new Map();
    installChromeMock(store);
  });

  it("returns an empty collection when the key is missing", async () => {
    expect(await readSrsCards()).toEqual(emptySrsCards());
  });

  it("returns an empty collection for a non-object value", async () => {
    store.set(SRS_CARDS_KEY, "nope");
    expect(await readSrsCards()).toEqual(emptySrsCards());
  });

  it("returns an empty collection on a schema version mismatch", async () => {
    store.set(SRS_CARDS_KEY, { schemaVersion: 999, cards: { x: {} } });
    expect(await readSrsCards()).toEqual(emptySrsCards());
  });

  it("reads back a written collection", async () => {
    const data = emptySrsCards();
    data.cards["run"] = makeSrsCard("run", "word", 1000);
    await writeSrsCards(data);
    expect(await readSrsCards()).toEqual(data);
    expect(store.get(SRS_CARDS_KEY)).toEqual(data);
  });
});

describe("upsertCard / deleteSrsCard", () => {
  let store: Map<string, unknown>;

  beforeEach(() => {
    store = new Map();
    installChromeMock(store);
  });

  it("upsertCard inserts a new card keyed by its id", async () => {
    const card = makeSrsCard("run", "word", 1000);
    await upsertCard(card);
    const data = await readSrsCards();
    expect(Object.keys(data.cards)).toEqual(["run"]);
    expect(data.cards["run"]).toEqual(card);
    expect(data.schemaVersion).toBe(SRS_SCHEMA_VERSION);
  });

  it("upsertCard replaces an existing card with the same id", async () => {
    await upsertCard(makeSrsCard("run", "word", 1000));
    const updated: SrsCard = { ...makeSrsCard("run", "word", 1000), interval: 6, ease: 2.7, repetitions: 2, due: 9999 };
    await upsertCard(updated);
    const data = await readSrsCards();
    expect(Object.keys(data.cards)).toEqual(["run"]); // still exactly one card
    expect(data.cards["run"]).toEqual(updated);
  });

  it("upsertCard keeps cards of both kinds referenced by their entry key", async () => {
    await upsertCard(makeSrsCard("run", "word", 1000));
    await upsertCard(makeSrsCard("take it easy", "phrase", 2000));
    const data = await readSrsCards();
    expect(data.cards["run"]!.kind).toBe("word");
    expect(data.cards["take it easy"]!.kind).toBe("phrase");
  });

  it("deleteSrsCard removes the card and keeps the others", async () => {
    await upsertCard(makeSrsCard("run", "word", 1000));
    await upsertCard(makeSrsCard("walk", "word", 1000));
    await deleteSrsCard("run");
    const data = await readSrsCards();
    expect(Object.keys(data.cards)).toEqual(["walk"]);
  });

  it("deleteSrsCard is a no-op when the id is absent", async () => {
    await upsertCard(makeSrsCard("run", "word", 1000));
    const before = store.get(SRS_CARDS_KEY);
    await deleteSrsCard("unknown");
    expect(store.get(SRS_CARDS_KEY)).toBe(before); // nothing rewritten
    expect(Object.keys((await readSrsCards()).cards)).toEqual(["run"]);
    await deleteSrsCard("unknown"); // no-op on an empty collection too
    await writeSrsCards(emptySrsCards());
    await deleteSrsCard("unknown");
    expect(await readSrsCards()).toEqual(emptySrsCards());
  });
});

describe("srs settings", () => {
  let store: Map<string, unknown>;

  beforeEach(() => {
    store = new Map();
    installChromeMock(store);
  });

  it("defaultSrsSettings returns schema version 1 and the default session length", () => {
    expect(SRS_SETTINGS_SCHEMA_VERSION).toBe(1);
    expect(DEFAULT_SESSION_LENGTH).toBe(10);
    expect(defaultSrsSettings()).toEqual({ schemaVersion: 1, sessionLength: 10 });
  });

  it("clampSessionLength keeps values inside [5, 30] and clamps the bounds", () => {
    expect(MIN_SESSION_LENGTH).toBe(5);
    expect(MAX_SESSION_LENGTH).toBe(30);
    for (const v of [5, 10, 17, 30]) expect(clampSessionLength(v)).toBe(v);
    expect(clampSessionLength(4)).toBe(5);
    expect(clampSessionLength(0)).toBe(5);
    expect(clampSessionLength(99)).toBe(30);
  });

  it("clampSessionLength falls back to the default for non-finite input", () => {
    expect(clampSessionLength(NaN)).toBe(DEFAULT_SESSION_LENGTH);
    expect(clampSessionLength(Infinity)).toBe(DEFAULT_SESSION_LENGTH);
    expect(clampSessionLength(-Infinity)).toBe(DEFAULT_SESSION_LENGTH);
  });

  it("readSrsSettings returns defaults when the key is missing", async () => {
    expect(await readSrsSettings()).toEqual(defaultSrsSettings());
  });

  it("readSrsSettings returns defaults for a non-object value", async () => {
    store.set(SRS_SETTINGS_KEY, "nope");
    expect(await readSrsSettings()).toEqual(defaultSrsSettings());
  });

  it("readSrsSettings returns defaults on a schema version mismatch", async () => {
    store.set(SRS_SETTINGS_KEY, { schemaVersion: 999, sessionLength: 12 });
    expect(await readSrsSettings()).toEqual(defaultSrsSettings());
  });

  it("readSrsSettings returns defaults when sessionLength is not a finite number", async () => {
    store.set(SRS_SETTINGS_KEY, { schemaVersion: SRS_SETTINGS_SCHEMA_VERSION, sessionLength: "10" });
    expect(await readSrsSettings()).toEqual(defaultSrsSettings());
    store.set(SRS_SETTINGS_KEY, { schemaVersion: SRS_SETTINGS_SCHEMA_VERSION, sessionLength: NaN });
    expect(await readSrsSettings()).toEqual(defaultSrsSettings());
    store.set(SRS_SETTINGS_KEY, { schemaVersion: SRS_SETTINGS_SCHEMA_VERSION, sessionLength: Infinity });
    expect(await readSrsSettings()).toEqual(defaultSrsSettings());
  });

  it("readSrsSettings clamps an out-of-range stored sessionLength instead of throwing", async () => {
    store.set(SRS_SETTINGS_KEY, { schemaVersion: SRS_SETTINGS_SCHEMA_VERSION, sessionLength: 4 });
    expect(await readSrsSettings()).toEqual({ schemaVersion: SRS_SETTINGS_SCHEMA_VERSION, sessionLength: 5 });
    store.set(SRS_SETTINGS_KEY, { schemaVersion: SRS_SETTINGS_SCHEMA_VERSION, sessionLength: 99 });
    expect(await readSrsSettings()).toEqual({ schemaVersion: SRS_SETTINGS_SCHEMA_VERSION, sessionLength: 30 });
  });

  it("writeSrsSettings + readSrsSettings round-trips", async () => {
    await writeSrsSettings({ schemaVersion: SRS_SETTINGS_SCHEMA_VERSION, sessionLength: 20 });
    expect(await readSrsSettings()).toEqual({ schemaVersion: SRS_SETTINGS_SCHEMA_VERSION, sessionLength: 20 });
    expect(store.get(SRS_SETTINGS_KEY)).toEqual({ schemaVersion: SRS_SETTINGS_SCHEMA_VERSION, sessionLength: 20 });
  });

  it("keeps the settings key separate from the cards key", async () => {
    await upsertCard(makeSrsCard("run", "word", 1000));
    await writeSrsSettings({ schemaVersion: SRS_SETTINGS_SCHEMA_VERSION, sessionLength: 7 });
    expect(store.has(SRS_CARDS_KEY)).toBe(true);
    expect(store.has(SRS_SETTINGS_KEY)).toBe(true);
    expect(Object.keys((await readSrsCards()).cards)).toEqual(["run"]);
    expect((await readSrsSettings()).sessionLength).toBe(7);
  });
});
