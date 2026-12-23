import { useEffect, useEffectEvent, useRef, useState, type FormEvent } from "react";
import {
  trialRP,
  passkeyOptions,
  passkeyList,
  passkeyLabel,
  isAuthResult,
  type AuthState,
  type PasskeyAction,
  type PasskeyItem,
  type PasskeyOptions,
} from "@together/contracts";
import { exchange, Feedback, PasswordField, errors } from "./account-ui.tsx";

export type Props = {
  auth: AuthState;
  ready?: () => void;
  leave?: (guest?: Extract<AuthState, { state: "guest" }>, message?: string) => void;
};

function supported() {
  return (
    window.isSecureContext &&
    typeof PublicKeyCredential !== "undefined" &&
    !!navigator.credentials &&
    typeof PublicKeyCredential.parseCreationOptionsFromJSON === "function" &&
    typeof PublicKeyCredential.parseRequestOptionsFromJSON === "function" &&
    typeof PublicKeyCredential.prototype.toJSON === "function"
  );
}

async function promptDevice(options: PasskeyOptions, signal: AbortSignal) {
  const { challenge, userHandle, exclude } = options;
  const credential =
    userHandle && exclude
      ? await navigator.credentials.create({
          signal,
          publicKey: PublicKeyCredential.parseCreationOptionsFromJSON({
            challenge,
            timeout: 90000,
            rp: { id: trialRP, name: "Together Meet trial" },
            user: {
              id: userHandle,
              name: `Trial ${userHandle.slice(0, 8)}`,
              displayName: "Together Meet trial",
            },
            pubKeyCredParams: [
              { type: "public-key", alg: -7 },
              { type: "public-key", alg: -257 },
            ],
            excludeCredentials: exclude.map((id) => ({ type: "public-key", id })),
            attestation: "none",
            authenticatorSelection: {
              residentKey: "required",
              requireResidentKey: true,
              userVerification: "required",
            },
            extensions: { credProps: true },
          }),
        })
      : await navigator.credentials.get({
          signal,
          publicKey: PublicKeyCredential.parseRequestOptionsFromJSON({
            challenge,
            timeout: 90000,
            rpId: trialRP,
            userVerification: "required",
          }),
        });
  if (
    !(credential instanceof PublicKeyCredential) ||
    credential.getClientExtensionResults().credProps?.rk === false
  )
    throw new Error();
  const { id, response } = credential.toJSON();
  const base = { id, challenge, clientDataJSON: response.clientDataJSON };
  if ("attestationObject" in response)
    return { ...base, attestationObject: response.attestationObject };
  if (!response.userHandle) throw new Error();
  return {
    ...base,
    userHandle: response.userHandle,
    signature: response.signature,
    authenticatorData: response.authenticatorData,
  };
}

