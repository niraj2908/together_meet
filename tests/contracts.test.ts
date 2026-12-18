import assert from "node:assert/strict";
import test from "node:test";
import { health, matchesHealth } from "../packages/contracts/src/index.ts";

test("each health schema accepts only its own wire value", () => {
  for (const expected of Object.values(health)) {
    assert.ok(matchesHealth({ ...expected }, expected));
    for (const value of [
      null,
      undefined,
      "ready",
      [],
      {},
      { status: false },
      { status: 1 },
      { status: ["ready"] },
      { status: "unknown" },
      { ...expected, debug: true },
      Object.create(expected),
    ]) {
      assert.equal(matchesHealth(value, expected), false);
    }
  }
  assert.equal(matchesHealth(health.live, health.ready), false);
});
