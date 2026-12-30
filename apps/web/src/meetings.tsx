import { lazy, Suspense, useEffect, useRef, useState } from "react";
import {
  groupCode,
  meetingPath,
  meetingResult,
  parseLocator,
  type AuthState,
  type Snapshot,
  guestName,
  type Invitation,
  type MeetingAction,
  type MeetingBody,
} from "@together/contracts";
import { BrandBar, Feedback, Icon, call } from "./account-ui.tsx";

import { useLive, sendControl } from "./live.ts";
import { Participants, Remaining, time } from "./participants.tsx";
import { InvitationQR } from "./invitation-qr.tsx";
const Planner = lazy(() =>
  import("./planner.tsx").catch(() => ({
    default: ({ close }: { close: () => void }) => (
      <div role="alert">
        Planner unavailable. Reload to retry.{" "}
        <button type="button" onClick={close}>
          Dismiss
        </button>
      </div>
    ),
  })),
);
const DevicePreview = lazy(() =>
  import("./device-preview.tsx").catch(() => ({
    default: ({ close }: { close: () => void }) => (
      <div role="alert">
        Preview couldn’t load. You can still join.{" "}
        <button type="button" onClick={close}>
          Dismiss
        </button>
      </div>
    ),
  })),
);
function initials(label: string) {
  const words = label.split(" ");
  const parts = words.length > 1 ? [words[0], words.at(-1)] : words;
  const graphemes = typeof Intl.Segmenter === "function" ? new Intl.Segmenter() : null;
  return parts
    .map((word) => {
      if (!word) return "";
      return graphemes?.segment(word).containing(0)?.segment ?? Array.from(word)[0];
    })
    .join("")
    .toLocaleUpperCase();
}

function DeviceCheck({ label, waitingAvatar }: { label: string; waitingAvatar: string }) {
  const [avatar, setAvatar] = useState("");
  return (
    <>
      <button
        type="button"
        className="textAction deviceOpen"
        aria-haspopup="dialog"
        onClick={() => setAvatar(waitingAvatar || initials(label))}
      >
        <Icon name="video" />
        Check camera and mic
      </button>
      {avatar && (
        <Suspense fallback={<span role="status">Loading device preview…</span>}>
          <DevicePreview avatar={avatar} close={() => setAvatar("")} />
        </Suspense>
      )}
    </>
  );
}
type Props = {
  settingsOpen: boolean;
  guestEntry: boolean;
  inRoom: (value: boolean) => void;
  auth: AuthState;
  renewed: (previous: string, next: Extract<AuthState, { state: "signed_in" }>) => void;
  dark: boolean;
  toggle: () => void;
  security: () => void;
  leave: () => void;
  refresh: () => void;
  signingOut: boolean;
  invitation: string | null;
  clear: () => void;
};
const invalid =
  "This invitation is unavailable. Check the link or code, or ask the host for a new one.";

