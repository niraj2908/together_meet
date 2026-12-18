import assert from "node:assert/strict";
import test from "node:test";
import {
  capacityEligibility,
  corePermission,
  meetingDuration,
  meetingTransition,
  type Membership,
  reconnectEligibility,
  waitingRoomAdmission,
} from "../apps/api/src/domain/meeting-policy.ts";

const start = 1_800_000_000_000;
const end = start + 2_400_000;
const room = Object.freeze({
  roomId: "alpha",
  hostParticipantId: "one",
  hostConnected: true,
  state: "active",
  startedAtMs: start,
  locked: false,
} as const);
const host: Membership = {
  roomId: "alpha",
  participantId: "one",
  state: "connected",
  role: "host",
};
const guest: Membership = {
  roomId: "alpha",
  participantId: "two",
  state: "waiting",
  role: "guest",
};
const invitation = { roomId: "alpha", expiresAtMs: end, revoked: false };

test("capacity counts people and holds including the host, and detects corrupt totals", () => {
  for (const count of [0, 1, 99]) assert.equal(capacityEligibility(count), "ok");
  assert.equal(capacityEligibility(100), "capacity_full");
  assert.equal(capacityEligibility(101), "over_capacity");
  for (const count of [-1, 99.5, NaN, Infinity, -Infinity, 2 ** 53, JSON.parse('"99"')])
    assert.equal(capacityEligibility(count), "invalid_count");
});

test("server time is integral and the exact 40-minute deadline is exclusive", () => {
  assert.equal(meetingDuration(start, start), "ok");
  assert.equal(meetingDuration(start, end - 1), "ok");
  assert.equal(meetingDuration(start, end), "meeting_expired");
  assert.equal(meetingDuration(start, end + 1), "meeting_expired");
  assert.equal(meetingDuration(start + 1, start), "invalid_time");
  for (const time of [NaN, -1, Infinity, 1.5, Number.MAX_SAFE_INTEGER, JSON.parse("null")]) {
    assert.equal(meetingDuration(time, start), "invalid_time");
    assert.equal(meetingDuration(0, time), "invalid_time");
  }
});

test("only declared meeting edges exist, including cancellation and terminal states", () => {
  const states = [
    "scheduled",
    "created",
    "waiting",
    "active",
    "ending",
    "ended",
    "expired",
  ] as const;
  const edges = [
    "scheduled waiting",
    "scheduled expired",
    "created waiting",
    "created expired",
    "waiting active",
    "waiting expired",
    "active ending",
    "active expired",
    "ending ended",
  ];
  for (const from of states) {
    for (const to of states) {
      const edge = `${from} ${to}`;
      assert.equal(
        meetingTransition(from, to),
        edges.includes(edge) ? "ok" : "invalid_transition",
        edge,
      );
    }
  }
  assert.equal(meetingTransition(JSON.parse('"constructor"'), "active"), "invalid_transition");
  assert.equal(meetingTransition("active", JSON.parse('"locked"')), "invalid_transition");
});

test("only connected members can act, even with a previously privileged role", () => {
  for (const state of [
    "requested",
    "waiting",
    "approved",
    "admitted",
    "reconnecting",
    "rejected",
    "left",
  ] as const) {
    for (const action of ["sendChat", "publishOwnCamera", "admit", "end"])
      assert.equal(corePermission({ ...host, state }, "alpha", action), "not_connected");
  }
  assert.equal(corePermission(guest, "alpha", "sendChat"), "not_connected");
  assert.equal(corePermission({ ...host, state: "removed" }, "alpha", "admit"), "removed");
  assert.equal(corePermission(host, "beta", "admit"), "wrong_room");
  assert.equal(corePermission({ ...host, roomId: "" }, "", "end"), "wrong_room");
});

test("delegation and owner actions are narrower than moderation", () => {
  const coHost = { ...host, role: "coHost" } as const;
  const anonymous = { ...host, role: "anonymousHost" } as const;
  const connectedGuest = { ...guest, state: "connected" } as const;
  const participant = { ...connectedGuest, role: "participant" } as const;
  for (const action of ["admit", "reject", "remove", "lock"]) {
    for (const actor of [host, coHost, anonymous])
      assert.equal(corePermission(actor, "alpha", action), "ok");
    for (const actor of [connectedGuest, participant])
      assert.equal(corePermission(actor, "alpha", action), "forbidden");
  }
  assert.equal(corePermission(coHost, "alpha", "end"), "forbidden");
  assert.equal(corePermission(anonymous, "alpha", "end"), "ok");
  for (const action of ["promoteCoHost", "transferHost"]) {
    assert.equal(corePermission(host, "alpha", action), "ok");
    for (const actor of [anonymous, coHost, connectedGuest, participant])
      assert.equal(corePermission(actor, "alpha", action), "forbidden");
  }
  for (const action of ["sendChat", "publishOwnCamera", "publishOwnMicrophone", "shareOwnScreen"])
    assert.equal(corePermission(connectedGuest, "alpha", action), "ok");
});

test("candidate and host meeting roles confer no panel, device, execution or capture grants", () => {
  const candidate: Membership = { ...guest, state: "connected", role: "participant" };
  for (const actor of [candidate, host, { ...host, role: "anonymousHost" } as const]) {
    for (const action of [
      "readPanelNotes",
      "writeEvaluation",
      "grantRemoteControl",
      "executeCode",
      "publishOthersCamera",
      "unmuteOthers",
      "startRecording",
      "startExternalAI",
      "promoteHost",
      "constructor",
      "__proto__",
      "unknown",
      "",
    ])
      assert.equal(corePermission(actor, "alpha", action), "forbidden");
  }
});

