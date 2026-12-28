import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  controlEvent,
  controlPath,
  type Control,
  type ControlBody,
  type Person,
  type Snapshot,
  type Terminal,
  type AuthResult,
  type AuthState,
  type MeetingRenewal,
} from "@together/contracts";

export async function sendControl(
  op: Control,
  input: ControlBody,
  csrf: string,
  signal: AbortSignal,
) {
  const response = await fetch(controlPath + op, {
    method: "POST",
    cache: "no-store",
    credentials: "same-origin",
    mode: "same-origin",
    redirect: "error",
    referrerPolicy: "same-origin",
    headers: { "content-type": "application/json", "x-csrf-token": csrf },
    body: JSON.stringify(input),
    signal,
  });
  const data: unknown = await response.json();
  if (!controlEvent(data) || response.ok === "error" in data) throw new Error("invalid_response");
  return data;
}
export function notice(previous: Snapshot | null, next: Snapshot) {
  if (next.outcome.startsWith("bulk:")) {
    const [, accepted, skipped] = next.outcome.split(":");
    return `${accepted} approved. ${skipped} still waiting.`;
  }
  if (!previous) return "";
  if (next.status === "reconnecting") return "Connection interrupted. Restoring your room…";
  if (previous.status === "reconnecting" && next.status === "connected")
    return "Connection restored.";
  if (next.role !== previous.role) {
    if (next.role === "host")
      return "You’re now the host. You can manage invitations and end the meeting.";
    if (previous.role === "host")
      return "Ownership transferred. You’re now a participant and can leave the meeting.";
    return next.role === "coHost" ? "You’re a co-host." : "You’re a participant.";
  }
  if (previous.locked !== next.locked) return next.locked ? "Meeting locked." : "Meeting unlocked.";
  if (next.placement?.id !== previous.placement?.id)
    return next.placement ? "You have a new breakout assignment." : "You’re back in the main room.";
  if (next.placement?.inside && !previous.placement?.inside)
    return "You entered the breakout room.";
  if (next.groups && next.groups.length !== previous.groups?.length)
    return next.groups.length > (previous.groups?.length ?? 0)
      ? "Breakout room created."
      : "Breakout rooms updated.";
  if (next.transfer && next.transfer.id !== previous.transfer?.id)
    return next.role === "host"
      ? "Transfer offered. You’re still the host."
      : "The host has offered you ownership.";
  if (previous.transfer && !next.transfer)
    return previous.transfer.until <= next.now
      ? "Transfer expired. Ownership hasn’t changed."
      : "Transfer closed. Ownership hasn’t changed.";
  if (next.status === "connected" && previous.status !== "connected")
    return previous.status === "reconnecting" ? "Connection restored." : "You’re in the meeting.";
  if (next.count > previous.count) return "Participant joined.";
  if (next.count < previous.count) return "Participant left this roster.";
  const before = new Set(previous.people.filter((p) => p.state === "waiting").map((p) => p.id));
  const count = next.people.filter((p) => p.state === "waiting" && !before.has(p.id)).length;
  return count === 0 ? "" : count === 1 ? "New request to join." : `${count} new requests to join.`;
}

export function delayed(previous: Snapshot, next: Snapshot) {
  return (
    next.version < previous.version || next.revision < previous.revision || next.now < previous.now
  );
}