function Share({ invite, host }: { invite: Invitation; host: Snapshot }) {
  const [manual, setManual] = useState("");
  const [message, setMessage] = useState("");
  const [copying, setCopying] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const link = `${location.origin}/join#${invite.reference}`;
  const code = groupCode(invite.code);
  const usable = host.codeUntil !== null && host.codeUntil > host.now;
  async function copy(label: string, value: string) {
    setManual("");
    setMessage("");
    setCopying(true);
    try {
      await navigator.clipboard.writeText(value);
      setMessage(`${label} copied.`);
    } catch {
      setManual(value);
      requestAnimationFrame(() => {
        field.current?.focus();
        field.current?.select();
      });
    } finally {
      setCopying(false);
    }
  }
  return (
    <div className="shareBox">
      <div className="shareLine">
        <strong>Invitation link</strong>
        <button
          className="textAction"
          type="button"
          disabled={copying}
          onClick={() => void copy("Link", link)}
        >
          <Icon name="copy" />
          Copy link
        </button>
      </div>
      {usable && host.codeUntil && (
        <div className="shareLine">
          <div>
            <strong className="code">{code}</strong>
            <p>Code valid until {time(Math.min(host.deadline, host.codeUntil))} at most</p>
          </div>
          <button
            className="textAction"
            type="button"
            disabled={copying}
            onClick={() => void copy("Code", code)}
          >
            <Icon name="copy" />
            Copy code
          </button>
        </div>
      )}
      {!usable && <p>The code has expired. Generate a new invitation to replace it.</p>}
      <button
        type="button"
        className="textAction"
        disabled={copying}
        onClick={() =>
          void copy(
            "Invitation",
            "Request entry on Together Meet (local only)\n" +
              link +
              (usable ? `\nMeeting code: ${code}` : ""),
          )
        }
      >
        <Icon name="copy" />
        Copy invitation text
      </button>
      <InvitationQR link={link} />
      {manual && (
        <label>
          Automatic copy unavailable. Select and copy manually.
          <textarea
            ref={field}
            readOnly
            autoComplete="off"
            value={manual}
            onFocus={(e) => e.currentTarget.select()}
          />
        </label>
      )}
      <span role="status">{message}</span>
    </div>
  );
}

