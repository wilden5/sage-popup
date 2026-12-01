/**
 * Oxford Popup — options page (multi-provider BYOK, MULTI_PROVIDER.md §5).
 *
 * Provider dropdown populated from the pure registry, one API-key field,
 * one free-text model field, Save / Test key / Grant access. Keys and model
 * overrides live in chrome.storage.local under aiKeys / aiModels; the
 * legacy mistralApiKey is only ever read (via apiKeyFor), never written or
 * deleted. The default provider stays Mistral, so existing users see zero
 * behavior change.
 */
import type { StorageSnapshot } from "../shared/types";
import {
  DEFAULT_PROVIDER_ID,
  PROVIDERS,
  apiKeyFor,
  providerById,
  selectedProvider
} from "../shared/providers";
import type { WordEntry, WordTrackerData } from "../tracker/model";
import { emptyTracker } from "../tracker/model";
import {
  TRACKER_SETTINGS_SCHEMA_VERSION,
  applyThreshold,
  clampThreshold,
  defaultTrackerSettings
} from "../tracker/settings";
import type { WordTrackerSettings } from "../tracker/settings";
import {
  clearArchived,
  clearTracker,
  deleteSavedWords,
  readTracker,
  readTrackerSettings,
  saveWord,
  unsaveWord,
  writeTracker,
  writeTrackerSettings
} from "../tracker/storage";
import { deleteAllPhrases, deletePhrase, readPhraseCollection } from "../collection/storage";
import { countByStatus, filterByQuery, listWords, visibleWords } from "./words";
import type { SortKey, StatusCounts, StatusFilter, WordListResult } from "./words";

