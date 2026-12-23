import { randomBytes } from "node:crypto";
import { verifyRegistrationResponse, verifyAuthenticationResponse } from "@simplewebauthn/server";
import {
  decodeClientDataJSON,
  decodeAttestationObject,
  isoCBOR,
} from "@simplewebauthn/server/helpers";
import { trialOrigin, trialRP, type Assertion, type Enrollment } from "@together/contracts";
import type { Database } from "./database/pool.ts";
import type { SessionHandle } from "./database/sessions.ts";
import { claim, enroll, issue } from "./database/passkeys.ts";

function bytes(x: string) {
  const b = Buffer.from(x, "base64url");
  if (b.toString("base64url") !== x) throw new Error("invalid_encoding");
  return b;
}
function ceremony(input: Assertion | Enrollment) {
  bytes(input.clientDataJSON);
  const client = decodeClientDataJSON(input.clientDataJSON);
  if (
    (client.crossOrigin !== undefined && client.crossOrigin !== false) ||
    client.topOrigin !== undefined
  )
    throw new Error("invalid_context");
  return {
    expectedChallenge: input.challenge,
    expectedOrigin: trialOrigin,
    expectedRPID: trialRP,
    requireUserVerification: true,
  };
}

// Persist only the public COSE parameters for the two advertised algorithms.
// Reject surplus fields (including private components) even with attestation none.
function publicMaterial(key: Uint8Array<ArrayBuffer>) {
  const p = isoCBOR.decodeFirst<Map<number, number | Uint8Array<ArrayBuffer>>>(key);
  const field = (index: number, min: number, max = min) => {
    const value = p.get(index);
    return value instanceof Uint8Array && value.length >= min && value.length <= max;
  };
  if (
    !(p instanceof Map) ||
    !(
      (p.size === 5 &&
        p.get(1) === 2 &&
        p.get(3) === -7 &&
        p.get(-1) === 1 &&
        field(-2, 32) &&
        field(-3, 32)) ||
      (p.size === 4 &&
        p.get(1) === 3 &&
        p.get(3) === -257 &&
        field(-1, 256, 512) &&
        field(-2, 1, 4))
    )
  )
    throw new Error("invalid_key");
  return isoCBOR.encode(p);
}

export async function registerPasskey(db: Database, browser: SessionHandle, input: Enrollment) {
  const { challenge, id, label, clientDataJSON, attestationObject } = input;
  const ticket = randomBytes(32);
  const claimed = await claim(db, "enroll", browser, challenge, ticket);
  if (!claimed?.registration) return false;
  let proof: Parameters<typeof enroll>[2];
  try {
    const expected = ceremony(input);
    const credential = bytes(id);
    if (decodeAttestationObject(Uint8Array.from(bytes(attestationObject))).get("fmt") !== "none")
      return false;
    const result = await verifyRegistrationResponse({
      ...expected,
      requireUserPresence: true,
      supportedAlgorithmIDs: [-7, -257],
      response: {
        type: "public-key",
        id,
        rawId: id,
        clientExtensionResults: {},
        response: { clientDataJSON, attestationObject },
      },
    });
    if (!result.verified) return false;
    const info = result.registrationInfo;
    if (!info.userVerified || info.credential.id !== id || info.fmt !== "none") return false;
    proof = {
      id: credential,
      label,
      key: publicMaterial(info.credential.publicKey),
      counter: info.credential.counter,
      eligible: info.credentialDeviceType === "multiDevice",
      backed: info.credentialBackedUp,
    };
  } catch {
    return false;
  }
  return enroll(db, { challenge, browser, ticket }, proof);
}

export async function authenticatePasskey(db: Database, browser: SessionHandle, input: Assertion) {
  const { challenge, id, userHandle, clientDataJSON, signature, authenticatorData } = input;
  const ticket = randomBytes(32);
  let identity: { id: Buffer; user: Buffer };
  try {
    identity = { id: bytes(id), user: bytes(userHandle) };
  } catch {
    await claim(db, "login", browser, challenge, null);
    return null;
  }
  const record = await claim(db, "login", browser, challenge, ticket, identity);
  if (!record || record.registration) return null;
  let proof: Parameters<typeof issue>[2];
  try {
    const expected = ceremony(input);
    bytes(signature);
    bytes(authenticatorData);
    const result = await verifyAuthenticationResponse({
      ...expected,
      credential: { id, publicKey: Uint8Array.from(record.publicKey), counter: record.counter },
      response: {
        type: "public-key",
        id,
        rawId: id,
        clientExtensionResults: {},
        response: { clientDataJSON, userHandle, signature, authenticatorData },
      },
    });
    const info = result.authenticationInfo;
    const eligible = info.credentialDeviceType === "multiDevice";
    if (!result.verified || !info.userVerified || eligible !== record.eligible) return null;
    proof = { counter: info.newCounter, eligible, backed: info.credentialBackedUp };
  } catch {
    return null;
  }
  return issue(db, { challenge, browser, ticket }, proof);
}
