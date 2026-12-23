import { passwordProblem } from "./auth.ts";

export const trialRP = "localhost";
export const trialOrigin = "http://localhost:5219";
export const passkeyLoginActions = [
  "passkey-login",
  "passkey-assert",
  "passkey-cancel-login",
] as const;
export const passkeyActions = [
  ...passkeyLoginActions,
  "passkey-list",
  "passkey-enroll",
  "passkey-register",
  "passkey-remove",
  "passkey-cancel-enrollment",
] as const;
export type PasskeyAction = (typeof passkeyActions)[number];

type Credential = { id: string; clientDataJSON: string; challenge: string };
export type Assertion = Credential & {
  action: "passkey-assert";
  userHandle: string;
  authenticatorData: string;
  signature: string;
};
export type Enrollment = Credential & {
  action: "passkey-register";
  attestationObject: string;
  label: string;
};
type Input =
  | Assertion
  | Enrollment
  | { action: "passkey-login" | "passkey-list" }
  | { action: "passkey-enroll"; currentPassword: string }
  | { action: "passkey-remove"; currentPassword: string; reference: string }
  | { action: "passkey-cancel-login" | "passkey-cancel-enrollment"; challenge: string };

const reference = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
function record(x: unknown): x is Record<string, unknown> {
  return !!x && typeof x === "object" && !Array.isArray(x);
}
function encoded(value: unknown, max: number): value is string {
  return (
    typeof value === "string" &&
    value.length <= max &&
    value.length % 4 !== 1 &&
    /^[A-Za-z0-9_-]+$/.test(value)
  );
}
const opaque = (x: unknown): x is string => encoded(x, 43) && x.length === 43;
export function passkeyLabel(x: unknown): x is string {
  return (
    typeof x === "string" &&
    x.trim() === x &&
    Array.from(x).length <= 32 &&
    /^[\p{L}\p{N}\p{M} ._()-]*$/u.test(x)
  );
}

export function passkeyInput(action: PasskeyAction, x: unknown): Input | null {
  if (!record(x)) return null;
  const count = Object.keys(x).length;
  if (action === "passkey-login" || action === "passkey-list")
    return count === 0 ? { action } : null;
  if (action === "passkey-enroll" || action === "passkey-remove") {
    const currentPassword = x.currentPassword;
    if (
      typeof currentPassword !== "string" ||
      !currentPassword ||
      passwordProblem(currentPassword) === "password_size" ||
      x.confirmation !== action
    )
      return null;
    if (action === "passkey-enroll") return count === 2 ? { action, currentPassword } : null;
    return count === 3 && typeof x.reference === "string" && reference.test(x.reference)
      ? { action, currentPassword, reference: x.reference }
      : null;
  }
  const { challenge, id, clientDataJSON } = x;
  if (!opaque(challenge)) return null;
  if (action === "passkey-cancel-enrollment" || action === "passkey-cancel-login")
    return count === 1 ? { action, challenge } : null;
  if (!encoded(id, 1364) || !encoded(clientDataJSON, 2048)) return null;
  if (action === "passkey-register") {
    const { attestationObject, label } = x;
    return count === 5 && encoded(attestationObject, 4096) && passkeyLabel(label)
      ? { action, id, clientDataJSON, challenge, attestationObject, label }
      : null;
  }
  const { signature, userHandle, authenticatorData } = x;
  return count === 6 &&
    encoded(signature, 1024) &&
    opaque(userHandle) &&
    encoded(authenticatorData, 2048)
    ? { action, challenge, id, clientDataJSON, signature, userHandle, authenticatorData }
    : null;
}

export type PasskeyItem = { reference: string; label: string; created: number };
export function passkeyList(x: unknown): x is PasskeyItem[] {
  return (
    Array.isArray(x) &&
    x.length <= 5 &&
    x.every(
      (item) =>
        record(item) &&
        Object.keys(item).length === 3 &&
        typeof item.reference === "string" &&
        reference.test(item.reference) &&
        passkeyLabel(item.label) &&
        typeof item.created === "number" &&
        Number.isSafeInteger(item.created) &&
        item.created > 0 &&
        item.created < 8640000000000000,
    )
  );
}
export type PasskeyOptions = { challenge: string; userHandle?: string; exclude?: string[] };
export function passkeyOptions(x: unknown, enroll: boolean): x is PasskeyOptions {
  if (!record(x) || !opaque(x.challenge)) return false;
  return enroll
    ? Object.keys(x).length === 3 &&
        opaque(x.userHandle) &&
        Array.isArray(x.exclude) &&
        x.exclude.length <= 5 &&
        x.exclude.every((id) => encoded(id, 1364))
    : Object.keys(x).length === 1;
}
