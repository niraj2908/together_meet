import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import { google, github, issuers } from "../apps/api/src/providers.ts";

const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const encode = (x: unknown) => Buffer.from(JSON.stringify(x)).toString("base64url");
const digest = (value: string) => createHash("sha256").update(value).digest("base64url");

// A local authorization server and resource endpoint. No provider or device network access.
export function providerFixture() {
  const config = { clientId: randomUUID(), clientSecret: randomUUID() };
  const codes = new Map<string, URLSearchParams>();
  const control = {
    claims: {} as Record<string, unknown>,
    id: 1234567 as unknown,
    subject: randomUUID() as string,
    fault: "",
    exchanges: 0,
    before: async () => {},
    grants: "",
    accesses: 0,
  };
  const access = randomUUID();
  const request: typeof fetch = async (input, init) => {
    if (init?.redirect !== "error") throw new Error("unsafe_redirect");
    const endpoint = String(input);
    if (endpoint === "https://www.googleapis.com/oauth2/v3/certs")
      return Response.json({
        keys: [{ ...publicKey.export({ format: "jwk" }), kid: "local", alg: "RS256", use: "sig" }],
      });
    if (endpoint === "https://api.github.com/user") {
      control.accesses++;
      if (new Headers(init.headers).get("authorization") !== `Bearer ${access}`)
        throw new Error("bad_authorization");
      return control.fault === "revoked"
        ? Response.json({ message: "unavailable" }, { status: 401 })
        : Response.json({ id: control.id, email: null });
    }
    const googleToken = endpoint === "https://oauth2.googleapis.com/token";
    if (!googleToken && endpoint !== "https://github.com/login/oauth/access_token")
      throw new Error("unexpected_destination");
    const body = init.body;
    if (!(body instanceof URLSearchParams) || init.method !== "POST" || !init.signal)
      throw new Error("invalid_exchange");
    const code = body.get("code") ?? "";
    const q = codes.get(code);
    codes.delete(code);
    control.exchanges++;
    if (
      !q ||
      body.get("client_id") !== config.clientId ||
      body.get("client_secret") !== config.clientSecret ||
      q.get("code_challenge_method") !== "S256" ||
      digest(body.get("code_verifier") ?? "") !== q.get("code_challenge") ||
      q.get("redirect_uri") !== body.get("redirect_uri") ||
      body.get("grant_type") !== "authorization_code" ||
      !q.get("redirect_uri")?.endsWith(`/${googleToken ? "google" : "github"}`)
    )
      throw new Error("invalid_exchange");
    await control.before();
    if (control.fault === "timeout") throw new DOMException("deadline", "TimeoutError");
    const token = { access_token: access, token_type: "bearer" };
    if (!googleToken) return Response.json({ ...token, scope: control.grants });
    const now = Math.floor(Date.now() / 1000);
    const header = encode({ alg: "RS256", kid: "local" });
    const claims = encode({
      iss: issuers.google,
      sub: control.subject,
      aud: config.clientId,
      iat: now,
      auth_time: now,
      exp: now + 120,
      nonce: q.get("nonce"),
      ...control.claims,
    });
    const message = `${header}.${claims}`;
    const signature = sign(
      "RSA-SHA256",
      Buffer.from(control.fault === "signature" ? "invalid" : message),
      privateKey,
    );
    return Response.json({ ...token, id_token: `${message}.${signature.toString("base64url")}` });
  };
  function consent(q: URLSearchParams) {
    const code = randomBytes(24).toString("base64url");
    codes.set(code, q);
    return code;
  }
  return {
    control,
    consent,
    adapters: { google: google(config, request), github: github(config, request) },
  };
}
