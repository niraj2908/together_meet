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

function fits(value: string) {
  return (
    value.length <= 1024 &&
    value.isWellFormed() &&
    encodeURIComponent(value).replace(/%[0-9A-F]{2}/g, "x").length <= 1024
  );
}

export function passwordProblem(value: string) {
  if (!fits(value) || !fits(value.normalize("NFC"))) return "password_size";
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
export type AuthState =
  | { state: "guest"; csrf: string }
  | { state: "signed_in"; csrf: string; email: string; verified: boolean };
const failures = [
  "invalid_email",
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
export type AuthResult = AuthState | { state: "registered" } | { error: AuthFailure };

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
  if (x.state === "registered") return size === 1;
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
