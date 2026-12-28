import { lazy, useEffect, useEffectEvent, useRef, useState, type FormEvent } from "react";
import { canonicalEmail, parseLocator, passwordProblem, type AuthState } from "@together/contracts";
import {
  BrandBar,
  ExternalOptions,
  PasskeyOptions,
  call,
  errors,
  Feedback,
  Icon,
  PasswordField,
  routeUnavailable,
  type Action,
} from "./account-ui.tsx";
import { flushSync } from "react-dom";

const Meetings = lazy(() => import("./meetings.tsx").catch(routeUnavailable));
function takeInvitation() {
  if (location.pathname !== "/join") return null;
  const value = parseLocator(location.href, location.origin);
  history.replaceState(null, "", "/join");
  return value ?? "";
}
// Strip fragments before React renders, session bootstrap or development reloads.
let initialInvitation = takeInvitation();
let returned = /^#provider-(linked|cancelled|error)$/.test(location.hash)
  ? location.hash.slice(10)
  : "";
if (returned) history.replaceState(null, "", location.pathname);
const Recovery = lazy(() => import("./recovery.tsx").catch(routeUnavailable));
const Security = lazy(() => import("./security.tsx").catch(routeUnavailable));

export function Account() {
  const [providerResult, setProviderResult] = useState(returned);
  const [dark, setDark] = useState(() => matchMedia("(prefers-color-scheme: dark)").matches);
  const [invitation, setInvitation] = useState<string | null>(initialInvitation);
  const [temporary, setTemporary] = useState(
    location.pathname === "/guest" || location.pathname === "/host",
  );
  const [inRoom, setInRoom] = useState(false);
  const [recover, setRecover] = useState(false);
  const [signup, setSignup] = useState(location.pathname === "/signup");
  const [settings, setSettings] = useState(location.pathname === "/security");
  const [session, setSession] = useState<AuthState | null>(null);
  const [busy, setBusy] = useState<Action | null>("session");
  const [feedback, setFeedback] = useState("");
  const [notice, setNotice] = useState("");
  const [field, setField] = useState("");
  const current = useRef<AbortController | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const email = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const title =
    session?.state === "signed_in" ? "Meetings" : signup ? "Create account" : "Welcome back";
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
        if (action === "session" && session?.state === "signed_in" && result.state === "guest")
          setNotice(errors.expired);
        if (action === "logout") {
          setInvitation(null);
          setTemporary(false);
        }
        setSession(result);
      }
      if (action !== "session") focusTitle();
    } catch {
      if (current.current === controller) {
        if (action === "session" || action === "logout") setSession(null);
        showError(
          navigator.onLine ? errors.unavailable : "You’re offline. Reconnect and try again.",
        );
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
    initialInvitation = null;
    returned = "";
    const back = () => {
      setInvitation(takeInvitation());
      setTemporary(location.pathname === "/guest" || location.pathname === "/host");
      current.current?.abort();
      current.current = null;
      setSession(null);
      setRecover(false);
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
    document.title = `${settings ? "Account security" : recover ? "Password recovery" : title} · Together Meet`;
  }, [title, settings, recover]);
  useEffect(() => {
    if (session?.state !== "signed_in" || settings || inRoom) return;
    const check = () => {
      if (!document.hidden) refresh();
    };
    document.addEventListener("visibilitychange", check);
    const timer = setInterval(check, 60000);
    return () => {
      document.removeEventListener("visibilitychange", check);
      clearInterval(timer);
    };
  }, [session, settings, inRoom]);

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
  const securityPage =
    settings && session?.state === "signed_in" ? (
      <Security
        auth={session}
        providerResult={providerResult}
        dark={dark}
        toggle={() => setDark(!dark)}
        leave={(guest, message) => {
          setProviderResult("");
          history.replaceState(null, "", "/");
          setSettings(false);
          setSignup(false);
          setSession(guest ?? null);
          if (guest) {
            setNotice(message ?? "");
            focusTitle();
          } else {
            void run("session").then(() => {
              focusTitle();
              if (message) setNotice(message);
            });
          }
        }}
      />
    ) : null;
  if (securityPage && !inRoom) return securityPage;
  if (session && (session.state === "signed_in" || temporary)) {
    return (
      <>
        {securityPage}
        <div hidden={!!securityPage}>
          <Meetings
            settingsOpen={!!securityPage}
            inRoom={setInRoom}
            guestEntry={session.state === "guest" && location.pathname === "/guest"}
            key={session.state === "signed_in" ? session.email : "anonymous"}
            auth={session}
            renewed={(previous, next) =>
              setSession((old) =>
                old?.state === "signed_in" && old.csrf === previous && old.email === next.email
                  ? next
                  : old,
              )
            }
            dark={dark}
            toggle={() => setDark(!dark)}
            invitation={invitation}
            clear={() => setInvitation(null)}
            security={() => {
              history.pushState(null, "", "/security");
              setSettings(true);
            }}
            leave={() => {
              if (session.state === "guest") {
                history.replaceState(null, "", "/");
                setTemporary(false);
                focusTitle();
              } else void run("logout");
            }}
            refresh={() => {
              setSession(null);
              void run("session");
            }}
            signingOut={busy === "logout"}
          />
        </div>
      </>
    );
  }
  const pending = busy === "login" || busy === "register";
  return (
    <div className="account" data-dark={dark}>
      <div className="entry">
        <BrandBar dark={dark} toggle={() => setDark(!dark)} />
        <main className="formArea">
          <span className="srOnly" role="status">
            {busy === "login"
              ? "Signing in…"
              : busy === "register"
                ? "Creating account…"
                : busy === "logout"
                  ? "Signing out…"
                  : ""}
          </span>
          {!session ? (
            busy ? (
              <p className="pending" role="status">
                Checking your session…
              </p>
            ) : (
              <>
                <h1>Connection interrupted</h1>
                <Feedback message={feedback} />
                <button type="button" className="primary" onClick={() => void run("session")}>
                  <Icon name="refresh" />
                  Try again
                </button>
              </>
            )
          ) : recover ? (
            <Recovery
              csrf={session.csrf}
              back={(message = "", refresh = false) => {
                setRecover(false);
                setNotice(message);
                if (refresh) void run("session");
                focusTitle();
              }}
            />
          ) : (
            <>
              <h1 ref={heading} tabIndex={-1} key={title}>
                {title}
              </h1>
              <p className="intro">
                {signup
                  ? "Use your email to join Together Meet."
                  : invitation !== null
                    ? invitation
                      ? "Sign in to request entry to this meeting."
                      : "This invitation is incomplete. Ask for a new link."
                    : "Sign in to your Together Meet account."}
              </p>
              {notice && (
                <p className="notice" role="status">
                  {notice}
                </p>
              )}
              <form
                noValidate
                onSubmit={submit}
                method="post"
                aria-busy={pending}
                onInput={(e) => {
                  if (!field || (e.target instanceof HTMLInputElement && e.target.name === field)) {
                    setFeedback("");
                    setField("");
                  }
                }}
              >
                <div className="field">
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
                  <div className="help">
                    {field === "email" && <Feedback message={feedback} id="auth-error" />}
                  </div>
                </div>
                <PasswordField
                  key={signup ? "new" : "existing"}
                  inputRef={password}
                  name="password"
                  label="Password"
                  guide={signup}
                  placeholder={signup ? "Create a password" : "Enter your password"}
                  problem={field === "password" ? feedback : ""}
                />
                {!field && <Feedback message={feedback} />}
                <button type="submit" className="primary" disabled={!!busy}>
                  {pending ? (
                    <span className="pending">{signup ? "Creating account…" : "Signing in…"}</span>
                  ) : (
                    <>
                      {signup ? "Create account" : "Sign in"}
                      <Icon name="arrow" />
                    </>
                  )}
                </button>
              </form>
              {!signup && (
                <button
                  type="button"
                  className="textAction temporary"
                  disabled={!!busy}
                  onClick={() => {
                    setNotice("");
                    setFeedback("");
                    setField("");
                    setRecover(true);
                  }}
                >
                  Forgot password?
                </button>
              )}
              {!signup && session?.state === "guest" && (
                <PasskeyOptions auth={session} ready={() => void run("session")} />
              )}
              {!signup && session?.state === "guest" && invitation === null && (
                <ExternalOptions auth={session} returned={providerResult} />
              )}
              <p className="alternate">
                {signup ? "Already have an account?" : "New to Together Meet?"}{" "}
                <a
                  href={signup ? "/" : "/signup"}
                  onClick={(event) => {
                    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
                    event.preventDefault();
                    if (current.current) return;
                    history.pushState(null, "", signup ? "/" : "/signup");
                    setSignup(!signup);
                    setFeedback("");
                    setField("");
                    setNotice("");
                    focusTitle();
                  }}
                >
                  {signup ? "Sign in" : "Create account"}
                </a>
              </p>
              {!signup && (
                <button
                  type="button"
                  className="textAction temporary guestEntry"
                  disabled={!!busy}
                  onClick={() => {
                    history.replaceState(null, "", "/guest");
                    setTemporary(true);
                  }}
                >
                  Join as guest <Icon name="arrow" />
                </button>
              )}
              {!signup && invitation === null && (
                <button
                  type="button"
                  className="textAction temporary"
                  disabled={!!busy}
                  onClick={() => {
                    history.replaceState(null, "", "/host");
                    setTemporary(true);
                  }}
                >
                  Host without an account <Icon name="arrow" />
                </button>
              )}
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
