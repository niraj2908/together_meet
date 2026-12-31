import { spawnSync } from "node:child_process";
import { randomBytes, X509Certificate } from "node:crypto";
import { unlinkSync, writeFileSync } from "node:fs";
import { isIPv4 } from "node:net";
import { join } from "node:path";

// OpenSSL owns key generation and signing. Only the public CA, CSR and
// extension file pass through the temporary directory. Never print stderr
// from a command handling key material or pass private keys in argv.
function openssl(cwd: string, args: string[], input?: Buffer) {
  // Linux cannot reopen a Node socket pair at /dev/stdin. Feed signing
  // input over a POSIX pipe. The command is constant and args stay separate.
  const run = spawnSync(
    input ? "sh" : "openssl",
    input ? ["-c", 'cat | openssl "$@"', "lab-sign", ...args] : args,
    { cwd, input, timeout: 5000, maxBuffer: 32768 },
  );
  if (run.status !== 0 || !run.stdout.length) throw Error("OpenSSL certificate generation failed");
  return run.stdout;
}
export function certificates(dir: string, ip: string) {
  if (!isIPv4(ip)) throw Error("Expected one IPv4 address");
  const id = randomBytes(6).toString("hex");
  const base = [
    "req",
    "-newkey",
    "ec",
    "-pkeyopt",
    "ec_paramgen_curve:P-256",
    "-noenc",
    "-sha256",
    "-keyout",
    "-",
  ];
  const signer = openssl(dir, [
    ...base,
    "-x509",
    "-days",
    "1",
    "-subj",
    `/CN=Together Meet Lab ${id}`,
    "-addext",
    "basicConstraints=critical,CA:TRUE,pathlen:0",
    "-addext",
    "keyUsage=critical,keyCertSign,cRLSign",
    "-out",
    "issuer.pem",
  ]);
  let key: Buffer | undefined;
  try {
    key = openssl(dir, [...base, "-new", "-subj", "/CN=Together Meet Lab", "-out", "leaf.csr"]);
    writeFileSync(
      join(dir, "extensions"),
      [
        "basicConstraints=critical,CA:FALSE",
        "keyUsage=critical,digitalSignature",
        "extendedKeyUsage=serverAuth",
        `subjectAltName=IP:${ip}`,
        "subjectKeyIdentifier=hash",
        "authorityKeyIdentifier=keyid:always",
        "",
      ].join("\n"),
      { mode: 0o600, flag: "wx" },
    );
    const cert = openssl(
      dir,
      [
        "x509",
        "-req",
        "-in",
        "leaf.csr",
        "-CA",
        "issuer.pem",
        "-CAkey",
        "/dev/stdin",
        "-sha256",
        "-set_serial",
        `0x${randomBytes(16).toString("hex")}`,
        "-days",
        "1",
        "-extfile",
        "extensions",
      ],
      signer,
    );
    const ca = new X509Certificate(openssl(dir, ["x509", "-in", "issuer.pem"]));
    const leaf = new X509Certificate(cert);
    if (!ca.ca || leaf.ca || leaf.checkIP(ip) !== ip || !leaf.verify(ca.publicKey))
      throw Error("Certificate check failed");
    for (const file of ["issuer.pem", "leaf.csr", "extensions"]) unlinkSync(join(dir, file));
    writeFileSync(join(dir, "root.cer"), ca.raw, { mode: 0o600, flag: "wx" });
    return { ca, cert, key };
  } catch (e) {
    key?.fill(0);
    throw e;
  } finally {
    signer.fill(0);
  }
}
