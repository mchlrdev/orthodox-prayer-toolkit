/**
 * The hand-over from the Electron app to the native app: the old app writes
 * `settings-export.json` into its data folder, the new one reads it on its
 * first start. Both use this file, so the format has one definition.
 */

export const SETTINGS_EXPORT_FILE = "settings-export.json";
/** The old app's own list of folders picked in a dialog, in its data folder. */
export const OLD_TRUSTED_FILE = "trusted-libraries.json";
export const TRUSTED_LIBRARIES_KEY = "orthodox-prayer-toolkit.trusted-libraries";

const PREFIX = "orthodox-prayer-toolkit.";
/** Settings both apps read the same way. */
const KEYS = ["recent-libraries", "appearance-prefs", "export-prefs", "sidebar-prefs", "prayer-views", "whats-new"].map(
  (name) => PREFIX + name,
);
/** Not taken over (another port and key), only said. */
const AGENT_ACCESS_KEY = `${PREFIX}agent-access`;
/** Any of these means this app has been used: leave it alone. */
const OWN = [`${PREFIX}recent-libraries`, `${PREFIX}appearance-prefs`, TRUSTED_LIBRARIES_KEY];

export type Takeover = { entries: [key: string, value: string][]; agentAccessWasOn: boolean };

export function buildSettingsExport(settings: Record<string, string>, trustedLibraries: string[], version: string): string {
  const kept = Object.fromEntries(
    Object.entries(settings).filter(([key]) => KEYS.includes(key) || key === AGENT_ACCESS_KEY),
  );
  return `${JSON.stringify({ format: 1, writtenBy: version, settings: kept, trustedLibraries }, null, 2)}\n`;
}

function parse(text: string | null): unknown {
  if (text === null) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];

/**
 * What to store on a first start; null when this app has settings already or
 * the old one left nothing usable.
 */
export function planTakeover(
  get: (key: string) => string | null,
  exportText: string | null,
  oldTrustedText: string | null,
): Takeover | null {
  if (OWN.some((key) => get(key) !== null)) return null;
  const file = parse(exportText) as { format?: unknown; settings?: unknown; trustedLibraries?: unknown } | null;
  const usable = file?.format === 1 ? file : null;
  const settings = (usable?.settings ?? {}) as Record<string, unknown>;
  const entries: Takeover["entries"] = [];
  for (const key of KEYS) {
    const value = settings[key];
    if (typeof value === "string" && get(key) === null) entries.push([key, value]);
  }
  const trusted = strings(usable ? usable.trustedLibraries : parse(oldTrustedText));
  if (trusted.length > 0) entries.push([TRUSTED_LIBRARIES_KEY, JSON.stringify(trusted)]);
  if (entries.length === 0) return null;
  return { entries, agentAccessWasOn: settings[AGENT_ACCESS_KEY] === "on" };
}
