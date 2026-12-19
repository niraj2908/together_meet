import { lazy, useEffect, useEffectEvent, useRef, useState, type FormEvent } from "react";
import { canonicalEmail, passwordProblem, type AuthState } from "@together/contracts";
import { call, errors, Icon, routeUnavailable, type Action } from "./account-ui.tsx";
import { flushSync } from "react-dom";

const Security = lazy(() => import("./security.tsx").catch(routeUnavailable));

export function Account() {
  const [dark, setDark] = useState(() => matchMedia("(prefers-color-scheme: dark)").matches);
  const [signup, setSignup] = useState(location.pathname === "/signup");
  const [settings, setSettings] = useState(location.pathname === "/security");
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
      if (result.state === "sessions" || result.state === "updated") throw new Error();
      if (password.current) password.current.value = "";
      setShown(false);
      if (result.state === "registered") {
        history.replaceState(null, "", "/");
        setSignup(false);
        setNotice(
          "If this address was available, your account is ready. Sign in with your password.",
        );
      } else {
        if (result.state === "guest" && location.pathname === "/security") {
          history.replaceState(null, "", "/");
          setSettings(false);
          setNotice(errors.expired);
        } else if (
          (result.state === "signed_in" && location.pathname !== "/security") ||
          action === "logout"
        ) {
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
      setSettings(location.pathname === "/security");
      refresh();
    };
    const resume = (e: PageTransitionEvent) => {
      if (e.persisted) back();
    };
    const hide = () => {
      current.current?.abort();
      current.current = null;
      flushSync(() => setSession(null));
    };
    refresh();
    window.addEventListener("pagehide", hide);
    window.addEventListener("popstate", back);
    window.addEventListener("pageshow", resume);
    return () => {
      current.current?.abort();
      current.current = null;
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("popstate", back);
      window.removeEventListener("pageshow", resume);
    };
  }, []);
  useEffect(() => {
    document.title = `${settings ? "Account security" : title} · Together Meet`;
  }, [title, settings]);
  useEffect(() => {
    if (session?.state !== "signed_in" || settings) return;
    const check = () => {
      if (!document.hidden) refresh();
    };
    document.addEventListener("visibilitychange", check);
    const timer = setInterval(check, 60000);
    return () => {
      document.removeEventListener("visibilitychange", check);
      clearInterval(timer);
    };
  }, [session, settings]);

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
  if (settings && session?.state === "signed_in") {
    return (
      <Security
        auth={session}
        dark={dark}
        toggle={() => setDark(!dark)}
        leave={(guest, message) => {
          history.replaceState(null, "", "/");
          setSettings(false);
          setSignup(false);
          setSession(guest ?? null);
          if (guest) {
            setNotice(message ?? "");
            focusTitle();
          } else {
            void run("session").then(() => {
              if (message) setNotice(message);
            });
          }
        }}
      />
    );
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
                onClick={() => {
                  history.pushState(null, "", "/security");
                  setSettings(true);
                }}
              >
                <Icon name="lock" />
                Account security
              </button>
              <button
                type="button"
                className="signOut"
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
