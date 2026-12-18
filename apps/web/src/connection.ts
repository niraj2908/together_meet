import { health, matchesHealth } from "@together/contracts";

export type Status = "checking" | "connected" | "unavailable" | "timeout" | "invalid";

async function probe(request: typeof fetch, signal: AbortSignal): Promise<Status> {
  const response = await request("/health/ready", {
    cache: "no-store",
    credentials: "omit",
    redirect: "error",
    signal,
  });
  if (!response.ok) return "unavailable";
  if (
    response.status !== 200 ||
    response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json"
  )
    return "invalid";
  try {
    const value: unknown = await response.json();
    return matchesHealth(value, health.ready) ? "connected" : "invalid";
  } catch {
    return "invalid";
  }
}

export function connection(publish: (status: Status) => void, request = fetch, timeoutMs = 4000) {
  let current: AbortController | undefined;
  function cancel() {
    current?.abort();
    current = undefined;
  }
  async function refresh() {
    cancel();
    const next = new AbortController();
    current = next;
    publish("checking");
    const timer = setTimeout(() => {
      if (current === next) {
        cancel();
        publish("timeout");
      }
    }, timeoutMs);
    next.signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
    try {
      const status = await probe(request, next.signal);
      if (current === next) publish(status);
    } catch {
      if (current === next) publish("unavailable");
    } finally {
      clearTimeout(timer);
      if (current === next) current = undefined;
    }
  }
  return { refresh, cancel };
}
