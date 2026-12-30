import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { instants, localMinute, planInput, planResult } from "../packages/contracts/src/index.ts";

test("planner: reject leap-day and DST gaps, require either real occurrence in a fold", () => {
  const zone = "America/New_York",
    local = "2026-11-01T01:30";
  const both = instants(local, zone);
  assert.deepEqual(
    both,
    ["05", "06"].map((h) => Date.parse(`2026-11-01T${h}:30Z`)),
  );
  for (const at of both) {
    const input = { key: randomUUID(), title: "Class 👋", zone, local, at: String(at) };
    assert.ok(planInput("schedule", input));
    assert.ok(!planInput("schedule", { ...input, at: String(at + 60000) }));
    assert.ok(!planInput("schedule", { ...input, owner: "me" }));
  }
  for (const invalid of [
    "2026-02-29T11:30",
    "2026-03-08T02:30",
    "2026-12-31T24:00",
    "2026-11-31T14:15",
    "2026-12-01T12:20Z",
  ])
    assert.deepEqual(instants(invalid, zone), []);
  for (const invalid of ["Asia/Bad", "-03:00", "EST", ""])
    assert.deepEqual(instants(local, invalid), []);
  assert.equal(localMinute(Date.parse("2028-02-28T19:00Z"), "Asia/Kolkata"), "2028-02-29T00:30");
  const fold = instants("2026-04-05T01:45", "Australia/Lord_Howe");
  assert.equal(Number(fold[1]) - Number(fold[0]), 1800000);
});

test("templates and invitations reject secrets, extra authority, aliases and malformed results", () => {
  const body = { title: "साक्षात्कार", time: "11:30", zone: "Asia/Kolkata", key: randomUUID() };
  assert.ok(planInput("save", body));
  for (const extra of [
    { people: [] },
    { role: "host" },
    { locator: "private" },
    { title: "\u202ealpha" },
    { title: "a".repeat(81) },
    { time: "24:01" },
  ])
    assert.ok(!planInput("save", { ...body, ...extra }));
  assert.ok(!planInput("list", { page: "5" }));
  const issued = {
    kind: "issued",
    reference: "A".repeat(32),
    expires: 1234567,
    version: 1,
    codeUntil: null,
  };
  const general = { ...issued, codeUntil: 1234567, code: "A".repeat(12) };
  assert.ok(planResult("publish", general));
  assert.ok(planResult("target", issued));
  assert.ok(!planResult("target", { ...issued, account: "leak" }));
  assert.ok(!planResult("publish", { ...general, codeUntil: 1234568 }));
  assert.ok(!planResult("target", general));
  assert.ok(
    !planResult("list", { kind: "agenda", now: 123, items: Array(11).fill(issued), templates: [] }),
  );
});