export function useLive(
  csrf: string,
  restore: boolean,
  expire: () => void,
  guestEntry: boolean,
  rotate: (signal: AbortSignal, input: MeetingRenewal) => Promise<AuthResult>,
  renewed: (previous: string, next: Extract<AuthState, { state: "signed_in" }>) => void,
) {
  const [view, setView] = useState<Snapshot | null>(null);
  const [ended, setEnded] = useState<Terminal["reason"] | null>(null);
  const [checked, setChecked] = useState(!restore);
  const [lost, setLost] = useState(false);
  const [working, setWorking] = useState(false);
  const [reconciling, setReconciling] = useState(false);
  const [message, setMessage] = useState("");
  const current = useRef<Snapshot | null>(null);
  const pending = useRef<AbortController | null>(null);
  const clock = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const retries = useRef(0);
  const tag = useRef("");
  const room = useRef("");
  const mutation = useRef(false);

  function stop() {
    clearTimeout(clock.current);
    pending.current?.abort();
    pending.current = null;
  }
  function schedule(ms: number) {
    clearTimeout(clock.current);
    clock.current = setTimeout(tick, ms);
  }
  function close(reason: Terminal["reason"] | null) {
    stop();
    setReconciling(false);
    setEnded(reason);
    setLost(false);
    setMessage("");
    setChecked(true);
    setWorking(false);
    retries.current = 0;
    current.current = null;
    room.current = "";
    tag.current = "";
    mutation.current = false;
    setView(null);
  }
  async function read(op: Control, body: ControlBody = {}, action = false) {
    if (mutation.current) return;
    stop();
    mutation.current = action;
    if (action) {
      setWorking(true);
      setMessage("");
    }
    const controller = new AbortController();
    pending.current = controller;
    const timeout = setTimeout(() => controller.abort(), op === "watch" ? 9500 : 8000);
    try {
      const event = await sendControl(
        op,
        op === "restore" ? { scope: guestEntry ? "guest" : "host" } : body,
        csrf,
        controller.signal,
      );
      if (pending.current !== controller) return;
      if ("error" in event) {
        if (event.error === "expired" || event.error === "forbidden") {
          close("expired");
          expire();
          return;
        }
        if (event.error === "limited" || event.error === "unavailable") throw new Error();
        if (op === "restore" || op === "sync" || op === "watch") {
          close("expired");
          return;
        }
        setMessage(
          event.error === "capacity_full" && op === "group-create"
            ? "The 20 breakout rooms are in use."
            : event.error === "bad_request" && op.startsWith("group-")
              ? "Choose a different room name."
              : event.error === "capacity_full"
                ? "All seats are taken."
                : event.error === "locked"
                  ? "The meeting is locked."
                  : "That action is no longer available. Checking the latest state.",
        );
        tag.current = "";
        schedule(900);
        return;
      }
      if (event.kind === "terminal") {
        close(event.reason);
        return;
      }
      if (event.kind === "idle") {
        close(null);
        return;
      }
      if (event.kind === "lobby") throw new Error();
      const prev = current.current;
      if (event.kind === "unchanged" && (event.tag !== tag.current || !prev)) throw new Error();
      const data = event.kind === "update" ? event.data : prev;
      if (!data || (room.current && data.room !== room.current)) throw new Error();
      if (prev && data.self !== prev.self) {
        close("expired");
        return;
      }
      const next = event.kind === "unchanged" ? { ...data, now: event.now } : data;
      if (prev && delayed(prev, next)) {
        tag.current = "";
        schedule(350);
        return;
      }
      const update = notice(prev, next);
      if (op === "transfer-cancel") setMessage("Transfer cancelled. You’re still the host.");
      else if (op === "transfer-decline") setMessage("Transfer declined. You’re still a co-host.");
      else if (retries.current) setMessage(update || "Connection restored.");
      else if (update) setMessage(update);
      else if (op.startsWith("group-")) setMessage("Breakout settings updated.");
      else if (action)
        setMessage(
          op === "reject"
            ? "Request rejected."
            : op === "admit"
              ? "Entry approved."
              : op === "remove"
                ? "Participant removed."
                : op === "offer"
                  ? "Co-host invitation sent."
                  : op === "demote"
                    ? "Co-host access removed."
                    : "",
        );
      tag.current = event.tag;
      room.current = data.room;
      current.current = next;
      retries.current = 0;
      setLost(false);
      setChecked(true);
      setView(next);
      setReconciling(false);
      const auto =
        next.status === "reconnecting" ||
        ((next.status === "approved" || next.status === "admitted") && next.now < next.until);
      schedule(auto ? 80 : 180 + Math.random() * 150);
    } catch {
      if (pending.current !== controller) return;
      setLost(true);
      tag.current = "";
      // Only synchronization is retried. The next snapshot resolves ambiguous writes.
      retries.current = Math.min(6, retries.current + 1);
      schedule(Math.min(12000, 500 * 2 ** retries.current) * (0.8 + Math.random() * 0.4));
    } finally {
      clearTimeout(timeout);
      if (pending.current === controller) {
        pending.current = null;
        mutation.current = false;
        setWorking(false);
      }
    }
  }
  async function renew(base: Snapshot, password?: string) {
    if (mutation.current || current.current !== base) return "Room updated. Try again.";
    stop();
    mutation.current = true;
    setWorking(true);
    setMessage("");
    const controller = new AbortController();
    pending.current = controller;
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const result = await rotate(controller.signal, {
        room: base.room,
        self: base.self,
        version: String(base.version),
        revision: String(base.revision),
        ...(password !== undefined ? { currentPassword: password } : {}),
      });
      if (pending.current !== controller) return "";
      if ("error" in result) {
        if (result.error === "forbidden" || result.error === "expired") {
          close("expired");
          expire();
          return "";
        }
        if (result.error === "unavailable") throw new Error();
        const error =
          result.error === "invalid_credentials"
            ? "Check your current password."
            : result.error === "limited"
              ? "Too many attempts. Try again later."
              : "Couldn’t confirm. Check the latest room state and try again.";
        if (!password) setMessage(error);
        return error;
      }
      if (result.state !== "signed_in") throw new Error();
      renewed(csrf, result);
      // The commit fences the old membership revision. Keep actions disabled
      // until the first authoritative projection under the new cookie.
      setReconciling(true);
      setMessage(password ? "Password confirmed for this meeting." : "You’re still signed in.");
    } catch {
      if (pending.current === controller) {
        setLost(true);
        retries.current = 1;
      }
    } finally {
      clearTimeout(timeout);
      if (pending.current === controller) {
        mutation.current = false;
        pending.current = null;
        setWorking(false);
        // Never retry a credential mutation. Resolve uncertain delivery by reading.
        tag.current = "";
        schedule(40);
      }
    }
    return "";
  }
  function command(
    op: Control,
    target?: Person,
    base = current.current,
    options?: Pick<ControlBody, "group" | "name">,
  ) {
    if (!base || mutation.current) return;
    void read(
      op,
      {
        room: base.room,
        revision: String(base.revision),
        version: String(base.version),
        key: crypto.randomUUID(),
        ...(base.transfer && ["transfer-accept", "transfer-decline", "transfer-cancel"].includes(op)
          ? { transfer: base.transfer.id }
          : {}),
        ...(target ? { target: target.id, expected: String(target.revision) } : {}),
        ...options,
      },
      true,
    );
  }
  const tick = useEffectEvent(() => {
    const state = current.current;
    if (!room.current) {
      void read("restore");
      return;
    }
    if (!state || !tag.current) {
      void read("sync", { room: room.current });
      return;
    }
    if (
      state.status === "approved" ||
      state.status === "admitted" ||
      state.status === "reconnecting"
    ) {
      command(
        state.status === "approved" ? "redeem" : state.status === "admitted" ? "connect" : "resume",
      );
      return;
    }
    void read("watch", { room: room.current, tag: tag.current });
  });
  const resume = useEffectEvent(() => {
    if ((room.current || !checked) && !mutation.current)
      void read(room.current ? "sync" : "restore", room.current ? { room: room.current } : {});
  });
  const start = useEffectEvent(() => {
    if (restore) void read("restore");
  });
  const cleanup = useEffectEvent(stop);
  const restart = useEffectEvent(() => {
    stop();
    schedule(1000);
  });
  useEffect(() => {
    start();
    const wake = () => {
      if (!document.hidden) resume();
    };
    const offline = () => {
      if (room.current) {
        setLost(true);
        retries.current = 1;
        tag.current = "";
        if (!mutation.current) {
          restart();
        }
      }
    };
    window.addEventListener("online", resume);
    window.addEventListener("offline", offline);
    document.addEventListener("visibilitychange", wake);
    return () => {
      cleanup();
      window.removeEventListener("online", resume);
      window.removeEventListener("offline", offline);
      document.removeEventListener("visibilitychange", wake);
    };
  }, []);
  return {
    view,
    ended,
    lost,
    working: working || (reconciling && !lost),
    message,
    checked,
    command,
    renew,
    close,
    open: (ref: string) => {
      if (!current.current) setChecked(false);
      room.current = ref;
      tag.current = "";
      void read("sync", { room: ref });
    },
    retry: () =>
      void read(room.current ? "sync" : "restore", room.current ? { room: room.current } : {}),
  };
}
