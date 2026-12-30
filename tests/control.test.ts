import { Updates, eventFor } from "../apps/api/src/updates.ts";
import { delayed, notice } from "../apps/web/src/live.ts";
import type { Snapshot } from "../packages/contracts/src/control.ts";
import { controlEvent } from "../packages/contracts/src/index.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import {
  guestName,
  groupName,
  meetingRenewal,
  controlInput,
  controlResult,
} from "../packages/contracts/src/control.ts";

test("renewal binds an exact meeting, caller and revisions and never accepts client authority", () => {
  const body = { room: "r".repeat(32), self: randomUUID(), version: "1", revision: "2" };
  assert.ok(meetingRenewal(body));
  assert.ok(meetingRenewal({ ...body, currentPassword: "नमस्ते" }));
  for (const change of [
    { room: "" },
    { self: "" },
    { revision: "0" },
    { version: 1 },
    { role: "host" },
    { proofUntil: "1" },
    { currentPassword: "" },
    { currentPassword: "é".repeat(513) },
  ]) {
    assert.ok(!meetingRenewal({ ...body, ...change }));
  }
});

test("breakout commands bind exact room, operation, membership and target fields", () => {
  const base = { room: "A".repeat(32), key: randomUUID(), version: "1", revision: "3" };
  const group = randomUUID(),
    target = randomUUID();
  const move = { ...base, target, group, expected: "4" };
  assert.ok(controlInput("group-assign", move));
  for (const bad of [
    { ...move, role: "host" },
    { ...move, group: "main" },
    { ...move, expected: 4 },
    { ...move, expected: "0" },
    base,
  ])
    assert.ok(!controlInput("group-assign", bad));
  for (const op of ["group-enter", "group-return", "group-close"] as const) {
    assert.ok(controlInput(op, { ...base, group }));
    assert.ok(!controlInput(op, move));
    assert.ok(!controlInput(op, base));
  }
  assert.equal(groupName("  कक्षा  १ "), "कक्षा १");
  assert.ok(controlInput("group-rename", { ...base, group, name: "A".repeat(32) }));
  for (const name of ["", "\u202eone", "a".repeat(33), "\nA", null])
    assert.ok(!controlInput("group-create", { ...base, name }));
  assert.ok(!controlInput("group-close-all", { ...base, group }));
});

test("private placement rejects roster leaks and an older watch cannot restore the old scope", () => {
  const self = randomUUID(),
    group = randomUUID();
  const p = {
    id: self,
    revision: 2,
    name: "A",
    state: "connected",
    role: "guest",
    eligible: false,
  } as const;
  const s: Snapshot = {
    kind: "snapshot",
    room: "Q".repeat(32),
    version: 3,
    revision: 2,
    self,
    role: "guest",
    status: "connected",
    now: 1,
    deadline: 100,
    until: 90,
    offer: false,
    present: true,
    locked: false,
    count: 1,
    codeUntil: null,
    people: [p],
    outcome: "ok",
  };
  const next = { ...s, revision: 3, placement: { id: group, name: "Panel", inside: false } };
  assert.ok(controlResult(next));
  assert.ok(delayed(next, s));
  assert.match(notice(s, next), /assignment/);
  assert.ok(!controlResult({ ...s, groups: [] }));
  assert.ok(!controlResult({ ...s, people: [{ ...p, group, inside: true }] }));
  assert.ok(!controlResult({ ...next, count: 2, people: [p, { ...p, id: randomUUID() }] }));
  assert.ok(
    !controlResult({
      ...next,
      placement: { ...next.placement, inside: true, account: randomUUID() },
    }),
  );
});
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
  assert.ok(controlResult(state));
  for (const disclosure of [
    { locked: true },
    { present: true },
    { offer: true },
    { codeUntil: 90 },
  ]) {
    assert.ok(!controlResult({ ...state, ...disclosure }));
    assert.ok(
      !controlEvent({ kind: "update", tag: "a".repeat(64), data: { ...state, ...disclosure } }),
    );
  }
  const event = eventFor(state);
  assert.ok(controlEvent(event) && "kind" in event && event.kind === "update");
  const duplicate = eventFor({ ...state, now: 15 }, event.tag);
  assert.ok("kind" in duplicate && duplicate.kind === "unchanged" && duplicate.now === 15);
  const later = eventFor({ ...state, revision: 2, status: "approved" }, event.tag);
  assert.ok("kind" in later && later.kind === "update" && later.tag !== event.tag);
  assert.ok(!controlEvent({ ...event, data: { ...state, people: [{ name: "hidden" }] } }));
});