export default function Passkeys({ auth, ready, leave }: Props) {
  const [items, setItems] = useState<PasskeyItem[] | null>(null);
  const [choice, setChoice] = useState<"add" | PasskeyItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [prompt, setPrompt] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const active = useRef<AbortController | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const manage = auth.state === "signed_in";
  const eligible = manage && auth.verified;
  const capable = supported();
  useEffect(() => {
    if (choice) dialog.current?.showModal();
  }, [choice]);
  function close() {
    dialog.current?.close();
    setChoice(null);
    setError("");
    trigger.current?.focus();
  }
  async function request(
    action: "passkey-login" | "passkey-list" | "passkey-remove" | "passkey-enroll",
    payload?: unknown,
    label = "",
  ) {
    if (active.current) return;
    const c = new AbortController();
    active.current = c;
    setBusy(true);
    setError("");
    setNotice("");
    let cancel: string | undefined;
    const adding = action === "passkey-enroll";
    const call = async (name: PasskeyAction, body?: unknown) => {
      const result = await exchange(
        name,
        AbortSignal.any([c.signal, AbortSignal.timeout(12000)]),
        auth.csrf,
        body,
      );
      if (c.signal.aborted || !result || typeof result !== "object") throw new Error();
      if (isAuthResult(result) && "error" in result) {
        if (result.error === "expired" || result.error === "forbidden") {
          if (manage) leave?.();
          else ready?.();
        }
        setError(
          result.error === "limited"
            ? errors.limited
            : result.error === "invalid_credentials"
              ? "Check your current password."
              : result.error === "invalid_proof"
                ? "Passkey not accepted or request expired. Try again or use your password."
                : errors.unavailable,
        );
        return null;
      }
      return result;
    };
    try {
      let result = await call(action, payload);
      if (!result) return;
      if (action === "passkey-remove") {
        if (!isAuthResult(result) || !("state" in result) || result.state !== "guest")
          throw new Error();
        leave?.(result, "Passkey removed. Sign in again with your password or another passkey.");
        return;
      }
      if (action !== "passkey-list") {
        if (
          !(
            "state" in result &&
            result.state === "options" &&
            "options" in result &&
            passkeyOptions(result.options, adding)
          )
        )
          throw new Error();
        cancel = result.options.challenge;
        setPrompt(true);
        const response = await promptDevice(result.options, c.signal);
        if (c.signal.aborted) return;
        setPrompt(false);
        cancel = undefined;
        const complete = adding
          ? await call("passkey-register", { ...response, label })
          : await call("passkey-assert", response);
        if (!complete) return;
        if (!("state" in complete && complete.state === "updated")) throw new Error();
        if (!adding) {
          ready?.();
          return;
        }
        close();
        setNotice("Passkey added.");
        setItems(null);
        result = await call("passkey-list");
        if (!result) return;
      }
      if (
        !(
          "state" in result &&
          result.state === "passkeys" &&
          "items" in result &&
          passkeyList(result.items)
        )
      )
        throw new Error();
      setItems(result.items);
    } catch (e) {
      if (active.current === c)
        setError(
          c.signal.aborted
            ? "Request cancelled."
            : e instanceof DOMException && e.name === "InvalidStateError"
              ? "A passkey already exists here. Choose another authenticator."
              : cancel
                ? "Passkey cancelled or unavailable. Try again or use your password."
                : "Couldn’t confirm the result. Refresh to check before trying again.",
        );
    } finally {
      if (cancel)
        void exchange(
          adding ? "passkey-cancel-enrollment" : "passkey-cancel-login",
          AbortSignal.timeout(5000),
          auth.csrf,
          { challenge: cancel },
        ).catch(() => {});
      if (active.current === c) {
        active.current = null;
        setBusy(false);
        setPrompt(false);
      }
    }
  }
  const reload = useEffectEvent(() => void request("passkey-list"));
  useEffect(() => {
    if (eligible && auth.csrf) reload();
    const abort = () => {
      active.current?.abort();
      active.current = null;
    };
    return abort;
  }, [eligible, auth.csrf]);

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!choice || active.current) return;
    const data = new FormData(e.currentTarget);
    const currentPassword = data.get("currentPassword");
    const label = String(data.get("nickname") ?? "").trim();
    if (!passkeyLabel(label)) {
      setError("Use up to 32 letters, numbers, spaces or . _ ( ) -");
      return;
    }
    if (!currentPassword) {
      setError("Enter your current password.");
      return;
    }
    e.currentTarget.reset();
    if (choice === "add")
      void request("passkey-enroll", { currentPassword, confirmation: "passkey-enroll" }, label);
    else
      void request("passkey-remove", {
        currentPassword,
        confirmation: "passkey-remove",
        reference: choice.reference,
      });
  }
  function choose(item: "add" | PasskeyItem, button: HTMLButtonElement) {
    trigger.current = button;
    setChoice(item);
    setError("");
    setNotice("");
  }
  const cancel = (
    <button
      type="button"
      className="settingAction cancel"
      disabled={busy && !prompt}
      onClick={() => (busy ? active.current?.abort() : close())}
    >
      Cancel
    </button>
  );
  const status = (
    <>
      {busy && <p role="status">{prompt ? "Waiting for your authenticator…" : "Checking…"}</p>}
      <Feedback message={error} />
    </>
  );
  return (
    <div aria-busy={busy}>
      {!capable && (
        <p>Passkey creation and sign-in are unavailable in this browser. Use your password.</p>
      )}
      {!choice && status}
      {notice && <p role="status">{notice}</p>}
      {manage ? (
        !eligible ? (
          <p>Verify your account before adding a passkey.</p>
        ) : (
          <>
            <p>
              Keep your password for recovery and managing passkeys. If you lose a device, remove
              its passkey here.
            </p>
            {items?.length === 0 && <p>No passkeys added.</p>}
            {items?.map((item, i) => (
              <div key={item.reference}>
                <span>
                  {item.label || `Passkey ${i + 1}`} · {new Date(item.created).toLocaleString()}
                </span>
                <button
                  className="settingAction"
                  type="button"
                  disabled={busy}
                  aria-label={`Remove ${item.label || `passkey ${i + 1}`}`}
                  onClick={(e) => choose(item, e.currentTarget)}
                >
                  Remove
                </button>
              </div>
            ))}
            {!items && !busy && (
              <button
                className="settingAction"
                type="button"
                onClick={() => void request("passkey-list")}
              >
                Retry
              </button>
            )}
            {items && items.length < 5 && capable && (
              <button
                type="button"
                className="settingAction add"
                disabled={busy}
                onClick={(e) => choose("add", e.currentTarget)}
              >
                Add passkey
              </button>
            )}
            {items?.length === 5 && <p>Remove a passkey before adding another.</p>}
          </>
        )
      ) : (
        capable && (
          <>
            <button
              type="button"
              className="settingAction signin"
              disabled={busy}
              onClick={() => void request("passkey-login")}
            >
              Sign in with passkey
            </button>
            {prompt && cancel}
          </>
        )
      )}
      {choice && manage && (
        <dialog
          className="securityDialog"
          ref={dialog}
          aria-labelledby="passkey-title"
          aria-describedby="passkey-effect"
          onCancel={(e) => {
            e.preventDefault();
            if (!busy) close();
            else if (prompt) active.current?.abort();
          }}
        >
          <h2 id="passkey-title">
            {choice === "add" ? "Add passkey?" : `Remove ${choice.label || "passkey"}?`}
          </h2>
          <p id="passkey-effect">
            {choice === "add"
              ? "Only enroll an authenticator you control. A synced copy may work on other devices."
              : "This signs you out everywhere and ends dependent meetings. Copies in your passkey manager must be deleted separately."}
          </p>
          <form method="post" onSubmit={submit}>
            <input hidden readOnly autoComplete="username" value={auth.email} />
            {choice === "add" && (
              <div className="field">
                <label htmlFor="nickname">Label (optional)</label>
                <div className="inputWrap">
                  <input
                    id="nickname"
                    maxLength={64}
                    name="nickname"
                    autoComplete="off"
                    placeholder="No personal details"
                  />
                </div>
              </div>
            )}
            <PasswordField name="currentPassword" label="Current password" problem="" />
            {status}
            <div className="dialogActions">
              {cancel}
              <button
                type="submit"
                className="primary"
                disabled={busy}
                data-danger={choice !== "add"}
              >
                {choice === "add" ? "Create passkey" : "Remove and sign out"}
              </button>
            </div>
          </form>
        </dialog>
      )}
    </div>
  );
}