(() => {
  "use strict";

  const select = document.getElementById("provider") as HTMLSelectElement;
  const input = document.getElementById("key") as HTMLInputElement;
  const modelInput = document.getElementById("model") as HTMLInputElement;
  const status = document.getElementById("status") as HTMLElement;
  const perm = document.getElementById("perm") as HTMLElement;
  const grantBtn = document.getElementById("grant") as HTMLButtonElement;

  function setStatus(text: string, cls: string) {
    status.textContent = text;
    status.className = cls || "";
  }

  function setPerm(text: string, cls: string) {
    perm.textContent = text;
    perm.className = cls || "";
  }

  // chrome.permissions returns promises in Firefox and callbacks in Chrome —
  // support both shapes.
  function permCall(method: "contains" | "request", args: { origins: string[] }): Promise<boolean> {
    return new Promise((resolve) => {
      let settled = false;
      const done = (value: unknown) => {
        if (!settled) {
          settled = true;
          resolve(!!value);
        }
      };
      try {
        const p = chrome.permissions[method](args, done);
        if (p && typeof p.then === "function") p.then(done, () => done(false));
      } catch (err) {
        done(false);
      }
    });
  }

  function currentRow() {
    return providerById(select.value) ?? providerById(DEFAULT_PROVIDER_ID)!;
  }

  const currentOrigin = () => currentRow().origin;
  // The bare hostname of the selected origin (api.mistral.ai for mistral) —
  // the same text shape the v1.1.5 options page used.
  const currentHost = () => new URL(currentOrigin()).hostname;

  const hasAccess = () => permCall("contains", { origins: [currentOrigin()] });
  const requestAccess = () => permCall("request", { origins: [currentOrigin()] });

  function refreshPerm() {
    const host = currentHost();
    return hasAccess().then((granted) => {
      if (granted) {
        setPerm("✓ Access to " + host + " granted", "ok");
      } else {
        setPerm("✗ No access to " + host + " — click “Grant access”", "err");
      }
      grantBtn.style.display = granted ? "none" : "inline-block";
      return granted;
    });
  }

  // Populate the dropdown with the registry rows in table order.
  for (const p of PROVIDERS) {
    const opt = document.createElement("option");
    opt.value = p.id;
    opt.textContent = p.label;
    select.appendChild(opt);
  }

  // Fill the inputs for a provider from a storage snapshot: the key via the
  // migration-aware helper, the model as the raw stored OVERRIDE (never the
  // suggestion), the placeholder as the registry suggestion.
  function fill(id: string, snapshot: StorageSnapshot) {
    const row = providerById(id) ?? providerById(DEFAULT_PROVIDER_ID)!;
    select.value = row.id;
    input.value = apiKeyFor(snapshot, row.id);
    const models = snapshot["aiModels"];
    const stored =
      models !== null && typeof models === "object"
        ? (models as Record<string, unknown>)[row.id]
        : undefined;
    modelInput.value = typeof stored === "string" ? stored : "";
    modelInput.placeholder = row.suggestedModel;
  }

  async function init() {
    try {
      const snapshot = (await chrome.storage.local.get(null)) as StorageSnapshot;
      const id = selectedProvider(snapshot);
      fill(id, snapshot);
      if (input.value) setStatus("Your " + currentRow().label + " key is saved.", "ok");
    } catch (err) {
      // storage unavailable — leave the fields empty
    }
    refreshPerm();
  }

  // Switching provider loads that provider's stored key/model and re-checks
  // the permission for the newly selected origin.
  select.addEventListener("change", () => {
    (async () => {
      try {
        const snapshot = (await chrome.storage.local.get(null)) as StorageSnapshot;
        fill(select.value, snapshot);
        // Recompute the status for the newly selected provider — never leave
        // the previous provider's text visible.
        const row = currentRow();
        if (apiKeyFor(snapshot, row.id)) {
          setStatus("Your " + row.label + " key is saved.", "ok");
        } else {
          setStatus("", "");
        }
      } catch (err) {
        // storage unavailable — leave the fields as they are
      }
      refreshPerm();
    })();
  });

  init();

  (document.getElementById("save") as HTMLButtonElement).addEventListener("click", () => {
    const id = select.value;
    const key = input.value.trim();
    const model = modelInput.value.trim();
    (async () => {
      try {
        const data = await chrome.storage.local.get(["aiKeys", "aiModels"]);
        const aiKeys: Record<string, string> =
          data && data.aiKeys !== null && typeof data.aiKeys === "object"
            ? { ...(data.aiKeys as Record<string, string>) }
            : {};
        const aiModels: Record<string, string> =
          data && data.aiModels !== null && typeof data.aiModels === "object"
            ? { ...(data.aiModels as Record<string, string>) }
            : {};
        aiKeys[id] = key;
        if (model) aiModels[id] = model;
        else delete aiModels[id]; // empty model -> the registry suggestion applies
        await chrome.storage.local.set({ aiKeys, aiModels, aiProvider: id });
        setStatus(
          key
            ? "Saved for " + currentRow().label + "."
            : "Saved for " + currentRow().label + " (key cleared — AI disabled).",
          "ok"
        );
      } catch (err) {
        setStatus("Could not save — storage error.", "err");
      }
    })();
  });

  // Explicit host-permission grant (needed in Firefox, one click in Chrome).
  grantBtn.addEventListener("click", () => {
    const host = currentHost();
    requestAccess().then((granted) => {
      refreshPerm();
      if (granted) {
        setStatus("Access granted. You can test the key now.", "ok");
      } else {
        setStatus(
          "Access was not granted. Firefox: about:addons → Oxford Popup → «Разрешения и данные» → enable " + host + ".",
          "err"
        );
      }
    });
  });

  (document.getElementById("test") as HTMLButtonElement).addEventListener("click", () => {
    const row = currentRow();
    const host = currentHost();
    const key = input.value.trim();
    if (!key) {
      setStatus("Paste the key first.", "err");
      return;
    }
    setStatus("Testing…", "");
    hasAccess().then(async (granted) => {
      if (!granted) granted = await requestAccess();
      refreshPerm();
      if (!granted) {
        setStatus("No access to " + host + " — the browser blocks the request. Click “Grant access”.", "err");
        return;
      }
      try {
        const res = await chrome.runtime.sendMessage({ type: "oxford-test-key", key, provider: row.id });
        if (res && res.ok) setStatus("Key works — the AI is ready.", "ok");
        else setStatus(row.label + " says: " + ((res && res.message) || "unknown error"), "err");
      } catch (err) {
        setStatus("Could not reach the background script.", "err");
      }
    });
  });

  // ------------------------------------------------------------------ tabs

  const tabAi = document.getElementById("tab-ai") as HTMLButtonElement;
  const tabTracker = document.getElementById("tab-tracker") as HTMLButtonElement;
  const tabCards = document.getElementById("tab-cards") as HTMLButtonElement;
  const panelAi = document.getElementById("panel-ai") as HTMLElement;
  const panelTracker = document.getElementById("panel-tracker") as HTMLElement;
  const panelCards = document.getElementById("panel-cards") as HTMLElement;

  function activateTab(which: "ai" | "tracker" | "cards") {
    tabAi.classList.toggle("active", which === "ai");
    tabTracker.classList.toggle("active", which === "tracker");
    tabCards.classList.toggle("active", which === "cards");
    panelAi.hidden = which !== "ai";
    panelTracker.hidden = which !== "tracker";
    panelCards.hidden = which !== "cards";
    // The cleanup confirm panels are transient view state — switching tabs
    // always collapses them.
    confirmPanel = null;
    cardsConfirm = null;
    if (which === "tracker") {
      // Entering the tab re-reads the tracker (a save made from the popup
      // while this page was open) without resetting search/chip/sort state.
      void (async () => {
        try {
          trackerState.data = await readTracker();
        } catch (err) {
          // storage unavailable — keep the in-memory data
        }
        renderTracker();
      })();
    }
    if (which === "cards") {
      // Entering the tab resets its search + chip filter and reloads the data.
      cardsState.query = "";
      cardsState.filter = "all";
      cardsSearchInput.value = "";
      void loadCards();
    }
  }

  tabAi.addEventListener("click", () => activateTab("ai"));
  tabTracker.addEventListener("click", () => activateTab("tracker"));
  tabCards.addEventListener("click", () => activateTab("cards"));

  /** True when at least one non-empty key exists in the stored aiKeys map. */
  function hasAnyStoredKey(snapshot: StorageSnapshot): boolean {
    const keys = snapshot["aiKeys"];
    if (keys === null || typeof keys !== "object") return false;
    for (const value of Object.values(keys as Record<string, unknown>)) {
      if (typeof value === "string" && value !== "") return true;
    }
    return false;
  }

  // ---------------------------------------------------------- word tracker

  const thresholdInput = document.getElementById("threshold") as HTMLInputElement;
  const summaryEl = document.getElementById("tracker-summary") as HTMLElement;
  const searchInput = document.getElementById("word-search") as HTMLInputElement;
  const chipsEl = document.getElementById("status-chips") as HTMLElement;
  const listEl = document.getElementById("word-list") as HTMLElement;
  const paginationEl = document.getElementById("word-pagination") as HTMLElement;
  const sortCountBtn = document.getElementById("sort-count") as HTMLButtonElement;
  const sortRecentBtn = document.getElementById("sort-recent") as HTMLButtonElement;
  const cleanupEl = document.getElementById("word-cleanup") as HTMLElement;
  const deleteArchivedBtn = document.getElementById("delete-archived") as HTMLButtonElement;
  const deleteAllBtn = document.getElementById("delete-all") as HTMLButtonElement;
  const confirmArchivedPanel = document.getElementById("confirm-archived") as HTMLElement;
  const confirmArchivedText = document.getElementById("confirm-archived-text") as HTMLElement;
  const confirmArchivedYes = document.getElementById("confirm-archived-yes") as HTMLButtonElement;
  const confirmArchivedCancel = document.getElementById("confirm-archived-cancel") as HTMLButtonElement;
  const confirmAllPanel = document.getElementById("confirm-all") as HTMLElement;
  const confirmAllText = document.getElementById("confirm-all-text") as HTMLElement;
  const confirmAllYes = document.getElementById("confirm-all-yes") as HTMLButtonElement;
  const confirmAllCancel = document.getElementById("confirm-all-cancel") as HTMLButtonElement;
  const footnoteEl = document.getElementById("word-footnote") as HTMLElement;

  // Which inline confirmation panel is open ("archived" | "all" | null).
  // Transient view state only — never persisted.
  let confirmPanel: "archived" | "all" | null = null;

  const CHIPS: { filter: StatusFilter; label: string }[] = [
    { filter: "all", label: "All" },
    { filter: "active", label: "Learning" },
    { filter: "ready", label: "Ready" },
    { filter: "archived", label: "Archived" },
  ];

  const trackerState: {
    data: WordTrackerData;
    settings: WordTrackerSettings;
    filter: StatusFilter;
    query: string;
    sort: SortKey;
    page: number;
    phraseCount: number; // saved phrases — part of the "in your cards" total
  } = {
    data: emptyTracker(),
    settings: defaultTrackerSettings(),
    filter: "all",
    query: "",
    sort: "count",
    page: 1,
    phraseCount: 0,
  };

  function actionButton(label: string, cls: string, onClick: () => void): HTMLButtonElement {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "word-action " + cls;
    btn.textContent = label;
    btn.addEventListener("click", onClick);
    return btn;
  }

  async function persistTracker(): Promise<void> {
    try {
      await writeTracker(trackerState.data);
    } catch (err) {
      // storage unavailable — the list still re-renders from memory
    }
    renderTracker();
  }

  function archiveWord(lemma: string): void {
    const entry = trackerState.data.words[lemma];
    if (!entry) return;
    entry.status = "archived";
    entry.updatedAt = Date.now();
    void persistTracker();
  }

  function restoreWord(lemma: string): void {
    const entry = trackerState.data.words[lemma];
    if (!entry) return;
    entry.status = entry.count >= trackerState.settings.threshold ? "ready" : "active";
    entry.updatedAt = Date.now();
    void persistTracker();
  }

  function deleteWord(lemma: string): void {
    delete trackerState.data.words[lemma];
    void persistTracker();
  }

  // A row save has no sentence context (the definition is already on the
  // entry); after it resolves both tabs re-render from fresh storage.
  async function saveWordRow(lemma: string): Promise<void> {
    try {
      await saveWord(lemma, "");
    } catch (err) {
      // storage unavailable — nothing to refresh
    }
    await loadCards();
  }

  function buildWordRow(entry: WordEntry, archivedView: boolean): HTMLElement {
    const row = document.createElement("div");
    row.className = "word-row" + (entry.status === "archived" ? " archived" : "");

    const main = document.createElement("div");
    main.className = "word-main";

    const line1 = document.createElement("div");
    line1.className = "word-line1";
    const lemma = document.createElement("span");
    lemma.className = "word-lemma";
    lemma.textContent = entry.lemma;
    line1.appendChild(lemma);
    const count = document.createElement("span");
    count.className = "word-count";
    count.textContent = "× " + entry.count;
    line1.appendChild(count);
    if (entry.status === "ready") {
      const badge = document.createElement("span");
      badge.className = "word-badge ready";
      badge.textContent = "ready to learn";
      line1.appendChild(badge);
    } else if (entry.status === "archived") {
      const badge = document.createElement("span");
      badge.className = "word-badge archived";
      badge.textContent = "archived";
      line1.appendChild(badge);
    }
    main.appendChild(line1);

    if (entry.definition) {
      const def = document.createElement("div");
      def.className = "word-def";
      def.textContent = entry.definition;
      def.title = entry.definition;
      main.appendChild(def);
    }
    row.appendChild(main);

    const actions = document.createElement("div");
    actions.className = "word-actions";
    if (entry.status === "archived") {
      actions.appendChild(actionButton("Restore", "restore", () => restoreWord(entry.lemma)));
      // Delete is reachable only from the Archived view — elsewhere the path
      // to deleting a word runs through Archive.
      if (archivedView) {
        actions.appendChild(actionButton("Delete", "delete", () => deleteWord(entry.lemma)));
      }
    } else {
      actions.appendChild(actionButton("Save", "save", () => void saveWordRow(entry.lemma)));
      actions.appendChild(actionButton("Archive", "archive", () => archiveWord(entry.lemma)));
    }
    row.appendChild(actions);

    return row;
  }

  function renderRows(rows: WordEntry[], allCount: number, visibleCount: number): void {
    listEl.textContent = "";
    if (allCount === 0) {
      const p = document.createElement("p");
      p.className = "empty";
      p.textContent = "No words yet. Select words on pages — meetings are counted automatically.";
      listEl.appendChild(p);
      return;
    }
    if (rows.length === 0) {
      const p = document.createElement("p");
      p.className = "empty";
      p.textContent =
        visibleCount === 0 && trackerState.query.trim() === ""
          ? "No words here — saved words live in the Cards to learn tab."
          : "Nothing found.";
      listEl.appendChild(p);
      return;
    }
    for (const entry of rows) {
      listEl.appendChild(buildWordRow(entry, trackerState.filter === "archived"));
    }
  }

  function renderPagination(result: WordListResult): void {
    paginationEl.textContent = "";
    if (result.pageCount <= 1) return;
    const prev = document.createElement("button");
    prev.type = "button";
    prev.textContent = "‹ Prev";
    prev.disabled = result.page <= 1;
    prev.addEventListener("click", () => {
      trackerState.page = result.page - 1;
      renderTracker();
    });
    const label = document.createElement("span");
    label.textContent = "Page " + result.page + " of " + result.pageCount;
    const next = document.createElement("button");
    next.type = "button";
    next.textContent = "Next ›";
    next.disabled = result.page >= result.pageCount;
    next.addEventListener("click", () => {
      trackerState.page = result.page + 1;
      renderTracker();
    });
    paginationEl.appendChild(prev);
    paginationEl.appendChild(label);
    paginationEl.appendChild(next);
  }

  function renderTracker(): void {
    // Saved words live only in Cards to learn — the vocabulary tab shows
    // the rest. The whole collection still drives the "in your cards" total.
    const all = Object.values(trackerState.data.words);
    const entries = visibleWords(all);
    const savedCount = all.filter((entry) => entry.saved === true).length;
    // The summary line stays about the whole collection; the chip counts
    // describe the CURRENT search result set (query applied, all statuses).
    const allCounts = countByStatus(entries);
    const counts = countByStatus(filterByQuery(entries, trackerState.query));

    summaryEl.textContent =
      entries.length + " word" + (entries.length === 1 ? "" : "s") +
      " · " + allCounts.ready + " ready to learn" +
      " · " + (savedCount + trackerState.phraseCount) + " in your cards";

    chipsEl.textContent = "";
    for (const chip of CHIPS) {
      const n = chip.filter === "all" ? counts.all : counts[chip.filter];
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chip" + (trackerState.filter === chip.filter ? " active" : "");
      btn.textContent = chip.label + " (" + n + ")";
      btn.addEventListener("click", () => {
        trackerState.filter = chip.filter;
        trackerState.page = 1;
        confirmPanel = null; // switching the status chip collapses any open panel
        renderTracker();
      });
      chipsEl.appendChild(btn);
    }

    sortCountBtn.classList.toggle("active", trackerState.sort === "count");
    sortRecentBtn.classList.toggle("active", trackerState.sort === "lastSeen");

    const result = listWords(entries, {
      statusFilter: trackerState.filter,
      query: trackerState.query,
      sort: trackerState.sort,
      page: trackerState.page,
    });
    trackerState.page = result.page; // clamp the page if it overflowed

    renderRows(result.rows, all.length, entries.length);
    renderPagination(result);
    renderFooter(allCounts, all.length);
  }

  /**
   * View-aware footer under the list/pagination: the two-button cleanup
   * block only on the "Archived" chip (when the collection is non-empty),
   * the discoverability footnote on every other non-empty view, and nothing
   * at all when the collection is empty.
   */
  function renderFooter(allCounts: StatusCounts, total: number): void {
    if (total === 0) {
      cleanupEl.hidden = true;
      footnoteEl.hidden = true;
      confirmPanel = null;
      return;
    }
    if (trackerState.filter !== "archived") {
      cleanupEl.hidden = true;
      footnoteEl.hidden = false;
      confirmPanel = null;
      return;
    }
    cleanupEl.hidden = false;
    footnoteEl.hidden = true;
    deleteArchivedBtn.hidden = allCounts.archived === 0;
    confirmArchivedPanel.hidden = confirmPanel !== "archived";
    confirmAllPanel.hidden = confirmPanel !== "all";
    if (confirmPanel === "archived") {
      confirmArchivedText.textContent =
        "This will permanently delete all " + allCounts.archived + " archived word" +
        (allCounts.archived === 1 ? "" : "s") + ". This cannot be undone.";
    }
    if (confirmPanel === "all") {
      confirmAllText.textContent =
        "This will permanently delete all " + total + " word" + (total === 1 ? "" : "s") +
        ", including words you are still learning. This cannot be undone.";
    }
  }

  thresholdInput.addEventListener("change", () => {
    const clamped = clampThreshold(Number(thresholdInput.value));
    thresholdInput.value = String(clamped);
    trackerState.settings = { schemaVersion: TRACKER_SETTINGS_SCHEMA_VERSION, threshold: clamped };
    (async () => {
      try {
        await writeTrackerSettings(trackerState.settings);
        applyThreshold(trackerState.data, clamped);
        await writeTracker(trackerState.data);
      } catch (err) {
        // storage unavailable — the in-memory view still updates
      }
      renderTracker();
    })();
  });

  searchInput.addEventListener("input", () => {
    trackerState.query = searchInput.value;
    trackerState.page = 1;
    renderTracker();
  });

  sortCountBtn.addEventListener("click", () => {
    trackerState.sort = "count";
    trackerState.page = 1;
    renderTracker();
  });

  sortRecentBtn.addEventListener("click", () => {
    trackerState.sort = "lastSeen";
    trackerState.page = 1;
    renderTracker();
  });

  // Cleanup triggers: toggle their own panel, mutually exclusive with the
  // other one; clicking the open trigger again closes it.
  deleteArchivedBtn.addEventListener("click", () => {
    confirmPanel = confirmPanel === "archived" ? null : "archived";
    renderTracker();
  });

  deleteAllBtn.addEventListener("click", () => {
    confirmPanel = confirmPanel === "all" ? null : "all";
    renderTracker();
  });

  confirmArchivedYes.addEventListener("click", () => {
    (async () => {
      try {
        await clearArchived();
        trackerState.data = await readTracker();
      } catch (err) {
        // storage unavailable — drop archived entries from the in-memory view
        for (const lemma of Object.keys(trackerState.data.words)) {
          const entry = trackerState.data.words[lemma];
          if (entry && entry.status === "archived") delete trackerState.data.words[lemma];
        }
      }
      confirmPanel = null;
      trackerState.page = 1;
      await loadCards(); // re-render both tabs and both summaries from fresh storage
    })();
  });

  confirmAllYes.addEventListener("click", () => {
    (async () => {
      try {
        await clearTracker();
        trackerState.data = await readTracker();
      } catch (err) {
        // storage unavailable — clear the in-memory view only
        trackerState.data = emptyTracker();
      }
      confirmPanel = null;
      trackerState.page = 1;
      await loadCards(); // re-render both tabs and both summaries from fresh storage
    })();
  });

  confirmArchivedCancel.addEventListener("click", () => {
    confirmPanel = null;
    renderTracker();
  });

  confirmAllCancel.addEventListener("click", () => {
    confirmPanel = null;
    renderTracker();
  });

  // ---------------------------------------------------------- cards to learn

  const cardsSummaryEl = document.getElementById("cards-summary") as HTMLElement;
  const cardsSearchInput = document.getElementById("cards-search") as HTMLInputElement;
  const cardsChipsEl = document.getElementById("cards-chips") as HTMLElement;
  const cardsListEl = document.getElementById("cards-list") as HTMLElement;
  const cardsCleanupEl = document.getElementById("cards-cleanup") as HTMLElement;
  const deleteSavedWordsBtn = document.getElementById("delete-saved-words") as HTMLButtonElement;
  const deleteSavedPhrasesBtn = document.getElementById("delete-saved-phrases") as HTMLButtonElement;
  const confirmSavedWordsPanel = document.getElementById("confirm-saved-words") as HTMLElement;
  const confirmSavedWordsText = document.getElementById("confirm-saved-words-text") as HTMLElement;
  const confirmSavedWordsYes = document.getElementById("confirm-saved-words-yes") as HTMLButtonElement;
  const confirmSavedWordsCancel = document.getElementById("confirm-saved-words-cancel") as HTMLButtonElement;
  const confirmSavedPhrasesPanel = document.getElementById("confirm-saved-phrases") as HTMLElement;
  const confirmSavedPhrasesText = document.getElementById("confirm-saved-phrases-text") as HTMLElement;
  const confirmSavedPhrasesYes = document.getElementById("confirm-saved-phrases-yes") as HTMLButtonElement;
  const confirmSavedPhrasesCancel = document.getElementById("confirm-saved-phrases-cancel") as HTMLButtonElement;

  // Which cards cleanup confirmation panel is open ("words" | "phrases" | null).
  // Transient view state only — never persisted.
  let cardsConfirm: "words" | "phrases" | null = null;

  type CardKind = "word" | "phrase";

  interface CardItem {
    kind: CardKind;
    key: string; // tracker lemma for words, normalized text for phrases
    text: string;
    definition?: string;
    context?: string;
    updatedAt: number;
  }

  const cardsState: {
    items: CardItem[];
    filter: "all" | CardKind;
    query: string;
  } = { items: [], filter: "all", query: "" };

  const CARD_CHIPS: { filter: "all" | CardKind; label: string }[] = [
    { filter: "all", label: "All" },
    { filter: "word", label: "Words" },
    { filter: "phrase", label: "Phrases" },
  ];

  /** Merge saved tracker words (kind "word") and phrase entries (kind "phrase"). */
  async function loadCards(): Promise<void> {
    try {
      const [tracker, phrases] = await Promise.all([readTracker(), readPhraseCollection()]);
      const items: CardItem[] = [];
      for (const lemma of Object.keys(tracker.words)) {
        const entry = tracker.words[lemma];
        if (entry && entry.saved === true) {
          items.push({
            kind: "word",
            key: lemma,
            text: entry.lemma,
            definition: entry.definition,
            context: entry.context,
            updatedAt: entry.updatedAt,
          });
        }
      }
      for (const key of Object.keys(phrases.phrases)) {
        const phrase = phrases.phrases[key];
        if (phrase) {
          items.push({
            kind: "phrase",
            key,
            text: phrase.text,
            definition: phrase.definition,
            context: phrase.context,
            updatedAt: phrase.updatedAt,
          });
        }
      }
      cardsState.items = items;
      // Keep the vocabulary tab honest too: both tabs render from the same
      // fresh storage snapshot.
      trackerState.data = tracker;
      trackerState.phraseCount = Object.keys(phrases.phrases).length;
    } catch (err) {
      // storage unavailable — render whatever is in memory
    }
    renderCards();
    renderTracker();
  }

  function deleteCard(item: CardItem): void {
    (async () => {
      try {
        if (item.kind === "word") await unsaveWord(item.key); // the word stays in Your vocabulary
        else await deletePhrase(item.key);
      } catch (err) {
        // storage unavailable — refresh from memory anyway
      }
      await loadCards(); // re-render the list and all counts live
    })();
  }

  function buildCard(item: CardItem): HTMLElement {
    const card = document.createElement("div");
    card.className = "card";

    const line1 = document.createElement("div");
    line1.className = "card-line1";
    const text = document.createElement("span");
    text.className = "card-text";
    text.textContent = item.text;
    line1.appendChild(text);
    const badge = document.createElement("span");
    badge.className = "card-badge " + item.kind;
    badge.textContent = item.kind;
    line1.appendChild(badge);
    card.appendChild(line1);

    if (item.definition) {
      const def = document.createElement("div");
      def.className = "card-def";
      def.textContent = item.definition;
      card.appendChild(def);
    }
    if (item.context) {
      const ctx = document.createElement("div");
      ctx.className = "card-context";
      ctx.textContent = item.context;
      card.appendChild(ctx);
    }

    const actions = document.createElement("div");
    actions.className = "card-actions";
    if (item.kind === "word") {
      // Unsave is fully reversible — the tracker entry stays in Your vocabulary.
      actions.appendChild(actionButton("Unsave", "restore", () => deleteCard(item)));
    } else {
      // A phrase has no tracker entry — this really removes it.
      actions.appendChild(actionButton("Delete", "delete", () => deleteCard(item)));
    }
    card.appendChild(actions);

    return card;
  }

  /**
   * Bulk cleanup under the cards list: hidden on an empty collection,
   * live whole-collection counts on the buttons (a button hides at 0), and
   * the two confirm panels are mutually exclusive.
   */
  function renderCardsCleanup(): void {
    const items = cardsState.items;
    const wordTotal = items.filter((item) => item.kind === "word").length;
    const phraseTotal = items.filter((item) => item.kind === "phrase").length;
    cardsCleanupEl.hidden = items.length === 0;
    deleteSavedWordsBtn.hidden = wordTotal === 0;
    deleteSavedPhrasesBtn.hidden = phraseTotal === 0;
    deleteSavedWordsBtn.textContent = "Delete saved words (" + wordTotal + ")";
    deleteSavedPhrasesBtn.textContent = "Delete saved phrases (" + phraseTotal + ")";
    confirmSavedWordsPanel.hidden = cardsConfirm !== "words";
    confirmSavedPhrasesPanel.hidden = cardsConfirm !== "phrases";
    if (cardsConfirm === "words") {
      confirmSavedWordsText.textContent =
        "This will permanently delete all " + wordTotal + " saved word" + (wordTotal === 1 ? "" : "s") +
        ". They will not return to Your vocabulary. This cannot be undone.";
    }
    if (cardsConfirm === "phrases") {
      confirmSavedPhrasesText.textContent =
        "This will permanently delete all " + phraseTotal + " saved phrase" + (phraseTotal === 1 ? "" : "s") +
        ". This cannot be undone.";
    }
  }

  function renderCards(): void {
    renderCardsCleanup();
    const total = cardsState.items.length;
    // The summary line stays about the whole collection; the chip counts
    // describe the CURRENT search result set (query applied) — same
    // semantics as the tracker status chips.
    cardsSummaryEl.textContent = total + " saved";

    const q = cardsState.query.trim().toLowerCase();
    const matching = cardsState.items.filter((item) => q === "" || item.text.toLowerCase().includes(q));
    const wordCount = matching.filter((item) => item.kind === "word").length;
    const phraseCount = matching.filter((item) => item.kind === "phrase").length;

    cardsChipsEl.textContent = "";
    for (const chip of CARD_CHIPS) {
      const n = chip.filter === "all" ? matching.length : chip.filter === "word" ? wordCount : phraseCount;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chip" + (cardsState.filter === chip.filter ? " active" : "");
      btn.textContent = chip.label + " (" + n + ")";
      btn.addEventListener("click", () => {
        cardsState.filter = chip.filter;
        cardsConfirm = null; // switching the card chip collapses any open panel
        renderCards();
      });
      cardsChipsEl.appendChild(btn);
    }

    // Most recently saved first.
    const rows = matching
      .filter((item) => cardsState.filter === "all" || item.kind === cardsState.filter)
      .sort((a, b) => b.updatedAt - a.updatedAt);

    cardsListEl.textContent = "";
    if (total === 0) {
      const p = document.createElement("p");
      p.className = "empty";
      p.textContent =
        "Nothing saved yet. Open a popup on a page and press Save — the word or phrase is kept with its definition and context.";
      cardsListEl.appendChild(p);
      return;
    }
    if (rows.length === 0) {
      const p = document.createElement("p");
      p.className = "empty";
      p.textContent = "Nothing found.";
      cardsListEl.appendChild(p);
      return;
    }
    for (const item of rows) {
      cardsListEl.appendChild(buildCard(item));
    }
  }

  cardsSearchInput.addEventListener("input", () => {
    cardsState.query = cardsSearchInput.value;
    cardsConfirm = null; // typing in the cards search collapses any open panel
    renderCards();
  });

  // Cleanup triggers: toggle their own panel, mutually exclusive with the
  // other one; clicking the open trigger again closes it.
  deleteSavedWordsBtn.addEventListener("click", () => {
    cardsConfirm = cardsConfirm === "words" ? null : "words";
    renderCards();
  });

  deleteSavedPhrasesBtn.addEventListener("click", () => {
    cardsConfirm = cardsConfirm === "phrases" ? null : "phrases";
    renderCards();
  });

  confirmSavedWordsYes.addEventListener("click", () => {
    (async () => {
      try {
        await deleteSavedWords(); // permanent — the entries are gone from Your vocabulary too
      } catch (err) {
        // storage unavailable — refresh from memory anyway
      }
      cardsConfirm = null;
      await loadCards(); // re-render both tabs and both summaries from fresh storage
    })();
  });

  confirmSavedPhrasesYes.addEventListener("click", () => {
    (async () => {
      try {
        await deleteAllPhrases(); // permanent — every phrase entry is removed
      } catch (err) {
        // storage unavailable — refresh from memory anyway
      }
      cardsConfirm = null;
      await loadCards(); // re-render both tabs and both summaries from fresh storage
    })();
  });

  confirmSavedWordsCancel.addEventListener("click", () => {
    cardsConfirm = null;
    renderCards();
  });

  confirmSavedPhrasesCancel.addEventListener("click", () => {
    cardsConfirm = null;
    renderCards();
  });

  async function initTabsAndTracker(): Promise<void> {
    try {
      const [snapshot, data, settings] = await Promise.all([
        chrome.storage.local.get(null),
        readTracker(),
        readTrackerSettings()
      ]);
      // Default tab, decided once from the storage snapshot: with a stored
      // API key the user lands on the word tracker, otherwise on AI settings.
      activateTab(hasAnyStoredKey(snapshot as StorageSnapshot) ? "tracker" : "ai");
      trackerState.data = data;
      trackerState.settings = settings;
      thresholdInput.value = String(settings.threshold);
    } catch (err) {
      // storage unavailable — keep the defaults and the AI settings tab
      activateTab("ai");
    }
    renderTracker();
    void loadCards();
  }

  void initTabsAndTracker();
})();
