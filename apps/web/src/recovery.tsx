import { useEffect, useEffectEvent, useRef, useState, type FormEvent } from "react";
import {
  canonicalEmail,
  isAuthResult,
  isRecoveryState,
  type RecoveryAction,
} from "@together/contracts";
import { errors, exchange, Feedback, Icon, PasswordField } from "./account-ui.tsx";
import { replacementProblem } from "./presentation.ts";

type Step = "checking" | "disabled" | "request" | "confirm";
type Props = { csrf: string; back: (message?: string, refresh?: boolean) => void };
export default function Recovery({ csrf, back }: Props) {
  const [step, setStep] = useState<Step>("checking");
  const [busy, setBusy] = useState(false);
  const [requested, setRequested] = useState(false);
  const [error, setError] = useState({ field: "", text: "" });
  const active = useRef<AbortController | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const confirming = step === "confirm";
  const problem = (field: string) => (error.field === field ? error.text : "");
  function fail(text: string, field = "") {
    setError({ field, text });
    if (field) document.getElementById(field)?.focus();
  }
  function change(next: Step) {
    setError({ field: "", text: "" });
    setStep(next);
    title.current?.focus();
  }
  async function send(action: RecoveryAction, payload: unknown = {}) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError({ field: "", text: "" });
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const result = await exchange(action, controller.signal, csrf, payload);
      if (active.current !== controller) return;
      if (isRecoveryState(result)) {
        if (result.state === "recovery_disabled") change("disabled");
        else if (result.state === "requested" && action === "forgot-password") {
          setRequested(true);
          change("confirm");
        } else if (result.state === "offline_test" && action === "recovery-status")
          change("request");
        else throw new Error();
      } else if (isAuthResult(result)) {
        if ("error" in result) {
          if (result.error === "forbidden" || result.error === "expired")
            back(errors[result.error], true);
          else if (result.error === "invalid_proof")
            fail(
              "Invalid or expired code. Check the address and latest code or request another.",
              "code",
            );
          else fail(errors[result.error]);
        } else if (result.state === "updated" && action === "reset-password") {
          back("Password reset. All sessions ended. Sign in with your new password.");
        } else throw new Error();
      } else throw new Error();
    } catch {
      if (active.current === controller)
        fail(
          navigator.onLine
            ? "Unable to confirm the result. Try signing in or retry."
            : "You’re offline. Reconnect and try again.",
        );
    } finally {
      clearTimeout(timeout);
      if (active.current === controller) {
        active.current = null;
        setBusy(false);
      }
    }
  }
  const check = useEffectEvent(() => void send("recovery-status"));
  useEffect(() => {
    check();
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, []);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (active.current) return;
    const data = new FormData(event.currentTarget);
    const email = canonicalEmail(String(data.get("email") ?? ""));
    if (!email) return fail(errors.invalid_email, "email");
    if (!confirming) {
      void send("forgot-password", { email });
      return;
    }
    const code = String(data.get("code") ?? "").trim();
    if (!/^[A-Za-z0-9_-]{64}$/.test(code)) return fail("Paste the full recovery code.", "code");
    const newPassword = String(data.get("newPassword") ?? "");
    const reason = replacementProblem("", newPassword, data.get("confirmation"));
    if (reason)
      return fail(
        reason.reason === "mismatch" ? "Passwords don’t match." : errors[reason.reason],
        reason.field,
      );
    void send("reset-password", { email, code, newPassword });
  }
  return (
    <>
      <h1 ref={title} tabIndex={-1}>
        {confirming ? "Reset password" : "Forgot password?"}
      </h1>
      <p className="intro" role="status">
        {step === "checking"
          ? "Checking availability…"
          : step === "disabled"
            ? "Password recovery is unavailable in local development. No email will be sent."
            : confirming
              ? requested
                ? "If eligible, you’ll receive a code in the offline test inbox. It expires within 15 minutes."
                : "Enter your address and the latest code from the offline test inbox."
              : "Only verified test accounts can receive an offline code. No real email is sent."}
      </p>
      {step === "request" || confirming ? (
        <form
          noValidate
          method="post"
          onSubmit={submit}
          aria-busy={busy}
          onInput={() => setError({ field: "", text: "" })}
        >
          <div className="field">
            <label htmlFor="email">Email address</label>
            <div className="inputWrap">
              <Icon name="mail" />
              <input
                id="email"
                type="email"
                required
                name="email"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                aria-invalid={!!problem("email")}
                aria-describedby={problem("email") ? "email-error" : undefined}
              />
            </div>
            <div className="help">
              <Feedback message={problem("email")} id="email-error" />
            </div>
          </div>
          {confirming && (
            <>
              <div className="field">
                <label htmlFor="code">Recovery code</label>
                <div className="inputWrap">
                  <Icon name="lock" />
                  <input
                    id="code"
                    type="password"
                    name="code"
                    required
                    autoComplete="one-time-code"
                    autoCapitalize="none"
                    spellCheck={false}
                    aria-invalid={!!problem("code")}
                    aria-describedby={problem("code") ? "code-error" : undefined}
                  />
                </div>
                <div className="help">
                  <Feedback message={problem("code")} id="code-error" />
                </div>
              </div>
              <PasswordField
                name="newPassword"
                guide
                label="New password"
                problem={problem("newPassword")}
              />
              <PasswordField
                name="confirmation"
                label="Confirm new password"
                problem={problem("confirmation")}
              />
              <p className="intro">
                Resetting signs you out everywhere, removes passkeys and linked sign-ins and
                disconnects your meetings.
              </p>
            </>
          )}
          <Feedback message={problem("")} />
          <button type="submit" className="primary" disabled={busy}>
            {busy ? "Working…" : confirming ? "Reset password" : "Request code"}
          </button>
          <button
            className="textAction temporary"
            disabled={busy}
            type="button"
            onClick={() => {
              setRequested(false);
              change(confirming ? "request" : "confirm");
            }}
          >
            {confirming ? "Request another code" : "I already have a code"}
          </button>
        </form>
      ) : (
        <>
          <Feedback message={problem("")} />
          {step === "checking" && !busy && (
            <button type="button" className="primary" onClick={() => void send("recovery-status")}>
              Retry
            </button>
          )}
        </>
      )}
      <button type="button" className="textAction temporary" disabled={busy} onClick={() => back()}>
        Back to sign in
      </button>
    </>
  );
}
