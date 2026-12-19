import {
  isAuthResult,
  type AuthFailure,
  type AuthResult,
  type SecurityAction,
} from "@together/contracts";
export const errors: Record<AuthFailure, string> = {
  expired: "Your session ended. Please sign in again.",
  missing_session: "That session is no longer available.",
  password_unchanged: "Choose a password different from your current one.",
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
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}

export type Action = "login" | "register" | "logout" | "session";
export async function call(
  action: Action | "sessions" | SecurityAction,
  signal: AbortSignal,
  csrf?: string,
  payload?: unknown,
): Promise<AuthResult> {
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
  if (!isAuthResult(result) || response.ok === "error" in result) throw new Error();
  return result;
}
export function routeUnavailable() {
  return {
    default: () => (
      <main className="account" role="alert">
        <div className="entry">
          <div className="formArea">
            <p>This view couldn’t load. Check your connection and try again.</p>
            <button type="button" className="primary" onClick={() => location.reload()}>
              Reload page
            </button>
          </div>
        </div>
      </main>
    ),
  };
}
