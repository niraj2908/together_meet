import { useEffect, useEffectEvent, useRef, useState, type FormEvent } from "react";
import {
  consentLocation,
  externalStatus,
  isAuthResult,
  providers,
  type AuthState,
  type ExternalAction,
  type ExternalStatus,
  type Provider,
} from "@together/contracts";
import { errors, exchange, Feedback, PasswordField } from "./account-ui.tsx";

export type ExternalProps = {
  auth: AuthState;
  manage?: boolean;
  returned: string;
  leave?: (guest?: Extract<AuthState, { state: "guest" }>, message?: string) => void;
};
const names = { google: "Google", github: "GitHub" };
type Choice = { provider: Provider; remove: boolean };

export default function External({ auth, manage, returned, leave }: ExternalProps) {
  const [status, setStatus] = useState<ExternalStatus | null>(null);
  const [choice, setChoice] = useState<Choice | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = useRef<AbortController | null>(null);
  const modal = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const read = manage ? "external-list" : "external-status";
  async function request(action: ExternalAction, provider?: Provider, password?: string) {
    if (active.current) return;
    const c = new AbortController();
    active.current = c;
    setBusy(true);
    setError("");
    const timeout = setTimeout(() => c.abort(), 12000);
    try {
      const result = await exchange(
        action,
        c.signal,
        auth.csrf,
        provider
          ? { provider, ...(password ? { currentPassword: password, confirmation: action } : {}) }
          : {},
      );
      if (active.current !== c) return;
      if (externalStatus(result) && action === read) setStatus(result);
      else if (isAuthResult(result)) {
        if ("error" in result) {
          if (result.error === "expired" || result.error === "forbidden") {
            if (leave) leave(undefined, errors[result.error]);
            else setError(errors[result.error]);
          } else
            setError(
              result.error === "invalid_credentials"
                ? "Check your current password."
                : errors[result.error],
            );
        } else if (action === "external-unlink" && result.state === "guest")
          leave?.(result, "Sign-in removed. You’re signed out everywhere.");
        else throw new Error();
      } else if (
        provider &&
        result &&
        typeof result === "object" &&
        "state" in result &&
        result.state === "consent" &&
        "url" in result
      ) {
        const target = consentLocation(result.url, provider);
        if (!target) throw new Error();
        location.assign(target);
      } else throw new Error();
    } catch {
      if (active.current === c) setError(errors.unavailable);
    } finally {
      clearTimeout(timeout);
      if (active.current === c) {
        active.current = null;
        setBusy(false);
      }
    }
  }
  const load = useEffectEvent(() => void request(read));
  useEffect(() => {
    load();
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, []);
  useEffect(() => {
    if (choice) modal.current?.showModal();
  }, [choice]);
  function close() {
    if (active.current) return;
    modal.current?.close();
    setChoice(null);
    setError("");
    trigger.current?.focus();
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!choice) return;
    const password = String(new FormData(e.currentTarget).get("currentPassword") ?? "");
    if (!password) {
      setError("Enter your current password.");
      return;
    }
    void request(choice.remove ? "external-unlink" : "external-link", choice.provider, password);
  }
  return (
    <div aria-busy={busy}>
      {returned === "error" && (
        <p role="alert">Couldn’t complete that request. Check your linked sign-ins or try again.</p>
      )}
      {returned === "cancelled" && <p role="status">Request cancelled.</p>}
      {!choice && error && <Feedback message={error} id="provider-error" />}
      {busy && !choice && <p role="status">Checking sign-in options…</p>}
      {!status && !busy && (
        <button className="textAction" type="button" onClick={() => void request(read)}>
          Try again
        </button>
      )}
      {status &&
        (status.enabled.length === 0 ? (
          <p>
            {manage && auth.state === "signed_in" && !auth.verified
              ? "Verify your account before linking a sign-in. "
              : ""}
            External sign-in is unavailable for this account or environment.
          </p>
        ) : (
          <>
            <p>
              {manage
                ? "Link only an account you control. Your password stays available."
                : "Use a previously linked account. Matching email addresses won’t link accounts."}
            </p>
            {providers.map((provider) => {
              const remove = status.linked.includes(provider);
              if (!status.enabled.includes(provider)) return null;
              if (manage && !remove && provider === "github")
                return (
                  <p key={provider}>
                    GitHub linking is unavailable because recent authentication can’t be verified.
                  </p>
                );
              return (
                <div key={provider}>
                  {manage && (
                    <span>
                      {names[provider]} · {remove ? "Linked" : "Not linked"}
                    </span>
                  )}
                  <button
                    data-provider={provider}
                    className="settingAction"
                    type="button"
                    disabled={busy}
                    onClick={(e) => {
                      if (manage) {
                        trigger.current = e.currentTarget;
                        setError("");
                        setChoice({ provider, remove });
                      } else void request("external-login", provider);
                    }}
                  >
                    {manage ? (remove ? "Unlink" : "Link") : "Continue with"} {names[provider]}
                  </button>
                </div>
              );
            })}
          </>
        ))}
      {choice && auth.state === "signed_in" && (
        <dialog
          ref={modal}
          className="securityDialog"
          aria-labelledby="provider-title"
          aria-describedby="provider-effect"
          onCancel={(e) => {
            e.preventDefault();
            close();
          }}
        >
          <h2 id="provider-title">
            {choice.remove ? "Unlink" : "Link"} {names[choice.provider]}?
          </h2>
          <p id="provider-effect">
            {choice.remove
              ? "This removes this sign-in, signs you out everywhere and ends dependent meetings. Use your password to sign in again."
              : "After you confirm your password, authenticate again at Google. That Google account will be able to sign in here."}
          </p>
          <form method="post" onSubmit={submit}>
            <input hidden readOnly autoComplete="username" value={auth.email} />
            <PasswordField name="currentPassword" label="Current password" problem={error} />
            <div className="dialogActions">
              <button
                type="button"
                className="settingAction cancel"
                disabled={busy}
                onClick={close}
              >
                Cancel
              </button>
              <button className="primary" type="submit" data-danger={choice.remove} disabled={busy}>
                {busy ? "Checking…" : choice.remove ? "Unlink and sign out" : "Continue to Google"}
              </button>
            </div>
          </form>
        </dialog>
      )}
    </div>
  );
}
