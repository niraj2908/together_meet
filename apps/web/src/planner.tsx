import { useEffect, useEffectEvent, useRef, useState, type FormEvent } from "react";
import {
  canonicalEmail,
  groupCode,
  instants,
  localMinute,
  planInput,
  plannerPath,
  planResult,
  validZone,
  type Agenda,
  type Plan,
  type PlanAction,
  type PlanInput,
  type Template,
  type Issued,
  type Snapshot,
} from "@together/contracts";
import { InvitationQR } from "./invitation-qr.tsx";
import "./planner.css";

type Draft = {
  title: string;
  zone: string;
  time: string;
  date: string;
  type: "meeting" | "template";
  source?: Plan | Template;
};
const when = (ms: number, zone: string) =>
  new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: zone,
  }).format(ms);
const stamp = (s: Plan | Template) => ({ id: s.id, version: String(s.version) });
const problems = {
  stale: "This changed in another tab. Refresh before trying again.",
  replayed: "This request was already handled. Refresh to check the result.",
  limited: "Limit reached. Check your saved items or try again later.",
  occupied: "End your current meeting before starting another.",
  invalid_time: "Check the time. Schedule within 90 days and start during the 15-minute window.",
  unavailable_item: "This item is unavailable. Refresh to check your access.",
  bad_request: "Check your entries and try again.",
};
function Delivery({ value }: { value: Issued }) {
  const [message, setMessage] = useState("");
  const link = value.reference ? `${location.origin}/join#${value.reference}` : "";
  const code = value.code && groupCode(value.code);
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setMessage("Copied.");
    } catch {
      setMessage("Select the text and copy it manually.");
    }
  };
  return (
    <section className="delivery" aria-label="Invitation ready">
      <strong>Local invitation · no email sent</strong>
      {link && (
        <>
          <label>
            Private link
            <input
              readOnly
              value={link}
              autoComplete="off"
              onFocus={(e) => e.currentTarget.select()}
            />
          </label>
          <button className="textAction" type="button" onClick={() => void copy(link)}>
            Copy link
          </button>
          <InvitationQR link={link} />
          <p>
            Save the link before closing. It can’t be retrieved here. Requests close by{" "}
            {new Date(value.expires).toLocaleString()} or earlier if the room closes.
          </p>
        </>
      )}
      {code && value.codeUntil && (
        <>
          <strong className="code">{code}</strong>
          <button className="textAction" type="button" onClick={() => void copy(code)}>
            Copy code
          </button>
          <p>Code expires by {new Date(value.codeUntil).toLocaleString()}.</p>
        </>
      )}
      <span role="status">{message}</span>
    </section>
  );
}

