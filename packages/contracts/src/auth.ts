export function canonicalEmail(input: string) {
  const address = input.trim();
  if (address.length > 254 || !/^[\x21-\x7e]+$/.test(address)) return null;
  const [local, domain, ...extra] = address.toLowerCase().split("@");
  if (!local || local.length > 64 || extra.length || !domain || !domain.includes(".")) return null;
  if (
    !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local) ||
    local.startsWith(".") ||
    local.endsWith(".") ||
    local.includes("..")
  )
    return null;
  if (domain.split(".").some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)))
    return null;
  return `${local}@${domain}`;
}

export function fitsPassword(value: string) {
  return (
    value.length <= 1024 &&
    value.isWellFormed() &&
    encodeURIComponent(value).replace(/%[0-9A-F]{2}/g, "x").length <= 1024
  );
}

export function passwordProblem(value: string) {
  if (!fitsPassword(value) || !fitsPassword(value.normalize("NFC"))) return "password_size";
  const normalized = value.normalize("NFC");
  if (Array.from(normalized).length < 15) return "password_short";
  const common = normalized.trim().toLowerCase();
  if (
    new Set([
      "passwordpassword",
      "password123456789",
      "123456789012345",
      "1234567890123456",
      "qwertyuiopasdfgh",
      "togethermeet123",
      "together meet 123",
      "correct horse battery staple",
      "letmeinletmeinletmein",
    ]).has(common) ||
    new Set(common).size <= 1
  )
    return "password_common";
  return null;
}

export type Credentials = { email: string; password: string };
export const securityActions = [
  "revoke",
  "revoke-others",
  "revoke-all",
  "change-password",
  "delete-account",
] as const;
export type SecurityAction = (typeof securityActions)[number];
export type SecurityInput = { currentPassword: string } & (
  | { action: "revoke"; reference: string }
  | { action: "revoke-others" | "revoke-all" }
  | { action: "change-password"; newPassword: string }
  | { action: "delete-account"; confirmation: "delete" }
);
const reference = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
export function securityInput(action: SecurityAction, body: unknown): SecurityInput | null {
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    !("currentPassword" in body) ||
    !Object.hasOwn(body, "currentPassword") ||
    typeof body.currentPassword !== "string" ||
    !body.currentPassword ||
    !fitsPassword(body.currentPassword)
  )
    return null;
  const currentPassword = body.currentPassword;
  const n = Object.keys(body).length;
  if (
    action === "revoke" &&
    n === 2 &&
    "reference" in body &&
    Object.hasOwn(body, "reference") &&
    typeof body.reference === "string" &&
    reference.test(body.reference)
  )
    return { action, currentPassword, reference: body.reference };
  if (
    action === "change-password" &&
    n === 2 &&
    "newPassword" in body &&
    Object.hasOwn(body, "newPassword") &&
    typeof body.newPassword === "string"
  )
    return { action, currentPassword, newPassword: body.newPassword };
  if (
    action === "delete-account" &&
    n === 2 &&
    Object.hasOwn(body, "confirmation") &&
    "confirmation" in body &&
    body.confirmation === "delete"
  )
    return { action, currentPassword, confirmation: "delete" };
  if ((action === "revoke-others" || action === "revoke-all") && n === 1)
    return { action, currentPassword };
  return null;
}

export type BrowserSession = {
  reference: string;
  current: boolean;
  created: number;
  activity: number;
  expires: number;
};
export type SessionList = {
  state: "sessions";
  email: string;
  verified: boolean;
  truncated: boolean;
  sessions: BrowserSession[];
};
function timestamp(n: unknown): n is number {
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= 8640000000000000;
}
export function isSessionList(x: unknown): x is SessionList {
  if (
    !x ||
    typeof x !== "object" ||
    Object.keys(x).length !== 5 ||
    !("state" in x) ||
    x.state !== "sessions" ||
    !("email" in x) ||
    typeof x.email !== "string" ||
    canonicalEmail(x.email) !== x.email ||
    !("verified" in x) ||
    typeof x.verified !== "boolean" ||
    !("truncated" in x) ||
    typeof x.truncated !== "boolean" ||
    !("sessions" in x) ||
    !Array.isArray(x.sessions) ||
    !x.sessions.length ||
    x.sessions.length > 50 ||
    (x.truncated && x.sessions.length !== 50)
  )
    return false;
  const seen = new Set<string>();
  for (const [i, s] of x.sessions.entries()) {
    if (
      !s ||
      typeof s !== "object" ||
      Array.isArray(s) ||
      Object.keys(s).length !== 5 ||
      typeof s.reference !== "string" ||
      !reference.test(s.reference) ||
      seen.has(s.reference) ||
      s.current !== (i === 0) ||
      !timestamp(s.created) ||
      !timestamp(s.activity) ||
      !timestamp(s.expires) ||
      s.created > s.activity ||
      s.activity >= s.expires ||
      s.expires > Math.min(s.created + 43200000, s.activity + 1800000) ||
      (x.verified && s.expires !== Math.min(s.created + 43200000, s.activity + 1800000))
    )
      return false;
    seen.add(s.reference);
  }
  return true;
}
export type AuthState =
  | { state: "guest"; csrf: string }
  | { state: "signed_in"; csrf: string; email: string; verified: boolean };
