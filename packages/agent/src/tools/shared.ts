/** What several tools need. */
import { resolveDisplayTitle, validate, type Prayer } from "@orthodox-prayer-toolkit/core";
import type { LoadedPrayer } from "../host";
import * as s from "../schema";
import { ToolError, type ToolContext } from "../tool";
import { problemsOf, revisionOf } from "../view";

export const prayerId = s.string({ minLength: 1, description: "Prayer id from library_list." });

export const problem = s.object({ block: s.optional(s.string()), path: s.string(), message: s.string() });

export type Loaded = Extract<LoadedPrayer, { prayer: Prayer }>;

/** A usable Prayer of the open Library, or a ToolError saying why not. */
export async function loadPrayer(context: ToolContext, id: string): Promise<Loaded> {
  context.library();
  const loaded = await context.host.load(id);
  if (!loaded) throw new ToolError(`No Prayer "${id}" in the Library. library_list shows the ids.`);
  if ("invalid" in loaded) {
    const reasons = loaded.invalid.map((e) => `${e.path} ${e.message}`).join("; ");
    throw new ToolError(`"${id}" is not a valid Prayer file and cannot be opened: ${reasons}`);
  }
  return loaded;
}

/** Before a write: the id names one file, or nothing is touched. */
export function assertOneFile(context: ToolContext, id: string): void {
  const files = context.host.files(id);
  if (files.length < 2) return;
  throw new ToolError(
    `"${id}" is the id of ${files.length} files (${files.join(", ")}); nothing was changed. The user has to give one of them another id first.`,
  );
}

export function titleOf(context: ToolContext, prayer: Prayer): string {
  return resolveDisplayTitle(prayer, context.host.library()?.defaultVariant ?? null) || prayer.id;
}

/** Revision of a Prayer just read, kept so a stale edit can show what changed. */
export function remember(context: ToolContext, prayer: Prayer): string {
  const revision = revisionOf(prayer);
  context.remember(revision, prayer);
  return revision;
}

export function errorsOf(prayer: unknown) {
  const result = validate(prayer);
  return {
    errors: result.ok ? [] : problemsOf(prayer, result.errors),
    warnings: problemsOf(prayer, result.warnings),
  };
}
