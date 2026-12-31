// Isolated delivery only. No Vite listener, file serving, app routes or device APIs.
import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:https";
import { isIPv4, type Socket } from "node:net";
import { networkInterfaces } from "node:os";
import { relative, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { checkSpace } from "../../tools/resources.ts";
import { labDocument } from "./lab.ts";
import { certificates } from "./lab-certificate.ts";

const local = "127.0.0.1";
const lifetime = 600_000;
type Binding = { ip: string; peer: string; name?: string };
type Interfaces = Record<
  string,
  { address: string; internal: boolean; netmask: string }[] | undefined
>;
function privateIP(address: string) {
  return isIPv4(address) && /^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)/.test(address);
}
function numberOf(ip: string) {
  return ip.split(".").reduce((v, x) => v * 256 + Number(x), 0);
}
export function binding(args: string[], interfaces: Interfaces): Binding {
  if (!args.length) return { ip: local, peer: local };
  const [flag, name, ip, peer] = args;
  if (
    args.length === 4 &&
    flag === "--lan" &&
    name &&
    /^en\d{1,3}$/.test(name) &&
    ip &&
    peer &&
    ip !== peer &&
    privateIP(ip) &&
    privateIP(peer)
  ) {
    const entry = interfaces[name]?.find((a) => !a.internal && a.address === ip);
    if (entry && isIPv4(entry.netmask)) {
      const host = ~numberOf(entry.netmask) >>> 0;
      const a = numberOf(ip),
        b = numberOf(peer);
      // Contiguous /8 through /30. Exclude subnet and broadcast addresses.
      if (
        host >= 3 &&
        host <= 0xffffff &&
        (host & (host + 1)) === 0 &&
        (a & ~host) === (b & ~host) &&
        [a & host, b & host].every((x) => x > 0 && x < host) &&
        !Object.values(interfaces).some((rows) => rows?.some((v) => v.address === peer))
      )
        return { name, ip, peer };
    }
  }
  throw Error("Expected --lan enN MAC_PRIVATE_IPV4 DEVICE_PRIVATE_IPV4 on one private subnet");
}
async function authorize(args: string[]) {
  if (!args.length) return binding([], {});
  const chosen = binding(args, networkInterfaces());
  if (!process.stdin.isTTY || !process.stdout.isTTY)
    throw Error("Interactive owner approval required");
  const ui = createInterface({ input: process.stdin, output: process.stdout });
  const grant = `ALLOW ${chosen.name} ${chosen.ip} ${chosen.peer}`;
  try {
    const approval = await ui.question(
      `Only on your private Wi-Fi. Allow HTTPS for 10 minutes to one device?\nType ${grant} to start, or Enter to cancel.\n`,
      { signal: AbortSignal.timeout(60_000) },
    );
    if (approval !== grant) throw Error("Private listener was not approved");
  } finally {
    ui.close();
  }
  return binding(args, networkInterfaces());
}

export function accepts(target: Binding, localAddress?: string, remoteAddress?: string) {
  return localAddress === target.ip && remoteAddress === target.peer;
}
export function validAge(wall: number, elapsed: number, limit: number) {
  return wall >= 0 && elapsed >= 0 && wall < limit && elapsed < limit;
}

