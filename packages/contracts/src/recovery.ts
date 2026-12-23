import { canonicalEmail } from "./auth.ts";
export const recoveryActions = ["recovery-status", "forgot-password", "reset-password"] as const;
export type RecoveryAction = (typeof recoveryActions)[number];
export type RecoveryInput =
  | { action: "recovery-status" }
  | { action: "forgot-password"; email: string }
  | { action: "reset-password"; email: string; code: string; newPassword: string };

export function recoveryInput(action: RecoveryAction, x: unknown): RecoveryInput | null {
  if (!x || typeof x !== "object" || Array.isArray(x)) return null;
  const size = Object.keys(x).length;
  if (action === "recovery-status") return size === 0 ? { action } : null;
  if (!("email" in x) || !Object.hasOwn(x, "email") || typeof x.email !== "string") return null;
  const email = canonicalEmail(x.email);
  if (!email) return null;
  if (action === "forgot-password") return size === 1 ? { action, email } : null;
  if (
    action !== "reset-password" ||
    size !== 3 ||
    !("code" in x) ||
    !("newPassword" in x) ||
    !Object.hasOwn(x, "code") ||
    !Object.hasOwn(x, "newPassword") ||
    typeof x.code !== "string" ||
    !/^[a-zA-Z0-9_-]{64}$/.test(x.code) ||
    typeof x.newPassword !== "string"
  )
    return null;
  return { action, email, code: x.code, newPassword: x.newPassword };
}
export type RecoveryState = { state: "offline_test" | "recovery_disabled" | "requested" };
export function isRecoveryState(x: unknown): x is RecoveryState {
  return (
    !!x &&
    typeof x === "object" &&
    Object.keys(x).length === 1 &&
    "state" in x &&
    (x.state === "offline_test" || x.state === "recovery_disabled" || x.state === "requested")
  );
}
