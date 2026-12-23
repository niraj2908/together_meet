// Ephemeral synthetic ES256 device. Exercise real library validation with
// controlled signed data. The signing key never leaves the test closure.
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { createRequire } from "node:module";
import {
  trialOrigin,
  trialRP,
  type Assertion,
  type Enrollment,
} from "../../packages/contracts/src/passkeys.ts";
const { isoCBOR } = createRequire(new URL("../../apps/api/package.json", import.meta.url))(
  "@simplewebauthn/server/helpers",
);
const encode = (value: Map<unknown, unknown>) => Buffer.from(isoCBOR.encode(value));
const hash = (value: string | Buffer) => createHash("sha256").update(value).digest();
const text = (value: Buffer) => value.toString("base64url");
type Changes = {
  origin?: string;
  rp?: string;
  flags?: number;
  counter?: number;
  type?: string;
  crossOrigin?: boolean;
  extra?: boolean;
};

export function authenticator() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const { x, y } = publicKey.export({ format: "jwk" });
  if (!x || !y) throw new Error();
  const credential = randomBytes(32),
    id = text(credential);
  function data(challenge: string, create: boolean, changes: Changes) {
    const client = Buffer.from(
      JSON.stringify({
        type: changes.type ?? (create ? "webauthn.create" : "webauthn.get"),
        challenge,
        origin: changes.origin ?? trialOrigin,
        crossOrigin: changes.crossOrigin ?? false,
      }),
    );
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(changes.counter ?? 0);
    const header = Buffer.concat([
      hash(changes.rp ?? trialRP),
      Buffer.from([(changes.flags ?? 13) | (create ? 64 : 0)]),
      counter,
    ]);
    return { header, client, base: { challenge, id, clientDataJSON: text(client) } };
  }
  return {
    id,
    registration(challenge: string, changes: Changes = {}): Enrollment {
      const { base, header } = data(challenge, true, changes);
      const fields = new Map<number, number | Buffer>([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, Buffer.from(x, "base64url")],
        [-3, Buffer.from(y, "base64url")],
      ]);
      if (changes.extra) fields.set(4, 0);
      const authData = Buffer.concat([
        header,
        Buffer.alloc(16),
        Buffer.from([0, credential.length]),
        credential,
        encode(fields),
      ]);
      const encoded = encode(
        new Map<string, unknown>([
          ["fmt", "none"],
          ["attStmt", new Map()],
          ["authData", authData],
        ]),
      );
      return {
        action: "passkey-register",
        label: "Trial",
        ...base,
        attestationObject: text(encoded),
      };
    },
    assertion(challenge: string, userHandle: string, changes: Changes = {}): Assertion {
      const { base, client, header } = data(challenge, false, changes);
      const signature = sign("sha256", Buffer.concat([header, hash(client)]), privateKey);
      return {
        action: "passkey-assert",
        ...base,
        userHandle,
        authenticatorData: text(header),
        signature: text(signature),
      };
    },
  };
}
