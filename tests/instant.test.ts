import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import {
  groupCode,
  isReference,
  meetingInput,
  meetingResult,
  parseLocator,
} from "../packages/contracts/src/index.ts";
import { reference, shortCode } from "../apps/api/src/database/instant.ts";

test("independent complete locators and unambiguous same-origin invitation parsing", () => {
  const origin = "http://127.0.0.1:5173";
  const ref = reference(),
    code = shortCode();
  assert.ok(isReference(ref) && Buffer.from(ref, "base64url").length === 24 && reference() !== ref);
  const link = `${origin}/join#${ref}`;
  assert.ok(parseLocator(link, origin) === ref);
  assert.ok(parseLocator(groupCode(code).toLowerCase(), origin) === code);
  assert.ok(parseLocator(code, origin) === code);
  for (const x of [
    ref,
    `${link}#`,
    `${link} `,
    link.slice(0, -1),
    link.replace("#", "?#"),
    link.replace("http:", "https:"),
    link.replace("127", "user@127"),
    link.replace("5173", "5174"),
    link.replace("join", "x/../join"),
    "AAAA-AAAA-AAA0",
    "AAAA-AAAAAAAA",
    "aaaa-aa-aa-aaaa",
    `javascript:${link}`,
  ])
    assert.equal(parseLocator(x, origin), null);
});
test("only closed meeting inputs and scoped response fields cross the transport", () => {
  const room = reference(),
    key = randomUUID();
  assert.ok(meetingInput("join", { key, locator: shortCode() }));
  assert.ok(meetingInput("create", { key }));
  for (const x of [
    { room },
    { room, version: "0" },
    { room, version: "1", host: "true" },
    { room, version: 1 },
    { room, version: "01" },
  ])
    assert.ok(!meetingInput("start", x));
  assert.ok(!meetingInput("create", { key, verified: "true" }));
  assert.ok(!meetingInput("join", { key, locator: "abc" }));
  const waiting = { kind: "pending", version: 1, room, until: 100 };
  assert.ok(meetingResult("join", waiting));
  for (const extra of [
    { email: "x" },
    { reference: room },
    { code: shortCode() },
    { role: "host" },
    { until: 0 },
  ])
    assert.ok(!meetingResult("state", { ...waiting, ...extra }));
});
