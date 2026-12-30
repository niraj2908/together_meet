// Synthetic control admission only. Never combine different callers' decisions.
const ranks = { stop: 0, renew: 1, change: 2, sync: 3 } as const;
type Kind = keyof typeof ranks;
type Work = {
  root: string;
  kind: Kind;
  by: number;
  run: () => Promise<void>;
  resolve: () => void;
  reject: (reason: Error) => void;
  alarm?: NodeJS.Timeout;
};

export class Dispatch {
  private readonly now: () => number;
  private readonly queue: Work[] = [];
  private readonly active = new Set<string>();
  private previous = "";
  peak = 0;
  constructor(now = () => performance.now()) {
    this.now = now;
  }
  get outstanding() {
    return this.active.size + this.queue.length;
  }

  submit(root: string, kind: Kind, by: number, run: Work["run"]) {
    // One outstanding slot and one checkout reserved for terminal work.
    // A rejected stop must be escalated by its caller, never acknowledged.
    if (this.outstanding >= (kind === "stop" ? 32 : 31))
      return Promise.reject(new Error("overload"));
    if (!Number.isFinite(by) || this.now() >= by) return Promise.reject(new Error("deadline"));
    const done = Promise.withResolvers<void>();
    const item: Work = { root, kind, by, run, resolve: done.resolve, reject: done.reject };
    this.queue.push(item);
    this.pump();
    this.peak = Math.max(this.peak, this.queue.length);
    if (this.queue.includes(item)) this.arm(item);
    return done.promise;
  }
  private arm(item: Work) {
    item.alarm = setTimeout(
      () => {
        this.pump();
        if (this.queue.includes(item)) this.arm(item);
      },
      Math.min(1000, Math.max(1, Math.ceil(item.by - this.now()))),
    );
  }
  private pump() {
    this.queue.sort(
      (a, b) =>
        ranks[a.kind] - ranks[b.kind] ||
        a.by - b.by ||
        Number(a.root === this.previous) - Number(b.root === this.previous),
    );
    for (const item of [...this.queue]) {
      if (this.now() >= item.by) {
        this.queue.splice(this.queue.indexOf(item), 1);
        clearTimeout(item.alarm);
        item.reject(new Error("deadline"));
        continue;
      }
      if (this.active.has(item.root) || this.active.size >= (item.kind === "stop" ? 4 : 3))
        continue;
      this.queue.splice(this.queue.indexOf(item), 1);
      clearTimeout(item.alarm);
      this.active.add(item.root);
      this.previous = item.root;
      void Promise.resolve()
        .then(() => {
          if (this.now() >= item.by) throw new Error("deadline");
          return item.run();
        })
        .finally(() => {
          this.active.delete(item.root);
          this.pump();
        })
        .then(item.resolve, item.reject);
    }
  }
}
