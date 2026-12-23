import { passwordProblem } from "./auth.ts";

export const providers = ["google", "github"] as const;
export type Provider = (typeof providers)[number];
export function isProvider(value: unknown): value is Provider {
  return value === "google" || value === "github";
}
export const externalActions = [
  "external-status",
  "external-login",
  "external-list",
  "external-link",
  "external-unlink",
] as const;
export type ExternalAction = (typeof externalActions)[number];
type Input =
  | { action: "external-status" | "external-list" }
  | { action: "external-login"; provider: Provider }
  | { action: "external-link" | "external-unlink"; provider: Provider; currentPassword: string };

export function externalInput(action: ExternalAction, x: unknown): Input | null {
  if (!x || typeof x !== "object" || Array.isArray(x)) return null;
  const n = Object.keys(x).length;
  if (action === "external-status" || action === "external-list")
    return n === 0 ? { action } : null;
  if (!("provider" in x && isProvider(x.provider))) return null;
  if (action === "external-login") return n === 1 ? { action, provider: x.provider } : null;
  if (
    n !== 3 ||
    !("confirmation" in x) ||
    x.confirmation !== action ||
    !("currentPassword" in x) ||
    typeof x.currentPassword !== "string" ||
    !x.currentPassword ||
    passwordProblem(x.currentPassword) === "password_size"
  )
    return null;
  return { action, provider: x.provider, currentPassword: x.currentPassword };
}
export type ExternalStatus = { state: "providers"; enabled: Provider[]; linked: Provider[] };
function list(x: unknown): x is Provider[] {
  return Array.isArray(x) && x.length <= 2 && x.every(isProvider) && new Set(x).size === x.length;
}
export function externalStatus(x: unknown): x is ExternalStatus {
  return (
    !!x &&
    typeof x === "object" &&
    Object.keys(x).length === 3 &&
    "state" in x &&
    x.state === "providers" &&
    "enabled" in x &&
    list(x.enabled) &&
    "linked" in x &&
    list(x.linked)
  );
}
export function consentLocation(value: unknown, provider: Provider): string | null {
  if (typeof value !== "string" || value.length > 4096) return null;
  const endpoint =
    provider === "google"
      ? "https://accounts.google.com/o/oauth2/v2/auth?"
      : "https://github.com/login/oauth/authorize?";
  if (value.startsWith(endpoint) || value.startsWith("/__test/consent?")) return value;
  return null;
}