test("ownership commands bind a single target revision or an exact offer, never caller authority", () => {
  const base = { room: "R".repeat(32), key: randomUUID(), version: "2", revision: "4" };
  const offer = { ...base, target: randomUUID(), expected: "3" };
  const response = { ...base, transfer: randomUUID() };
  assert.ok(controlInput("transfer-offer", offer));
  assert.ok(!controlInput("transfer-offer", { ...response }));
  assert.ok(!controlInput("transfer-offer", { ...offer, expected: "0" }));
  for (const op of ["transfer-accept", "transfer-decline", "transfer-cancel"] as const) {
    assert.ok(controlInput(op, response));
    for (const invalid of [
      base,
      offer,
      { ...response, transfer: "invalid" },
      { ...response, role: "host" },
      { ...response, ...offer },
    ])
      assert.ok(!controlInput(op, invalid));
  }
  assert.ok(!controlInput("accept", response));
});

test("private transfer projections expire, invalidate watches and reject delayed owner state", () => {
  const self = randomUUID(),
    peer = randomUUID();
  const state: Snapshot = {
    kind: "snapshot",
    room: "R".repeat(32),
    version: 2,
    revision: 3,
    self,
    role: "host",
    status: "connected",
    now: 100,
    deadline: 100000,
    until: 90000,
    locked: false,
    offer: false,
    present: true,
    count: 2,
    codeUntil: null,
    outcome: "ok",
    people: [
      { id: self, role: "host", revision: 3, name: null, state: "connected", eligible: false },
      { id: peer, role: "coHost", revision: 2, name: null, state: "connected", eligible: true },
    ],
  };
  const transfer = { id: randomUUID(), peer, until: 60100 };
  const pending = { ...state, transfer };
  const continuity = { renewBy: 90000, proofUntil: 100 };
  assert.ok(controlResult({ ...pending, continuity }));
  for (const invalid of [
    { renewBy: state.deadline },
    { proofUntil: state.now + 300001 },
    { password: "x" },
  ]) {
    assert.ok(!controlResult({ ...pending, continuity: { ...continuity, ...invalid } }));
  }
  assert.ok(controlResult(pending));
  assert.ok(
    controlResult({
      ...pending,
      self: peer,
      role: "coHost",
      transfer: { ...transfer, peer: self },
    }),
  );
  for (const patch of [
    { locked: true },
    { role: "participant" },
    { present: false },
    { now: 60100 },
    { until: 60000 },
    { transfer: { ...transfer, peer: self } },
    { transfer: { ...transfer, account: randomUUID() } },
    { transfer: { ...transfer, until: 60101 } },
  ])
    assert.ok(!controlResult({ ...pending, ...patch }));
  const e = eventFor(pending);
  assert.ok("kind" in e && e.kind === "update");
  const expired = { ...state, now: transfer.until };
  const event = eventFor(expired, e.tag);
  assert.ok("kind" in event && event.kind === "update");
  assert.match(notice(pending, expired), /expired/);
  const updated: Snapshot = { ...state, version: 3, revision: 4, role: "participant", now: 300 };
  assert.match(notice(pending, updated), /participant/);
  assert.match(notice(updated, { ...state, version: 4, revision: 5 }), /now the host/);
  assert.ok(delayed(updated, pending) && delayed(expired, pending));
  assert.ok(!delayed(updated, updated));
});
