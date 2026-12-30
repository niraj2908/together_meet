// Opt-in cost arithmetic and local decision overhead. No browser or sockets.
import assert from "node:assert/strict";
import { Adaptive } from "../../apps/web/src/media/adaptive.ts";
import { checkSpace } from "../../tools/resources.ts";
import { cost, feedback, scenario } from "./trace.ts";

checkSpace("unit", [process.cwd()]);
if (!global.gc) throw Error("Run node --expose-gc tests/media/benchmark.ts");
for (const n of [2, 5, 10, 25, 50, 100]) {
  const c = cost(n);
  console.log(
    "egress",
    n,
    ...[
      c.fixed,
      c.adaptive,
      c.fixedMB,
      c.adaptiveMB,
      (1 - c.adaptive / c.fixed) * 100,
      c.videoSaved,
      c.omittedGB,
    ].map((x) => +x.toFixed(4)),
  );
}
for (const n of [2, 100]) {
  const d = scenario(n, n - 1);
  d.tiles = Array.from({ length: n - 1 }, (_, i) => ({
    id: String(i),
    height: i % 4 ? 180 : 720,
    hiddenMs: i >= 9 ? 1000 : 0,
  }));
  const engine = new Adaptive("receive");
  engine.enable("synthetic");
  let index = 0;
  const block = () => {
    for (let i = 0; i < 10000; i++) {
      const second = 2 * ++index;
      const p = engine.decide(second * 1000, "synthetic", d, feedback(second, "receive"));
      assert.ok(p && p.video.length <= 4 && p.voices.length <= 4);
    }
  };
  block();
  global.gc();
  const start = process.memoryUsage();
  const elapsed: number[] = [],
    heaps: number[] = [];
  const cpu = process.cpuUsage();
  for (let k = 0; k < 5; k++) {
    const before = performance.now();
    block();
    elapsed.push(+((1000 * (performance.now() - before)) / 10000).toFixed(2));
    global.gc();
    heaps.push(process.memoryUsage().heapUsed - start.heapUsed);
  }
  const work = process.cpuUsage(cpu);
  console.log(
    JSON.stringify({
      people: n,
      usPerDecision: elapsed,
      heapDeltaBytes: heaps,
      rssDeltaBytes: process.memoryUsage.rss() - start.rss,
      cpuMs: (work.user + work.system) / 1000,
    }),
  );
  engine.stop();
}
