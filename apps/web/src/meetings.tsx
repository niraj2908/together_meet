import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  groupCode,
  meetingPath,
  meetingResult,
  parseLocator,
  type AuthState,
  type Hosted,
  type Invitation,
  type MeetingAction,
  type MeetingBody,
  type MeetingState,
} from "@together/contracts";
import { BrandBar, Feedback, Icon } from "./account-ui.tsx";

type Props = {
  auth: AuthState;
  dark: boolean;
  toggle: () => void;
  security: () => void;
  leave: () => void;
  refresh: () => void;
  signingOut: boolean;
  invitation: string | null;
  clear: () => void;
};
const idle = { kind: "idle" } as const;
const time = (ms: number) =>
  new Date(ms).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const invalid =
  "This invitation is unavailable. Check the link or code, or ask the host for a new one.";

function Share({ invite, host }: { invite: Invitation; host: Hosted }) {
  const [manual, setManual] = useState("");
  const [message, setMessage] = useState("");
  const [copying, setCopying] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const link = `${location.origin}/join#${invite.reference}`;
  const code = groupCode(invite.code);
  const usable = host.codeUntil !== null && host.codeUntil > Date.now();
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
            <p>Code valid until {time(Math.min(host.until, host.codeUntil))} at most</p>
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
            Links only work in this local environment. People can request entry. Approval, audio and
            video are unavailable.
          </p>
        </>
      ) : (
        <p>
          {mode === "end" ? "This closes the room for everyone. " : ""}The current link and code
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
  dark,
  toggle,
  security,
  leave,
  refresh,
  signingOut,
  invitation,
  clear,
}: Props) {
  const [state, setState] = useState<MeetingState>(idle);
  const [invite, setInvite] = useState<Invitation | null>(null);
  const [text, setText] = useState(invitation ? `${location.origin}/join#${invitation}` : "");
  const [error, setError] = useState(invitation === "" ? invalid : "");
  const [dialog, setDialog] = useState<Confirm | null>(null);
  const [busy, setBusy] = useState<MeetingAction | null>(null);
  const [offline, setOffline] = useState(false);
  const [checked, setChecked] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);

  const request = useRef<AbortController | null>(null);
  const polling = useRef(false);
  const last = useRef<{ op: MeetingAction; body: MeetingBody } | null>(null);
  const anonymous = auth.state === "guest";
  const restricted = anonymous || !auth.verified;
  const host = state.kind === "host" ? state : null;
  const live = state.kind === "pending" || state.kind === "host" ? state : null;
  const ownerAction = (op: "start" | "invite" | "end" | "revoke" | "withdraw") => {
    if (live) void run(op, { room: live.room, version: String(live.version) });
  };
  async function run(op: MeetingAction, body: MeetingBody = {}, background = false) {
    if (signingOut) return;
    if (request.current) {
      if (!polling.current || background) return;
      // An explicit operation takes priority over a pending status read.
      request.current.abort();
    }
    polling.current = background;
    const controller = new AbortController();
    request.current = controller;
    if (!background) {
      setBusy(op);
      setError("");
    }
    const timer = setTimeout(() => controller.abort(), 9000);
    try {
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
      if (request.current !== controller) return;
      if (!meetingResult(op, result) || response.ok === "error" in result) throw new Error();
      if ("error" in result && (result.error === "expired" || result.error === "forbidden")) {
        refresh();
        return;
      }
      if ("error" in result && result.error === "unavailable") throw new Error();
      setChecked(true);
      setOffline(false);
      last.current = null;
      if ("error" in result) {
        if (op === "invite" || op === "revoke" || op === "start") setInvite(null);
        if (op === "state") {
          setState({ kind: "closed" });
          setInvite(null);
        } else
          setError(
            result.error === "limited"
              ? "Creation or request limit reached. Check your existing lobby or try later."
              : op === "join"
                ? invalid
                : "This action is unavailable. Refresh the meeting state and try again.",
          );
        return;
      }
      if (
        "reference" in result &&
        typeof result.reference === "string" &&
        "code" in result &&
        typeof result.code === "string"
      )
        setInvite({ reference: result.reference, code: result.code });
      else if (
        result.kind !== "host" ||
        !result.sharing ||
        (op !== "start" && result.version !== host?.version)
      )
        setInvite(null);
      if (result.kind === "host") {
        const { room, version, until, phase, restricted, sharing, codeUntil } = result;
        setState({ kind: "host", room, version, until, phase, restricted, sharing, codeUntil });
      } else setState(result);
      if (op === "join" || op === "create" || op === "restricted") {
        setText("");
        clear();
      }
      if (!background && op !== "state" && op !== "home")
        requestAnimationFrame(() => heading.current?.focus());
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
  const restore = useEffectEvent(() => {
    if (invitation === null) void run("home");
    else setChecked(true);
  });
  useEffect(() => {
    restore();
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, []);
  useEffect(() => {
    if (checked) heading.current?.focus();
  }, [checked]);
  const poll = useEffectEvent(() => {
    if (live && !document.hidden && !dialog && !offline)
      void run("state", { room: live.room }, true);
  });
  const activeRoom = live?.room;
  useEffect(() => {
    if (!activeRoom) return;
    const timer = setInterval(poll, 20000);
    document.addEventListener("visibilitychange", poll);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [activeRoom]);
  const again = () => {
    const prior = last.current;
    if (prior) void run(prior.op, prior.body);
    else void run("home");
  };
  const pending = busy !== null || signingOut;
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
    setText("");
    clear();
    setError("");
    setState(idle);
    void run("home");
  };
  return (
    <div className="account meetings" data-dark={dark}>
      <div className="meetBar">
        <BrandBar dark={dark} toggle={toggle} />
        {anonymous ? (
          <button type="button" className="textAction" onClick={leave} disabled={pending || !!host}>
            Sign in
          </button>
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
              <p>{auth.verified ? "Email verified" : "Email unverified"}</p>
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
      <main className="meetStage">
        <div className="meetCopy">
          {!checked ? (
            <p role="status">{!offline && "Checking for an open meeting…"}</p>
          ) : state.kind === "idle" ? (
            <>
              <h1 ref={heading} tabIndex={-1}>
                Bring people
                <br />
                <span>together.</span>
              </h1>
              <p className="lead">
                {anonymous
                  ? "Host a one-time lobby without creating an account."
                  : "Start an instant meeting or request to join with a link or code."}
              </p>
              <button
                type="button"
                className="primary newMeeting"
                disabled={pending || offline}
                onClick={() => startDialog("new")}
              >
                <Icon name="video" />
                {busy === "create" || busy === "restricted" ? "Creating lobby…" : "New meeting"}
              </button>
              {!anonymous && (
                <form
                  className="joinForm"
                  method="post"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (pending) return;
                    const locator = parseLocator(text, location.origin);
                    if (!locator) {
                      setError(invalid);
                      return;
                    }
                    void run("join", { locator, key: crypto.randomUUID() });
                  }}
                >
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
                      disabled={pending || offline}
                    />
                  </div>
                  <button className="joinButton" type="submit" disabled={pending || offline}>
                    {busy === "join" ? "Joining…" : "Join"}
                    <Icon name="arrow" />
                  </button>
                </form>
              )}
              {restricted && (
                <p className="context">
                  <Icon name="shield" />
                  {anonymous
                    ? "Restricted host · One room on this browser."
                    : "Email unverified. Hosting uses a separate, restricted identity."}
                </p>
              )}
            </>
          ) : host ? (
            <>
              <div className="kicker">
                <Icon name="video" />
                {host.restricted ? "Restricted host" : "Meeting host"}
              </div>
              <h1 ref={heading} tabIndex={-1}>
                {host.phase === "active" ? "Meeting started" : "Ready to invite"}
              </h1>
              <p className="lead">
                {host.phase === "active"
                  ? "Keep this tab visible. A minute without contact ends the meeting."
                  : `Your lobby is open. Start before ${time(host.until)}.`}
              </p>
              {host.phase === "active" && (
                <p>
                  Current cutoff at {time(host.until)}.{" "}
                  {host.restricted
                    ? "Hosting expires after 10 minutes idle."
                    : "Account expiry can end the meeting early."}
                </p>
              )}
              <p className="context">
                <Icon name="link" />
                Local only. Sign in on this machine to request entry.
              </p>
              {invite && !offline ? (
                <Share key={invite.reference} invite={invite} host={host} />
              ) : (
                host.sharing && (
                  <p>For privacy, previous links and codes can’t be recovered here.</p>
                )
              )}
              <div className="meetActions">
                {host.phase === "waiting" && (
                  <button
                    className="primary"
                    type="button"
                    disabled={pending || offline}
                    onClick={() => ownerAction("start")}
                  >
                    Start meeting
                  </button>
                )}
                <button
                  type="button"
                  className={host.phase === "active" && !host.sharing ? "primary" : "outline"}
                  disabled={pending || offline}
                  onClick={() => (host.sharing ? startDialog("invite") : ownerAction("invite"))}
                >
                  {host.sharing ? "Replace invitation" : "Create invitation"}
                </button>
              </div>
              <div className="meetActions">
                {host.sharing && (
                  <button
                    className="textAction"
                    type="button"
                    disabled={pending || offline}
                    onClick={() => startDialog("revoke")}
                  >
                    Revoke invitation
                  </button>
                )}
                <button
                  className="textAction stop"
                  type="button"
                  disabled={pending || offline}
                  onClick={() => startDialog("end")}
                >
                  {host.phase === "waiting" ? "Cancel meeting" : "End meeting"}
                </button>
              </div>
            </>
          ) : state.kind === "pending" ? (
            <>
              <div className="kicker">
                <Icon name="clock" />
                Admission requested
              </div>
              <h1 ref={heading} tabIndex={-1}>
                Waiting for approval
              </h1>
              <p className="lead">
                Your request is pending. It expires by {time(state.until)}. You haven’t entered the
                meeting.
              </p>
              <div className="meetActions">
                <button
                  className="outline"
                  type="button"
                  disabled={pending || offline}
                  onClick={() => void run("state", { room: state.room })}
                >
                  <Icon name="refresh" />
                  Check status
                </button>
                <button
                  type="button"
                  className="textAction stop"
                  disabled={pending || offline}
                  onClick={() => ownerAction("withdraw")}
                >
                  Cancel request
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="kicker">
                <Icon name="check" />
                No active request
              </div>
              <h1 ref={heading} tabIndex={-1}>
                {state.kind === "withdrawn" ? "Request cancelled" : "Meeting access ended"}
              </h1>
              {state.kind === "closed" && (
                <p className="lead">The meeting, invitation or request has closed or expired.</p>
              )}
              <button type="button" className="primary" disabled={pending} onClick={home}>
                Back to home
              </button>
            </>
          )}
          {live && (
            <p className="context">
              Approval, audio and video aren’t available in this local version.
            </p>
          )}
          {busy && busy !== "home" && (
            <span role="status" className="pending">
              Updating…
            </span>
          )}
          <Feedback message={error} id="meet-error" />
          {error && (
            <button type="button" className="textAction" disabled={pending} onClick={home}>
              Refresh my meetings
            </button>
          )}
          {offline && (
            <div role="alert">
              <p>Connection interrupted. Status may have changed.</p>
              <button type="button" className="textAction" disabled={pending} onClick={again}>
                <Icon name="refresh" />
                Try again
              </button>
            </div>
          )}
        </div>
        <img className="meetArt" src={new URL("./tide.svg", import.meta.url).href} alt="" />
      </main>
      {dialog && (
        <ConfirmMeeting
          mode={dialog}
          restricted={restricted}
          lobby={host?.phase === "waiting"}
          dismiss={() => setDialog(null)}
          confirm={() => confirm(dialog)}
        />
      )}
    </div>
  );
}
