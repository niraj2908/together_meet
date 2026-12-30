import assert from "node:assert/strict";
import { Database } from "../../apps/api/src/database/pool.ts";
import { fixture } from "../database/lifecycle.ts";

type Browser = {
  context(sameBrowser?: boolean): Promise<() => void>;
  cmd(method: string, params?: Record<string, unknown>): Promise<unknown>;
  view(expression: string): Promise<unknown>;
  until(expression: string, label: string): Promise<void>;
  enter(selector: string, value: string): Promise<void>;
  click(selector: string): Promise<void>;
  size(width: number, height: number): Promise<void>;
};

// Only invoked through the isolated-trial guard in verification.ts.
export function meetingBrowser({ context, cmd, view, until, enter, click, size }: Browser) {
  const admin = new Database("test", "operator"),
    issuer = new Database("test", "issuer");
  const signin = async () => {
    const user = await fixture(admin, issuer);
    const activate = await context();
    await enter("#email", user.email);
    await enter("#password", user.password);
    await click(".primary");
    await until("document.querySelector('.newMeeting')", "signed-in home");
    return Object.assign(activate, {
      email: user.email,
      age: async (ms: number) => {
        // Age only this synthetic principal. The normal device trigger clips
        // the binding to the new simulated idle cutoff.
        await admin.transaction(async (c) => {
          await c.query(
            "UPDATE tm.account_session SET issued=issued-$2::bigint,activity=activity-$2::bigint WHERE account=$1",
            [user.id, ms],
          );
          await c.query(
            "UPDATE tm.device SET expires=expires WHERE account_session IN (SELECT id FROM tm.account_session WHERE account=$1)",
            [user.id],
          );
        });
      },
      confirmPassword: async () => {
        await press("Confirm password");
        await enter("#meetingPassword", user.password);
        await click("dialog[open] .primary");
        await until(
          "!document.querySelector('dialog[open]') && document.querySelector('.roomNotice')?.textContent.includes('Password confirmed')",
          "scoped password confirmation",
        );
      },
    });
  };
  const button = (text: string) =>
    `[...document.querySelectorAll("button:not(:disabled)")].find(b=>b.textContent.trim()===${JSON.stringify(text)})`;
  const ready = (text: string) => until(button(text), text);
  const press = async (text: string) => {
    await ready(text);
    await view(`${button(text)}.click()`);
  };
  const confirm = async (text: string) => {
    await press(text);
    await click("dialog[open] .primary");
    await until("!document.querySelector('dialog[open]')", "dialog closed");
  };
  const key = async (name: "Escape" | "Enter") => {
    for (const type of ["keyDown", "keyUp"])
      await cmd("Input.dispatchKeyEvent", {
        type,
        key: name,
        code: name,
        ...(type === "keyDown" && name === "Enter" ? { text: "\r" } : {}),
        windowsVirtualKeyCode: name === "Escape" ? 27 : 13,
      });
  };
  const privatePage = async () => {
    assert.ok(
      await view(`!document.cookie && !localStorage.length && !sessionStorage.length &&
      performance.getEntriesByType("resource").every(r=>new URL(r.name).origin===location.origin && !new URL(r.name).search) &&
      !document.querySelector(".liveRoom")?.textContent.includes("@example.invalid")`),
    );
  };
  return {
    context,
    cmd,
    view,
    until,
    enter,
    click,
    size,
    signin,
    button,
    ready,
    press,
    confirm,
    key,
    privatePage,
    close: () => Promise.all([admin.close(), issuer.close()]),
  };
}
// A suspended attendee may have missed every notification, including removal.
async function suspendedGuest(browser: Browser, host: () => void, locator: string) {
  const { context, cmd, size, enter, click, until, view } = browser;
  const guest = await context();
  await size(320, 650);
  await cmd("Emulation.setCPUThrottlingRate", { rate: 4 });
  await click(".guestEntry");
  await enter(".joinForm label input", "सीमा");
  await enter(".joinForm input[aria-label]", locator);
  const start = performance.now();
  await click(".joinButton");
  await until("document.body.innerText.includes('Cancel request')", "guest waiting");
  host();
  await click(".rowTools .admit");
  guest();
  await until("document.body.innerText.includes('Leave meeting')", "guest connected");
  await size(320, 650);
  const admitted = Math.round(performance.now() - start);
  await view("document.addEventListener('freeze',()=>window.wasFrozen=true,{once:true})");
  await cmd("Page.setWebLifecycleState", { state: "frozen" });
  host();
  await click(".rowTools .stop");
  await click("dialog[open] .primary");
  await until(
    "!document.querySelector('.rowTools .stop') && !document.querySelector('dialog[open]')",
    "host removed guest",
  );
  guest();
  const wake = performance.now();
  await cmd("Page.setWebLifecycleState", { state: "active" });
  await until(
    "window.wasFrozen && document.body.innerText.includes('You were removed') && !document.querySelector('.liveRoom')",
    "guest revoked after resume",
  );
  console.log(
    "Guest admission ms",
    admitted,
    "wake to removal ms",
    Math.round(performance.now() - wake),
    "completed guest API requests",
    await view(
      "performance.getEntriesByType('resource').filter(r=>new URL(r.name).pathname.startsWith('/api/')).length",
    ),
  );
  assert.ok(
    await view(
      "!localStorage.length && !sessionStorage.length && performance.getEntriesByType('resource').every(r=>new URL(r.name).origin===location.origin)",
    ),
  );
}

