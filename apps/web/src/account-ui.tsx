import { lazy, Suspense, useState, type Ref } from "react";
import type { ExternalProps } from "./external.tsx";
import { passwordHint } from "./presentation.ts";
import {
  isAuthResult,
  type RecoveryAction,
  type ExternalAction,
  type PasskeyAction,
  trialOrigin,
  type VerificationAction,
  type AuthFailure,
  type AuthResult,
  type SecurityAction,
} from "@together/contracts";
export const errors: Record<AuthFailure, string> = {
  expired: "Your session ended. Please sign in again.",
  missing_session: "That session is no longer available.",
  password_unchanged: "Choose a password different from your current one.",
  invalid_proof: "That code is invalid or expired. Check the latest code or request another.",
  invalid_email: "Enter a valid email address.",
  password_short: "Use at least 15 characters.",
  password_common: "Choose a less common passphrase.",
  password_size: "Use a password of at most 1,024 UTF-8 bytes.",
  invalid_credentials: "The email or password is incorrect.",
  limited: "Too many attempts. Wait a minute and try again.",
  bad_request: "Check your email and password and try again.",
  forbidden: "This page expired. Refresh to continue.",
  invalid_type: "Please refresh and try again.",
  body_too_large: "Your entry is too long.",
  unavailable: "The local server is unavailable. Please try again.",
};

const paths = {
  video:
    "M4 5h9q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2Zm11 5 6-4q1-.6 1 1v10q0 1.6-1 1l-6-4M6 12h5m-2.5-2.5v5",
  link: "M9 15l6-6M10 6l2-2a5.65 5.65 0 0 1 8 8l-2 2m-4 4-2 2a5.65 5.65 0 0 1-8-8l2-2",
  copy: "M9 8h10q2 0 2 2v10q0 2-2 2H9q-2 0-2-2V10q0-2 2-2ZM3 16V4q0-2 2-2h10",
  clock: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 6v6l4 2",
  shield: "M12 2 21 5.5v6C21 16 17 20 12 22 7 20 3 16 3 11.5v-6Z M8.5 12l2.5 2.5 4.8-5",
  user: "M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21v-1c0-7 16-7 16 0v1Z",
  browser: "M5 4h14q3 0 3 3v10q0 3-3 3H5q-3 0-3-3V7q0-3 3-3ZM2 10h20M5.5 7h.1M9 7h.1",
  refresh: "M20 10a8 8 0 1 0-1.1 6M20 5v5h-5",
  warning: "M12 21a9 9 0 1 0 0-18 9 9 0 1 0 0 18ZM12 8v5m0 3v.1",
  down: "m6 9 6 6 6-6",
  sun: "M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0",
  moon: "M20.8 14.3A9.1 9.1 0 0 1 9.7 3.2a9.2 9.2 0 1 0 11.1 11.1Z",
  mail: "M5 4.5h14q2.5 0 2.5 2.5v10q0 2.5-2.5 2.5H5q-2.5 0-2.5-2.5V7q0-2.5 2.5-2.5Zm-2 2L12 13l9-6.5",
  lock: "M5 10a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v9a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2ZM8 9V7a4 4 0 1 1 8 0v2m-4 5v2",
  eye: "M1.5 12q10.5-15.4 21 0-10.5 15.4-21 0m13.5 0a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  hide: "M3 3l18 18M9.6 5.1C14 4 19 6.6 22 12l-3 4m-3 2C11 21 5 18 2 12l3.4-4.1M10 10a3 3 0 0 0 4 4",
  arrow: "M4 12h15m-6-6 6 6-6 6",
  out: "M10 4H5a2 2 0 0 0-2 2v12q0 2 2 2h5m-1-8h12m-5-5 5 5-5 5",
  check: "M4 12l5 5 11-11",
};
export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      aria-hidden="true"
      width="21"
      height="21"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {name === "mail" ||
      name === "lock" ||
      name === "shield" ||
      name === "browser" ||
      name === "user" ? (
        <path d={paths[name]} fill="currentColor" fillOpacity=".1" stroke="none" />
      ) : null}
      <path d={paths[name]} />
    </svg>
  );
}

