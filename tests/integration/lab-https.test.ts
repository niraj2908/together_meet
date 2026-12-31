import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { once } from "node:events";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { type RequestOptions, request } from "node:https";
import { connect } from "node:net";
import { createInterface } from "node:readline";
import test from "node:test";
import { labDocument } from "../browser/lab.ts";
import { startLab } from "../browser/lab-https.ts";

function fetchLab(url: string, options: RequestOptions) {
  return new Promise<{
    status: number | undefined;
    body: string;
    headers: Record<string, unknown>;
  }>((resolve, reject) => {
    const req = request(url, { agent: false, timeout: 3000, ...options }, (res) => {
      let body = "";
      res.setEncoding("utf8").on("data", (chunk) => {
        body += chunk;
      });
      res.once("error", reject);
      res.once("end", () => resolve({ status: res.statusCode, body, headers: res.headers }));
    });
    req.once("error", reject);
    req.once("timeout", () => req.destroy(Error("Timeout")));
    req.end();
  });
}
test("real loopback TLS validates the one-run root, gates the exact document and cleans up", async () => {
  const lab = await startLab([]);
  try {
    const { url, dir } = lab;
    assert.equal(new URL(url).hostname, "127.0.0.1");
    assert.deepEqual(readdirSync(dir).sort(), ["access.txt", "root.cer"]);
    const ca = new X509Certificate(readFileSync(`${dir}/root.cer`)).toString();
    assert.equal(statSync(dir).mode & 0o077, 0);
    assert.equal(statSync(`${dir}/access.txt`).mode & 0o077, 0);
    const pass = readFileSync(`${dir}/access.txt`, "utf8");
    const auth = `lab:${pass}`;
    await assert.rejects(fetchLab(url, {}), /certificate|issuer/i);
    await assert.rejects(fetchLab(url, { ca, servername: "other.invalid" }), {
      code: "ERR_TLS_CERT_ALTNAME_INVALID",
    });
    for (const proof of [undefined, "lab:wrong"]) {
      const r = await fetchLab(url, { ca, auth: proof });
      assert.equal(r.status, 401);
      assert.equal(r.body, "");
      assert.equal(r.headers["cache-control"], "private, no-store");
    }
    const page = await fetchLab(url, { ca, auth });
    assert.equal(page.status, 200);
    assert.ok(!page.body.includes(pass));
    assert.ok(page.body === (await labDocument()));
    assert.match(String(page.headers["permissions-policy"]), /camera=\(\), microphone=\(\)/);
    assert.match(String(page.headers["content-security-policy"]), /frame-ancestors 'none'/);
    assert.equal(page.headers["access-control-allow-origin"], undefined);
    assert.equal(page.headers["set-cookie"], undefined);
    const head = await fetchLab(url, { ca, auth, method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal(head.body, "");
    for (const option of [
      ...[
        "/api/v1/auth/session",
        "/lab.html",
        "/.git/config",
        "/.env",
        "//",
        "/?key=x",
        "/root.cer",
        "/access.txt",
        "/%2e%2e/README.md",
      ].map((path) => ({ path })),
      { method: "POST" },
      { method: "OPTIONS" },
      { headers: { host: "127.0.0.1:0" } },
      { headers: { origin: "https://other.invalid" } },
      { headers: { "sec-fetch-site": "cross-site" } },
    ]) {
      const result = await fetchLab(url, { ca, auth, ...option });
      assert.equal(result.status, 404);
      assert.equal(result.body, "");
    }
  } finally {
    await Promise.all([lab.stop(), lab.stop()]);
  }
  assert.ok(!existsSync(lab.dir));
  await assert.rejects(fetchLab(lab.url, {}), { code: "ECONNREFUSED" });
});

test("automatic expiry closes an unfinished handshake and removes the run directory", {
  timeout: 8000,
}, async () => {
  await assert.rejects(startLab([], 600001));
  const lab = await startLab([], 750);
  const socket = connect(Number(new URL(lab.url).port), "127.0.0.1");
  try {
    await once(socket, "connect");
    await once(socket, "close");
    await lab.stop();
    assert.ok(!existsSync(lab.dir));
    await assert.rejects(fetchLab(lab.url, {}), { code: "ECONNREFUSED" });
  } finally {
    socket.destroy();
    await lab.stop();
  }
});

test("excess authentication failures shut down even with a trusted client", async () => {
  const lab = await startLab([]);
  try {
    const ca = lab.ca.toString();
    for (let i = 0; i < 12; i++) assert.equal((await fetchLab(lab.url, { ca })).status, 401);
    await assert.rejects(fetchLab(lab.url, { ca }), { code: "ECONNRESET" });
    await assert.rejects(fetchLab(lab.url, { ca }), { code: "ECONNREFUSED" });
  } finally {
    await lab.stop();
  }
});

test("CLI starts only loopback by default, never prints the password and cleans up on termination", {
  timeout: 15000,
}, async () => {
  const child = spawn(process.execPath, ["--conditions=source", "tests/browser/lab-https.ts"], {
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 12000,
  });
  const closed = once(child, "close");
  const lines = createInterface({ input: child.stdout });
  let dir = "",
    out = "",
    url = "";
  child.stderr.on("data", (data) => {
    out += data;
  });
  try {
    for await (const line of lines) {
      out += line;
      if (line.startsWith("https://")) url = line.split(" ")[0] ?? "";
      if (line.startsWith("Public root:")) dir = /\.cache\/https-lab-[\w-]+/.exec(line)?.[0] ?? "";
      if (line.startsWith("No trust")) break;
    }
    assert.ok(url.startsWith("https://127.0.0.1:") && dir);
    const pass = readFileSync(`${dir}/access.txt`, "utf8");
    assert.ok(pass.length >= 20 && !out.includes(pass));
    const ca = new X509Certificate(readFileSync(`${dir}/root.cer`));
    assert.ok(out.includes(ca.fingerprint256));
    assert.equal((await fetchLab(url, { ca: ca.toString(), auth: `lab:${pass}` })).status, 200);
    child.kill("SIGTERM");
    const [code] = await closed;
    assert.equal(code, 0);
    assert.ok(!existsSync(dir));
  } finally {
    lines.close();
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    await closed;
  }
});
