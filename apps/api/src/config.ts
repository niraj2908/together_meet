export const host = "127.0.0.1";

export function port(value: string | undefined, fallback: number) {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!/^[1-9]\d{0,4}$/.test(value) || parsed < 1024 || parsed > 65535) {
    throw new Error("Expected a decimal port from 1024 to 65535");
  }
  return parsed;
}
