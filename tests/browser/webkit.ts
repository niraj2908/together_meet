import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { checkSpace } from "../../tools/resources.ts";
import { labDocument } from "./lab.ts";

assert.equal(process.platform, "darwin", "macOS WebKit and Apple command line tools required");
const root = resolve(".cache");
checkSpace("browser", [root]);
mkdirSync(root, { recursive: true });
const temp = mkdtempSync(resolve(root, "webkit-lab-"));
try {
  const host = resolve(temp, "smoke");
  const page = resolve(temp, "lab.html");
  writeFileSync(page, await labDocument(), { mode: 0o600 });
  execFileSync(
    "/usr/bin/clang",
    [
      "-fobjc-arc",
      "-fblocks",
      "-fno-modules",
      "-framework",
      "Cocoa",
      "-framework",
      "WebKit",
      "tests/browser/webkit.m",
      "-o",
      host,
    ],
    { env: { ...process.env, TMPDIR: temp }, timeout: 30000 },
  );
  const output = execFileSync(host, [page], { timeout: 45000, encoding: "utf8", maxBuffer: 65536 });
  const report = JSON.parse(output);
  const opus = report.results.find((row: { codec: string }) => row.codec === "opus");
  if (opus?.closed) {
    assert.equal(opus.matched, opus.submitted);
    assert.equal(opus.rawTimelineGap, opus.alignedSamples + opus.missingSamples);
    console.log(
      "Opus · pre-skip, raw gap, aligned, missing",
      opus.preSkip,
      opus.rawTimelineGap,
      opus.alignedSamples,
      opus.missingSamples,
    );
  }
  console.log(
    "macOS WebKit",
    JSON.stringify({
      skipped: report.skipped,
      checks: report.results.map(
        (r: { assessment?: string; unavailable?: string; task: string }) =>
          r.assessment ?? r.unavailable ?? r.task,
      ),
      paced: report.paced,
    }),
  );
  if (!report.skipped.includes("vp8")) {
    const paced = report.paced;
    assert.equal(paced?.mode, "paced");
    assert.ok(
      paced.unavailable ||
        (paced.matched === 20 && paced.drained && paced.closed && paced.warmMatches > 0),
    );
  }
  assert.ok(report.rotations >= 2);
  assert.equal(report.results[0]?.starved, 0);
  assert.equal(report.results[1]?.frames, 120);
  assert.equal(report.secureContext, true);
  const suite = report.results.filter((row: { task: string }) => row.task === "suite");
  assert.equal(suite.length, report.skipped.length === 5 ? 0 : 5);
  assert.equal(report.results.length + report.skipped.length - suite.length, 7);
  for (const row of report.results.slice(2))
    assert.ok(
      (row.closed && row.outputs > 0 && (row.missingFrames ?? row.missingSamples) === 0) ||
        row.unavailable,
      "WebKit codec failed to complete",
    );
} finally {
  rmSync(temp, { recursive: true, force: true });
}