type Confirm = "new" | "end" | "revoke" | "invite";
function ConfirmMeeting({
  mode,
  restricted,
  lobby,
  confirm,
  dismiss,
}: {
  mode: Confirm;
  restricted: boolean;
  lobby: boolean;
  confirm: () => void;
  dismiss: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  const action =
    mode === "new"
      ? "Create lobby"
      : mode === "end"
        ? lobby
          ? "Cancel meeting"
          : "End meeting"
        : mode === "revoke"
          ? "Revoke invitation"
          : "Replace invitation";
  return (
    <dialog className="securityDialog" ref={ref} aria-labelledby="meeting-title" onCancel={dismiss}>
      <div className="dialogTitle">
        <span className="glass">
          <Icon name={mode === "new" ? "video" : "warning"} />
        </span>
        <h2 id="meeting-title">{mode === "new" ? "New meeting" : `${action}?`}</h2>
      </div>
      {mode === "new" ? (
        <>
          <p>
            Invite people to your lobby and start within 10 minutes. Meetings last up to 40 minutes,
            subject to session limits.
          </p>
          {restricted && (
            <p>
              <strong>Restricted hosting</strong> uses a separate anonymous identity for one room on
              this browser. No transfer or recovery. Two creations per hour on this local network.
            </p>
          )}
          <p>
            Links only work in this local environment. People can request entry. Audio and video are
            unavailable.
          </p>
        </>
      ) : (
        <p>
          {mode === "end" ? "This closes the room for everyone. " : ""}All current links and codes
          will stop working and pending requests will be cancelled.
        </p>
      )}
      <div className="dialogActions">
        <button type="button" className="cancel settingAction" onClick={dismiss}>
          Go back
        </button>
        <button type="button" className="primary" data-danger={mode !== "new"} onClick={confirm}>
          {action}
        </button>
      </div>
    </dialog>
  );
}

export default function Meetings({
  auth,
  renewed,
  dark,
  toggle,
  security,
  leave,
  refresh,
  signingOut,
  invitation,
  clear,
  guestEntry,
  inRoom,
  settingsOpen,
}: Props) {
  type Action = MeetingAction | "guest";
  type Input = MeetingBody & { name?: string };
  const live = useLive(
    auth.csrf,
    invitation === null,
    refresh,
    guestEntry,
    (signal, body) => call("meeting-renew", signal, auth.csrf, body),
    renewed,
  );
  const { view, ended, checked } = live;
  const [name, setName] = useState("");
  const [waitingAvatar, setWaitingAvatar] = useState("");
  const [invite, setInvite] = useState<(Invitation & { codeUntil: number | null }) | null>(null);
  const [text, setText] = useState(invitation ? `${location.origin}/join#${invitation}` : "");
  const [error, setError] = useState(invitation === "" ? invalid : "");
  const [dialog, setDialog] = useState<Confirm | null>(null);
  const [planning, setPlanning] = useState<string | null>(null);
  const [busy, setBusy] = useState<Action | null>(null);
  const [offline, setOffline] = useState(false);

  const request = useRef<AbortController | null>(null);
  const last = useRef<{ op: Action; body: Input } | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const anonymous = auth.state === "guest";
  const restricted = anonymous || !auth.verified;
  const host = view && (view.role === "host" || view.role === "anonymousHost") ? view : null;
  const active = view?.status === "connected";
  const sharing = !!host?.audience || host?.codeUntil != null;
  const plannerContext = !view ? "agenda" : host?.role === "host" ? host.room : null;
  useEffect(() => {
    if (planning !== plannerContext || live.lost || offline || settingsOpen) setPlanning(null);
  }, [planning, plannerContext, live.lost, offline, settingsOpen]);
  const pending = busy !== null || signingOut || live.working;
  const opened = !!view;
  const attendee = opened && !host;
  useEffect(() => {
    if (attendee) {
      setInvite(null);
      setDialog(null);
      setOffline(false);
      last.current = null;
    }
  }, [attendee]);
  useEffect(() => {
    inRoom(opened);
    return () => inRoom(false);
  }, [inRoom, opened]);
  useEffect(
    () => () => {
      request.current?.abort();
      request.current = null;
    },
    [],
  );
  const title = ended ?? view?.status ?? (checked ? "home" : "checking");
  useEffect(() => {
    if (title !== "checking") heading.current?.focus();
    if (title !== "checking" && title !== "waiting") setWaitingAvatar("");
    if (ended) {
      setDialog(null);
      setInvite(null);
      setOffline(false);
      setError("");
      last.current = null;
    }
  }, [title, ended]);

  async function run(op: Action, body: Input = {}) {
    if (signingOut || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(op);
    setError("");
    const timer = setTimeout(() => controller.abort(), 9000);
    try {
      const submit = async () => {
        if (op === "guest") return sendControl(op, body, auth.csrf, controller.signal);
        const response = await fetch(meetingPath + op, {
          method: "POST",
          cache: "no-store",
          mode: "same-origin",
          credentials: "same-origin",
          redirect: "error",
          referrerPolicy: "same-origin",
          headers: { "content-type": "application/json", "x-csrf-token": auth.csrf },
          signal: controller.signal,
          body: JSON.stringify(body),
        });
        const result: unknown = await response.json();

        if (!meetingResult(op, result) || response.ok === "error" in result) throw new Error();
        return result;
      };
      const result = await submit();
      if (request.current !== controller) return;
      if ("error" in result && result.error === "unavailable") throw new Error();
      setOffline(false);
      last.current = null;
      if ("error" in result) {
        if (result.error === "expired" || result.error === "forbidden") {
          refresh();
          return;
        }
        setError(
          result.error === "limited"
            ? "Too many attempts. Please try again later."
            : op === "join" || op === "guest"
              ? invalid
              : "This action is unavailable. Check the latest state and try again.",
        );
        if (view) live.retry();
        return;
      }
      if (
        "reference" in result &&
        typeof result.reference === "string" &&
        "code" in result &&
        typeof result.code === "string" &&
        result.kind === "host"
      )
        setInvite({ reference: result.reference, code: result.code, codeUntil: result.codeUntil });
      if (op === "revoke") setInvite(null);
      setText("");
      if (op === "guest" && body.name) setWaitingAvatar(initials(body.name));
      setName("");
      clear();
      if ("room" in result) live.open(result.room);
      else live.close("ended");
    } catch {
      if (request.current === controller) {
        setOffline(true);
        last.current = { op, body };
      }
    } finally {
      clearTimeout(timer);
      if (request.current === controller) {
        request.current = null;
        setBusy(null);
      }
    }
  }
  const ownerAction = (op: "start" | "invite" | "end" | "revoke") => {
    if (host) void run(op, { room: host.room, version: String(host.version) });
  };
  const startDialog = (mode: Confirm) => {
    setError("");
    setDialog(mode);
  };
  function confirm(mode: Confirm) {
    setDialog(null);
    if (mode === "new")
      void run(restricted ? "restricted" : "create", { key: crypto.randomUUID() });
    else ownerAction(mode);
  }
  const home = () => {
    clear();
    setText("");
    setName("");
    setError("");
    setOffline(false);
    last.current = null;
    live.close(null);
  };
  const controls = host ? (
    <div className="sharing">
      <p className="context">
        <Icon name="link" />
        {host.audience === "target"
          ? "Local only. Targeted links require the designated verified account."
          : "Local only. Guests and members on this machine can request entry."}
      </p>
      {invite && invite.codeUntil === host.codeUntil && !offline && !live.lost ? (
        <Share key={invite.reference} invite={invite} host={host} />
      ) : (
        sharing && <p>For privacy, previous links and codes can’t be recovered here.</p>
      )}
      <div className="meetActions">
        {!active && (
          <button
            className="primary"
            type="button"
            disabled={pending || offline || live.lost}
            onClick={() => ownerAction("start")}
          >
            Start meeting
          </button>
        )}
        {host.audience !== "target" && (
          <button
            type="button"
            className={active && !sharing ? "primary" : "outline"}
            disabled={pending || offline || live.lost}
            onClick={() => (sharing ? startDialog("invite") : ownerAction("invite"))}
          >
            {sharing ? "Replace invitation" : "Create invitation"}
          </button>
        )}
        {host.role === "host" && !restricted && !host.locked && host.audience !== "general" && (
          <button
            className="outline"
            type="button"
            disabled={pending || offline || live.lost}
            onClick={() => setPlanning(host.room)}
          >
            Targeted invitations
          </button>
        )}
      </div>
      <div className="meetActions">
        {sharing && (
          <button
            className="textAction"
            type="button"
            disabled={pending || offline || live.lost}
            onClick={() => startDialog("revoke")}
          >
            {host.audience === "target" ? "Revoke all invitations" : "Revoke invitation"}
          </button>
        )}
        <button
          className="textAction stop"
          type="button"
          disabled={pending || offline || live.lost}
          onClick={() => startDialog("end")}
        >
          {!active ? "Cancel meeting" : "End meeting"}
        </button>
      </div>
    </div>
  ) : null;
  const reasons = {
    ended: "Meeting ended",
    expired: "Meeting access expired",
    withdrawn: "Request cancelled",
    left: "You left the meeting",
    rejected: "Request declined",
    removed: "You were removed",
  };
  const feedback = (
    <>
      {busy && (
        <span role="status" className="pending">
          Updating…
        </span>
      )}
      <Feedback message={error} id="meet-error" />
      {(offline || live.lost) && (
        <div className="recovery" role="alert">
          <p>
            {offline
              ? "Connection interrupted. Status may have changed."
              : "Connection lost. Attempting to reconnect."}
          </p>
          <button
            type="button"
            className="textAction"
            disabled={pending}
            onClick={() => {
              const previous = last.current;
              if (previous) void run(previous.op, previous.body);
              else live.retry();
            }}
          >
            <Icon name="refresh" />
            Try again
          </button>
        </div>
      )}
    </>
  );
  return (
    <div className="account meetings" data-dark={dark}>
      <div className="meetBar">
        <BrandBar dark={dark} toggle={toggle} />
        {anonymous ? (
          view ? (
            <span className="kicker">{guestEntry ? "Guest" : "Host"}</span>
          ) : (
            <button type="button" className="textAction" onClick={leave} disabled={pending}>
              Sign in
            </button>
          )
        ) : (
          <details
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false;
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.currentTarget.open = false;
                e.currentTarget.querySelector("summary")?.focus();
              }
            }}
          >
            <summary aria-label="Account menu">
              <Icon name="user" />
              <Icon name="down" />
            </summary>
            <div className="meetMenu">
              <bdi>{auth.email}</bdi>
              <p>
                {auth.verified
                  ? auth.email.endsWith("@example.invalid")
                    ? "Test address verified"
                    : "Email verified"
                  : "Email unverified"}
              </p>
              <button type="button" onClick={security} disabled={pending}>
                <Icon name="shield" />
                Account security
              </button>
              <button type="button" className="signOut" onClick={leave} disabled={pending}>
                <Icon name="out" />
                {signingOut ? "Signing out…" : "Sign out"}
              </button>
            </div>
          </details>
        )}
      </div>

      {active && view ? (
        <Participants
          renew={live.renew}
          feedback={feedback}
          data={view}
          command={live.command}
          busy={pending || offline || live.lost}
          message={live.lost ? "" : live.message}
        >
          {controls}
        </Participants>
      ) : (
        <main className="meetStage">
          <div className="meetCopy">
            {!checked ? (
              <p role="status">Checking for an open meeting…</p>
            ) : ended ? (
              <>
                <div className="kicker">
                  <Icon name="shield" />
                  Access closed
                </div>
                <h1 ref={heading} tabIndex={-1} aria-live="polite">
                  {reasons[ended]}
                </h1>
                <button type="button" className="primary" disabled={pending} onClick={home}>
                  Back to home
                </button>
              </>
            ) : !view ? (
              <>
                <h1 ref={heading} tabIndex={-1}>
                  {guestEntry ? (
                    <>
                      Join as <span>guest</span>
                    </>
                  ) : (
                    <>
                      Bring people
                      <br />
                      <span>together.</span>
                    </>
                  )}
                </h1>
                <p className="lead">
                  {guestEntry
                    ? "Choose a name to show to the room. Everyone will see that you’re a guest."
                    : anonymous
                      ? "Host a one-time lobby without creating an account."
                      : "Start an instant meeting or request to join with a link or code."}
                </p>
                {!guestEntry && (
                  <button
                    type="button"
                    className="primary newMeeting"
                    disabled={pending || offline || live.lost}
                    onClick={() => startDialog("new")}
                  >
                    <Icon name="video" />
                    {busy === "create" || busy === "restricted" ? "Creating lobby…" : "New meeting"}
                  </button>
                )}
                {!restricted && !guestEntry && (
                  <button
                    type="button"
                    className="textAction"
                    disabled={pending || offline || live.lost}
                    onClick={() => setPlanning("agenda")}
                  >
                    Meeting planner
                  </button>
                )}
                {(!anonymous || guestEntry) && (
                  <form
                    className="joinForm"
                    data-guest={guestEntry}
                    method="post"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (pending) return;
                      const locator = parseLocator(text, location.origin);
                      if (!locator) {
                        setError(invalid);
                        return;
                      }
                      if (guestEntry) {
                        const label = guestName(name);
                        if (!label) {
                          setError(
                            "Use a visible name of up to 48 characters, without control characters.",
                          );
                          return;
                        }
                        void run("guest", { name: label, locator, key: crypto.randomUUID() });
                      } else void run("join", { locator, key: crypto.randomUUID() });
                    }}
                  >
                    {guestEntry && (
                      <label>
                        Display name
                        <div className="inputWrap">
                          <Icon name="user" />
                          <input
                            autoComplete="off"
                            spellCheck={false}
                            disabled={pending || offline || live.lost}
                            aria-describedby={error ? "meet-error" : undefined}
                            value={name}
                            onChange={(e) => {
                              setName(e.target.value);
                              setError("");
                            }}
                            placeholder="Your name"
                          />
                        </div>
                      </label>
                    )}
                    <div className="inputWrap">
                      <Icon name="link" />
                      <input
                        aria-label="Meeting code or link"
                        placeholder="Enter a code or link"
                        autoComplete="off"
                        autoCapitalize="off"
                        spellCheck={false}
                        value={text}
                        aria-describedby={error ? "meet-error" : undefined}
                        aria-invalid={!!error}
                        onChange={(e) => {
                          setText(e.target.value);
                          setError("");
                        }}
                        disabled={pending || offline || live.lost}
                      />
                    </div>
                    <button
                      className="joinButton"
                      type="submit"
                      disabled={pending || offline || live.lost}
                    >
                      {busy === "join" || busy === "guest"
                        ? "Requesting…"
                        : guestEntry
                          ? "Request entry"
                          : "Join"}
                      <Icon name="arrow" />
                    </button>
                  </form>
                )}
                {restricted && !guestEntry && (
                  <p className="context">
                    <Icon name="shield" />
                    {anonymous
                      ? "Restricted host · One room on this browser."
                      : "Email unverified. Hosting uses a separate, restricted identity. Scheduling requires verification."}
                  </p>
                )}
              </>
            ) : host ? (
              <>
                <div className="kicker">
                  <Icon name="video" />
                  {host.role === "anonymousHost" ? "Restricted host" : "Meeting host"}
                </div>
                <h1 ref={heading} tabIndex={-1}>
                  Ready to invite
                </h1>
                <p className="lead">
                  Your lobby is open.{" "}
                  <Remaining until={host.until} now={host.now} caption="Start" />. Admission opens
                  when you start.
                </p>
                {controls}
              </>
            ) : (
              <>
                <div className="kicker">
                  <Icon name="clock" /> {guestEntry ? "Guest" : "Member"} ·{" "}
                  {view.status === "waiting" ? "Admission requested" : "Connecting"}
                </div>
                <h1 ref={heading} tabIndex={-1}>
                  {view.status === "waiting"
                    ? "Waiting for approval"
                    : view.status === "reconnecting"
                      ? "Reconnecting…"
                      : "Entry approved"}
                </h1>
                <p className="lead">
                  {view.status === "waiting"
                    ? "The host will review your request. This page will update automatically."
                    : "Establishing a secure control connection."}
                </p>
                <p>
                  <Remaining
                    until={view.until}
                    now={view.now}
                    caption={
                      view.status === "waiting" ? "Request expires" : "Connection window closes"
                    }
                  />
                </p>
                <span role="status">{live.message}</span>
                {view.status !== "reconnecting" && (
                  <button
                    type="button"
                    className="textAction stop"
                    disabled={pending || offline || live.lost}
                    onClick={() => live.command("withdraw")}
                  >
                    Cancel request
                  </button>
                )}
              </>
            )}
            {checked &&
              !dialog &&
              !settingsOpen &&
              !ended &&
              !pending &&
              !offline &&
              !live.lost &&
              (!view || view.status === "owner" || view.status === "waiting") && (
                <DeviceCheck
                  key={title}
                  waitingAvatar={guestEntry && title === "waiting" ? waitingAvatar : ""}
                  label={
                    anonymous ? (guestEntry ? (guestName(name) ?? "G") : "H") : auth.email.charAt(0)
                  }
                />
              )}
            {feedback}
          </div>
          <img className="meetArt" src={new URL("./tide.svg", import.meta.url).href} alt="" />
        </main>
      )}
      {planning &&
        planning === plannerContext &&
        !restricted &&
        !offline &&
        !live.lost &&
        !settingsOpen &&
        !signingOut && (
          <Suspense fallback={<span role="status">Opening planner…</span>}>
            <Planner
              csrf={auth.csrf}
              live={host}
              expire={refresh}
              close={() => setPlanning(null)}
              start={(room) => {
                setPlanning(null);
                live.open(room);
              }}
            />
          </Suspense>
        )}
      {dialog && (dialog === "new" || host) && (
        <ConfirmMeeting
          mode={dialog}
          restricted={restricted}
          lobby={!active}
          dismiss={() => setDialog(null)}
          confirm={() => confirm(dialog)}
        />
      )}
    </div>
  );
}