export async function transferSmoke(browser: Browser) {
  const {
    signin,
    cmd,
    view,
    until,
    enter,
    click,
    size,
    button,
    ready,
    press,
    confirm,
    key,
    privatePage,
    close,
  } = meetingBrowser(browser);
  try {
    const host = await signin();
    host();
    await size(1280, 720);
    await confirm("New meeting");
    await press("Start meeting");
    await until("document.querySelector('.liveRoom')", "active host");
    await press("Create invitation");
    await until("document.querySelector('.shareBox .code')", "invitation");
    const locator = await view("document.querySelector('.shareBox .code').textContent");
    assert.ok(typeof locator === "string");
    await suspendedGuest(browser, host, locator);
    // The next same-browser tab must share the member's context.
    const peer = await signin();
    peer();
    await enter(".joinForm input", locator);
    await click(".joinButton");
    host();
    await click(".rowTools .admit");
    await ready("Invite co-host");
    await host.age(1560000);
    await peer.age(360000);
    peer();
    const secondTab = await browser.context(true);
    await ready("Confirm password");
    await size(320, 650);
    await press("Confirm password");
    await until("document.querySelector('#meetingPassword')", "password prompt");
    await size(320, 650);
    await key("Escape");
    await until("!document.querySelector('dialog[open]')", "cancelled password check");
    peer();
    await peer.confirmPassword();
    secondTab();
    await until(
      "document.querySelector('.liveRoom') && !document.querySelector('.recovery') && !(" +
        button("Confirm password") +
        ")",
      "sibling tab resynchronized",
    );
    host();
    await press("Stay signed in");
    await until(
      "document.querySelector('.roomNotice')?.textContent.includes('still signed in') && !document.querySelector('.roomNotice')?.textContent.includes('expires soon')",
      "renewed idle window",
    );
    await ready("Confirm password");
    assert.ok(!(await view(button("Invite co-host"))));
    await host.confirmPassword();
    await confirm("Invite co-host");
    peer();
    await confirm("Accept co-host");
    host();
    await confirm("Transfer ownership");
    peer();
    await press("Decline transfer");
    host();
    await confirm("Transfer ownership");
    await press("Cancel transfer");
    await confirm("Transfer ownership");
    peer();
    await ready("Accept ownership");
    const link = (offline: boolean) =>
      cmd("Network.emulateNetworkConditions", {
        offline,
        latency: 0,
        downloadThroughput: -1,
        uploadThroughput: -1,
      });
    await cmd("Network.enable");
    await link(true);
    await until("document.querySelector('.recovery')", "offline recovery");
    assert.ok(!(await view(button("Accept ownership"))));
    const started = performance.now();
    await link(false);
    await ready("Accept ownership");
    console.log(
      "Chrome continuity, second tab, password and idle renewal, offline recovery ms",
      Math.round(performance.now() - started),
    );
    await view("window.beforeReload=true");
    await cmd("Page.reload");
    await until(
      "!window.beforeReload && document.querySelector('#ownership-title')",
      "restored recipient offer",
    );
    await size(320, 650);
    await press("Accept ownership");
    await until(
      "document.querySelector('dialog[open]')?.contains(document.activeElement)",
      "modal focus",
    );
    await size(320, 650);
    await key("Escape");
    await until("!document.querySelector('dialog[open]')", "keyboard cancellation");
    await press("Accept ownership");
    await until("document.querySelector('dialog[open] .primary')", "confirm acceptance");
    await view("document.querySelector('dialog[open] .primary').focus()");
    await key("Enter");
    await until(
      "performance.getEntriesByType('resource').some(r=>r.name.endsWith('/transfer-accept'))",
      "keyboard transfer submission",
    );
    await ready("End meeting");
    await ready("Replace invitation");
    await size(390, 844);
    await click(".scheme");
    await size(768, 1024);
    await privatePage();
    host();
    await ready("Leave meeting");
    await size(1440, 900);
    assert.ok(!(await view("!!document.querySelector('.sharing, #ownership-title, .rowTools')")));
    await privatePage();
    await view("window.beforeReload=true");
    await cmd("Page.reload");
    await until(
      "!window.beforeReload && document.querySelector('.liveRoom .roomButtons .stop') && !document.querySelector('.sharing')",
      "restored former host",
    );
    await confirm("Leave meeting");
    await until(
      "document.querySelector('h1')?.textContent==='You left the meeting'",
      "former host departure",
    );
    peer();
    await until(
      "document.querySelector('#participants-heading span')?.textContent==='1'",
      "one remaining owner",
    );
    await confirm("Lock meeting");
    await ready("Unlock meeting");
    await confirm("End meeting");
    await until("document.querySelector('h1')?.textContent==='Meeting ended'", "new host end");
    console.log(
      "Chrome transfer passed: two contexts, co-host, decline, cancel, reconnect, reload, keyboard, 320/390/768/1280/1440, former host leave, lock and end",
    );
  } finally {
    await close();
  }
}
