import assert from "node:assert/strict";
import test from "node:test";
import {
  capacityEligibility,
  meetingDuration,
  reconnectEligibility,
} from "../apps/api/src/domain/meeting-policy.ts";
import { Direction, fitsSpeech, type Sample, wire } from "../apps/web/src/media/quality.ts";
import { assess, budget, MiB, StorageError } from "../tools/resources.ts";
import { invitation, ShadowPath } from "./media/lease.ts";
import { cells, cohort, typical } from "./media/model.ts";

const clock = (now: number, uncertainty = 0) => ({ now, uncertainty, continuous: true });
const green: Sample = {
  loss: 0,
  jitter: 10,
  drops: 0,
  concealed: 0,
  gap: 0,
  ceiling: 4,
  delivered: true,
  audioFits: true,
  cpuLimited: false,
  risingQueue: false,
  rtt: 100,
};
for (const seed of [17, 41, 73]) {
  // Deterministic jitter, source size and phase offsets. No random secrets.
  let phase = seed;
  const draw = (max: number) => {
    phase = (phase * 48271) % 2147483647;
    return phase % max;
  };
  test(`lab ${seed}: operation-aware byte floors, room and contact deadlines`, () => {
    const sizes = {
      databaseBytes: BigInt(1 + draw(32)) * MiB,
      archiveBytes: MiB,
      expandedBytes: 3n * MiB,
    };
    for (const op of [
      "db-start",
      "db-init",
      "db-migrate",
      "db-test",
      "db-clean",
      "db-build",
      "install",
      "build",
      "browser",
      "integration",
      "unit",
      "model",
    ] as const) {
      const { required } = budget(op, false, sizes);
      assert.throws(() => assess(op, required - 1n, false, sizes), StorageError);
      for (const gap of [0n, 1n])
        assert.match(assess(op, required + gap, false, sizes), /shortfall=0/);
    }
    const v = 1000000 + draw(30000);
    for (const gap of [-1, 0, 1]) {
      const room = {
        roomId: "r",
        hostParticipantId: "h",
        hostConnected: true,
        startedAtMs: v,
        state: "active",
        locked: true,
      } as const;
      const peer = {
        roomId: "r",
        participantId: "p",
        role: "guest",
        state: "reconnecting",
      } as const;
      assert.equal(
        reconnectEligibility(room, peer, v, v + 60000 + gap),
        gap < 0 ? "ok" : "grace_expired",
      );
      for (const [opened, limit, edge] of [
        [0, 40000, 3000],
        [29000, 40000, 30000],
        [0, 1100, 1100],
      ] as const) {
        const bind = invitation("p", v, v + limit);
        const stamp = v + edge + gap;
        assert.ok(!bind("other", v + opened, stamp, true));
        assert.ok(!bind("p", v + opened, stamp, false));
        assert.equal(bind("p", v + opened, stamp, true), gap < 0);
        assert.ok(!bind("p", v + opened, stamp, true));
      }
      assert.equal(meetingDuration(v, v + 2400000 + gap), gap < 0 ? "ok" : "meeting_expired");
      assert.equal(
        capacityEligibility(100 + gap),
        gap < 0 ? "ok" : gap === 0 ? "capacity_full" : "over_capacity",
      );
    }
  });
  test(`lab ${seed}: earlier endpoint wins on enqueue, dequeue, repair and partition`, () => {
    const v = 1000000 + draw(60000);
    const grant = { binding: "main/a>b/1", sequence: 1, validated: v, until: v + 40000 };
    for (const [sender, receiver, room] of [
      [2000, 15000, 3000],
      [14000, 2000, 3000],
      [11000, 12000, 3000],
      [11000, 12000, 40000],
    ] as const) {
      const proof = { ...grant, until: v + Math.min(sender, receiver, room) };
      for (const bound of [0, 249, 250, 251])
        for (const offset of [-1, 0, 1]) {
          const tail = draw(25);
          const edge = Math.min(v + 10000, proof.until) - bound - tail + offset;
          const can = bound <= 250 && offset < 0;
          for (const kind of ["audio", "video", "repair"] as const) {
            const q = new ShadowPath(proof, clock(v));
            assert.ok(q.enqueue(kind, 1 + draw(1200), clock(edge - 5), 0));
            assert.equal(q.dequeue(clock(edge, bound), tail), can);
            assert.equal(q.pending, 0);
            const late = new ShadowPath(proof, clock(v));
            assert.equal(late.enqueue(kind, 500, clock(edge, bound), tail), can);
          }
        }
    }
    const path = new ShadowPath(grant, clock(v));
    const unaffected = new ShadowPath({ ...grant, binding: "main/a>c/1" }, clock(v));
    assert.ok(
      unaffected.renew(
        { ...grant, binding: "main/a>c/1", sequence: 2, validated: v + 4000 },
        clock(v + 4050),
      ),
    );
    assert.ok(unaffected.enqueue("audio", 200, clock(v + 10000), 5));
    assert.ok(unaffected.dequeue(clock(v + 10010), 5));
    assert.ok(!unaffected.enqueue("audio", 200, clock(v + 14000), 0));
    const delayed = { ...grant, sequence: 2 };
    assert.ok(path.renew(delayed, clock(v + 9000)));
    assert.ok(!path.renew(delayed, clock(v + 9001)));
    assert.ok(!path.renew({ ...grant, binding: "other", sequence: 3 }, clock(v + 9002)));
    assert.ok(path.enqueue("repair", 64, clock(v + 9999), 0));
    assert.ok(!path.dequeue(clock(v + 10000), 0));
    assert.ok(!path.renew({ ...grant, sequence: 4, validated: v + 12000 }, clock(v + 12000)));
    for (const fault of [
      clock(v - 1),
      clock(v, 251),
      { ...clock(v + 12000), continuous: false },
      clock(Number.NaN),
    ]) {
      const q = new ShadowPath(grant, clock(v));
      assert.ok(q.enqueue("audio", 100, clock(v), 0));
      assert.ok(!q.dequeue(fault, 0));
      assert.equal(q.pending, 0);
      assert.ok(!q.enqueue("audio", 100, clock(v + 1), 0));
    }
    const unknown = new ShadowPath(grant, clock(v));
    assert.ok(!unknown.enqueue("video", 100, clock(v), Infinity));
    for (const [kind, max] of [
      ["audio", 120],
      ["video", 80],
      ["repair", 80],
    ] as const) {
      for (const gap of [-1, 0, 1]) {
        const q = new ShadowPath(grant, clock(v));
        assert.ok(q.enqueue(kind, 256 * 1024, clock(v), 0));
        assert.ok(!q.enqueue(kind, 1, clock(v), 0));
        assert.equal(q.dequeue(clock(v + max + gap), 0), gap <= 0);
      }
    }
    const q = new ShadowPath(grant, clock(v));
    for (let i = 0; i < 64; i++) assert.ok(q.enqueue("video", 1, clock(v), 0));
    assert.ok(!q.enqueue("audio", 1, clock(v), 0));
    q.stop();
    assert.equal(q.pending, 0);
  });
  test(`lab ${seed}: independent directions, impairment and explicit stop`, () => {
    const up = new Direction(),
      down = new Direction();
    const t = draw(1900);
    up.enable();
    down.enable();
    for (let i = 1; i <= 40; i++) {
      const now = t + i * 2000;
      assert.equal(up.step(now, green), Math.floor(i / 10));
      assert.equal(down.step(now, { ...green, ceiling: 1 }), Math.min(1, Math.floor(i / 10)));
    }
    assert.equal(up.step(t + 82000, { ...green, loss: 4 }), 4);
    assert.equal(up.step(t + 84000, { ...green, loss: 4 }), 3);
    assert.equal(up.step(t + 86000, { ...green, gap: 300 }), 0);
    assert.equal(down.step(t + 82000, null), 1);
    assert.equal(down.step(t + 84000, null), 1);
    assert.equal(down.step(t + 86000, null), 0);
    up.stop();
    for (let i = 44; i <= 60; i++) assert.equal(up.step(t + 2000 * i, green), 0);
    for (const [send, receive] of Object.values(cells)) {
      for (const cap of [send, receive])
        for (const n of [1, 2, 3, 4, 5, 10, 99])
          for (const voice of [16, 24] as const) {
            assert.equal(
              fitsSpeech(cap, cap, n, voice),
              n <= 4 && wire(cap) >= n * (voice + 40) * 1.15,
            );
          }
    }
    assert.ok(!fitsSpeech(640, 19.99, 1, 16));
    assert.ok(fitsSpeech(100.5, 20, 1, 16));
    assert.ok(!fitsSpeech(100.49, 20, 1, 16));
  });
}

test("offered demand and full-overlap cost reproduce the Stage 2 worksheet", () => {
  for (const rooms of [1, 2, 3] as const) {
    const c = cohort(rooms);
    assert.equal(c.waitExcess, Math.max(0, rooms * 100 - 160));
    assert.equal(c.quietReads * 3, rooms * 100);
    assert.equal(c.leases, rooms * 25);
    assert.equal(c.batched, rooms * 5);
    assert.equal(c.moderation, rooms * 1005);
    assert.equal(c.oneWake, rooms * 205);
    assert.equal(c.stormWithResume, rooms * 120);
  }
  const table = [2, 5, 10, 25, 50, 100].map(typical);
  assert.deepEqual(
    table.slice(0, 4).map((r) => r.sfuGB.toFixed(2)),
    ["0.95", "3.31", "6.66", "16.71"],
  );
  assert.equal(Math.round(typical(100).events), 60375);
  for (const r of table) assert.ok(Math.abs(r.mbPerMinute * 40 * r.n - r.sfuGB * 1000) < 1e-6);
});
