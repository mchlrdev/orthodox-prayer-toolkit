import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  IDLE_COMMIT_DELAY_MS as DELAY,
  applyIdleCommitTrigger,
  type IdleCommitTrigger as Trigger,
} from "../src/idleCommit";

const input: Trigger = { type: "input", isComposing: false };

function idle() {
  const timer = { id: null };
  const onIdle = vi.fn();
  const send = (t: Trigger) => applyIdleCommitTrigger(timer, t, onIdle);
  return { send, onIdle };
}

describe("idle commit", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("commits once after a burst of input, paste or composition end", () => {
    const { send, onIdle } = idle();
    send(input);
    vi.advanceTimersByTime(DELAY - 100);
    send({ type: "paste" });
    vi.advanceTimersByTime(DELAY - 1);
    expect(onIdle).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onIdle).toHaveBeenCalledTimes(1);

    send({ type: "input", isComposing: true });
    vi.advanceTimersByTime(DELAY);
    expect(onIdle).toHaveBeenCalledTimes(1);
    send({ type: "compositionend" });
    vi.advanceTimersByTime(DELAY);
    expect(onIdle).toHaveBeenCalledTimes(2);
  });

  it.each(["flush", "blur", "structural"] as const)("%s cancels a pending commit", (type) => {
    const { send, onIdle } = idle();
    send(input);
    send({ type });
    vi.advanceTimersByTime(DELAY);
    expect(onIdle).not.toHaveBeenCalled();
  });
});