export async function startLab(args: string[], limit = lifetime) {
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > lifetime ||
    process.env.NODE_ENV === "production"
  )
    throw Error("Development lab only, maximum lifetime 10 minutes");
  const root = resolve(".cache");
  checkSpace("browser", [root]);
  if (existsSync(root) && realpathSync(root) !== root) throw Error("Unsafe lab cache");
  const html = await labDocument();
  const target = await authorize([...args]);
  mkdirSync(root, { recursive: true });
  const dir = mkdtempSync(resolve(root, "https-lab-"));
  const clean = () => rmSync(dir, { recursive: true, force: true });
  process.once("exit", clean);
  try {
    const { ca, key, cert } = certificates(dir, target.ip);
    const server = (() => {
      try {
        return createServer({
          key,
          cert,
          minVersion: "TLSv1.2",
          handshakeTimeout: 4000,
          maxHeaderSize: 4096,
          headersTimeout: 5000,
          requestTimeout: 6000,
          keepAliveTimeout: 1000,
        });
      } finally {
        key.fill(0);
      }
    })();
    const password = randomBytes(16).toString("base64url");
    const expected = Buffer.from(`Basic ${Buffer.from(`lab:${password}`).toString("base64")}`);
    writeFileSync(resolve(dir, "access.txt"), password, { flag: "wx", mode: 0o600 });
    const sockets = new Set<Socket>();
    let connections = 0,
      requests = 0,
      failures = 0;
    let closing: Promise<void> | undefined;
    const began = Date.now(),
      mono = performance.now();
    const fresh = () => {
      if (closing || !validAge(Date.now() - began, performance.now() - mono, limit)) return false;
      if (!target.name) return true;
      try {
        binding(["--lan", target.name, target.ip, target.peer], networkInterfaces());
        return true;
      } catch {
        return false;
      }
    };
    const stop = () => {
      if (!closing) {
        clearInterval(tick);
        clearTimeout(deadline);
        closing = new Promise<void>((done) => {
          server.close(() => done());
          for (const socket of sockets) socket.destroy();
        }).finally(() => {
          expected.fill(0);
          clean();
          process.off("exit", clean);
        });
      }
      return closing;
    };
    const deadline = setTimeout(() => void stop(), limit);
    const tick = setInterval(() => {
      if (!fresh()) void stop();
    }, 1000);
    server.maxConnections = 6;
    server.setTimeout(6000, (s) => s.destroy());
    server.on("connection", (socket) => {
      sockets.add(socket);
      socket.once("close", () => sockets.delete(socket));
      if (!fresh() || ++connections > 96) void stop();
      else if (!accepts(target, socket.localAddress, socket.remoteAddress)) socket.destroy();
    });
    server.on("clientError", (_error, socket) => socket.destroy());
    server.on("checkContinue", (req) => req.destroy());
    server.on("checkExpectation", (req) => req.destroy());
    server.on("request", (req, res) => {
      if (!fresh() || ++requests > 64) {
        void stop();
        return;
      }
      res.sendDate = false;
      const headers = {
        "Cache-Control": "private, no-store",
        "Content-Security-Policy":
          "frame-ancestors 'none'; base-uri 'none'; form-action 'none'; connect-src 'none'; object-src 'none'",
        "Permissions-Policy": "camera=(), microphone=(), display-capture=(), geolocation=()",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Referrer-Policy": "no-referrer",
        "Cross-Origin-Resource-Policy": "same-origin",
        Connection: "close",
      };
      const socket = req.socket;
      if (
        !accepts(target, socket.localAddress, socket.remoteAddress) ||
        req.headers.host !== `${target.ip}:${socket.localPort}` ||
        req.url !== "/" ||
        !["GET", "HEAD"].includes(req.method ?? "") ||
        req.headersDistinct.host?.length !== 1 ||
        req.headers["transfer-encoding"] !== undefined ||
        req.headers["content-length"] !== undefined ||
        req.headers.upgrade !== undefined ||
        req.headers.origin !== undefined ||
        req.headers["sec-fetch-site"] === "cross-site"
      ) {
        res.writeHead(404, headers).end();
        return;
      }
      const auth = Buffer.from(req.headers.authorization ?? "");
      if (
        req.headersDistinct.authorization?.length !== 1 ||
        auth.length !== expected.length ||
        !timingSafeEqual(auth, expected)
      ) {
        if (++failures > 12) {
          void stop();
          return;
        }
        res
          .writeHead(401, {
            ...headers,
            "WWW-Authenticate": 'Basic realm="Together Meet synthetic lab"',
          })
          .end();
        return;
      }
      res.writeHead(200, {
        ...headers,
        "Content-Type": "text/html; charset=utf-8",
        "Content-Length": Buffer.byteLength(html),
      });
      res.end(req.method === "HEAD" ? undefined : html);
    });
    try {
      if (!fresh()) throw Error("Binding expired");
      await new Promise<void>((ok, fail) => {
        server.once("error", fail);
        server.listen({ host: target.ip, port: 0, exclusive: true, backlog: 6 }, () => {
          server.off("error", fail);
          ok();
        });
      });
      server.on("error", () => void stop());
      const address = server.address();
      if (!address || typeof address === "string" || address.address !== target.ip || !fresh())
        throw Error("Binding failed");
      return { url: `https://${target.ip}:${address.port}/`, dir, ca, stop };
    } catch (e) {
      await stop();
      throw e;
    }
  } catch (e) {
    clean();
    process.off("exit", clean);
    throw e;
  }
}

if (import.meta.main) {
  try {
    const lab = await startLab(process.argv.slice(2));
    const folder = relative(process.cwd(), lab.dir);
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
      process.once(signal, () => void lab.stop());
    process.once("beforeExit", () =>
      console.log(
        "Lab stopped. Close private tabs and remove this run’s device trust and profile if installed.",
      ),
    );
    console.log(`${lab.url} · stops in 10 minutes or Ctrl+C
Public root: ${folder}/root.cer
SHA-256: ${lab.ca.fingerprint256}
User: lab · read ${folder}/access.txt locally. Never transfer that file.
No trust changes made. Do not continue through a certificate warning.`);
  } catch {
    console.error(
      "Lab unavailable. Check storage, OpenSSL 3+, explicit private interface and approval. See the offline browser matrix.",
    );
    process.exitCode = 1;
  }
}
