import assert from "node:assert/strict";
import { meetingBrowser } from "./transfer.ts";

// Chrome's isolated context per user. Count submitted organizer actions at
// the transport boundary, excluding watches, admission and pre-test setup.
export async function breakoutSmoke(browser: Parameters<typeof meetingBrowser>[0]) {
  const { signin, cmd, view, until, enter, click, size, press, confirm, key, privatePage, close } =
    meetingBrowser(browser);
  const count = (n: number) =>
    until(
      `document.querySelector('#participants-heading span')?.textContent==='${n}'`,
      `roster count ${n}`,
    );
  const actions = async () =>
    Number(
      await view(
        "performance.getEntriesByType('resource').filter(r=>r.name.includes('/control/group-')).length",
      ),
    );
  const create = async (name: string, keyboard = false) => {
    await enter("#groupName", name);
    if (keyboard) await key("Enter");
    else await press("Create room");
    await until(
      `[...document.querySelectorAll('.groupTools strong')].some(n=>n.textContent===${JSON.stringify(name)})`,
      "new room",
    );
  };
  const text = "document.querySelector('.liveRoom')?.innerText";
  const scope = "document.querySelector('#scopeTitle')?.textContent";
  const group = async (name: string) =>
    until(`${scope}?.includes(${JSON.stringify(name)})`, "assignment");
  const opened = async () => until(`${scope}?.startsWith('Breakout')`, "breakout");
  const constrained = async (offline: boolean) =>
    cmd("Network.emulateNetworkConditions", {
      offline,
      latency: 100,
      downloadThroughput: 100000,
      uploadThroughput: 40000,
    });
  try {
    const host = await signin();
    const users = [];
    for (let i = 0; i < 4; i++) users.push(await signin());
    host();
    await size(1280, 720);
    await confirm("New meeting");
    await press("Start meeting");
    await press("Create invitation");
    await until("document.querySelector('.shareBox .code')", "invitation");
    const code = await view("document.querySelector('.shareBox .code').textContent");
    assert.ok(typeof code === "string");
    for (const user of users) {
      user();
      await enter(".joinForm input", code);
      await click(".joinButton");
    }
    host();
    await until(
      "document.querySelector('#waiting-heading span')?.textContent==='4'",
      "four requests",
    );
    await confirm("Admit all");
    await count(5);
    const names: string[] = [];
    for (const user of users) {
      user();
      await count(5);
      const label = await view(
        "[...document.querySelectorAll('.identity strong')].find(n=>n.textContent.includes('(you)')).querySelector('bdi').textContent",
      );
      assert.ok(typeof label === "string");
      names.push(label);
    }
    assert.equal(new Set(names).size, 4);
    host();
    await view("performance.setResourceTimingBufferSize(1000);performance.clearResourceTimings()");
    await size(320, 650);
    await cmd("Emulation.setCPUThrottlingRate", { rate: 4 });
    await cmd("Network.enable");
    await constrained(false);
    const start = performance.now();
    await create("Panel A", true);
    await create("Panel B");
    await size(320, 650);
    for (const [i, label] of names.entries()) {
      const select = `[...document.querySelectorAll('.assignGroup select')].find(n=>n.getAttribute('aria-label')===${JSON.stringify(`Room for ${label}`)})`;
      await until(`${select} && !${select}.disabled`, "assignable person");
      const option = i < 2 ? 1 : 2;
      await view(
        `{const el=${select};el.selectedIndex=${option};el.dispatchEvent(new Event('change',{bubbles:true}))}`,
      );
      await until(`!${select}.form.querySelector('button').disabled`, "assignment confirmation");
      await view(`${select}.form.querySelector('button').click()`);
      await until(`${select}?.closest('li').innerText.includes('Assigned to')`, "assignment saved");
    }
    const setup = performance.now() - start;
    for (const [i, user] of users.entries()) {
      user();
      await group(i < 2 ? "Panel A" : "Panel B");
      await count(1);
      await press("Enter room");
      await opened();
    }
    for (const [i, user] of users.entries()) {
      user();
      await count(2);
      await size(i === 0 ? 390 : 768, i === 0 ? 844 : 1024);
      const visible = await view(text);
      assert.ok(typeof visible === "string");
      for (const [j, name] of names.entries())
        assert.equal(visible.includes(name), i < 2 === j < 2);
      assert.ok(!visible.includes(i < 2 ? "Panel B" : "Panel A"));
      await privatePage();
    }
    const panels = performance.now() - start;
    host();
    assert.equal(await actions(), 6);
    await size(1440, 900);
    await click(".scheme");
    await size(390, 844);
    const [first] = users;
    assert.ok(first);
    first();
    await cmd("Network.enable");
    await constrained(true);
    await until("document.querySelector('.recovery')", "offline");
    const resumed = performance.now();
    await constrained(false);
    await until("!document.querySelector('.recovery')", "reconnected");
    await count(2);
    await view("window.beforeReload=true");
    await cmd("Page.reload");
    await until("!window.beforeReload && document.querySelector('#scopeTitle')", "reloaded scope");
    await count(2);
    assert.ok(!(await view(`${text}.includes('Panel B')`)));
    const recovered = performance.now() - resumed;
    host();
    await confirm("Close all rooms");
    await until("!document.querySelector('.groupTools li')", "main room");
    for (const user of users) {
      user();
      await count(5);
    }
    host();
    const previous = await actions();
    const lesson = performance.now();
    await create("Team 1");
    await create("Team 2");
    await press("Distribute unassigned (4)");
    await until(
      "document.querySelector('dialog[open]')?.contains(document.activeElement)",
      "keyboard focus",
    );
    await view("document.querySelector('dialog[open] .primary').focus()");
    await key("Enter");
    await until(
      "[...document.querySelectorAll('.identity')].filter(n=>n.textContent.includes('Assigned to')).length===4",
      "distribution",
    );
    const distributed = performance.now() - lesson;
    const groups = [];
    for (const user of users) {
      user();
      await count(1);
      await press("Enter room");
      await opened();
      groups.push(await view(scope));
    }
    assert.equal(new Set(groups).size, 2);
    for (const user of users) {
      user();
      await count(2);
    }
    host();
    await confirm("Close all rooms");
    await until("!document.querySelector('.groupTools li')", "close all");
    for (const user of users) {
      user();
      await count(5);
      assert.ok(!(await view(scope)));
    }
    const returned = performance.now() - lesson;
    host();
    assert.equal((await actions()) - previous, 4);
    await privatePage();
    await confirm("End meeting");
    await until("document.querySelector('h1')?.textContent==='Meeting ended'", "end");
    console.log(
      "Chrome breakouts passed, organizer commands 6/4, milliseconds",
      JSON.stringify({ setup, panels, recovered, distributed, returned }),
    );
  } finally {
    await close();
  }
}
