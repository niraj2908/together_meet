import { useEffect, useEffectEvent, useRef, useState, type FormEvent } from "react";
import {
  canonicalEmail,
  isAuthResult,
  passwordProblem,
  type AuthFailure,
  type AuthResult,
  type AuthState,
} from "@together/contracts";

const errors: Record<AuthFailure, string> = {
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
function Icon({ name }: { name: keyof typeof paths }) {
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

type Action = "login" | "register" | "logout" | "session";
async function call(
  action: Action,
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

export function Account() {
  const [dark, setDark] = useState(() => matchMedia("(prefers-color-scheme: dark)").matches);
  const [signup, setSignup] = useState(location.pathname === "/signup");
  const [session, setSession] = useState<AuthState | null>(null);
  const [busy, setBusy] = useState<Action | null>("session");
  const [shown, setShown] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [notice, setNotice] = useState("");
  const [field, setField] = useState("");
  const current = useRef<AbortController | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const email = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const title =
    session?.state === "signed_in"
      ? "You're signed in"
      : signup
        ? "Create account"
        : "Welcome back";
  const focusTitle = () => requestAnimationFrame(() => heading.current?.focus());
  function showError(message: string, target = "") {
    setFeedback(message);
    setField(target);
    if (target === "email") email.current?.focus();
    if (target === "password") password.current?.focus();
  }

  async function run(action: Action, body?: unknown) {
    if (current.current) return;
    const controller = new AbortController();
    current.current = controller;
    setBusy(action);
    setFeedback("");
    setField("");
    setNotice("");
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const result = await call(
        action,
        controller.signal,
        action === "session" ? undefined : session?.csrf,
        body,
      );
      if (current.current !== controller) return;
      if ("error" in result) {
        const reason = result.error;
        if (reason === "forbidden") {
          setSession(null);
          showError(errors.forbidden);
        } else {
          if (action === "session" || action === "logout") setSession(null);
          showError(
            errors[reason],
            reason === "invalid_email" ? "email" : reason.startsWith("password_") ? "password" : "",
          );
        }
        return;
      }
      if (password.current) password.current.value = "";
      setShown(false);
      if (result.state === "registered") {
        history.replaceState(null, "", "/");
        setSignup(false);
        setNotice(
          "If this address was available, your account is ready. Sign in with your password.",
        );
      } else {
        if (result.state === "signed_in" || action === "logout") {
          history.replaceState(null, "", "/");
          setSignup(false);
        }
        setSession(result);
      }
      if (action !== "session") focusTitle();
    } catch {
      if (current.current === controller) {
        if (action === "session" || action === "logout") setSession(null);
        showError(errors.unavailable);
      }
    } finally {
      clearTimeout(timeout);
      if (current.current === controller) {
        current.current = null;
        setBusy(null);
      }
    }
  }

  const refresh = useEffectEvent(() => {
    if (!current.current) void run("session");
  });
  useEffect(() => {
    const back = () => {
      current.current?.abort();
      current.current = null;
      setSession(null);
      setSignup(location.pathname === "/signup");
      refresh();
    };
    const resume = (e: PageTransitionEvent) => {
      if (e.persisted) back();
    };
    refresh();
    window.addEventListener("popstate", back);
    window.addEventListener("pageshow", resume);
    return () => {
      current.current?.abort();
      current.current = null;
      window.removeEventListener("popstate", back);
      window.removeEventListener("pageshow", resume);
    };
  }, []);
  useEffect(() => {
    document.title = `${title} · Together Meet`;
  }, [title]);
  useEffect(() => {
    if (session?.state !== "signed_in") return;
    const check = () => {
      if (!document.hidden) refresh();
    };
    document.addEventListener("visibilitychange", check);
    const timer = setInterval(check, 60000);
    return () => {
      document.removeEventListener("visibilitychange", check);
      clearInterval(timer);
    };
  }, [session]);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!email.current || !password.current || current.current || !session) return;
    const address = canonicalEmail(email.current.value);
    const secret = password.current.value;
    if (!address) return showError(errors.invalid_email, "email");
    if (!secret) return showError("Enter your password.", "password");
    const problem = passwordProblem(secret);
    if (problem && (signup || problem === "password_size"))
      return showError(errors[problem], "password");
    void run(signup ? "register" : "login", { email: address, password: secret });
  }
  const message = feedback && (
    <p className="authError" id="auth-error" role="alert">
      {feedback}
    </p>
  );
  return (
    <div className="account" data-dark={dark}>
      <div className="entry">
        <div className="wordmark">
          <img src={new URL("./mark.svg", import.meta.url).href} width="44" height="44" alt="" />
          Together Meet
        </div>
        <button
          type="button"
          className="scheme"
          aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
          onClick={() => setDark(!dark)}
        >
          <Icon name={dark ? "sun" : "moon"} />
        </button>
        <main className="formArea" aria-busy={!!busy}>
          {!session ? (
            <div role="status">
              {busy ? (
                "Checking your session…"
              ) : (
                <>
                  {message}
                  <button type="button" className="primary" onClick={() => void run("session")}>
                    Try again
                  </button>
                </>
              )}
            </div>
          ) : session.state === "signed_in" ? (
            <>
              <div className="confirmation">
                <Icon name="check" />
              </div>
              <h1 ref={heading} tabIndex={-1}>
                You're signed in
              </h1>
              <p className="address">{session.email}</p>
              {!session.verified && (
                <div className="verification">
                  <Icon name="mail" />
                  <div>
                    <strong>Email unverified</strong>
                    <p>Email verification isn’t available in this local version.</p>
                  </div>
                </div>
              )}
              {message}
              <button
                type="button"
                className="primary"
                disabled={!!busy}
                onClick={() => void run("logout")}
              >
                {busy === "logout" ? "Signing out…" : "Sign out"}
                <Icon name="out" />
              </button>
            </>
          ) : (
            <>
              <h1 ref={heading} tabIndex={-1}>
                {title}
              </h1>
              <p className="intro">
                {signup
                  ? "Get started with Together Meet."
                  : "Sign in to your Together Meet account."}
              </p>
              {notice && (
                <p className="notice" role="status">
                  {notice}
                </p>
              )}
              <form noValidate onSubmit={submit} method="post">
                <label htmlFor="email">Email address</label>
                <div className="inputWrap">
                  <Icon name="mail" />
                  <input
                    id="email"
                    name="email"
                    type="email"
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                    placeholder="you@example.com"
                    required
                    ref={email}
                    aria-invalid={field === "email"}
                    aria-describedby={field === "email" ? "auth-error" : undefined}
                  />
                </div>
                {field === "email" && message}
                <label htmlFor="password">Password</label>
                <div className="inputWrap">
                  <Icon name="lock" />
                  <input
                    id="password"
                    name="password"
                    type={shown ? "text" : "password"}
                    autoComplete={signup ? "new-password" : "current-password"}
                    placeholder={signup ? "Create a password" : "Enter your password"}
                    required
                    ref={password}
                    aria-invalid={field === "password"}
                    aria-describedby={
                      field === "password" ? "auth-error" : signup ? "guidance" : undefined
                    }
                  />
                  <button
                    className="reveal"
                    type="button"
                    aria-label={shown ? "Hide password" : "Show password"}
                    onClick={() => setShown(!shown)}
                  >
                    <Icon name={shown ? "hide" : "eye"} />
                  </button>
                </div>
                {signup && (
                  <p id="guidance">Use at least 15 characters. Spaces and Unicode are welcome.</p>
                )}
                {field !== "email" && message}
                <button className="primary" type="submit" disabled={!!busy}>
                  {busy
                    ? signup
                      ? "Creating account…"
                      : "Signing in…"
                    : signup
                      ? "Create account"
                      : "Sign in"}
                  <Icon name="arrow" />
                </button>
              </form>
              <p className="alternate">
                {signup ? "Already have an account?" : "New to Together Meet?"}{" "}
                <a
                  href={signup ? "/" : "/signup"}
                  onClick={(event) => {
                    if (event.ctrlKey || event.metaKey || event.shiftKey) return;
                    event.preventDefault();
                    if (current.current) return;
                    history.pushState(null, "", signup ? "/" : "/signup");
                    if (password.current) password.current.value = "";
                    setSignup(!signup);
                    setShown(false);
                    setFeedback("");
                    setField("");
                    setNotice("");
                    focusTitle();
                  }}
                >
                  {signup ? "Sign in" : "Create account"}
                </a>
              </p>
            </>
          )}
        </main>
      </div>
      <div className="ocean" aria-hidden="true">
        <img src={new URL("./conversation.svg", import.meta.url).href} alt="" />
      </div>
    </div>
  );
}
