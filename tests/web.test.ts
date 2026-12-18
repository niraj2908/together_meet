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
  function forbidden() {
    assert.fail("unexpected API activation");
  }
  const groups = capabilities({
    isSecureContext: true,
    RTCPeerConnection: forbidden,
    Worker: forbidden,
    RTCRtpScriptTransform: forbidden,
    Translator: forbidden,
    navigator: { mediaDevices: { getDisplayMedia: forbidden, getUserMedia: forbidden }, gpu: {} },
  });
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

test("deadline aborts the request without overwriting timeout", async () => {
  const states: Status[] = [];
  const client = connection(
    (state) => states.push(state),
    (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      }),
    10,
  );
  await client.refresh();
  assert.deepEqual(states, ["checking", "timeout"]);
});

test("late responses cannot overwrite refresh or publish after unmount", async () => {
  const states: Status[] = [];
  const first = Promise.withResolvers<Response>();
  let count = 0;
  const client = connection(
    (s) => states.push(s),
    async () => (++count === 1 ? first.promise : Response.json({ status: "ready" })),
  );
  const stale = client.refresh();
  await client.refresh();
  first.resolve(new Response(null, { status: 500 }));
  await stale;
  const last = client.refresh();
  client.cancel();
  await last;
  assert.deepEqual(states, ["checking", "checking", "connected", "checking"]);
});
