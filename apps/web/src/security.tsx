import { useEffect, useEffectEvent, useRef, useState, type FormEvent } from "react";
import {
  passwordProblem,
  type AuthState,
  type BrowserSession,
  type SecurityAction,
  type SessionList,
} from "@together/contracts";
import { call, errors, Icon } from "./account-ui.tsx";

type Props = {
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

function PasswordField({
  name,
  label,
  invalid,
}: {
  name: string;
  label: string;
  invalid: boolean;
}) {
  const [shown, setShown] = useState(false);
  return (
    <>
      <label htmlFor={name}>{label}</label>
      <div className="inputWrap">
        <Icon name="lock" />
        <input
          required
          type={shown ? "text" : "password"}
          name={name}
          id={name}
          autoComplete={name === "currentPassword" ? "current-password" : "new-password"}
          aria-invalid={invalid}
          aria-describedby={
            invalid ? "security-error" : name === "newPassword" ? "password-tip" : undefined
          }
        />
        <button
          type="button"
          className="reveal"
          aria-label={(shown ? "Hide " : "Show ") + label.toLowerCase()}
          onClick={() => setShown(!shown)}
        >
          <Icon name={shown ? "hide" : "eye"} />
        </button>
      </div>
    </>
  );
}

export default function Security({ auth, dark, toggle, leave }: Props) {
  const [data, setData] = useState<SessionList | null>(null);
  const [choice, setChoice] = useState<Choice | null>(null);
  const [error, setError] = useState("");
  const [field, setField] = useState("");
  const [notice, setNotice] = useState("");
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
  function open(action: SecurityAction, target?: BrowserSession) {
    if (submitting.current) return;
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

  async function request(command?: Choice, body?: unknown) {
    if (submitting.current) return;
    submitting.current = !!command;
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    const timeout = setTimeout(() => controller.abort(), 12000);
    if (command) setBusy(true);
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
        // Polling must still revalidate ownership, but a stable list needs no DOM work.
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
            : "Signed out everywhere.",
        );
      } else if (command && result.state === "updated") {
        close();
        setNotice(
          command.action === "revoke" ? "Session signed out." : "All other sessions signed out.",
        );
        setData(null);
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
    if (choice.action === "change-password") {
      const problem = passwordProblem(next);
      if (problem) return fail("newPassword", errors[problem]);
      if (password.normalize("NFC") === next.normalize("NFC"))
        return fail("newPassword", errors.password_unchanged);
      if (next !== values.get("confirmation"))
        return fail("confirmation", "Passwords don’t match.");
    }
    setField("");
    setError("");
    void request(choice, {
      currentPassword: password,
      ...(choice.target ? { reference: choice.target.reference } : {}),
      ...(choice.action === "change-password" ? { newPassword: next } : {}),
    });
  }
  const changing = choice?.action === "change-password";
  return (
    <div className="account security" data-dark={dark}>
      <div className="settingsTop">
        <div className="wordmark">
          <img src={new URL("./mark.svg", import.meta.url).href} alt="" width="38" height="38" />
          Together Meet
        </div>
        <button
          type="button"
          className="scheme"
          aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
          onClick={toggle}
        >
          <Icon name={dark ? "sun" : "moon"} />
        </button>
      </div>
      <main className="settingsBody">
        <button type="button" className="backLink" onClick={() => leave()} disabled={busy}>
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
                <strong>{data.email}</strong>
                <span>
                  <Icon name="mail" />
                  {data.verified ? "Email verified" : "Email unverified"}
                </span>
              </div>
            )}
          </div>
          <img alt="" src={new URL("./conversation.svg", import.meta.url).href} />
        </div>
        {notice && (
          <p role="status" className="notice">
            {notice}
          </p>
        )}
        {!data ? (
          error ? (
            <>
              <p role="alert" className="authError">
                {error}
              </p>
              <button
                className="settingAction"
                type="button"
                onClick={() => {
                  setError("");
                  void request();
                }}
              >
                Try again
              </button>
            </>
          ) : (
            <p role="status">Checking sessions…</p>
          )
        ) : (
          <>
            <section className="passwordLine">
              <div>
                <h2>Password</h2>
                <p>Changing your password signs you out everywhere.</p>
              </div>
              <button
                type="button"
                className="settingAction"
                onClick={() => open("change-password")}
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
                  onClick={() => {
                    setNotice("");
                    void request();
                  }}
                >
                  Refresh
                </button>
              </div>
              <p>Each sign-in represents a browser session. Times are local to this browser.</p>
              <ul>
                {data.sessions.map((item, i) => (
                  <li key={item.reference}>
                    <div className="browserSymbol" aria-hidden="true">
                      <svg
                        aria-hidden="true"
                        width="25"
                        height="25"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.6"
                      >
                        <rect x="2" y="4" width="20" height="16" rx="3" />
                        <path d="M2 9h20m-17-2.5h2m1.5 0h2" />
                      </svg>
                    </div>
                    <div className="sessionDetails">
                      <h3>
                        {item.current ? "This browser" : `Browser session ${i}`}
                        {item.current && <span>Current</span>}
                      </h3>
                      <p>Signed in {stamp(item.created)}</p>
                      {item.activity !== item.created && <p>Last active {stamp(item.activity)}</p>}
                      <p>Expires {stamp(item.expires)}</p>
                    </div>
                    {!item.current && (
                      <button
                        type="button"
                        className="textAction revoke"
                        aria-label={`Sign out browser session ${i}`}
                        onClick={() => open("revoke", item)}
                      >
                        Sign out
                      </button>
                    )}
                  </li>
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
                    onClick={() => open("revoke-others")}
                  >
                    {labels["revoke-others"]}
                  </button>
                )}
                <button
                  type="button"
                  className="textAction danger"
                  onClick={() => open("revoke-all")}
                >
                  {labels["revoke-all"]}
                </button>
              </div>
            </section>
          </>
        )}
        {choice && (
          <dialog
            className="formArea securityDialog"
            ref={dialog}
            aria-labelledby="security-question"
            aria-describedby="security-effect"
            onCancel={(event) => {
              event.preventDefault();
              if (!submitting.current) close();
            }}
          >
            <h2 id="security-question">{labels[choice.action]}</h2>
            <p id="security-effect">
              {changing ? (
                "All sessions, including this one, will end. Sign in again with your new password."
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
            <form method="post" noValidate onSubmit={submit} aria-busy={busy}>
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
                invalid={field === "currentPassword"}
              />
              {changing && (
                <>
                  <PasswordField
                    name="newPassword"
                    label="New password"
                    invalid={field === "newPassword"}
                  />
                  <p id="password-tip">At least 15 characters. Spaces are welcome.</p>
                  <PasswordField
                    name="confirmation"
                    label="Confirm new password"
                    invalid={field === "confirmation"}
                  />
                </>
              )}
              {error && (
                <p role="alert" id="security-error" className="authError">
                  {error}
                </p>
              )}
              <button type="submit" className="primary" disabled={busy}>
                {busy ? "Verifying…" : labels[choice.action]}
              </button>
              <button type="button" className="textAction cancel" disabled={busy} onClick={close}>
                Cancel
              </button>
            </form>
          </dialog>
        )}
      </main>
    </div>
  );
}
