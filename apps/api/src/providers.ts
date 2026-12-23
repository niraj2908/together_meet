import { createHash } from "node:crypto";
import { createRemoteJWKSet, customFetch, jwtVerify } from "jose";
import type { Provider } from "@together/contracts";

export const issuers = {
  google: "https://accounts.google.com",
  github: "https://github.com",
} as const;
type Credentials = { clientId: string; clientSecret: string };
type Start = { redirect: string; state: string; verifier: string; nonce: string; link: boolean };
type Exchange = Start & { code: string; issued: number };
export type ProviderProof = { subject: string; authenticated: number | null };
export type Adapter = {
  authorize(input: Start): URL;
  exchange(input: Exchange): Promise<ProviderProof>;
};
export type Adapters = Partial<Record<Provider, Adapter>>;

function invalid(): never {
  throw new Error("provider_rejected");
}
const hash = (text: string) => createHash("sha256").update(text).digest();
function authorization(
  client: Credentials,
  path: string,
  input: Start,
  params: Record<string, string>,
) {
  const url = new URL(path);
  url.search = new URLSearchParams({
    client_id: client.clientId,
    redirect_uri: input.redirect,
    response_type: "code",
    state: input.state,
    code_challenge: hash(input.verifier).toString("base64url"),
    code_challenge_method: "S256",
    ...params,
  }).toString();
  return url;
}

// Only fixed HTTPS endpoints. Reject redirects, oversized bodies and unexpected content.
async function json(response: Response) {
  if (
    !response.ok ||
    !/^application\/json(?:;|$)/i.test(response.headers.get("content-type") ?? "") ||
    !response.body
  ) {
    await response.body?.cancel();
    return invalid();
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 65536 || chunks.length >= 1024) return invalid();
      chunks.push(value);
    }
  } finally {
    await reader.cancel();
  }
  const value: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (!value || typeof value !== "object" || Array.isArray(value) || "error" in value)
    return invalid();
  return value;
}

async function token(
  client: Credentials,
  url: string,
  input: Exchange,
  request: typeof fetch,
  signal: AbortSignal,
) {
  const response = await request(url, {
    method: "POST",
    redirect: "error",
    signal,
    headers: { accept: "application/json" },
    body: new URLSearchParams({
      client_id: client.clientId,
      client_secret: client.clientSecret,
      grant_type: "authorization_code",
      code: input.code,
      redirect_uri: input.redirect,
      code_verifier: input.verifier,
    }),
  });
  const data = await json(response);
  if (
    !(
      "token_type" in data &&
      typeof data.token_type === "string" &&
      data.token_type.toLowerCase() === "bearer"
    ) ||
    !(
      "access_token" in data &&
      typeof data.access_token === "string" &&
      /^[!-~]{1,4096}$/.test(data.access_token)
    )
  )
    return invalid();
  return { data, access: data.access_token };
}

export function google(client: Credentials, request: typeof fetch = fetch): Adapter {
  const keys = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"), {
    timeoutDuration: 2500,
    [customFetch]: async (url, options) => {
      const r = await request(url, { ...options, redirect: "error" });
      return Response.json(await json(r));
    },
  });
  return {
    authorize(input) {
      return authorization(client, `${issuers.google}/o/oauth2/v2/auth`, input, {
        scope: "openid email",
        nonce: input.nonce,
        prompt: "select_account",
        ...(input.link
          ? { claims: JSON.stringify({ id_token: { auth_time: { essential: true } } }) }
          : {}),
      });
    },
    async exchange(input) {
      const { data, access } = await token(
        client,
        "https://oauth2.googleapis.com/token",
        input,
        request,
        AbortSignal.timeout(3500),
      );
      if (
        !("id_token" in data && typeof data.id_token === "string" && data.id_token.length <= 16384)
      )
        return invalid();
      const { payload: p, protectedHeader } = await jwtVerify(data.id_token, keys, {
        algorithms: ["RS256"],
        issuer: [issuers.google, "accounts.google.com"],
        audience: client.clientId,
        requiredClaims: ["iss", "sub", "iat", "exp", "aud", "nonce"],
        maxTokenAge: 300,
      });
      const now = Math.floor(Date.now() / 1000);
      if (
        !protectedHeader.kid ||
        p.nonce !== input.nonce ||
        p.aud !== client.clientId ||
        (p.azp !== undefined && p.azp !== client.clientId) ||
        typeof p.sub !== "string" ||
        !/^[!-~]{1,255}$/.test(p.sub) ||
        typeof p.iat !== "number" ||
        !Number.isSafeInteger(p.iat) ||
        p.iat < Math.floor(input.issued / 1000) ||
        p.iat > now ||
        !Number.isSafeInteger(p.exp) ||
        (p.at_hash !== undefined &&
          p.at_hash !== hash(access).subarray(0, 16).toString("base64url"))
      )
        return invalid();
      const time = p.auth_time;
      if (
        time !== undefined &&
        (typeof time !== "number" || !Number.isSafeInteger(time) || time <= 0 || time > p.iat)
      )
        return invalid();
      if (input.link && (typeof time !== "number" || time < Math.floor(input.issued / 1000)))
        return invalid();
      return { subject: p.sub, authenticated: typeof time === "number" ? time : null };
    },
  };
}

export function github(client: Credentials, request: typeof fetch = fetch): Adapter {
  return {
    authorize(input) {
      if (input.link) return invalid();
      return authorization(client, `${issuers.github}/login/oauth/authorize`, input, {
        scope: "",
        allow_signup: "false",
        prompt: "select_account",
      });
    },
    async exchange(input) {
      if (input.link) return invalid();
      const signal = AbortSignal.timeout(5000);
      const { data, access } = await token(
        client,
        `${issuers.github}/login/oauth/access_token`,
        input,
        request,
        signal,
      );
      // An existing grant for this OAuth App can otherwise bring broader scopes.
      if (!("scope" in data) || data.scope !== "") return invalid();
      const user = await json(
        await request("https://api.github.com/user", {
          signal,
          redirect: "error",
          headers: {
            authorization: `Bearer ${access}`,
            accept: "application/vnd.github+json",
            "user-agent": "Together-Meet",
          },
        }),
      );
      if (
        !(
          "id" in user &&
          typeof user.id === "number" &&
          Number.isSafeInteger(user.id) &&
          user.id > 0
        )
      )
        return invalid();
      return { subject: String(user.id), authenticated: null };
    },
  };
}