const failures = [
  "expired",
  "missing_session",
  "password_unchanged",
  "invalid_email",
  "invalid_proof",
  "password_size",
  "password_short",
  "password_common",
  "invalid_credentials",
  "bad_request",
  "forbidden",
  "limited",
  "unavailable",
  "body_too_large",
  "invalid_type",
] as const;
export type AuthFailure = (typeof failures)[number];
export type AuthResult =
  AuthState | SessionList | { state: "updated" } | { state: "registered" } | { error: AuthFailure };

export function isCredentials(x: unknown): x is Credentials {
  return (
    !!x &&
    typeof x === "object" &&
    !Array.isArray(x) &&
    Object.keys(x).length === 2 &&
    "email" in x &&
    "password" in x &&
    Object.hasOwn(x, "email") &&
    Object.hasOwn(x, "password") &&
    typeof x.email === "string" &&
    typeof x.password === "string"
  );
}

export function isAuthResult(x: unknown): x is AuthResult {
  if (!x || typeof x !== "object" || Array.isArray(x)) return false;
  const size = Object.keys(x).length;
  if ("error" in x) return size === 1 && failures.some((v) => v === x.error);
  if (!("state" in x)) return false;
  if (x.state === "registered" || x.state === "updated") return size === 1;
  if (x.state === "sessions") return isSessionList(x);
  if (!("csrf" in x) || typeof x.csrf !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(x.csrf))
    return false;
  if (x.state === "guest") return size === 2;
  return (
    x.state === "signed_in" &&
    size === 4 &&
    "email" in x &&
    typeof x.email === "string" &&
    canonicalEmail(x.email) === x.email &&
    "verified" in x &&
    typeof x.verified === "boolean"
  );
}

export const verificationActions = ["email-status", "email-request", "email-confirm"] as const;
export type VerificationAction = (typeof verificationActions)[number];
export type VerificationInput =
  | { action: "email-status" }
  | { action: "email-request"; currentPassword: string }
  | { action: "email-confirm"; currentPassword: string; newPassword: string; code: string };

export function verificationInput(
  action: VerificationAction,
  body: unknown,
): VerificationInput | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const n = Object.keys(body).length;
  if (action === "email-status") return n === 0 ? { action } : null;
  if (
    !("currentPassword" in body) ||
    !Object.hasOwn(body, "currentPassword") ||
    typeof body.currentPassword !== "string" ||
    !body.currentPassword ||
    !fitsPassword(body.currentPassword)
  )
    return null;
  const currentPassword = body.currentPassword;
  if (action === "email-request") return n === 1 ? { action, currentPassword } : null;
  if (
    action !== "email-confirm" ||
    n !== 3 ||
    !("code" in body) ||
    !("newPassword" in body) ||
    !Object.hasOwn(body, "code") ||
    !Object.hasOwn(body, "newPassword") ||
    typeof body.code !== "string" ||
    !/^[A-Za-z0-9_-]{32}$/.test(body.code) ||
    typeof body.newPassword !== "string"
  )
    return null;
  return { action, currentPassword, code: body.code, newPassword: body.newPassword };
}

const phases = [
  "unavailable",
  "ready",
  "sending",
  "pending",
  "expired",
  "failed",
  "verified",
] as const;
export type VerificationState = {
  state: "verification";
  phase: (typeof phases)[number];
  retryMs: number;
  remainingMs: number;
};
export function isVerificationState(x: unknown): x is VerificationState {
  return (
    !!x &&
    typeof x === "object" &&
    !Array.isArray(x) &&
    Object.keys(x).length === 4 &&
    "state" in x &&
    x.state === "verification" &&
    "phase" in x &&
    phases.some((p) => x.phase === p) &&
    "retryMs" in x &&
    timestamp(x.retryMs) &&
    x.retryMs <= 900000 &&
    "remainingMs" in x &&
    timestamp(x.remainingMs) &&
    x.remainingMs <= 900000 &&
    (x.phase === "pending") === x.remainingMs > 0
  );
}
