import assert from "node:assert/strict";
import test from "node:test";
import { capabilities } from "../apps/web/src/capabilities.ts";
import { connection, type Status } from "../apps/web/src/connection.ts";

test("missing APIs and inaccessible storage are unavailable", () => {
  const groups = capabilities({
    get indexedDB() {
      throw new Error("blocked");
    },
  });
  assert.ok(Object.values(groups).every((group) => Object.values(group).every((value) => !value)));
});

test("capabilities inspect without constructing or capturing", () => {
  let activations = 0;
  function forbidden() {
    activations++;
  }
  const groups = capabilities({
    isSecureContext: true,
    RTCPeerConnection: forbidden,
    Worker: forbidden,
    RTCRtpScriptTransform: forbidden,
    Translator: forbidden,
    navigator: { mediaDevices: { getDisplayMedia: forbidden, getUserMedia: forbidden }, gpu: {} },
  });
  assert.equal(activations, 0);
  assert.equal(groups["Media & sharing"]["Screen sharing"], true);
  assert.equal(groups["Media & sharing"]["Script transform"], true);
  assert.equal(groups["Media & sharing"]["Encoded streams (legacy)"], false);
  assert.equal(groups["Browser runtime"]["Secure context"], true);
  assert.equal(groups["Optional APIs"].Translator, true);
  assert.equal(groups["Optional APIs"].WebGPU, true);
});

test("initial check, manual refresh, HTTP and transport failure, malformed results", async () => {
  const states: Status[] = [];
  const responses = [
    Response.json({ status: "ready" }),
    new Response('{"status":"ready"}', {
      headers: { "content-type": "Application/JSON ; charset=utf-8" },
    }),
    Response.json({ status: "ready", extra: "sensitive" }),
    Response.json({ status: "ready" }, { status: 201 }),
    new Response(null, { status: 503 }),
    Response.json({ status: "live" }),
    new Response("not-json", { headers: { "content-type": "application/json" } }),
    new Response('{"status":"ready"}'),
  ];
  const client = connection(
    (state) => states.push(state),
    async () => {
      const result = responses.shift();
      if (!result) throw new TypeError("offline");
      return result;
    },
  );
  for (const expected of [
    "connected",
    "connected",
    "invalid",
    "invalid",
    "unavailable",
    "invalid",
    "invalid",
    "invalid",
    "unavailable",
  ]) {
    const pending = client.refresh();
    assert.equal(states.at(-1), "checking");
    await pending;
    assert.equal(states.at(-1), expected);
  }
});

test("deadline aborts the request without overwriting timeout", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const states: Status[] = [];
  const client = connection(
    (state) => states.push(state),
    (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      }),
  );
  const pending = client.refresh();
  t.mock.timers.tick(3999);
  assert.equal(states.at(-1), "checking");
  t.mock.timers.tick(1);
  await pending;
  assert.deepEqual(states, ["checking", "timeout"]);
});

test("late responses cannot overwrite refresh or publish after unmount", async () => {
  const states: Status[] = [];
  const first = Promise.withResolvers<Response>();
  const signals: AbortSignal[] = [];
  const client = connection(
    (s) => states.push(s),
    async (_, options) => {
      if (options?.signal) signals.push(options.signal);
      return signals.length === 1 ? first.promise : Response.json({ status: "ready" });
    },
  );
  const stale = client.refresh();
  await client.refresh();
  assert.equal(signals[0]?.aborted, true);
  first.resolve(new Response(null, { status: 500 }));
  await stale;
  const last = client.refresh();
  client.cancel();
  assert.equal(signals[2]?.aborted, true);
  await last;
  assert.deepEqual(states, ["checking", "checking", "connected", "checking"]);
});
