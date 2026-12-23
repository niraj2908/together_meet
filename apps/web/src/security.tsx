import { useEffect, useEffectEvent, useRef, useState, type FormEvent } from "react";
import {
  passwordProblem,
  type AuthState,
  type BrowserSession,
  type SecurityAction,
  type SessionList,
} from "@together/contracts";
import { Verification } from "./verification.tsx";
import { sessionSummary, replacementProblem } from "./presentation.ts";
import {
  BrandBar,
  call,
  errors,
  Icon,
  PasswordField,
  Feedback,
  ExternalOptions,
  PasskeyOptions,
} from "./account-ui.tsx";

type Props = {
  providerResult: string;
  auth: Extract<AuthState, { state: "signed_in" }>;
  dark: boolean;
  toggle: () => void;
  leave: (guest?: Extract<AuthState, { state: "guest" }>, message?: string) => void;
};
const labels = {
  revoke: "Sign out session",
  "revoke-others": "Sign out other sessions",
  "revoke-all": "Sign out everywhere",
  "change-password": "Change password",
  "delete-account": "Delete account",
};
type Choice = { action: SecurityAction; target?: BrowserSession };
const date = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  second: "2-digit",
});
const stamp = (n: number) => <time dateTime={new Date(n).toISOString()}>{date.format(n)}</time>;

function SessionRow({
  item,
  index,
  now,
  select,
}: {
  item: BrowserSession;
  index: number;
  now: number;
  select: (trigger: HTMLButtonElement) => void;
}) {
  const relative = sessionSummary(item, now);
  return (
    <li>
      <div className="glass browserSymbol" data-current={item.current}>
        <Icon name="browser" />
      </div>
      <div className="sessionDetails">
        <h3>
          {item.current ? "This browser" : `Browser session ${index}`}
          {item.current && <span>Current</span>}
        </h3>
        <details>
          <summary>
            {relative ? (
              <>
                {relative.signedIn} · {relative.expires}
              </>
            ) : (
              "Check local times"
            )}
            <Icon name="down" />
            <span className="srOnly">Exact times in this browser’s time zone</span>
          </summary>
          <p>Signed in {stamp(item.created)}</p>
          {item.activity !== item.created && <p>Last active {stamp(item.activity)}</p>}
          <p>Expires {stamp(item.expires)}</p>
        </details>
      </div>
      {!item.current && (
        <button
          type="button"
          className="textAction revoke"
          aria-label={`Sign out browser session ${index}`}
          onClick={(event) => select(event.currentTarget)}
        >
          Sign out
        </button>
      )}
    </li>
  );
}

