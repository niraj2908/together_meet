import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";

type Call = (
  method: string,
  params?: Record<string, unknown>,
  session?: string,
) => Promise<{ targetId: string }>;
type View = <T>(expression: string) => Promise<T>;

export async function hybrid(call: Call, view: View) {
  async function until(expr: string, attempts = 200) {
    for (let i = 0; i < attempts; i++) {
      if (await view(expr)) return;
      await wait(50);
    }
    throw Error(`Offline check timed out: ${expr}`);
  }
  const idle = "!document.querySelector('#export').disabled";
  await until(idle);
  const key = async (key: string, vk: number) => {
    for (const type of ["keyDown", "keyUp"])
      await call("Input.dispatchKeyEvent", {
        type,
        key,
        code: key,
        windowsVirtualKeyCode: vk,
        ...(key === "Enter" && type === "keyDown" ? { text: "\r" } : {}),
      });
  };
  const tap = async (id: string) => {
    const point = await view<{ x: number; y: number }>(`(()=>{
      const el=document.getElementById("${id}");
      el.scrollIntoView({block:"center"});
      const r=el.getBoundingClientRect();
      return {x:r.x+r.width/2,y:r.y+r.height/2};
    })()`);
    await call("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
    await call("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  const summary = async () => {
    await until(idle);
    return view<{
      backgrounds: number;
      secureContext: boolean;
      returns: number;
      rotations: number;
      unavailable?: string;
      results: Record<string, unknown>[];
    }>(
      `(document.getElementById('export').click(),JSON.parse(document.getElementById('report').value))`,
    );
  };
  const layout = async (width: number, height: number, mobile: boolean) => {
    await call("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      mobile,
      deviceScaleFactor: mobile ? 2 : 1,
      screenOrientation:
        width > height
          ? { type: "landscapePrimary", angle: 90 }
          : { type: "portraitPrimary", angle: 0 },
    });
    await until(`innerWidth===${width}&&innerHeight===${height}`);
    assert.ok(
      await view(`document.documentElement.scrollWidth<=innerWidth &&
       [...document.querySelectorAll('button,select')].every(el=>el.offsetHeight>=44&&
       el.getBoundingClientRect().right<=innerWidth&&el.getBoundingClientRect().left>=0&&
       (el.labels?.length||el.textContent.trim()))`),
    );
  };
  await key("Tab", 9);
  assert.ok(
    await view(
      "document.activeElement.id==='codec' && document.activeElement.matches(':focus-visible')",
    ),
  );
  await key("Tab", 9);
  assert.equal(await view("document.activeElement.id"), "run");
  await key("Enter", 13);
  await until(idle);
  const audio = (await summary()).results[0];
  assert.ok(audio?.closed && audio.codec === "opus", JSON.stringify(audio) ?? "no keyboard result");
  await view(
    `(()=>{const el=document.getElementById('codec');el.value='vp8';el.dispatchEvent(new Event('change'));})()`,
  );
  await call("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  for (const theme of ["light", "dark"]) {
    await call("Emulation.setEmulatedMedia", {
      features: [
        { name: "prefers-color-scheme", value: theme },
        { name: "prefers-reduced-motion", value: "reduce" },
      ],
    });
    assert.ok(
      await view(
        `matchMedia('(prefers-color-scheme: ${theme})').matches&&matchMedia('(prefers-reduced-motion: reduce)').matches`,
      ),
    );
    for (const [w, h] of [
      [1440, 900],
      [1280, 720],
      [820, 1180],
      [1180, 820],
      [768, 1024],
      [390, 844],
      [844, 390],
      [360, 800],
      [320, 650],
    ] as const)
      await layout(w, h, Math.min(w, h) < 900 && w !== 1280);
  }
  await call("Emulation.setCPUThrottlingRate", { rate: 4 });
  await tap("run");
  await until(idle);
  assert.ok(
    (await summary()).results.some((x) => x.codec === "vp8" && x.closed && x.outputs === 20),
  );
  await tap("timing");
  await until("!document.getElementById('stop').disabled");
  await tap("stop");
  await until(idle);
  assert.equal((await summary()).results.at(-1)?.outcome, "stopped");
  await tap("trace");
  await until(idle);
  const traces = await summary();
  assert.ok(traces.rotations > 0 && traces.results.at(-1)?.starved === 0);
  await call("Emulation.setCPUThrottlingRate", { rate: 1 });
  await call("Page.enable");
  await call("Page.setWebLifecycleState", { state: "active" });
  await tap("timing");
  await until("!document.getElementById('stop').disabled");
  const tab = await call("Target.createTarget", { url: "about:blank", background: false }, "");
  await until("document.hidden");
  await call("Page.setWebLifecycleState", { state: "frozen" });
  await wait(300);
  await call("Page.setWebLifecycleState", { state: "active" });
  await call("Target.closeTarget", { targetId: tab.targetId }, "");
  await call("Page.bringToFront");
  await until("!document.hidden");
  const back = await summary();
  assert.ok(
    back.backgrounds > 0 && back.returns > 0 && back.results.at(-1)?.outcome === "stopped",
    JSON.stringify(back),
  );
  await tap("timing");
  await until(idle);
  const recovered = await summary();
  assert.equal(recovered.results.at(-1)?.frames, 120);
  assert.equal(recovered.results.length, 6);
  assert.doesNotMatch(
    JSON.stringify(recovered),
    /sizes|timestamp|userAgent|deviceId|data:|file:|https?:/i,
  );
  assert.ok(await view(`document.documentElement.scrollWidth<=innerWidth`));
  await tap("clear");
  assert.equal((await summary()).results.length, 0);
  // Simulated absence, pressure and hung probes exercise failure paths only.
  await view(`(()=>{
    const el=document.getElementById("codec");
    globalThis.savedEncoder=VideoEncoder;
    globalThis.VideoEncoder=undefined;
    el.dispatchEvent(new Event("change"));
  })()`);
  assert.equal((await summary()).unavailable, "api-missing");
  assert.ok(
    await view(
      "document.getElementById('run').disabled && !document.getElementById('trace').disabled",
    ),
  );
  await view(`(()=>{
    globalThis.VideoEncoder=globalThis.savedEncoder;
    globalThis.probe=VideoEncoder.isConfigSupported;
    VideoEncoder.isConfigSupported=()=>new Promise(done=>{globalThis.finishProbe=done});
    document.getElementById("codec").dispatchEvent(new Event("change"));
    document.getElementById("run").click();
  })()`);
  await until("!!globalThis.finishProbe");
  const pressure = (value: string) =>
    view(`(()=>{
    const el=document.getElementById("pressure");
    el.value="${value}";el.dispatchEvent(new Event("change"));
  })()`);
  await pressure("warm");
  assert.equal((await summary()).results.at(-1)?.outcome, "stopped");
  assert.ok(await view("['run','trace','timing'].every(id=>document.getElementById(id).disabled)"));
  await view(
    "VideoEncoder.isConfigSupported=globalThis.probe;globalThis.finishProbe({supported:true})",
  );
  await pressure("normal");
  assert.equal((await summary()).results.length, 1);
  for (let i = 0; i < 13; i++) {
    await view("document.getElementById('timing').click();document.getElementById('stop').click()");
    await until(idle);
  }
  const bounded = (await summary()).results;
  assert.equal(bounded.length, 12);
  assert.ok(bounded.every((item) => item.task === "timing" && item.outcome === "stopped"));
  await view("document.getElementById('clear').click()");
  assert.equal((await summary()).results.length, 0);
  await view(`document.getElementById('suite').click();document.getElementById('stop').click()`);
  assert.equal((await summary()).results.at(-1)?.outcome, "stopped");
  await view("document.getElementById('clear').click()");
  // Separate the first H.264 initialization from repeated suite timings.
  // The real cold suite stop is covered by the lab and recorded independently.
  const select = (value: string) =>
    view(`(()=>{
    const codec=document.getElementById('codec');
    codec.value="${value}";codec.dispatchEvent(new Event("change"));
  })()`);
  await select("avc1.42E028");
  await tap("run");
  await until("!document.getElementById('stop').disabled");
  await until(idle, 420);
  const cold = (await summary()).results.at(-1);
  assert.ok(
    cold?.codec === "avc1.42E028" &&
      (cold.unavailable ||
        (cold.closed && cold.drained && cold.matched === 20 && cold.missingFrames === 0)),
  );
  console.log(
    "First H.264 (ms)",
    cold.firstOutputMs,
    cold.elapsedMs,
    cold.unavailable ?? cold.assessment,
  );
  await wait(1500);
  await view("document.getElementById('clear').click()");
  await select("vp8");
  await tap("suite");
  await until("!document.getElementById('stop').disabled");
  await until(idle);
  const suite = await summary();
  console.log(
    "Suite timing (ms)",
    JSON.stringify(
      suite.results.map((x) => [
        x.codec,
        x.outcome ?? x.assessment ?? x.unavailable,
        x.firstOutputMs,
        x.elapsedMs,
        x.peak,
      ]),
    ),
  );
  assert.ok(
    suite.secureContext &&
      suite.results.length === 5 &&
      suite.results.every((x) => x.task === "suite" && (x.closed || x.unavailable)),
  );
  await view(`(()=>{
    const el=id=>document.getElementById(id);
    el("mode").value="extended";el("level").value="3";el("mode").dispatchEvent(new Event("change"));
  })()`);
  assert.ok(await view("document.getElementById('run').disabled"));
  await view(`(()=>{
    const el=id=>document.getElementById(id);
    el("mode").value="paced";el("level").value="0";el("mode").dispatchEvent(new Event("change"));
  })()`);
  await tap("run");
  await until("!document.getElementById('stop').disabled");
  const paced = (await summary()).results.at(-1);
  assert.ok(
    paced?.mode === "paced" &&
      paced.submitted === 20 &&
      paced.encodedChunks === 20 &&
      paced.matched === 20 &&
      paced.drained &&
      paced.closed &&
      paced.warmMatches &&
      paced.duplicateFrames === 0,
  );
  assert.ok(!/\b(?:pts|sizes|stamps)\b/i.test(JSON.stringify(paced)));
  // Simulate both clipboard outcomes. Never read or write the system clipboard.
  await view(`(()=>{
    Object.defineProperty(navigator,"clipboard",{value:{writeText:async()=>{throw Error("denied")}},configurable:true});
    document.getElementById("export").click();
    document.getElementById("copy").click();
  })()`);
  await until("document.getElementById('copy-help').textContent.includes('manually')");
  assert.ok(
    await view(
      "document.activeElement.id==='report' && document.activeElement.selectionEnd===document.activeElement.value.length",
    ),
  );
  await view(
    `navigator.clipboard.writeText=async value=>{globalThis.copied=value};document.getElementById('copy').click()`,
  );
  await until("document.getElementById('copy-help').textContent.includes('copied')");
  assert.ok(await view("globalThis.copied===document.getElementById('report').value"));
  console.log(
    "Suite",
    suite.results.map((x) => x.unavailable ?? x.outputs),
  );
  console.log("Hybrid checks", JSON.stringify(recovered));
}
