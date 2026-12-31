import assert from "node:assert/strict";
import test from "node:test";
import { accepts, binding, validAge } from "./browser/lab-https.ts";

test("lab binds loopback by default, and private mode selects one interface, address and peer", () => {
  const entry = { address: "192.168.1.5", netmask: "255.255.255.0", internal: false };
  const interfaces = { en0: [entry], en1: [{ ...entry, address: "192.168.1.8" }] };
  const args = ["--lan", "en0", entry.address, "192.168.1.7"];
  assert.deepEqual(binding([], interfaces), { ip: "127.0.0.1", peer: "127.0.0.1" });
  const pair = binding(args, interfaces);
  assert.ok(accepts(pair, entry.address, "192.168.1.7"));
  assert.ok(!accepts(pair, entry.address, "192.168.1.10"));
  assert.ok(!accepts(pair, undefined, "192.168.1.7"));
  assert.throws(() => binding(args, {}));
  for (const invalid of [
    ["--lan"],
    [...args, "other"],
    args.with(0, "-l"),
    args.with(1, "en1"),
    args.with(1, "utun0"),
    args.with(2, "0.0.0.0"),
    args.with(2, "localhost"),
    args.with(2, "127.0.0.1"),
    ...[
      "::",
      "::1",
      "127.0.0.1",
      entry.address,
      "192.168.1.8",
      "192.168.1.255",
      "192.168.1.0",
      "192.168.2.3",
      "224.0.0.3",
      "1.1.1.1",
      "192.168.1.7\n",
    ].map((v) => args.with(3, v)),
  ])
    assert.throws(() => binding(invalid, interfaces));
  for (const netmask of ["0.0.0.0", "255.0.255.0", "255.255.255.255"])
    assert.throws(() => binding(args, { en0: [{ ...entry, netmask }] }));
  for (const address of ["172.15.0.1", "172.32.0.1", "169.254.1.1", "203.0.113.1"])
    assert.throws(() =>
      binding(["--lan", "en0", address, `${address.slice(0, -1)}2`], {
        en0: [{ ...entry, address }],
      }),
    );
});

test("either clock ends the lease at equality and missing or negative elapsed time fails closed", () => {
  assert.ok(validAge(599999, 599999, 600000));
  for (const age of [-1, 600000, 600001, NaN, Infinity]) {
    assert.ok(!validAge(age, 0, 600000));
    assert.ok(!validAge(0, age, 600000));
  }
});
