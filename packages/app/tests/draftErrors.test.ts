import { describe, expect, it } from "vitest";
import type { ValidationError } from "@orthodox-prayer-toolkit/core";
import {
  emptySessionState,
  sameValidation,
  setDraftErrors,
} from "../src/session/operations";
import type { PrayerSessionState } from "../src/session/types";

function stateWith(errors: ValidationError[], warnings?: ValidationError[]): PrayerSessionState {
  const draft = { errors, ...(warnings ? { warnings } : {}) };
  return {
    ...emptySessionState(),
    drafts: { "a.json": draft },
  } as unknown as PrayerSessionState;
}

const err = (message: string, code?: string): ValidationError => ({
  path: "/structure/0",
  message,
  ...(code ? { code } : {}),
});

describe("setDraftErrors", () => {
  it("keeps the state object when errors and warnings are equal", () => {
    const state = stateWith([err("x")], [err("w")]);
    expect(setDraftErrors(state, "a.json", [err("x")], [err("w")])).toBe(state);
  });

  it("treats omitted warnings as unchanged", () => {
    const state = stateWith([err("x")], [err("w")]);
    expect(setDraftErrors(state, "a.json", [err("x")])).toBe(state);
  });

  it("gives a new state when a message changes", () => {
    const state = stateWith([err("x")]);
    const next = setDraftErrors(state, "a.json", [err("y")]);
    expect(next).not.toBe(state);
    expect(next.drafts["a.json"].errors[0].message).toBe("y");
  });

  it("gives a new state when only the code changes", () => {
    const state = stateWith([err("x", "a")]);
    expect(setDraftErrors(state, "a.json", [err("x", "b")])).not.toBe(state);
  });

  it("gives a new state when only warnings change", () => {
    const state = stateWith([], [err("w")]);
    const next = setDraftErrors(state, "a.json", [], [err("v")]);
    expect(next).not.toBe(state);
    expect(next.drafts["a.json"].warnings?.[0].message).toBe("v");
  });
});

describe("sameValidation", () => {
  it("compares length and entries in order", () => {
    expect(sameValidation([], [])).toBe(true);
    expect(sameValidation([err("x")], [])).toBe(false);
    expect(sameValidation([err("x"), err("y")], [err("y"), err("x")])).toBe(false);
    expect(sameValidation(undefined, [])).toBe(false);
  });
});