type Props = {
  csrf: string;
  live: Snapshot | null;
  close: () => void;
  start: (room: string) => void;
  expire: () => void;
};
export default function Planner({ csrf, live, close, start, expire }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const pending = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [agenda, setAgenda] = useState<Agenda | null>(null);
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Plan | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [offset, setOffset] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [recipient, setRecipient] = useState("");
  const [issued, setIssued] = useState<Issued | null>(null);
  const [confirm, setConfirm] = useState<{ op: PlanAction; label: string; body: PlanInput } | null>(
    null,
  );
  const [uncertain, setUncertain] = useState(false);
  const times =
    draft?.type === "meeting" ? instants(`${draft.date}T${draft.time}`, draft.zone) : [];
  const scope = live?.audience ?? selected?.scope ?? "none";
  const room = live
    ? { id: live.room, version: String(live.version) }
    : selected
      ? stamp(selected)
      : null;

  function reset() {
    setError("");
    setNotice("");
    setDraft(null);
    setOffset("");
    setIssued(null);
    setRecipient("");
    setConfirm(null);
  }
  async function run(op: PlanAction, body: PlanInput = {}) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    const timeout = setTimeout(() => controller.abort(), 9000);
    setBusy(true);
    setError("");
    setNotice("");
    setConfirm(null);
    if (op !== "inspect") setIssued(null);
    const post = async (action: PlanAction, input: PlanInput) => {
      if (!planInput(action, input)) throw new Error();
      const response = await fetch(plannerPath + action, {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": csrf },
        signal: controller.signal,
        mode: "same-origin",
        credentials: "same-origin",
        redirect: "error",
        cache: "no-store",
        body: JSON.stringify(input),
      });
      const result: unknown = await response.json();
      if (
        pending.current !== controller ||
        !planResult(action, result) ||
        response.ok === "error" in result
      )
        throw new Error();
      return result;
    };
    try {
      const result = await post(
        op,
        op === "list" || op === "inspect" ? body : { ...body, key: crypto.randomUUID() },
      );
      if ("error" in result) {
        if (result.error === "expired" || result.error === "forbidden") return expire();
        if (result.error === "unavailable") throw new Error();
        setError(problems[result.error]);
        return;
      }
      setUncertain(false);
      if (result.kind === "started") {
        start(result.room);
        return;
      }
      if (result.kind === "agenda") {
        reset();
        setSelected(null);
        setAgenda(result);
        setPage(Number(body.page));
        return;
      }
      if (result.kind === "detail") {
        reset();
        setSelected(result.item);
        return;
      }
      reset();
      if (result.kind === "issued") {
        setIssued(result);
        if (selected)
          setSelected({
            ...selected,
            version: result.version,
            scope: op === "target" ? "target" : "general",
          });
        setNotice(
          op === "target"
            ? "Only the assigned verified account can request entry. Delivery and eligibility are not confirmed."
            : "Invitation ready.",
        );
      } else if (op === "unpublish" && selected) {
        const updated = await post("inspect", { id: selected.id });
        if ("error" in updated || updated.kind !== "detail") throw new Error();
        setSelected(updated.item);
        setNotice("Invitations revoked.");
      } else if (live && op === "unpublish") {
        close();
      } else {
        setSelected(null);
        const updated = await post("list", { page: "0" });
        if ("error" in updated || updated.kind !== "agenda") throw new Error();
        setPage(0);
        setAgenda(updated);
        setNotice(
          op === "cancel" ? "Meeting cancelled." : op === "delete" ? "Template deleted." : "Saved.",
        );
      }
    } catch {
      if (pending.current !== controller) return;
      setUncertain(true);
      setError("Connection interrupted. Check the latest state before repeating any action.");
    } finally {
      clearTimeout(timeout);
      if (pending.current === controller) {
        pending.current = null;
        setBusy(false);
      }
    }
  }
  const open = useEffectEvent(() => {
    if (!live) void run("list", { page: "0" });
  });
  useEffect(() => {
    const panel = dialog.current;
    panel?.showModal();
    open();
    return () => {
      pending.current?.abort();
      pending.current = null;
      panel?.close();
    };
  }, []);
  const heading = confirm
    ? confirm.label
    : draft
      ? draft.type === "meeting"
        ? draft.source
          ? "Reschedule meeting"
          : "Schedule meeting"
        : draft.source
          ? "Edit template"
          : "New template"
      : live
        ? "Targeted invitations"
        : selected
          ? selected.title
          : "Meeting planner";
  useEffect(() => {
    if (heading) title.current?.focus();
  }, [heading]);
  function edit(type: Draft["type"], item?: Plan | Template, copy = false) {
    reset();
    const zone = item?.zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
    const local = localMinute(
      item && "at" in item ? item.at : (agenda?.now ?? Date.now()) + 3600000,
      zone,
    );
    setDraft({
      type,
      title: item?.title ?? "",
      zone,
      time: item && "time" in item ? item.time : local.slice(11),
      date: local.slice(0, 10),
      ...(item && !copy ? { source: item } : {}),
    });
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!draft || pending.current) return;
    const { source, type, title, zone, date, time } = draft;
    const op = type === "meeting" ? (source ? "reschedule" : "schedule") : source ? "edit" : "save";
    const input = {
      title: title.trim(),
      zone,
      ...(source ? stamp(source) : {}),
      ...(type === "template"
        ? { time }
        : { local: `${date}T${time}`, at: times.length === 1 ? String(times[0]) : offset }),
    };
    if (!planInput(op, { ...input, key: crypto.randomUUID() })) {
      setError(
        !validZone(zone)
          ? "Enter an IANA time zone such as Asia/Kolkata."
          : type === "meeting" && !times.length
            ? "This local time does not exist. Check the date and daylight saving change."
            : "Use a visible title, valid time and explicit clock occurrence.",
      );
      return;
    }
    void run(op, input);
  }
  function ask(op: PlanAction, label: string, body: PlanInput) {
    setError("");
    setNotice("");
    setIssued(null);
    setConfirm({ op, label, body });
  }
  const list = (index = page) => void run("list", { page: String(index) });
  return (
    <dialog
      ref={dialog}
      className="securityDialog planner"
      aria-labelledby="plannerHeading"
      onCancel={(e) => {
        if (busy) e.preventDefault();
        else close();
      }}
    >
      <div className="dialogTitle">
        <h2 ref={title} id="plannerHeading" tabIndex={-1}>
          {heading}
        </h2>
        <button type="button" className="textAction" disabled={busy} onClick={close}>
          Close
        </button>
      </div>
      <p role="status">{busy ? "Updating…" : notice}</p>
      {error && (
        <p role="alert" className="authError">
          {error}
        </p>
      )}
      {!live && (
        <button className="textAction" type="button" disabled={busy} onClick={() => list()}>
          Refresh planner
        </button>
      )}
      <fieldset disabled={busy || uncertain}>
        {confirm ? (
          <>
            <p>
              {confirm.op === "delete"
                ? "This removes the template. Scheduled meetings stay unchanged."
                : "Current links, codes and pending requests will be invalidated."}
            </p>
            <div className="roomButtons">
              <button type="button" className="outline" onClick={() => setConfirm(null)}>
                Go back
              </button>
              <button
                type="button"
                className="primary"
                data-danger="true"
                onClick={() => void run(confirm.op, confirm.body)}
              >
                Confirm
              </button>
            </div>
          </>
        ) : draft ? (
          <form onSubmit={submit} autoComplete="off">
            <label>
              Title
              <input
                required
                id="planTitle"
                maxLength={80}
                value={draft.title}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              />
            </label>
            <p>Use a neutral title. Leave out names and confidential details.</p>
            {draft.type === "meeting" && (
              <label>
                Date
                <input
                  type="date"
                  required
                  value={draft.date}
                  onChange={(e) => {
                    setOffset("");
                    setDraft({ ...draft, date: e.target.value });
                  }}
                />
              </label>
            )}
            <label>
              Local time
              <input
                type="time"
                required
                value={draft.time}
                onChange={(e) => {
                  setOffset("");
                  setDraft({ ...draft, time: e.target.value });
                }}
              />
            </label>
            <label>
              Time zone
              <input
                required
                id="planZone"
                maxLength={64}
                list="zones"
                value={draft.zone}
                onChange={(e) => {
                  setOffset("");
                  setDraft({ ...draft, zone: e.target.value });
                }}
              />
            </label>
            <datalist id="zones">
              {["UTC", ...(Intl.supportedValuesOf?.("timeZone") ?? ["Asia/Kolkata"])].map((z) => (
                <option key={z} value={z} />
              ))}
            </datalist>
            {times.length > 1 && (
              <label>
                This time occurs twice. Choose the UTC instant
                <select required value={offset} onChange={(e) => setOffset(e.target.value)}>
                  <option value="">Choose occurrence</option>
                  {times.map((t) => (
                    <option key={t} value={t}>
                      {new Date(t).toISOString()}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {draft.type === "meeting" && (
              <p>
                Within 90 days · 40 minutes from start.{" "}
                {draft.source && "Saving revokes existing invitations."}
              </p>
            )}
            <div className="roomButtons">
              <button type="button" className="outline" onClick={reset}>
                Back
              </button>
              <button type="submit" className="primary">
                Save {draft.type}
              </button>
            </div>
          </form>
        ) : room ? (
          <section>
            {selected && (
              <>
                <p>
                  {when(selected.at, selected.zone)} · {selected.zone}
                </p>
                <p>
                  Lobby opens 10 minutes early. Start at the scheduled time and before{" "}
                  {when(selected.at + 900000, selected.zone)}. Waiting requests last five minutes at
                  most.
                </p>
                <div className="roomButtons">
                  <button type="button" className="outline" onClick={() => list()}>
                    All meetings
                  </button>
                  <button
                    type="button"
                    className="textAction"
                    onClick={() => void run("inspect", { id: selected.id })}
                  >
                    Check status
                  </button>
                  {selected.phase === "ready" && (
                    <button
                      type="button"
                      className="primary"
                      onClick={() => void run("launch", room)}
                    >
                      Start meeting
                    </button>
                  )}
                  {selected.phase === "scheduled" && (
                    <button
                      type="button"
                      className="outline"
                      onClick={() => edit("meeting", selected)}
                    >
                      Reschedule
                    </button>
                  )}
                  <button
                    type="button"
                    className="textAction stop"
                    onClick={() => ask("cancel", "Cancel meeting?", room)}
                  >
                    Cancel meeting
                  </button>
                </div>
              </>
            )}
            <h3>Invitations</h3>
            <p>
              Local only. Anyone with a general link can ask to join. Targeted links require a
              verified account. Reissuing to the same recipient replaces their previous link.
            </p>
            {issued && (!live || issued.version >= live.version) && <Delivery value={issued} />}
            {scope !== "none" && (
              <button
                className="textAction stop"
                type="button"
                onClick={() => ask("unpublish", "Revoke all invitations?", room)}
              >
                Revoke all invitations
              </button>
            )}
            {!live && scope !== "target" && (
              <div className="roomButtons">
                <button
                  type="button"
                  className="outline"
                  onClick={() =>
                    scope === "general"
                      ? ask("publish", "Replace general link?", room)
                      : void run("publish", room)
                  }
                >
                  {scope === "general" ? "Replace general link" : "Create general link"}
                </button>
                {scope === "general" && selected?.phase !== "scheduled" && (
                  <button
                    type="button"
                    className="textAction"
                    onClick={() => void run("code", room)}
                  >
                    Replace short code
                  </button>
                )}
                {selected?.phase === "scheduled" && (
                  <p>
                    Short codes become available when the lobby opens. They last up to ten minutes.
                  </p>
                )}
              </div>
            )}
            {scope !== "general" && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const email = canonicalEmail(recipient);
                  if (!email) {
                    setError("Enter a valid email address.");
                    return;
                  }
                  void run("target", { ...room, recipient: email });
                }}
              >
                <label>
                  Recipient email
                  <input
                    id="planRecipient"
                    type="email"
                    required
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    value={recipient}
                    onChange={(e) => setRecipient(e.target.value)}
                  />
                </label>
                <button className="outline" type="submit">
                  Create targeted link
                </button>
              </form>
            )}
          </section>
        ) : (
          agenda && (
            <>
              <div className="roomButtons">
                <button type="button" className="primary" onClick={() => edit("meeting")}>
                  Schedule meeting
                </button>
                <button type="button" className="outline" onClick={() => edit("template")}>
                  New template
                </button>
              </div>
              <section>
                <h3>Upcoming meetings</h3>
                {!agenda.items.length && <p>No meetings on this page.</p>}
                {agenda.items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="planRow"
                    onClick={() => void run("inspect", { id: item.id })}
                  >
                    <strong>{item.title}</strong>
                    <span>
                      {when(item.at, item.zone)} · {item.zone} · {item.phase}
                    </span>
                  </button>
                ))}
                {page > 0 && (
                  <button type="button" className="textAction" onClick={() => list(page - 1)}>
                    Previous
                  </button>
                )}
                {agenda.items.length === 10 && page < 4 && (
                  <button type="button" className="textAction" onClick={() => list(page + 1)}>
                    Next
                  </button>
                )}
              </section>
              <section>
                <h3>Templates</h3>
                {!agenda.templates.length && <p>Save a title, local time and zone for reuse.</p>}
                {agenda.templates.map((b) => (
                  <div className="planRow" key={b.id}>
                    <strong>{b.title}</strong> {b.time} · {b.zone}
                    <div className="roomButtons">
                      <button
                        type="button"
                        className="textAction"
                        onClick={() => edit("meeting", b, true)}
                      >
                        Use template
                      </button>
                      <button
                        type="button"
                        className="textAction"
                        onClick={() => edit("template", b)}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="textAction"
                        onClick={() => edit("template", b, true)}
                      >
                        Duplicate
                      </button>
                      <button
                        type="button"
                        className="textAction stop"
                        onClick={() => ask("delete", "Delete template?", stamp(b))}
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                ))}
              </section>
            </>
          )
        )}
      </fieldset>
    </dialog>
  );
}
