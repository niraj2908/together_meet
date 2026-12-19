import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { passwordHint, replacementProblem, sessionSummary } from "../apps/web/src/presentation.ts";

test("guidance follows NFC code points, byte limits and common-password rejection", () => {
  assert.match(passwordHint("") ?? "", /15/);
  const start = `e\u0301${"🌊".repeat(13)}`;
  assert.equal(passwordHint(start), "Add 1 more character.");
  assert.equal(passwordHint(`${start} `), null);
  assert.match(passwordHint("a".repeat(20)) ?? "", /less common/);
  assert.match(passwordHint("🌊".repeat(257)) ?? "", /bytes/);
  assert.equal(passwordHint("हिन्दी और English"), null);
});

test("password change selects the affected input and never echoes a candidate", () => {
  const first = `${"é".repeat(15)} ocean`;
  const next = `${first} tide`;
  assert.deepEqual(replacementProblem(first, "x", ""), {
    field: "newPassword",
    reason: "password_short",
  });
  assert.deepEqual(replacementProblem(first, first.normalize("NFD"), null), {
    field: "newPassword",
    reason: "password_unchanged",
  });
  for (const value of [null, first, next.normalize("NFD")]) {
    assert.deepEqual(replacementProblem(first, next, value), {
      field: "confirmation",
      reason: "mismatch",
    });
  }
  assert.equal(replacementProblem(first, next, next), null);
});

const session = { created: 50, activity: 50, expires: 1800050 };
test("session presentation changes at minute boundaries without rounding up expiry", () => {
  assert.deepEqual(sessionSummary(session, 50), {
    signedIn: "Signed in just now",
    expires: "Expires in 30 min",
  });
  assert.equal(sessionSummary(session, 60049)?.signedIn, "Signed in just now");
  assert.deepEqual(sessionSummary(session, 60050), {
    signedIn: "Signed in 1 min ago",
    expires: "Expires in 29 min",
  });
  assert.equal(sessionSummary(session, 1800049)?.expires, "Expires in under a minute");
});

test("a stale or skewed clock falls back to exact times without deciding authority", () => {
  for (const time of [NaN, Infinity, 49, session.expires, session.expires + 1])
    assert.equal(sessionSummary(session, time), null);
  assert.equal(sessionSummary({ ...session, activity: 60050 }, 60049), null);
});

function luminance(hex: string) {
  const expanded = hex.length === 3 ? hex.replace(/./g, "$&$&") : hex;
  const channels = expanded.match(/../g);
  assert.ok(channels && channels.length === 3);
  return channels.reduce((l, c, i) => {
    const x = Number.parseInt(c, 16) / 255;
    const linear = x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    return l + linear * ([0.2126, 0.7152, 0.0722][i] ?? 0);
  }, 0);
}
test("light and dark semantic foregrounds and required control edges meet contrast targets", () => {
  const css = readFileSync("apps/web/src/account.css", "utf8");
  for (const selector of [".account", '.account[data-dark="true"]']) {
    const rules = css.split(`${selector} {`)[1]?.split("}")[0];
    assert.ok(rules);
    const colors = new Map(
      [...rules.matchAll(/--([a-z-]+):\s*#([a-f0-9]{3}|[a-f0-9]{6});/g)].map(([, key, hex]) => [
        key,
        luminance(hex ?? ""),
      ]),
    );
    function contrast(fg: string, bg: string, min = 4.5) {
      const a = colors.get(fg);
      const b = colors.get(bg);
      assert.ok(a !== undefined && b !== undefined);
      assert.ok(
        (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) >= min,
        `${selector} ${fg} on ${bg}`,
      );
    }
    for (const bg of ["paper", "field"]) {
      for (const fg of ["ink", "link", "hint", "alert"]) contrast(fg, bg);
      for (const fg of ["edge", "focus"]) contrast(fg, bg, 3);
    }
    contrast("jade", "wash");
    contrast("amber", "sand");
    contrast("on-action", "ocean");
    contrast("on-action", "danger");
  }
});
