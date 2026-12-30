import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { setTimeout as wait } from "node:timers/promises";
import { meetingBrowser } from "./transfer.ts";

export async function plannerSmoke(browser: Parameters<typeof meetingBrowser>[0]) {
  const { signin, cmd, view, press, ready, until, enter, key, click, size, privatePage, close } =
    meetingBrowser(browser);
  const network = (offline: boolean) =>
    cmd("Network.emulateNetworkConditions", {
      offline,
      latency: 100,
      downloadThroughput: 125000,
      uploadThroughput: 62500,
    });
  const selectFirst = async () => {
    await until("document.querySelector('button.planRow:enabled')", "scheduled item");
    await click("button.planRow");
  };
  const soon = async (at = Date.now() + 240000) => {
    await view(`(()=>{
    const when=new Date(${at}).toISOString();
    for(const [type,value] of [["date",when.slice(0,10)],["time",when.slice(11,16)]]){
     const field=document.querySelector(".planner input[type="+type+"]");
     Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(field,value);
     field.dispatchEvent(new Event("input",{bubbles:true}));
    }
   })()`);
  };
  try {
    const recipient = await signin();
    const host = await signin();
    await cmd("Emulation.setTimezoneOverride", { timezoneId: "UTC" });
    await cmd("Emulation.setCPUThrottlingRate", { rate: 4 });
    await cmd("Network.enable");
    await network(false);
    await size(320, 650);
    await ready("Meeting planner");
    const start = performance.now();
    await view(
      `[...document.querySelectorAll("button")].find(b=>b.textContent==="Meeting planner").focus()`,
    );
    await key("Enter");
    await press("Schedule meeting");
    await enter("#planTitle", "Interview");
    await soon();
    await size(320, 650);
    await press("Save meeting");
    await selectFirst();
    await enter("#planRecipient", recipient.email);
    await press("Create targeted link");
    await press("Show QR code");
    await until(
      "document.querySelector('.planner canvas:not([hidden])')?.width>100 && document.querySelector('.planner canvas').width===document.querySelector('.planner canvas').height",
      "local QR",
    );
    const issued = performance.now();
    const link = await view("document.querySelector('.delivery input').value");
    assert.ok(typeof link === "string" && link.startsWith("http://127.0.0.1:5225/join#"));
    const rgba = await view(
      `(()=>{const c=document.querySelector(".planner canvas");return Array.from(c.getContext("2d").getImageData(0,0,c.width,c.height).data)})()`,
    );
    assert.ok(Array.isArray(rgba));
    const width = Math.sqrt(rgba.length / 4);
    const decode = createRequire(new URL("../../apps/web/package.json", import.meta.url))(
      "qr/decode.js",
    ).default;
    assert.ok(decode({ width, height: width, data: Uint8Array.from(rgba) }) === link);
    await size(320, 650);
    await privatePage();
    recipient();
    await enter(".joinForm input", link);
    await click(".joinButton");
    await ready("Cancel request");
    await privatePage();
    host();
    await press("Cancel meeting");
    await press("Confirm");
    await ready("New template");
    recipient();
    await until(
      "!document.querySelector('.joinButton:disabled') && ![...document.querySelectorAll('button')].some(b=>b.textContent==='Cancel request')",
      "pending withdrawal after cancellation",
    );
    host();
    await size(768, 1024);
    await key("Escape");
    await until("!document.querySelector('dialog[open]')", "dismiss");
    await click(".scheme");
    await press("Meeting planner");
    await ready("New template");
    const classStart = performance.now();
    await press("New template");
    await enter("#planTitle", "Seminar");
    await press("Save template");
    await press("Use template");
    await soon();
    await press("Save meeting");
    await selectFirst();
    await press("Create general link");
    await until("document.querySelector('.delivery .code')", "lobby code");
    const finished = performance.now();
    await size(390, 844);
    await press("Replace short code");
    await until(
      "document.querySelector('.delivery .code')&&!document.querySelector('.delivery input')",
      "rotated code only",
    );
    await press("Revoke all invitations");
    await press("Confirm");
    await ready("Create general link");
    await network(true);
    await press("Check status");
    await until("document.querySelector('.planner [role=alert]')", "offline reconciliation");
    await network(false);
    await press("Refresh planner");
    await selectFirst();
    await press("Cancel meeting");
    await press("Confirm");
    await press("Duplicate");
    await press("Save template");
    await until("document.querySelectorAll('.planner .planRow').length===2", "template copy");
    await press("Edit");
    await enter("#planTitle", "Workshop");
    await press("Save template");
    await until(
      "document.querySelector('.planner fieldset:enabled')?.innerText.includes('Workshop')",
      "edited template",
    );
    await press("Delete");
    await press("Confirm");
    await until("document.querySelectorAll('.planner .planRow').length===1", "template deletion");
    await press("Schedule meeting");
    await enter("#planTitle", "Workshop");
    await press("Save meeting");
    await selectFirst();
    await press("Reschedule");
    await until("document.querySelector('.planner input[type=time]')", "rescheduling");
    const at = Math.ceil((Date.now() + 6000) / 60000) * 60000;
    await soon(at);
    await press("Save meeting");
    await selectFirst();
    await ready("Check status");
    // Use the real minute boundary once, without changing the database clock.
    await wait(Math.max(0, at - Date.now()));
    await press("Check status");
    await press("Start meeting");
    await until("document.querySelector('.liveRoom')", "live scheduled meeting");
    await press("Targeted invitations");
    await enter("#planRecipient", recipient.email);
    await press("Create targeted link");
    await ready("Show QR code");
    await key("Escape");
    await ready("Revoke all invitations");
    await press("End meeting");
    await click("dialog[open] .primary");
    await until("!document.querySelector('.liveRoom')", "scheduled closure");
    await privatePage();
    const count = await view(
      "performance.getEntriesByType('resource').filter(r=>r.name.includes('/meetings/plan/')).length",
    );
    console.log(
      "planner Chrome recruiter ms",
      Math.round(issued - start),
      "classroom ms",
      Math.round(finished - classStart),
      "planner requests",
      count,
      "QR decoded, offline recovery OK",
    );
  } finally {
    await close();
  }
}
