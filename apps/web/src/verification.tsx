import { useEffect, useEffectEvent, useRef, useState, type FormEvent } from "react";
import {
  isAuthResult,
  isVerificationState,
  type AuthState,
  type VerificationAction,
  type VerificationState,
} from "@together/contracts";
import { exchange, errors, Feedback, Icon, PasswordField } from "./account-ui.tsx";
import { replacementProblem } from "./presentation.ts";

type Props = {
  auth: Extract<AuthState, { state: "signed_in" }>;
  exit: (guest?: Extract<AuthState, { state: "guest" }>, message?: string) => void;
  close: () => void;
};
const instructions = {
  unavailable: "Email delivery is off in local development. You can still use restricted hosting.",
  ready:
    "This isolated test uses an offline inbox. No email will be sent. Confirm your password to request a code.",
  sending: "Delivery is still pending. Check again shortly.",
  failed: "The offline inbox didn’t receive a usable code. Request a new one when the timer ends.",
  expired: "This code expired or belongs to a different session. Request another here.",
  pending: "A new password signs you out everywhere and disconnects open meetings.",
  verified: "This account is already verified.",
};

export function Verification({ auth, exit, close }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const active = useRef<AbortController | null>(null);
  const [snapshot, setSnapshot] = useState<(VerificationState & { at: number }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState({ field: "", text: "" });
  const [now, setNow] = useState(0);
  const elapsed = snapshot ? Math.max(0, now - snapshot.at) : 0;
  const phase =
    snapshot?.phase === "pending" && elapsed >= snapshot.remainingMs ? "expired" : snapshot?.phase;
  const pending = phase === "pending";
  const resend = Math.max(0, Math.ceil(((snapshot?.retryMs ?? 0) - elapsed) / 1000));
  const credentials = phase === "ready" || phase === "expired" || phase === "failed" || pending;
  function dismiss() {
    if (active.current) return;
    dialog.current?.close();
    close();
  }
  function fail(text: string, field = "") {
    setProblem({ text, field });
    if (field) dialog.current?.querySelector<HTMLInputElement>(`#${field}`)?.focus();
  }
  async function run(action: VerificationAction, body: unknown = {}) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    const timeout = setTimeout(() => controller.abort(), 12000);
    setBusy(true);
    setProblem({ field: "", text: "" });
    try {
      const result = await exchange(action, controller.signal, auth.csrf, body);
      if (active.current !== controller) return;
      if (isVerificationState(result)) {
        const at = performance.now();
        setNow(at);
        setSnapshot({ ...result, at });
        if (action === "email-request") {
          dialog.current?.querySelector("form")?.reset();
          dialog.current?.querySelector<HTMLInputElement>("#code")?.focus();
        }
      } else if (isAuthResult(result) && "error" in result) {
        if (result.error === "expired" || result.error === "forbidden")
          exit(undefined, errors[result.error]);
        else if (result.error === "invalid_credentials")
          fail("Check your current password.", "currentPassword");
        else if (result.error === "invalid_proof")
          fail(errors.invalid_proof, pending ? "code" : "");
        else fail(errors[result.error]);
      } else if (
        isAuthResult(result) &&
        "state" in result &&
        result.state === "guest" &&
        action === "email-confirm"
      ) {
        exit(result, "Test address verified. Sign in with your new password.");
      } else throw new Error();
    } catch {
      if (active.current === controller)
        fail(
          navigator.onLine
            ? "Couldn’t confirm the result. Close and reopen to check."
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
  const initial = useEffectEvent(() => void run("email-status"));
  useEffect(() => {
    dialog.current?.showModal();
    initial();
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, []);
  useEffect(() => {
    if (phase)
      dialog.current
        ?.querySelector<HTMLInputElement>(pending ? "#code" : "#currentPassword")
        ?.focus();
  }, [phase, pending]);
  useEffect(() => {
    if (!snapshot || (!resend && !pending)) return;
    const tick = () => setNow(performance.now());
    const timer = setTimeout(
      tick,
      resend ? 1000 : Math.max(1, snapshot.at + snapshot.remainingMs - performance.now()),
    );
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [snapshot, resend, pending]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (active.current || !credentials) return;
    const data = new FormData(event.currentTarget);
    const currentPassword = String(data.get("currentPassword") ?? "");
    const sending =
      !pending ||
      (event.nativeEvent instanceof SubmitEvent && event.nativeEvent.submitter?.id === "resend");
    const code = String(data.get("code") ?? "").trim();
    if (!sending && !/^[a-zA-Z0-9_-]{32}$/.test(code))
      return fail("Paste the full 32-character code.", "code");
    if (!currentPassword) return fail("Enter your current password.", "currentPassword");
    if (sending) {
      if (!resend) void run("email-request", { currentPassword });
      return;
    }
    const newPassword = String(data.get("newPassword") ?? "");
    const issue = replacementProblem(currentPassword, newPassword, data.get("confirmation"));
    if (issue)
      return fail(
        issue.reason === "mismatch" ? "Passwords don’t match." : errors[issue.reason],
        issue.field,
      );
    void run("email-confirm", { code, currentPassword, newPassword });
  }
  const error = (field: string) => (problem.field === field ? problem.text : "");
  return (
    <dialog
      className="securityDialog verifyDialog"
      aria-labelledby="verify-title"
      aria-describedby="verify-copy"
      ref={dialog}
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
    >
      <div className="dialogTitle">
        <div className="glass">
          <Icon name="mail" />
        </div>
        <h2 id="verify-title">Verify email</h2>
      </div>
      <p id="verify-copy" role="status">
        {phase ? instructions[phase] : busy ? "Checking availability…" : ""}
      </p>
      <form
        method="post"
        noValidate
        onSubmit={submit}
        aria-busy={busy}
        onInput={() => setProblem({ field: "", text: "" })}
      >
        {credentials && (
          <>
            <input
              hidden
              readOnly
              type="text"
              name="email"
              autoComplete="username"
              value={auth.email}
            />
            {pending && (
              <div className="field">
                <label htmlFor="code">Verification code</label>
                <div className="inputWrap">
                  <Icon name="mail" />
                  <input
                    id="code"
                    type="password"
                    name="code"
                    autoComplete="one-time-code"
                    spellCheck={false}
                    autoCapitalize="none"
                    required
                    aria-invalid={!!error("code")}
                    aria-describedby="code-help"
                  />
                </div>
                <div className="help" id="code-help">
                  {error("code") ? (
                    <Feedback message={error("code")} />
                  ) : (
                    "Sent offline. Valid for up to 15 minutes."
                  )}
                </div>
              </div>
            )}
            <PasswordField
              name="currentPassword"
              label="Current password"
              problem={error("currentPassword")}
            />
            {pending && (
              <>
                <PasswordField
                  name="newPassword"
                  label="New password"
                  guide
                  problem={error("newPassword")}
                />
                <PasswordField
                  name="confirmation"
                  label="Confirm new password"
                  problem={error("confirmation")}
                />
              </>
            )}
          </>
        )}
        {!problem.field && <Feedback message={problem.text} />}
        <div className="dialogActions">
          <button type="button" className="settingAction cancel" disabled={busy} onClick={dismiss}>
            {credentials ? "Cancel" : "Close"}
          </button>
          {credentials ? (
            <button type="submit" className="primary" disabled={busy || (!pending && !!resend)}>
              {busy
                ? "Working…"
                : pending
                  ? "Verify & sign out"
                  : resend
                    ? `Retry in ${resend}s`
                    : phase === "ready"
                      ? "Send code"
                      : "Resend code"}
            </button>
          ) : (
            (!phase || phase === "sending") && (
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={() => void run("email-status")}
              >
                Check again
              </button>
            )
          )}
        </div>
        {pending && (
          <button id="resend" type="submit" className="textAction" disabled={!!resend || busy}>
            {resend ? `Resend in ${resend}s` : "Resend code"}
          </button>
        )}
      </form>
    </dialog>
  );
}