export type Action = "login" | "register" | "logout" | "session";
export async function call(
  action: Action | "sessions" | "meeting-renew" | SecurityAction,
  signal: AbortSignal,
  csrf?: string,
  payload?: unknown,
): Promise<AuthResult> {
  // Serialize cookie writers with session bootstrap across same-origin tabs.
  // The server still rejects stale bindings on browsers without Web Locks.
  const execute = () => exchange(action, signal, csrf, payload);
  const result =
    navigator.locks && ["login", "logout", "session", "meeting-renew"].includes(action)
      ? await navigator.locks.request("tm-account-cookie", { signal }, execute)
      : await execute();
  if (!isAuthResult(result)) throw new Error();
  return result;
}
export async function exchange(
  action:
    | Action
    | "meeting-renew"
    | "sessions"
    | SecurityAction
    | VerificationAction
    | RecoveryAction
    | ExternalAction
    | PasskeyAction,
  signal: AbortSignal,
  csrf?: string,
  payload?: unknown,
): Promise<unknown> {
  const response = await fetch(`/api/v1/auth/${action}`, {
    cache: "no-store",
    credentials: "same-origin",
    mode: "same-origin",
    redirect: "error",
    referrerPolicy: "same-origin",
    signal,
    ...(csrf
      ? {
          method: "POST",
          headers: { "content-type": "application/json", "x-csrf-token": csrf },
          body: JSON.stringify(payload ?? {}),
        }
      : {}),
  });
  const result: unknown = await response.json();
  if (!result || typeof result !== "object" || response.ok === "error" in result) throw new Error();
  return result;
}
const Passkeys = lazy(() =>
  import("./passkeys.tsx").catch(() => ({
    default: () => <p role="alert">Passkeys unavailable. Refresh to retry or use your password.</p>,
  })),
);
export function PasskeyOptions(props: import("./passkeys.tsx").Props) {
  const [open, setOpen] = useState(false);
  const available = location.origin === trialOrigin;
  if (!available && props.auth.state === "guest") return null;
  return (
    <details
      className="providerOptions passkeys"
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>{props.auth.state === "guest" ? "Passkey sign-in" : "Passkeys"}</summary>
      {open &&
        (available ? (
          <Suspense fallback={<p role="status">Loading passkeys…</p>}>
            <Passkeys {...props} />
          </Suspense>
        ) : (
          <p>Passkeys are available only in the isolated browser trial. Keep your password safe.</p>
        ))}
    </details>
  );
}
const External = lazy(() =>
  import("./external.tsx").catch(() => ({
    default: () => <p role="alert">Sign-in options unavailable. Refresh to retry.</p>,
  })),
);
export function ExternalOptions(props: ExternalProps) {
  const [open, setOpen] = useState(!!props.returned);
  return (
    <details
      className="providerOptions"
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>{props.manage ? "Linked identities" : "Google and GitHub sign-in"}</summary>
      {open && (
        <Suspense fallback={<p role="status">Checking sign-in options…</p>}>
          <External {...props} />
        </Suspense>
      )}
    </details>
  );
}
export function routeUnavailable() {
  return {
    default: () => (
      <main className="account loadFailure">
        <div className="entry">
          <div className="formArea">
            <p role="alert">This view couldn’t load. Check your connection and try again.</p>
            <button type="button" className="primary" onClick={() => location.reload()}>
              Reload page
            </button>
          </div>
        </div>
      </main>
    ),
  };
}

export function BrandBar({ dark, toggle }: { dark: boolean; toggle: () => void }) {
  return (
    <div className="brandBar">
      <div className="wordmark">
        <img src={new URL("./mark.svg", import.meta.url).href} width="42" height="42" alt="" />
        Together Meet
      </div>
      <button
        type="button"
        className="scheme"
        aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
        onClick={toggle}
      >
        <Icon key={String(dark)} name={dark ? "sun" : "moon"} />
      </button>
    </div>
  );
}

export function Feedback({ message, id }: { message: string; id?: string }) {
  return message ? (
    <p role="alert" id={id} className="authError">
      <Icon name="warning" />
      {message}
    </p>
  ) : null;
}

export function PasswordField({
  name,
  label,
  problem,
  guide = false,
  inputRef,
  placeholder,
}: {
  name: string;
  label: string;
  problem: string;
  guide?: boolean;
  inputRef?: Ref<HTMLInputElement>;
  placeholder?: string;
}) {
  const [shown, setShown] = useState(false);
  const [hint, setHint] = useState(() => passwordHint(""));
  const met = hint === null;
  const help = `${name}-help`;
  return (
    <div className="field">
      <label htmlFor={name}>{label}</label>
      <div className="inputWrap">
        <Icon name="lock" />
        <input
          ref={inputRef}
          required
          type={shown ? "text" : "password"}
          id={name}
          name={name}
          autoComplete={guide || name === "confirmation" ? "new-password" : "current-password"}
          spellCheck={false}
          autoCapitalize="none"
          autoCorrect="off"
          placeholder={placeholder}
          aria-invalid={!!problem}
          aria-describedby={guide || problem ? help : undefined}
          onInput={guide ? (e) => setHint(passwordHint(e.currentTarget.value)) : undefined}
        />
        <button
          className="reveal"
          type="button"
          aria-label={
            (shown ? "Hide " : "Show ") +
            (name === "confirmation" ? "password confirmation" : label.toLowerCase())
          }
          onClick={() => setShown(!shown)}
        >
          <Icon key={String(shown)} name={shown ? "hide" : "eye"} />
        </button>
      </div>
      {guide && (
        <span className="srOnly" role="status">
          {met && !problem ? "Password meets the requirements." : ""}
        </span>
      )}
      <div id={help} className="help" data-guide={guide}>
        {problem ? (
          <Feedback message={problem} />
        ) : (
          guide && (
            <p className="guidance" data-met={met}>
              {met ? (
                <>
                  <Icon name="check" />
                  Password meets the requirements.
                </>
              ) : (
                hint
              )}
            </p>
          )
        )}
      </div>
    </div>
  );
}