export default function Security({ auth, dark, toggle, leave, providerResult }: Props) {
  const [data, setData] = useState<SessionList | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [choice, setChoice] = useState<Choice | null>(null);
  const [error, setError] = useState("");
  const [field, setField] = useState("");
  const [notice, setNotice] = useState("");
  const [sample, setSample] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const active = useRef<AbortController | null>(null);
  const submitting = useRef(false);
  const current = useRef<string | null>(null);
  function close() {
    dialog.current?.close();
    setChoice(null);
    setError("");
    setField("");
  }
  function open(trigger: HTMLButtonElement, action: SecurityAction, target?: BrowserSession) {
    if (submitting.current) return;
    // Native dialog restoration needs a focus origin even on pointer activation.
    trigger.focus({ preventScroll: true });
    setChoice(target ? { action, target } : { action });
    setNotice("");
    setError("");
    setField("");
  }
  useEffect(() => {
    if (choice) {
      dialog.current?.showModal();
      dialog.current?.querySelector<HTMLInputElement>("#currentPassword")?.focus();
    }
  }, [choice]);

  async function request(command?: Choice, body?: unknown, manual = false) {
    if (submitting.current) return;
    submitting.current = !!command;
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    const timeout = setTimeout(() => controller.abort(), 12000);
    if (command) setBusy(true);
    setRefreshing(manual);
    let reload = false;
    try {
      const result = await call(
        command?.action ?? "sessions",
        controller.signal,
        command ? auth.csrf : undefined,
        body,
      );
      if (active.current !== controller) return;
      if ("error" in result) {
        if (result.error === "expired" || result.error === "forbidden") {
          leave(undefined, errors[result.error]);
          return;
        }
        if (!command) throw new Error();
        if (result.error === "missing_session") {
          close();
          setNotice(errors.missing_session);
          title.current?.focus();
          reload = true;
          return;
        }
        if (result.error === "invalid_credentials") {
          setField("currentPassword");
          setError("The current password is incorrect.");
          dialog.current?.querySelector<HTMLInputElement>("#currentPassword")?.focus();
        } else setError(errors[result.error]);
        return;
      }
      if (!command && result.state === "sessions") {
        const id = result.sessions[0]?.reference;
        if (!id || result.email !== auth.email || (current.current && current.current !== id)) {
          leave();
          return;
        }
        current.current = id;
        setSample(Date.now());
        if (manual) setNotice("Sessions refreshed.");
        // Keep the validated list stable. Relative labels sample this one refresh clock.
        setData((previous) =>
          previous &&
          previous.verified === result.verified &&
          previous.truncated === result.truncated &&
          previous.sessions.length === result.sessions.length &&
          previous.sessions.every(
            (s, i) =>
              s.reference === result.sessions[i]?.reference &&
              s.activity === result.sessions[i]?.activity &&
              s.expires === result.sessions[i]?.expires &&
              s.created === result.sessions[i]?.created,
          )
            ? previous
            : result,
        );
        if (!choice) setError("");
      } else if (command && result.state === "guest") {
        leave(
          result,
          command.action === "change-password"
            ? "Password changed. Sign in again with your new password."
            : command.action === "delete-account"
              ? "Account deleted. You’re signed out everywhere."
              : "Signed out everywhere.",
        );
      } else if (command && result.state === "updated") {
        close();
        setNotice(
          command.action === "revoke" ? "Session signed out." : "All other sessions signed out.",
        );
        setData(null);
        title.current?.focus();
        reload = true;
      } else throw new Error();
    } catch {
      if (active.current !== controller) return;
      if (!command) {
        close();
        setData(null);
      }
      setError(navigator.onLine ? errors.unavailable : "You’re offline. Reconnect and try again.");
    } finally {
      clearTimeout(timeout);
      if (active.current === controller) {
        active.current = null;
        submitting.current = false;
        setBusy(false);
        setRefreshing(false);
        if (reload) void request();
      }
    }
  }
  const refresh = useEffectEvent(() => {
    if (!document.hidden && !active.current) void request();
  });
  useEffect(() => {
    title.current?.focus();
    refresh();
    const timer = setInterval(refresh, 20000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", refresh);
    window.addEventListener("offline", refresh);
    return () => {
      active.current?.abort();
      active.current = null;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("online", refresh);
      window.removeEventListener("offline", refresh);
    };
  }, []);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!choice || submitting.current) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    const password = String(values.get("currentPassword") ?? "");
    const next = String(values.get("newPassword") ?? "");
    function fail(name: string, message: string) {
      setField(name);
      setError(message);
      form.querySelector<HTMLInputElement>(`#${name}`)?.focus();
    }
    if (!password) return fail("currentPassword", "Enter your current password.");
    if (passwordProblem(password) === "password_size")
      return fail("currentPassword", errors.password_size);
    if (choice.action === "delete-account" && values.get("confirmation") !== "delete")
      return fail("confirmation", "Confirm that you want to delete this account.");
    if (choice.action === "change-password") {
      const problem = replacementProblem(password, next, values.get("confirmation"));
      if (problem)
        return fail(
          problem.field,
          problem.reason === "mismatch" ? "Passwords don’t match." : errors[problem.reason],
        );
    }
    setField("");
    setError("");
    void request(choice, {
      currentPassword: password,
      ...(choice.action === "delete-account" ? { confirmation: values.get("confirmation") } : {}),
      ...(choice.target ? { reference: choice.target.reference } : {}),
      ...(choice.action === "change-password" ? { newPassword: next } : {}),
    });
  }
  const deleting = choice?.action === "delete-account";
  const changing = choice?.action === "change-password";
  return (
    <div className="account security" data-dark={dark}>
      <BrandBar dark={dark} toggle={toggle} />
      <main className="settingsBody">
        <button
          type="button"
          className="textAction backLink"
          onClick={() => leave()}
          disabled={busy}
        >
          <Icon name="arrow" />
          Back to account
        </button>
        <div className="settingsTitle">
          <div>
            <h1 tabIndex={-1} ref={title}>
              Account security
            </h1>
            {data && (
              <div className="securityIdentity">
                <bdi>{data.email}</bdi>
                <span data-verified={data.verified}>
                  <Icon name="mail" />
                  {data.verified
                    ? data.email.endsWith("@example.invalid")
                      ? "Test address verified"
                      : "Email verified"
                    : "Email unverified"}
                </span>
                {!data.verified && (
                  <button
                    className="textAction"
                    type="button"
                    onClick={(event) => {
                      event.currentTarget.focus();
                      setVerifying(true);
                    }}
                  >
                    Verify email
                  </button>
                )}
              </div>
            )}
          </div>
          <img alt="" src={new URL("./conversation.svg", import.meta.url).href} />
        </div>
        {!data ? (
          error ? (
            <>
              <Feedback message={error} />
              <button
                className="settingAction"
                type="button"
                onClick={() => {
                  setError("");
                  void request();
                }}
              >
                <Icon name="refresh" />
                Try again
              </button>
            </>
          ) : (
            <p className="pending" role="status">
              Checking sessions…
            </p>
          )
        ) : (
          <>
            <section className="passwordLine">
              <div>
                <h2>Password</h2>
                <p>Changing your password signs you out everywhere and removes linked sign-ins.</p>
              </div>
              <button
                type="button"
                className="settingAction"
                onClick={(event) => open(event.currentTarget, "change-password")}
              >
                <Icon name="lock" />
                Change password
              </button>
            </section>
            <section className="sessionSection">
              <div className="sectionHeading">
                <h2>Active sessions</h2>
                <button
                  type="button"
                  className="textAction"
                  disabled={refreshing}
                  onClick={() => {
                    setNotice("");
                    void request(undefined, undefined, true);
                  }}
                >
                  <Icon name="refresh" />
                  Refresh
                </button>
              </div>
              <p role="status" className="sessionFeedback" data-active={!!(notice || refreshing)}>
                {refreshing
                  ? "Refreshing…"
                  : notice || "Expand a session to see exact times in your time zone."}
              </p>
              <ul>
                {data.sessions.map((item, i) => (
                  <SessionRow
                    item={item}
                    index={i}
                    key={item.reference}
                    now={sample}
                    select={(trigger) => open(trigger, "revoke", item)}
                  />
                ))}
              </ul>
              {data.sessions.length === 1 && (
                <p className="onlySession">No other active sessions.</p>
              )}
              {data.truncated && (
                <p>Showing 50 sessions. Bulk sign-out includes sessions beyond this list.</p>
              )}
              <div className="sessionActions">
                {data.sessions.length > 1 && (
                  <button
                    type="button"
                    className="settingAction"
                    onClick={(event) => open(event.currentTarget, "revoke-others")}
                  >
                    {labels["revoke-others"]}
                  </button>
                )}
                <button
                  type="button"
                  className="textAction danger"
                  onClick={(event) => open(event.currentTarget, "revoke-all")}
                >
                  <Icon name="out" />
                  {labels["revoke-all"]}
                </button>
              </div>
            </section>
            <ExternalOptions auth={auth} manage returned={providerResult} leave={leave} />
            <PasskeyOptions auth={auth} leave={leave} />
            <section className="passwordLine">
              <div>
                <h2>Delete account</h2>
                <p>End all sessions and remove your sign-in details.</p>
              </div>
              <button
                type="button"
                className="textAction danger"
                onClick={(event) => open(event.currentTarget, "delete-account")}
              >
                Delete account
              </button>
            </section>
          </>
        )}
        {verifying && data && (
          <Verification auth={auth} exit={leave} close={() => setVerifying(false)} />
        )}
        {choice && (
          <dialog
            className="securityDialog"
            ref={dialog}
            aria-labelledby="security-question"
            aria-describedby="security-effect"
            onCancel={(event) => {
              event.preventDefault();
              if (!submitting.current) close();
            }}
          >
            <div className="dialogTitle">
              <div className="glass" data-danger={!changing}>
                <Icon name={changing ? "lock" : "out"} />
              </div>
              <h2 id="security-question">{labels[choice.action]}</h2>
            </div>
            <p id="security-effect">
              {deleting ? (
                "This cannot be undone. Your meetings end and all devices sign out. Limited records may remain until meeting cleanup and backup expiry."
              ) : changing ? (
                "This signs you out everywhere and removes passkeys and linked sign-ins. Sign in again with your new password."
              ) : choice.target ? (
                <>
                  End the session started {stamp(choice.target.created)}? This browser stays signed
                  in.
                </>
              ) : choice.action === "revoke-others" ? (
                "All other browser sessions will end. This browser stays signed in."
              ) : (
                "All sessions will end, including this browser. You’ll need to sign in again."
              )}
            </p>
            <span className="srOnly" role="status">
              {busy ? "Verifying your password…" : ""}
            </span>
            <form
              method="post"
              noValidate
              onSubmit={submit}
              aria-busy={busy}
              onInput={(event) => {
                if (
                  !field ||
                  (event.target instanceof HTMLInputElement && event.target.name === field)
                ) {
                  setField("");
                  setError("");
                }
              }}
            >
              <input
                hidden
                readOnly
                type="text"
                name="email"
                autoComplete="username"
                value={auth.email}
              />
              <PasswordField
                name="currentPassword"
                label="Current password"
                problem={field === "currentPassword" ? error : ""}
              />
              {changing && (
                <>
                  <PasswordField
                    name="newPassword"
                    label="New password"
                    guide
                    problem={field === "newPassword" ? error : ""}
                  />
                  <PasswordField
                    name="confirmation"
                    label="Confirm new password"
                    problem={field === "confirmation" ? error : ""}
                  />
                </>
              )}
              {deleting && (
                <div className="deletionCheck">
                  <label>
                    <input
                      id="confirmation"
                      name="confirmation"
                      type="checkbox"
                      value="delete"
                      required
                      aria-invalid={field === "confirmation"}
                      aria-describedby={field === "confirmation" ? "delete-error" : undefined}
                    />{" "}
                    Permanently delete my account
                  </label>
                  {field === "confirmation" && <Feedback id="delete-error" message={error} />}
                </div>
              )}
              {!field && <Feedback message={error} id="security-error" />}
              <div className="dialogActions">
                <button
                  type="button"
                  className="settingAction cancel"
                  disabled={busy}
                  onClick={close}
                >
                  Cancel
                </button>
                <button type="submit" className="primary" data-danger={!changing} disabled={busy}>
                  {busy ? <span className="pending">Verifying…</span> : labels[choice.action]}
                </button>
              </div>
            </form>
          </dialog>
        )}
      </main>
    </div>
  );
}
