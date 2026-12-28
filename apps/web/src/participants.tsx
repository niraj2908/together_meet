import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Control, Person, Snapshot } from "@together/contracts";
import { Icon, PasswordField } from "./account-ui.tsx";
import { Assignment, Breakouts, type RoomCommand } from "./breakouts.tsx";

export const time = (ms: number) =>
  new Date(ms).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
function Remaining({ until, now, caption }: { until: number; now: number; caption: string }) {
  const left = until - now;
  const exact = new Date(until);
  return (
    <time dateTime={exact.toISOString()} title={exact.toLocaleString()}>
      {caption}{" "}
      {left <= 0
        ? "checking status…"
        : left < 60000
          ? "in under a minute"
          : left === 60000
            ? "in a minute"
            : `in ${Math.ceil(left / 60000)} minutes`}
      <span className="srOnly"> · {exact.toLocaleString()}</span>
    </time>
  );
}
const names = {
  anonymousHost: "Restricted host",
  host: "Host",
  guest: "Guest",
  participant: "Member",
  coHost: "Co-host",
};
function label(p: Person) {
  return (
    p.name ??
    (p.role === "anonymousHost" || p.role === "host"
      ? "Meeting host"
      : `Member ${p.id.slice(0, 5).toUpperCase()}`)
  );
}
type Choice = {
  op: Control;
  title: string;
  description: string;
  target?: Person;
  group?: string;
  source: Snapshot;
};
function Decision({
  choice,
  cancel,
  confirm,
}: {
  choice: Choice;
  cancel: () => void;
  confirm: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={cancel}
      className="securityDialog"
      aria-labelledby="choice"
      aria-describedby="consequence"
    >
      <div className="dialogTitle">
        <span className="glass">
          <Icon name="shield" />
        </span>
        <h2 id="choice">
          {choice.title}
          {choice.target && (
            <>
              {" "}
              · <bdi>{label(choice.target)}</bdi>
            </>
          )}
          ?
        </h2>
      </div>
      <p id="consequence">{choice.description}</p>
      <div className="dialogActions">
        <button type="button" className="cancel settingAction" onClick={cancel}>
          Cancel
        </button>
        <button
          type="button"
          data-danger={[
            "leave",
            "reject",
            "remove",
            "demote",
            "transfer-offer",
            "group-close",
            "group-close-all",
          ].includes(choice.op)}
          className="primary"
          onClick={confirm}
        >
          {choice.title}
        </button>
      </div>
    </dialog>
  );
}
type Props = {
  renew: (base: Snapshot, password?: string) => Promise<string>;
  data: Snapshot;
  busy: boolean;
  command: RoomCommand;
  children: ReactNode;
  feedback: ReactNode;
  message: string;
};
function PasswordCheck({
  data,
  busy,
  renew,
  cancel,
}: Pick<Props, "data" | "busy" | "renew"> & { cancel: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      className="securityDialog"
      ref={ref}
      aria-labelledby="proof-title"
      aria-describedby="proof-scope"
      onCancel={(e) => {
        if (submitting) e.preventDefault();
        else cancel();
      }}
    >
      <h2 id="proof-title">Confirm your password</h2>
      <p id="proof-scope">
        Confirm for up to five minutes in this meeting. Pending role offers involving you will
        close. Your role won’t change.
      </p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy || !password.current?.value) return;
          const value = password.current.value;
          password.current.value = "";
          setError("");
          setSubmitting(true);
          const problem = await renew(data, value);
          setSubmitting(false);
          if (!problem) cancel();
          else {
            setError(problem);
            password.current?.focus();
          }
        }}
      >
        <PasswordField
          inputRef={password}
          name="meetingPassword"
          label="Current password"
          problem={error}
        />
        <div className="dialogActions">
          <button
            type="button"
            className="cancel settingAction"
            disabled={submitting}
            onClick={cancel}
          >
            Cancel
          </button>
          <button type="submit" className="primary" disabled={busy}>
            {submitting ? "Checking…" : busy ? "Waiting for connection…" : "Confirm"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
export function Participants({ data, busy, command, children, message, feedback, renew }: Props) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    title.current?.focus({ preventScroll: true });
  }, []);
  const [choice, setChoice] = useState<Choice | null>(null);
  const [checking, setChecking] = useState<Pick<Snapshot, "version" | "revision"> | null>(null);
  const { renewBy, proofUntil } = data.continuity ?? {};
  const idleSoon = renewBy != null && renewBy - data.now <= 300000;
  const finalCutoff =
    data.continuity &&
    !renewBy &&
    data.role !== "anonymousHost" &&
    data.until < data.deadline &&
    data.until - data.now <= 300000;
  const proofDue =
    proofUntil != null && proofUntil - data.now <= 30000 && !data.offer && !data.transfer;
  const owner = data.role === "host" || data.role === "anonymousHost";
  const moderator = owner || data.role === "coHost";
  const entrants = data.people.filter(
    (p) => p.state === "waiting" || p.state === "approved" || p.state === "admitted",
  );
  const waiting = entrants.filter((p) => p.state === "waiting");
  const joined = data.people.filter((p) => p.state === "connected" || p.state === "reconnecting");
  const canAdmit = moderator && data.present && !data.locked;
  const transfer = data.transfer;
  const peer = transfer && joined.find((p) => p.id === transfer.peer);
  const currentChoice =
    choice &&
    choice.source.version === data.version &&
    choice.source.revision === data.revision &&
    choice.source.transfer?.id === transfer?.id &&
    (!choice.target ||
      data.people.some(
        (p) =>
          p.id === choice.target?.id &&
          p.revision === choice.target.revision &&
          p.eligible === choice.target.eligible,
      ));
  useEffect(() => {
    if (!currentChoice) setChoice(null);
  }, [currentChoice]);
  const ask = (op: Control, title: string, description: string, target?: Person) =>
    setChoice({ op, title, description, source: data, ...(target ? { target } : {}) });
  const soon = data.deadline - data.now <= 300000;
  const stay =
    (data.role === "guest" || data.role === "anonymousHost") && data.until < data.deadline;
  const render = (p: Person) => {
    const self = data.self === p.id;
    const inQueue = p.state !== "connected" && p.state !== "reconnecting";
    return (
      <li
        key={p.id}
        className="person"
        data-assignable={
          !!data.groups?.length &&
          (p.role === "participant" || p.role === "guest") &&
          p.state === "connected"
        }
      >
        <span className="avatar" data-guest={p.role === "guest"} aria-hidden="true">
          <Icon
            name={
              p.role === "host" || p.role === "anonymousHost" || p.role === "coHost"
                ? "shield"
                : "user"
            }
          />
        </span>
        <div className="identity">
          <strong>
            <bdi>{label(p)}</bdi>
            {self && " (you)"}
          </strong>
          <p>
            {names[p.role]}
            {p.role === "guest"
              ? " · Self-declared"
              : p.role === "participant"
                ? " · Registered"
                : ""}
            {p.state === "reconnecting"
              ? " · Reconnecting"
              : p.state === "approved"
                ? " · Approved"
                : p.state === "admitted"
                  ? " · Connecting"
                  : ""}
          </p>
          {p.group && (
            <p>
              {p.inside ? "In" : "Assigned to"}{" "}
              <bdi>{data.groups?.find((g) => g.id === p.group)?.name}</bdi>
            </p>
          )}
        </div>
        {moderator && !self && (
          <div className="rowTools">
            {!!data.groups?.length &&
              p.state === "connected" &&
              (p.role === "participant" || p.role === "guest") && (
                <Assignment
                  key={p.revision}
                  data={data}
                  person={p}
                  label={label(p)}
                  command={command}
                  busy={busy || !!transfer || !data.present}
                />
              )}
            {p.state === "waiting" && canAdmit && (
              <button
                type="button"
                className="admit"
                disabled={busy}
                onClick={() => command("admit", p)}
              >
                Admit
              </button>
            )}
            {inQueue && p.state !== "admitted" && data.present && (
              <button
                type="button"
                className="stop"
                disabled={busy}
                onClick={() =>
                  ask(
                    "reject",
                    "Reject",
                    "This request will close. A new request would need your approval.",
                    p,
                  )
                }
              >
                Reject
              </button>
            )}
            {p.eligible && p.role === "participant" && data.role === "host" && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  ask(
                    "offer",
                    "Invite co-host",
                    "They can admit, reject, lock and remove ordinary participants after accepting.",
                    p,
                  )
                }
              >
                Invite co-host
              </button>
            )}
            {p.role === "coHost" && p.eligible && data.role === "host" && !transfer && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  ask(
                    "transfer-offer",
                    "Transfer ownership",
                    "If they accept, they can manage invitations and end this meeting. You’ll become a participant. Your pending approvals will be cleared. The current invitation stays valid.",
                    p,
                  )
                }
              >
                Transfer ownership
              </button>
            )}
            {p.role === "coHost" && data.role === "host" && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  ask(
                    "demote",
                    "Demote",
                    "This removes moderation access and cancels outstanding approvals by this co-host.",
                    p,
                  )
                }
              >
                Demote
              </button>
            )}
            {!inQueue && (p.role === "guest" || p.role === "participant") && (
              <button
                type="button"
                className="stop"
                disabled={busy}
                onClick={() =>
                  ask(
                    "remove",
                    "Remove",
                    "This identity will lose access to the meeting immediately.",
                    p,
                  )
                }
              >
                Remove
              </button>
            )}
          </div>
        )}
      </li>
    );
  };
  return (
    <main className="liveRoom">
      <div className="roomIntro">
        <div>
          <p className="kicker">
            <Icon name="clock" />
            Meeting ends at{" "}
            <time
              dateTime={new Date(data.deadline).toISOString()}
              title={new Date(data.deadline).toLocaleString()}
            >
              {time(data.deadline)}
              <span className="srOnly"> · {new Date(data.deadline).toLocaleString()}</span>
            </time>
          </p>
          <h1 ref={title} tabIndex={-1}>
            Meeting room
          </h1>
          <p className="roomNote">Control connection only. Audio and video are unavailable.</p>
        </div>
        <div className="roomButtons">
          {moderator && (!data.locked || data.present) && (
            <button
              type="button"
              className="outline"
              disabled={busy}
              onClick={() =>
                data.locked
                  ? command("unlock")
                  : ask(
                      "lock",
                      "Lock meeting",
                      "Block new requests and return unredeemed approvals to the waiting room.",
                    )
              }
            >
              <Icon name="lock" />
              {data.locked ? "Unlock meeting" : "Lock meeting"}
            </button>
          )}
          {!owner && (
            <button
              type="button"
              className="outline stop"
              disabled={busy}
              onClick={() =>
                ask("leave", "Leave meeting", "You’ll need to request entry again to return.")
              }
            >
              Leave meeting
            </button>
          )}
        </div>
      </div>
      <div className="roomNotice" role="status">
        {message} {soon && "Meeting ending soon."}{" "}
        {stay && data.until - data.now < 120000 && "Access expires soon. Confirm to stay."}
        {idleSoon && " Your sign-in expires soon. Stay signed in to continue."}
        {idleSoon &&
          (transfer || data.offer) &&
          " Renewing closes pending role offers involving you."}
        {finalCutoff &&
          " Your session is ending. You’ll need to sign in again. This access can’t be extended."}
      </div>
      {feedback}
      {idleSoon && (
        <div className="roomButtons">
          <button
            type="button"
            disabled={busy}
            className="primary"
            onClick={() => void renew(data)}
          >
            Stay signed in
          </button>
        </div>
      )}
      {checking &&
        proofDue &&
        checking.revision === data.revision &&
        checking.version === data.version && (
          <PasswordCheck data={data} busy={busy} renew={renew} cancel={() => setChecking(null)} />
        )}
      {transfer && peer && (
        <section aria-labelledby="ownership-title" className="queue">
          <h2 id="ownership-title">{owner ? "Awaiting acceptance" : "Become the host?"}</h2>
          <p>
            {owner ? (
              <>
                You’re still the host until <bdi>{label(peer)}</bdi> accepts.{" "}
              </>
            ) : (
              "The host wants you to take over this meeting. "
            )}
            <Remaining caption="Offer expires" until={transfer.until} now={data.now} />.
          </p>
          <div className="roomButtons">
            {owner ? (
              <button
                type="button"
                className="outline"
                disabled={busy}
                onClick={() => command("transfer-cancel", undefined, data)}
              >
                Cancel transfer
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="primary"
                  disabled={busy}
                  onClick={() =>
                    ask(
                      "transfer-accept",
                      "Accept ownership",
                      "You’ll manage invitations and decide when to end the meeting. The current host becomes a participant. The meeting deadline and current invitation stay the same.",
                    )
                  }
                >
                  Accept ownership
                </button>
                <button
                  type="button"
                  className="outline"
                  disabled={busy}
                  onClick={() => command("transfer-decline", undefined, data)}
                >
                  Decline transfer
                </button>
              </>
            )}
          </div>
        </section>
      )}
      <div className="roomColumns">
        <div className="lists">
          <Breakouts
            data={data}
            busy={busy}
            command={command}
            confirm={(op, title, description, group) =>
              setChoice({ op, title, description, source: data, ...(group ? { group } : {}) })
            }
          />
          {moderator && (
            <section aria-labelledby="waiting-heading" className="queue">
              <div className="roomTitle">
                <h2 id="waiting-heading">
                  Waiting room <span>{entrants.length}</span>
                </h2>
                {waiting.length > 1 && canAdmit && (
                  <button
                    type="button"
                    className="textAction"
                    disabled={busy}
                    onClick={() =>
                      ask(
                        "all",
                        "Admit all",
                        "Approve eligible requests in order until all remaining seats are taken.",
                      )
                    }
                  >
                    Admit all
                  </button>
                )}
              </div>
              {entrants.length ? (
                <ul>{entrants.map(render)}</ul>
              ) : (
                <p className="empty">No one is waiting to join.</p>
              )}
            </section>
          )}
          <section aria-labelledby="participants-heading">
            <div className="roomTitle">
              <h2 id="participants-heading">
                {data.placement
                  ? data.placement.inside
                    ? "In this breakout"
                    : "Awaiting entry"
                  : data.groups?.length
                    ? "All participants"
                    : "Participants"}{" "}
                <span>{data.count}</span>
              </h2>
            </div>
            <ul>{joined.map(render)}</ul>
          </section>
        </div>
        <aside>
          <div className="roomTitle">
            <h2>Meeting details</h2>
          </div>
          <div className="roomFacts">
            <p>
              <Icon name={data.locked ? "lock" : "shield"} />
              {data.locked ? "Meeting locked" : "Open to requests"}
            </p>
            <p>
              <Icon name="user" />
              {names[data.role]}
            </p>
            <p>
              <Icon name="clock" />
              <Remaining caption="Access ends" until={data.until} now={data.now} />
            </p>
          </div>
          {proofDue && (
            <>
              <p>
                Changing host or co-host requires both people to confirm their passwords within five
                minutes.
              </p>
              <button
                type="button"
                className="outline"
                disabled={busy}
                onClick={() => setChecking({ revision: data.revision, version: data.version })}
              >
                Confirm password
              </button>
            </>
          )}
          {!data.present && (
            <p className="notice">The host is reconnecting. Admissions are paused.</p>
          )}
          {stay && data.until - data.now < 120000 && (
            <button
              type="button"
              className="outline"
              disabled={busy}
              onClick={() => command("stay")}
            >
              Stay in meeting
            </button>
          )}
          {data.offer && (
            <button
              type="button"
              className="outline"
              disabled={busy}
              onClick={() =>
                ask(
                  "accept",
                  "Accept co-host",
                  "Accept moderation responsibilities for this meeting.",
                )
              }
            >
              Accept co-host
            </button>
          )}
          {children}
        </aside>
      </div>
      {choice && currentChoice && !busy && (
        <Decision
          choice={choice}
          cancel={() => setChoice(null)}
          confirm={() => {
            setChoice(null);
            command(
              choice.op,
              choice.target,
              choice.source,
              choice.group ? { group: choice.group } : undefined,
            );
          }}
        />
      )}
    </main>
  );
}
export { Remaining };
