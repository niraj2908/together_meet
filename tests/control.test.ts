import { Updates, eventFor } from "../apps/api/src/updates.ts";
import { controlEvent } from "../packages/contracts/src/index.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { guestName, controlInput, controlResult } from "../packages/contracts/src/control.ts";
test("guest names normalize space and Unicode without allowing hidden direction or control characters", () => {
  assert.equal(guestName("  सीमा   from  पुणे "), "सीमा from पुणे");
  assert.equal(guestName("cafe\u0301"), "café");
  assert.equal(guestName("🌊".repeat(48))?.length, 96);
  for (const x of [
    "",
    "   ",
    "@",
    "a".repeat(49),
    "A\nB",
    "A\u202eB",
    "A\u200bB",
    "A\0B",
    "\ud800",
    false,
  ])
    assert.equal(guestName(x), null);
});
test("closed command and result contracts reject authority injection and leaked fields", () => {
  const base = { key: randomUUID(), locator: "A".repeat(32), name: "Asha" };
  assert.ok(controlInput("guest", base));
  assert.ok(!controlInput("guest", { ...base, role: "host" }));
  assert.ok(!controlInput("offer", { ...base, verified: true }));
  assert.ok(!controlResult({ kind: "terminal", reason: "left", email: "hidden" }));
  assert.ok(!controlResult({ kind: "lobby", room: base.locator, issued: true }));
});

test("room invalidations coalesce, respect bounds, cancel and drain on shutdown", async () => {
  const hub = new Updates();
  const a = new AbortController();
  const one = hub.wait("one", "caller", a.signal);
  const two = hub.wait("two", "caller", a.signal);
  const three = hub.wait("two", "caller", a.signal);
  assert.equal(await hub.wait("one", "caller", a.signal), false);
  hub.notify("one");
  hub.notify("one");
  assert.equal(await one, true);
  assert.equal(hub.size, 2);
  a.abort();
  assert.deepEqual(await Promise.all([two, three]), [false, false]);
  assert.equal(hub.size, 0);
  const signal = new AbortController().signal;
  const waits = Array.from({ length: 160 }, (_, i) => hub.wait("room", String(i), signal));
  assert.equal(await hub.wait("other", "overflow", signal), false);
  hub.stop();
  assert.ok((await Promise.all(waits)).every((x) => !x));
  assert.equal(hub.size, 0);
});
test("unchanged projections ignore heartbeat time and missing notifications recover on next observation", () => {
  const snapshot = {
    kind: "snapshot",
    role: "guest",
    self: randomUUID(),
    status: "waiting",
    locked: false,
    now: 10,
    room: "Z".repeat(32),
    version: 1,
    revision: 1,
    people: [],
    count: 0,
    until: 99,
    deadline: 100,
    offer: false,
    present: false,
    codeUntil: null,
    outcome: "ok",
  } as const;
  const state = { ...snapshot, people: [] };
  const event = eventFor(state);
  assert.ok(controlEvent(event) && "kind" in event && event.kind === "update");
  const duplicate = eventFor({ ...state, now: 15 }, event.tag);
  assert.ok("kind" in duplicate && duplicate.kind === "unchanged" && duplicate.now === 15);
  const later = eventFor({ ...state, revision: 2, status: "approved" }, event.tag);
  assert.ok("kind" in later && later.kind === "update" && later.tag !== event.tag);
  assert.ok(!controlEvent({ ...event, data: { ...state, people: [{ name: "hidden" }] } }));
});
