import {
  isSpeakerPreset,
  presetSpeakerName,
  listSpeakers,
  setSpeakerLabel,
  speakerDisplayLabel,
  SPEAKER_PRESETS,
  type Prayer,
  type SpeakerSummary,
} from "@orthodox-prayer-toolkit/core";

/**
 * Speakers shown in Prayer settings → Speakers: {@link listSpeakers} (presets
 * first, then custom), plus custom ids in `keep` that no longer exist (an
 * unused speaker whose only label was just cleared stays listed while the
 * pane is open).
 */
export function speakerPaneRows(
  prayer: Prayer,
  keep: readonly string[] = [],
): SpeakerSummary[] {
  const rows = listSpeakers(prayer);
  const present = new Set(rows.map((s) => s.id));
  for (const id of keep) {
    if (present.has(id) || isSpeakerPreset(id)) continue;
    present.add(id);
    rows.push({ id, blockCount: 0, labeledVariants: [], preset: false });
  }
  return rows;
}

/** An id made from a name in any script: its Latin letters, else "speaker", never one in use. */
function speakerIdFor(name: string, existing: readonly string[]): string {
  const base =
    name
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^[^a-z]+|-+$/g, "")
      .slice(0, 60)
      .replace(/-+$/, "") || "speaker";
  const taken = new Set([...existing, ...SPEAKER_PRESETS].map((id) => id.toLowerCase()));
  let id = base;
  for (let n = 2; taken.has(id); n += 1) id = `${base}-${n}`;
  return id;
}

/** Whether a speaker of the Prayer, built in or added, goes by this name. */
export function speakerNameTaken(prayer: Prayer, name: string, existing: readonly string[]): boolean {
  const wanted = name.trim().toLocaleLowerCase();
  if (!wanted) return false;
  const names = [...SPEAKER_PRESETS, ...existing].flatMap((id) => [
    speakerDisplayLabel(id),
    ...prayer.variants.flatMap((v) => [v.speakers?.[id]?.name, presetSpeakerName(id, v.lang)]),
  ]);
  return [...SPEAKER_PRESETS, ...existing, ...names].some((taken) => taken?.toLocaleLowerCase() === wanted);
}

/**
 * Add a speaker called `name`, in any script: that is their name in the first
 * language, and the id is made from it. Null when the name is in use.
 */
export function addNamedSpeaker(
  prayer: Prayer,
  name: string,
  existing: readonly string[],
): { prayer: Prayer; id: string } | null {
  const first = prayer.variants[0];
  if (!name.trim() || !first || speakerNameTaken(prayer, name, existing)) return null;
  const id = speakerIdFor(name.trim(), existing);
  return { prayer: setSpeakerLabel(prayer, first, id, { name: name.trim() }), id };
}
