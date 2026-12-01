/**
 * SRS settings: schema version, defaults, a clamp function, and a
 * corrupt-safe chrome.storage.local read — mirroring the word tracker
 * settings pattern. The session length is the number of due cards a
 * practice session queues up (the session UI lands in a later round).
 */

export const SRS_SETTINGS_SCHEMA_VERSION = 1;
export const DEFAULT_SESSION_LENGTH = 10;
export const MIN_SESSION_LENGTH = 5;
export const MAX_SESSION_LENGTH = 30;

export const SRS_SETTINGS_KEY = "srsSettings";

export interface SrsSettings {
  schemaVersion: number;
  sessionLength: number;
}

export function defaultSrsSettings(): SrsSettings {
  return { schemaVersion: SRS_SETTINGS_SCHEMA_VERSION, sessionLength: DEFAULT_SESSION_LENGTH };
}

/**
 * Clamp any input to a valid session length: an integer in
 * [MIN_SESSION_LENGTH, MAX_SESSION_LENGTH]. Non-finite input (NaN,
 * ±Infinity) falls back to the default.
 */
export function clampSessionLength(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_SESSION_LENGTH;
  return Math.min(MAX_SESSION_LENGTH, Math.max(MIN_SESSION_LENGTH, Math.round(value)));
}

/**
 * Read the SRS settings. Missing key, non-object value, a schema version
 * mismatch, or a non-finite sessionLength all yield the defaults —
 * corrupt data must never throw here. A finite sessionLength is clamped
 * into the valid range.
 */
export async function readSrsSettings(): Promise<SrsSettings> {
  const result = await chrome.storage.local.get(SRS_SETTINGS_KEY);
  const value = result[SRS_SETTINGS_KEY];
  if (!value || typeof value !== "object") {
    return defaultSrsSettings();
  }
  const stored = value as Partial<SrsSettings>;
  if (
    stored.schemaVersion !== SRS_SETTINGS_SCHEMA_VERSION ||
    typeof stored.sessionLength !== "number" ||
    !Number.isFinite(stored.sessionLength)
  ) {
    return defaultSrsSettings();
  }
  return {
    schemaVersion: SRS_SETTINGS_SCHEMA_VERSION,
    sessionLength: clampSessionLength(stored.sessionLength),
  };
}

export async function writeSrsSettings(settings: SrsSettings): Promise<void> {
  await chrome.storage.local.set({ [SRS_SETTINGS_KEY]: settings });
}