test("unrecognized roles, extra authority fields and malformed snapshots fail closed", () => {
  for (const role of ["admin", "constructor", "__proto__", "Host", null, ["host"]])
    assert.equal(
      corePermission(JSON.parse(JSON.stringify({ ...host, role })), "alpha", "sendChat"),
      "unknown_role",
    );
  for (const actor of [
    null,
    {},
    Object.create(host),
    { ...host, admin: true },
    { ...host, participantId: " " },
  ])
    assert.equal(corePermission(actor, "alpha", "end"), "invalid_membership");
  assert.equal(corePermission(host, "alpha", JSON.parse('["admit"]')), "forbidden");
});

test("approval requires an active open room, a live invitation and a free seat", () => {
  const approve = (
    changes: Partial<Parameters<typeof waitingRoomAdmission>[0]>,
    count = 99,
    now = start,
  ) => waitingRoomAdmission({ ...room, ...changes }, host, guest, invitation, count, now);
  assert.equal(approve({}), "ok");
  assert.equal(approve({}, 0), "invalid_count");
  assert.equal(approve({}, 100), "capacity_full");
  assert.equal(approve({}, 101), "over_capacity");
  assert.equal(approve({}, NaN), "invalid_count");
  assert.equal(approve({}, 99, end), "meeting_expired");
  assert.equal(approve({ startedAtMs: null }), "invalid_time");
  assert.equal(approve({ locked: true }), "locked");
  assert.equal(approve({ locked: JSON.parse("null") }), "invalid_room");
  for (const state of ["scheduled", "created", "waiting", "ending", "ended", "expired"] as const)
    assert.equal(approve({ state }), "not_active");
});

test("approval needs the current owner present and enough occupied seats for both moderators", () => {
  const coHost = { ...host, participantId: "three", role: "coHost" } as const;
  assert.equal(waitingRoomAdmission(room, coHost, guest, invitation, 1, start), "invalid_count");
  assert.equal(waitingRoomAdmission(room, coHost, guest, invitation, 2, start), "ok");
  const absent = { ...room, hostConnected: false };
  assert.equal(waitingRoomAdmission(absent, coHost, guest, invitation, 2, start), "host_absent");
  const transferred = { ...room, hostParticipantId: "three" };
  assert.equal(
    waitingRoomAdmission(transferred, host, guest, invitation, 2, start),
    "invalid_membership",
  );
  assert.equal(
    waitingRoomAdmission(transferred, coHost, guest, invitation, 2, start),
    "invalid_membership",
  );
  const ownerAsGuest = { ...guest, participantId: "one" };
  assert.equal(
    waitingRoomAdmission(room, coHost, ownerAsGuest, invitation, 2, start),
    "invalid_membership",
  );
});

test("no substitution, stale moderation or second approval bypass", () => {
  const approve = (actor = host, applicant = guest, invite = invitation) =>
    waitingRoomAdmission(room, actor, applicant, invite, 1, start);
  assert.equal(
    approve({ ...host, role: "anonymousHost" }, { ...guest, role: "participant" }),
    "ok",
  );
  assert.equal(approve({ ...host, role: "guest" }), "forbidden");
  assert.equal(approve({ ...host, state: "removed" }), "removed");
  assert.equal(approve(host, { ...guest, state: "removed" }), "removed");
  assert.equal(approve(host, { ...guest, state: "approved" }), "not_waiting");
  assert.equal(approve(host, { ...guest, role: "host" }), "invalid_membership");
  assert.equal(
    approve(host, { ...guest, participantId: host.participantId }),
    "invalid_membership",
  );
  assert.equal(approve({ ...host, roomId: "beta" }), "wrong_room");
  assert.equal(approve(host, { ...guest, roomId: "beta" }), "wrong_room");
  assert.equal(approve(host, guest, { ...invitation, roomId: "beta" }), "wrong_room");
  assert.equal(approve(host, guest, { ...invitation, revoked: true }), "invitation_revoked");
  for (const expiresAtMs of [start - 1, start])
    assert.equal(approve(host, guest, { ...invitation, expiresAtMs }), "invitation_expired");
  for (const invite of [
    { ...invitation, expiresAtMs: Infinity },
    JSON.parse("null"),
    { ...invitation, revoked: 0 },
  ])
    assert.equal(approve(host, guest, invite), "invalid_invitation");
});

test("same-seat reconnect survives a lock but cannot restart a meeting or outlive grace", () => {
  const locked = Object.freeze({ ...room, hostConnected: false, locked: true });
  const member = { ...host, state: "reconnecting" } as const;
  assert.equal(reconnectEligibility(locked, member, end - 10, end - 1), "ok");
  assert.equal(reconnectEligibility(locked, member, end - 10, end), "meeting_expired");
  assert.equal(reconnectEligibility(room, member, start, start), "invalid_membership");
  assert.equal(
    reconnectEligibility({ ...room, hostParticipantId: "three" }, member, start, start),
    "invalid_membership",
  );
  const returningGuest = { ...guest, state: "reconnecting" } as const;
  assert.equal(reconnectEligibility(room, returningGuest, start, start + 59_999), "ok");
  assert.equal(reconnectEligibility(room, returningGuest, start, start + 60_000), "grace_expired");
  for (const disconnected of [start - 1, start + 1, NaN])
    assert.equal(reconnectEligibility(locked, member, disconnected, start), "invalid_time");
  assert.equal(reconnectEligibility(room, { ...guest, state: "removed" }, start, start), "removed");
  assert.equal(reconnectEligibility(room, guest, start, start), "not_reconnecting");
  assert.equal(
    reconnectEligibility(room, { ...member, roomId: "beta" }, start, start),
    "wrong_room",
  );
});
