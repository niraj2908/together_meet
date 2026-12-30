export * from "./planner.ts";
export * from "./passkeys.ts";
export * from "./external.ts";
export * from "./recovery.ts";
export * from "./control.ts";
export * from "./instant.ts";
export * from "./auth.ts";

export const health = {
  live: { status: "live" },
  ready: { status: "ready" },
  unavailable: { status: "unavailable" },
} as const;

type Health = (typeof health)[keyof typeof health];

export function matchesHealth(value: unknown, expected: Health): boolean {
  return (
    typeof value === "object" &&
    value !== null &&
    Object.keys(value).length === 1 &&
    Object.hasOwn(value, "status") &&
    "status" in value &&
    value.status === expected.status
  );
}
