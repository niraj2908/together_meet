// Internal checks on current server snapshots. "ok" only passes the named check.
// Authentication, resource grants and atomic writes belong to the caller.
const durationMs = 40 * 60 * 1000;
const reconnectGraceMs = 60 * 1000;
const maxPeople = 100;

function timestamp(value: number) {
  return Number.isSafeInteger(value) && value >= 0 && value <= 8_640_000_000_000_000;
}

export function meetingDuration(startedAtMs: number, nowMs: number) {
  if (!timestamp(startedAtMs) || !timestamp(nowMs) || startedAtMs > nowMs) return "invalid_time";
  return nowMs - startedAtMs >= durationMs ? "meeting_expired" : "ok";
}

// The caller counts distinct people, including the host and all live holds.
export function capacityEligibility(occupied: number) {
  if (!Number.isSafeInteger(occupied) || occupied < 0) return "invalid_count";
  if (occupied > maxPeople) return "over_capacity";
  return occupied === maxPeople ? "capacity_full" : "ok";
}

type MeetingState = "scheduled" | "created" | "waiting" | "active" | "ending" | "ended" | "expired";

// This checks edges only. Commands must separately check actor, time and revision.
export function meetingTransition(from: MeetingState, to: MeetingState) {
  switch (from) {
    case "scheduled":
    case "created":
      if (to === "waiting" || to === "expired") return "ok";
      break;
    case "waiting":
      if (to === "active" || to === "expired") return "ok";
      break;
    case "active":
      if (to === "ending" || to === "expired") return "ok";
      break;
    case "ending":
      if (to === "ended") return "ok";
      break;
  }
  return "invalid_transition";
}

type Room = Readonly<{
  roomId: string;
  hostParticipantId: string;
  hostConnected: boolean;
  state: MeetingState;
  startedAtMs: number | null;
  locked: boolean;
}>;

type Role = "host" | "anonymousHost" | "coHost" | "participant" | "guest";
type ParticipantState =
  | "requested"
  | "waiting"
  | "approved"
  | "admitted"
  | "connected"
  | "reconnecting"
  | "rejected"
  | "removed"
  | "left";

export type Membership = Readonly<{
  roomId: string;
  participantId: string;
  role: Role;
  state: ParticipantState;
}>;

type Invitation = Readonly<{ roomId: string; expiresAtMs: number; revoked: boolean }>;

function fields(value: object, ...keys: string[]) {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

function validId(value: string) {
  return typeof value === "string" && value.length > 0 && value.trim() === value;
}

function membershipScope(member: Membership, roomId: string) {
  if (!fields(member, "roomId", "participantId", "role", "state") || !validId(member.participantId))
    return "invalid_membership";
  if (!validId(roomId) || member.roomId !== roomId) return "wrong_room";
  if (member.state === "removed") return "removed";
  switch (member.role) {
    case "host":
    case "anonymousHost":
    case "coHost":
    case "participant":
    case "guest":
      return "ok";
    default:
      return "unknown_role";
  }
}

export function corePermission(actor: Membership, roomId: string, action: string) {
  const scope = membershipScope(actor, roomId);
  if (scope !== "ok") return scope;
  if (actor.state !== "connected") return "not_connected";
  switch (action) {
    case "publishOwnCamera":
    case "publishOwnMicrophone":
    case "shareOwnScreen":
    case "sendChat":
      return "ok";
    case "admit":
    case "reject":
    case "remove":
    case "lock":
      return actor.role === "host" || actor.role === "anonymousHost" || actor.role === "coHost"
        ? "ok"
        : "forbidden";
    case "end":
      return actor.role === "host" || actor.role === "anonymousHost" ? "ok" : "forbidden";
    case "promoteCoHost":
    case "transferHost":
      return actor.role === "host" ? "ok" : "forbidden";
    default:
      return "forbidden";
  }
}

function activeRoom(room: Room, nowMs: number) {
  if (
    !fields(
      room,
      "roomId",
      "hostParticipantId",
      "hostConnected",
      "state",
      "startedAtMs",
      "locked",
    ) ||
    !validId(room.roomId) ||
    !validId(room.hostParticipantId) ||
    typeof room.hostConnected !== "boolean" ||
    typeof room.locked !== "boolean"
  )
    return "invalid_room";
  if (room.state !== "active") return "not_active";
  if (room.startedAtMs === null) return "invalid_time";
  return meetingDuration(room.startedAtMs, nowMs);
}

function matchesOwnership(room: Room, member: Membership) {
  const hasHostRole = member.role === "host" || member.role === "anonymousHost";
  return hasHostRole === (member.participantId === room.hostParticipantId);
}

export function waitingRoomAdmission(
  room: Room,
  approver: Membership,
  applicant: Membership,
  invitation: Invitation,
  occupied: number,
  nowMs: number,
) {
  const active = activeRoom(room, nowMs);
  if (active !== "ok") return active;
  const permission = corePermission(approver, room.roomId, "admit");
  if (permission !== "ok") return permission;
  if (!room.hostConnected) return "host_absent";
  if (!matchesOwnership(room, approver)) return "invalid_membership";
  const scope = membershipScope(applicant, room.roomId);
  if (scope !== "ok") return scope;
  if (applicant.state !== "waiting") return "not_waiting";
  if (
    !matchesOwnership(room, applicant) ||
    applicant.participantId === approver.participantId ||
    (applicant.role !== "guest" && applicant.role !== "participant")
  )
    return "invalid_membership";
  if (room.locked) return "locked";
  if (
    !fields(invitation, "roomId", "expiresAtMs", "revoked") ||
    !timestamp(invitation.expiresAtMs) ||
    typeof invitation.revoked !== "boolean"
  )
    return "invalid_invitation";
  if (invitation.roomId !== room.roomId) return "wrong_room";
  if (invitation.revoked) return "invitation_revoked";
  if (nowMs >= invitation.expiresAtMs) return "invitation_expired";
  if (occupied === 0 || (approver.role === "coHost" && occupied === 1)) return "invalid_count";
  return capacityEligibility(occupied);
}

// Only for the same retained seat and previously authorized device. A lock
// blocks new admissions. It does not evict members during a network interruption.
export function reconnectEligibility(
  room: Room,
  member: Membership,
  disconnectedAtMs: number,
  nowMs: number,
) {
  const active = activeRoom(room, nowMs);
  if (active !== "ok") return active;
  const scope = membershipScope(member, room.roomId);
  if (scope !== "ok") return scope;
  if (member.state !== "reconnecting") return "not_reconnecting";
  if (
    !matchesOwnership(room, member) ||
    (member.participantId === room.hostParticipantId && room.hostConnected)
  )
    return "invalid_membership";
  if (
    !timestamp(disconnectedAtMs) ||
    room.startedAtMs === null ||
    disconnectedAtMs < room.startedAtMs ||
    disconnectedAtMs > nowMs
  )
    return "invalid_time";
  return nowMs - disconnectedAtMs >= reconnectGraceMs ? "grace_expired" : "ok";
}
