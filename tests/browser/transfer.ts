import assert from "node:assert/strict";
import { Database } from "../../apps/api/src/database/pool.ts";
import { fixture } from "../database/lifecycle.ts";

type Browser = {
  context(): Promise<() => void>;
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
    return activate;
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
    const host = await signin(),
      peer = await signin();
    host();
    await size(1280, 720);
    await confirm("New meeting");
    await press("Start meeting");
    await until("document.querySelector('.liveRoom')", "active host");
    await press("Create invitation");
    await until("document.querySelector('.shareBox .code')", "invitation");
    const locator = await view("document.querySelector('.shareBox .code').textContent");
    assert.ok(typeof locator === "string");
    peer();
    await enter(".joinForm input", locator);
    await click(".joinButton");
    host();
    await click(".rowTools .admit");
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
    await link(false);
    await ready("Accept ownership");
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
