import { createHash } from "node:crypto";
import type { ControlEvent, ControlResult } from "@together/contracts";

// Each wait carries a wakeup only. No roster, credential or queued event payload.
export class Updates {
  private readonly waiting = new Set<{
    room: string;
    caller: string;
    finish: (ready: boolean) => void;
  }>();
  private stopped = false;
  get size() {
    return this.waiting.size;
  }
  wait(room: string, caller: string, signal: AbortSignal, ms = 6000) {
    if (
      this.stopped ||
      signal.aborted ||
      this.waiting.size >= 160 ||
      [...this.waiting].filter((x) => x.caller === caller).length >= 3
    )
      return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      const entry = {
        room,
        caller,
        finish: (ready: boolean) => {
          clearTimeout(timer);
          signal.removeEventListener("abort", abort);
          this.waiting.delete(entry);
          resolve(ready);
        },
      };
      const abort = () => entry.finish(false);
      const timer = setTimeout(() => entry.finish(true), ms);
      signal.addEventListener("abort", abort, { once: true });
      this.waiting.add(entry);
    });
  }
  notify(room: string) {
    for (const entry of this.waiting) if (entry.room === room) entry.finish(true);
  }
  detach(caller: string) {
    for (const entry of this.waiting) if (entry.caller === caller) entry.finish(true);
  }
  stop() {
    this.stopped = true;
    for (const entry of this.waiting) entry.finish(false);
  }
}
export function eventFor(result: ControlResult, known?: string): ControlEvent {
  if (!("kind" in result) || result.kind !== "snapshot") return result;
  // Fingerprint the caller's projection only. Server time and one-shot feedback aren't revisions.
  const tag = createHash("sha256")
    .update(JSON.stringify({ ...result, now: 0, outcome: "ok" }))
    .digest("hex");
  return known === tag
    ? { kind: "unchanged", tag, now: result.now }
    : { kind: "update", tag, data: result };
}
