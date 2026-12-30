// Opt-in Chrome smoke test. No debugging TCP port, proof endpoint, mailbox file or real email.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { Database } from "../../apps/api/src/database/pool.ts";
import { status } from "../../tools/cluster.ts";
import { diagnostics } from "../../tools/dev.ts";
import { checkSpace } from "../../tools/resources.ts";
import { providerFixture } from "../provider-fixture.ts";
import { breakoutSmoke } from "./breakouts.ts";
import { plannerSmoke } from "./planner.ts";
import { transferSmoke } from "./transfer.ts";

assert.ok(
  process.env.TM_DB_TEST === "isolated" && /^[a-f0-9]{16}$/.test(process.env.TM_DB_TRIAL ?? ""),
);
await status("test");
const external = process.argv.includes("--external") ? providerFixture() : null;
const passkeys = process.argv.includes("--passkeys");
const transfer = process.argv.includes("--transfer");
const guard = process.argv.includes("--control-only");
const breakouts = process.argv.includes("--breakouts");
const planner = process.argv.includes("--planner");
assert.ok(!guard || transfer || breakouts);
assert.ok(!planner || !(transfer || breakouts || external || passkeys));
assert.ok(!(transfer || breakouts) || !(passkeys || external || (transfer && breakouts)));
const lifecycle = passkeys || !!external || process.argv.includes("--lifecycle");
const output = resolve(".cache/verification-review");
checkSpace("browser", [output]);
mkdirSync(output, { recursive: true, mode: 0o700 });
assert.equal(realpathSync(output), output);
const port = planner ? 5225 : breakouts ? 5223 : transfer ? 5221 : passkeys ? 5219 : 5217;
process.env.API_PORT = String(port);
const email = `review.${randomUUID()}@example.invalid`;
const password = randomBytes(24).toString("hex");
const next = randomBytes(24).toString("hex");
let code = "";
const app = await diagnostics(
  {
    async deliver(address, value, _, purpose) {
      if ((purpose === "verify-email" ? 32 : 64) !== value.length) throw new Error();
      if (address !== email) throw new Error();
      code = value;
    },
  },
  external?.adapters,
  passkeys ? true : undefined,
);
let cancel = false;
if (external) {
  app.get("/__test/consent", async (req, reply) => {
    const q = new URL(req.url, "http://127.0.0.1").searchParams;
    const provider = q.get("provider");
    const callback = `/api/v1/auth/callback/${provider}`;
    if (
      (provider !== "google" && provider !== "github") ||
      q.get("redirect_uri") !== `http://127.0.0.1:${port}${callback}`
    )
      return reply.code(400).send();
    const result = cancel ? "error=access_denied" : `code=${external.consent(q)}`;
    return reply
      .code(303)
      .header("location", `${callback}?state=${q.get("state")}&${result}`)
      .send();
  });
}
try {
  const bound = await app.listen({ host: "127.0.0.1", port });
  const origin = passkeys ? `http://localhost:${port}` : bound;
  const profile = mkdtempSync(resolve(output, "profile-"));
  const chrome = spawn(
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    [
      "--headless",
      "--disable-background-networking",
      "--no-first-run",
      "--disable-sync",
      "--disable-component-update",
      "--no-default-browser-check",
      "--mute-audio",
      "--use-fake-device-for-media-stream",
      "--remote-debugging-pipe",
      `--user-data-dir=${profile}`,
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] },
  );
  const closed = new Promise<void>((done) => chrome.once("close", () => done()));
  let sessionId: string | undefined,
    serial = 0,
    buffer = "";
  type Result = {
    browserContextId: string;
    authenticatorId: string;
    targetId: string;
    sessionId: string;
    data: string;
    result: { value: unknown };
    exceptionDetails?: unknown;
  };
  const pending = new Map<number, (response: { result: Result; error?: unknown }) => void>();
  let requests = 0,
    sockets = 0,
    foreign = 0,
    mediaAttempts = 0,
    armed = 0;
  const writer = chrome.stdio[3],
    reader = chrome.stdio[4];
  assert.ok(reader && "setEncoding" in reader && writer && "write" in writer);
  reader.setEncoding("utf8").on("data", (chunk: string) => {
    buffer += chunk;
    for (let end = buffer.indexOf("\0"); end >= 0; end = buffer.indexOf("\0")) {
      const message = JSON.parse(buffer.slice(0, end));
      buffer = buffer.slice(end + 1);
      if (
        guard &&
        message.method === "Runtime.bindingCalled" &&
        message.params.name === "labEvent"
      ) {
        if (message.params.payload === "ready") armed++;
        else mediaAttempts++;
      }
      if (guard && message.method === "Network.requestWillBeSent") {
        requests++;
        const url = new URL(message.params.request.url);
        if (url.protocol !== "data:" && url.origin !== origin) foreign++;
      }
      if (guard && message.method === "Network.webSocketCreated") {
        sockets++;
        if (new URL(message.params.url).origin !== origin.replace("http:", "ws:")) foreign++;
      }
      pending.get(message.id)?.(message);
      pending.delete(message.id);
    }
  });
  chrome.on("error", () => writer.destroy());
  function cmd(method: string, params: Record<string, unknown> = {}) {
    const id = ++serial;
    return new Promise<Result>((done, fail) => {
      const timeout = setTimeout(() => {
        pending.delete(id);
        fail(new Error(method));
      }, 10000);
      pending.set(id, (msg) => {
        clearTimeout(timeout);
        if (msg.error) fail(new Error(method));
        else done(msg.result);
      });
      if (writer && "write" in writer)
        writer.write(`${JSON.stringify({ method, id, params, sessionId })}\0`);
    });
  }
  async function view(expression: string) {
    const r = await cmd("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
      userGesture: true,
    });
    if (r.exceptionDetails) throw new Error("browser operation failed");
    return r.result.value;
  }
  async function until(expr: string, name: string) {
    for (let i = 0; i < 120; i++) {
      if (await view(`Boolean(${expr})`)) return;
      await wait(75);
    }
    throw new Error(`Timed out on ${name}`);
  }
  const select = (s: string) => `document.querySelector(${JSON.stringify(s)})`;
  const element = (s: string) => until(select(s), s);
  async function click(s: string) {
    await until(`${select(s)} && !${select(s)}.disabled`, s);
    await view(`${select(s)}.click()`);
  }
  async function enter(s: string, value: string) {
    await element(s);
    await view(`${select(s)}.value="";${select(s)}.focus()`);
    await cmd("Input.insertText", { text: value });
  }
  async function sign(secret: string) {
    await enter("#email", email);
    await enter("#password", secret);
    await click(".primary");
  }
  async function size(width: number, height: number) {
    await cmd("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: width < 800,
    });
    await wait(120);
    assert.ok(
      await view(
        "document.documentElement.scrollWidth<=innerWidth && [...document.querySelectorAll('dialog[open],.settingsBody,.field')].every(n=>n.scrollWidth<=n.clientWidth+1)",
      ),
    );
  }
  async function shot(name: string) {
    if (lifecycle) return;
    await view(
      "document.querySelectorAll('bdi').forEach(el=>el.textContent='••••••@example.invalid')",
    );
    assert.ok(
      await view(
        "!document.body.innerText.includes('@') || document.body.innerText.split('••••••@example.invalid').join('').indexOf('@')<0",
      ),
    );
    assert.ok(
      await view("[...document.querySelectorAll('input:not([hidden])')].every(el=>!el.value)"),
    );
    writeFileSync(
      resolve(output, `${name}.png`),
      Buffer.from((await cmd("Page.captureScreenshot")).data, "base64"),
      { mode: 0o600 },
    );
  }
  async function settings() {
    await click("summary[aria-label='Account menu']");
    await click(".meetMenu button");
    await element(".sessionSection");
  }
  let previousContext: string | undefined;
  async function context(sameBrowser = false) {
    sessionId = undefined;
    if (!sameBrowser)
      previousContext = (
        await cmd("Target.createBrowserContext", {
          disposeOnDetach: true,
        })
      ).browserContextId;
    const browserContextId = previousContext;
    assert.ok(browserContextId);
    const { targetId } = await cmd("Target.createTarget", { url: "about:blank", browserContextId });
    const id = (await cmd("Target.attachToTarget", { targetId, flatten: true })).sessionId;
    sessionId = id;
    if (guard) {
      await cmd("Page.enable");
      await cmd("Network.enable");
      await cmd("Runtime.enable");
      await cmd("Runtime.addBinding", { name: "labEvent" });
      await cmd("Page.addScriptToEvaluateOnNewDocument", {
        source: `
        const deny = () => { labEvent('blocked'); throw new Error('control only'); };
        for(const name of ['RTCPeerConnection','webkitRTCPeerConnection']) {
          if(name in window) Object.defineProperty(window,name,{value:function(){deny()}});
        }
        for(const owner of [navigator.mediaDevices, navigator]) {
          for(const key of ['getUserMedia','webkitGetUserMedia','getDisplayMedia']){
            if(owner && key in owner) Object.defineProperty(owner,key,{value:deny});
          }
        }
        Object.defineProperty(window,'controlOnly',{value:true});
        window.labEvent('ready');
      `,
      });
    }
    await cmd("Page.navigate", { url: origin });
    if (guard) await until("window.controlOnly === true", "control-only guard installation");
    return () => {
      sessionId = id;
    };
  }
  async function identitySmoke() {
    const { targetId } = await cmd("Target.createTarget", { url: "about:blank" });
    sessionId = (await cmd("Target.attachToTarget", { targetId, flatten: true })).sessionId;
    const virtual = async () => {
      const { authenticatorId } = await cmd("WebAuthn.addVirtualAuthenticator", {
        options: {
          protocol: "ctap2",
          transport: "internal",
          hasResidentKey: true,
          hasUserVerification: true,
          isUserVerified: true,
          automaticPresenceSimulation: true,
        },
      });
      assert.ok(authenticatorId);
      return authenticatorId;
    };
    if (passkeys) await cmd("WebAuthn.enable", { enableUI: false });
    const first = passkeys ? await virtual() : null;
    await cmd("Emulation.setEmulatedMedia", {
      features: [
        { name: "prefers-color-scheme", value: "light" },
        { name: "prefers-reduced-motion", value: "reduce" },
      ],
    });
    await cmd("Page.navigate", { url: `${origin}/signup` });
    await wait(340);
    await element(".guidance");
    await sign(password);
    await element(".notice");
    await sign(password);
    await element(".newMeeting");
    await settings();
    await size(1440, 900);
    await shot("settings");
    await click(".securityIdentity button");
    await element("#currentPassword");
    await shot("request");
    await enter("#currentPassword", password);
    await click(".verifyDialog .primary");
    await element("#code");
    assert.ok(code.length === 32);
    assert.ok(
      await view(
        "document.activeElement.id==='code' && document.getElementById('resend').disabled",
      ),
    );
    for (const dark of [false, true]) {
      if (dark) {
        await cmd("Input.dispatchKeyEvent", {
          type: "keyDown",
          key: "Escape",
          windowsVirtualKeyCode: 27,
        });
        await until(
          "!document.querySelector('dialog[open]') && document.activeElement.matches('.securityIdentity button')",
          "dialog return",
        );
        await click(".scheme");
        await click(".securityIdentity button");
        await element("#code");
      }
      assert.equal(await view("document.querySelector('.account').dataset.dark"), String(dark));
      for (const [w, h] of [
        [320, 650],
        [390, 844],
        [768, 1024],
        [1280, 720],
        [1440, 900],
      ] as const) {
        await size(w, h);
        assert.ok(
          await view(
            "document.querySelector('dialog').getBoundingClientRect().bottom<=innerHeight",
          ),
        );
        if (w >= 390)
          assert.ok(
            await view(
              "document.querySelector('dialog').scrollHeight<=document.querySelector('dialog').clientHeight+1",
            ),
          );
        if ((w === 390 && !dark) || (w === 1280 && dark))
          await shot(dark ? "pending-dark" : "pending-mobile");
      }
    }
    await click(".verifyDialog .primary");
    await until(
      "document.querySelector('#code')?.getAttribute('aria-invalid')==='true'",
      "invalid entry",
    );
    await enter("#code", code);
    await enter("#currentPassword", password);
    await enter("#newPassword", next);
    await enter("#confirmation", next);
    await click(".verifyDialog .primary");
    await until(
      "document.querySelector('.notice')?.innerText.includes('Test address verified')",
      "verification",
    );
    code = "";
    await sign(next);
    await settings();
    await until(
      "document.querySelector('.securityIdentity [data-verified=true]') && !document.querySelector('.securityIdentity button')",
      "verified identity",
    );
    await shot("verified");
    if (first) {
      assert.ok(await view("isSecureContext && location.hostname==='localhost'"));
      assert.equal(
        await view(
          `fetch('/api/v1/auth/passkey-list',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}).then(r=>r.status)`,
        ),
        403,
      );
      await click(".passkeys summary");
      const add = async (label: string) => {
        await click(".passkeys .add");
        await enter('[name="nickname"]', label);
        await enter("#currentPassword", next);
        await size(320, 650);
        await click(".passkeys .primary");
      };
      const count = (n: number) =>
        until(
          `document.querySelectorAll('.passkeys [aria-label^="Remove "]').length===${n}`,
          "passkey list",
        );
      await add("First");
      await count(1);
      await add("Duplicate");
      await element(".passkeys dialog .authError");
      await click(".passkeys .cancel");
      await cmd("WebAuthn.removeVirtualAuthenticator", { authenticatorId: first });
      const second = await virtual();
      await add("Second");
      await count(2);
      await size(768, 1024);
      await click(".scheme");
      await size(390, 844);
      await click(".scheme");
      await click(".backLink");
      await click("summary[aria-label='Account menu']");
      await click(".signOut");
      await element("#email");
      await click(".passkeys summary");
      await cmd("WebAuthn.setAutomaticPresenceSimulation", {
        authenticatorId: second,
        enabled: false,
      });
      await click(".passkeys .signin");
      await click(".passkeys .cancel");
      await element(".passkeys .authError");
      await cmd("WebAuthn.setAutomaticPresenceSimulation", {
        authenticatorId: second,
        enabled: true,
      });
      await click(".passkeys .signin");
      await element(".newMeeting");
      await settings();
      await click(".passkeys summary");
      await count(2);
      await click('.passkeys [aria-label="Remove Second"]');
      await enter("#currentPassword", next);
      await click(".passkeys .primary");
      await element("#email");
      await click(".passkeys summary");
      await click(".passkeys .signin");
      await element(".passkeys .authError");
      await sign(next);
      await settings();
      await click(".passkeys summary");
      await count(1);
    }
    if (external) {
      await click(".providerOptions summary");
      await click(".providerOptions .settingAction");
      await size(320, 650);
      await click(".providerOptions .cancel");
      await until(
        "document.activeElement?.innerText==='Link Google'",
        "provider focus restoration",
      );
      await click(".providerOptions .settingAction");
      await enter("#currentPassword", next);
      await click(".providerOptions .primary");
      await until(
        "document.querySelector('.providerOptions button')?.innerText==='Unlink Google'",
        "confirmed Google binding",
      );
      assert.ok(await view("location.pathname==='/security'&&!location.search&&!location.hash"));
      await click(".backLink");
      await click("summary[aria-label='Account menu']");
      await click(".signOut");
      await element("#email");
      await click(".providerOptions summary");
      await size(390, 844);
      cancel = true;
      await click(".providerOptions .settingAction");
      await until(
        "document.querySelector('.providerOptions')?.innerText.includes('Request cancelled')",
        "provider cancellation",
      );
      cancel = false;
      await click(".providerOptions .settingAction");
      await element(".newMeeting");
      assert.ok(await view("location.pathname==='/'&&!location.search&&!location.hash"));
      await settings();
      await click(".providerOptions summary");
      await click(".providerOptions .settingAction");
      await size(768, 1024);
      await enter("#currentPassword", next);
      await click(".providerOptions .primary");
      await until(
        "document.querySelector('.notice')?.innerText.includes('Sign-in removed')",
        "unlink",
      );
      // GitHub has no verifiable fresh-auth claim. Seed only this trial's existing binding.
      const owner = new Database("test", "operator");
      try {
        external.control.id = Number.parseInt(randomBytes(5).toString("hex"), 16) + 1;
        await owner.transaction(async (c) => {
          const r = await c.query(
            "INSERT INTO tm.external_identity SELECT 'https://github.com',$1,account,tm.now_ms() FROM tm.email_identity WHERE email=$2 AND offline_verified",
            [String(external.control.id), email],
          );
          assert.equal(r.rowCount, 1);
        });
      } finally {
        await owner.close();
      }
      await click(".providerOptions summary");
      await click("[data-provider=github]");
      await element(".newMeeting");
      assert.equal(external.control.accesses, 1);
      assert.ok(await view("location.pathname==='/'&&!location.search&&!location.hash"));
      await settings();
      await click(".providerOptions summary");
      await until(
        "document.querySelector('.providerOptions button')?.innerText==='Link Google'",
        "binding removed",
      );
    }
    if (lifecycle) {
      await click(".backLink");
      await click("summary[aria-label='Account menu']");
      await click(".signOut");
      await element("#email");
      await size(320, 650);
      await click(".formArea .temporary");
      await until(
        "document.querySelector('.formArea .primary')?.innerText==='Request code'",
        "request form",
      );
      await enter("#email", email);
      await click(".primary");
      await element("#code");
      await until("document.body.innerText.includes('If eligible')", "generic receipt");
      await size(390, 844);
      for (let i = 0; !code && i < 50; i++) await wait(50);
      assert.ok(code.length === 64);
      const replacement = randomUUID();
      await enter("#code", randomBytes(48).toString("base64url"));
      await enter("#newPassword", replacement);
      await enter("#confirmation", replacement);
      await click(".primary");
      await until(
        "document.querySelector('#code')?.getAttribute('aria-invalid')==='true'",
        "reject wrong proof",
      );
      await enter("#code", code);
      code = "";
      await click(".primary");
      await until(
        "document.querySelector('.notice')?.innerText.includes('Password reset')",
        "explicit fresh login",
      );
      await sign(next);
      await element(".authError");
      await sign(replacement);
      await settings();
      await size(768, 1024);
      await click(".passwordLine .danger");
      await enter("#currentPassword", replacement);
      await click("dialog .primary");
      await until("document.activeElement.id==='confirmation'", "deletion confirmation");
      await size(320, 650);
      for (const type of ["keyDown", "keyUp"])
        await cmd("Input.dispatchKeyEvent", {
          type,
          key: " ",
          code: "Space",
          windowsVirtualKeyCode: 32,
        });
      await until("document.querySelector('#confirmation')?.checked", "keyboard confirmation");
      await click("dialog .primary");
      await until(
        "document.querySelector('.notice')?.innerText.includes('Account deleted')",
        "deletion result",
      );
      await sign(replacement);
      await element(".authError");
      await click(".scheme");
      await size(1280, 720);
      await click(".formArea .temporary");
      await until(
        "document.querySelector('.formArea .primary')?.innerText==='Request code'",
        "request form",
      );
      await enter("#email", email);
      await click(".primary");
      await element("#code");
      await size(1440, 900);
      assert.ok(!code);
    }
    assert.ok(
      await view(
        "!localStorage.length && !sessionStorage.length && !document.cookie && performance.getEntriesByType('resource').every(r=>new URL(r.name).origin===location.origin&&!new URL(r.name).search)",
      ),
    );
    console.log(
      passkeys
        ? "Chrome virtual CTAP2 passkeys, duplicate, cancellation, discoverable login, removal, stale denial and account lifecycle passed"
        : external
          ? "Chrome isolated link, cancellation, Google and GitHub login, unlink, password recovery and deletion passed"
          : lifecycle
            ? "Chrome verification, signed-out reset, keyboard deletion and stale login denial passed"
            : "Chrome verification passed, 5 viewports × 2 themes, 5 masked images",
    );
  }
  try {
    if (planner) await plannerSmoke({ context, cmd, view, until, enter, click, size });
    else if (breakouts) await breakoutSmoke({ context, cmd, view, until, enter, click, size });
    else if (transfer) await transferSmoke({ context, cmd, view, until, enter, click, size });
    else await identitySmoke();
    if (guard) {
      console.log("control-only Chrome", { armed, requests, sockets, foreign, mediaAttempts });
      assert.ok(armed >= 3 && requests > 0 && foreign === 0 && mediaAttempts === 0);
    }
  } finally {
    if (chrome.exitCode === null && chrome.signalCode === null)
      writer.write(`${JSON.stringify({ id: ++serial, method: "Browser.close" })}\0`);
    const timeout = setTimeout(() => chrome.kill("SIGKILL"), 3000);
    await closed;
    clearTimeout(timeout);
    rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
  }
} finally {
  await app.close();
}
