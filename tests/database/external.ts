import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { TestContext } from "node:test";
import type { Provider } from "../../packages/contracts/src/external.ts";
import { createApp } from "../../apps/api/src/app.ts";
import { prefix } from "../../apps/api/src/auth.ts";
import { login as passwordLogin, verify } from "../../apps/api/src/database/accounts.ts";
import { SessionHandle, sessions } from "../../apps/api/src/database/sessions.ts";
import { Database, type Connection } from "../../apps/api/src/database/pool.ts";
import { begin, claim, links } from "../../apps/api/src/database/external.ts";
import { authorize, callback, callbackPath } from "../../apps/api/src/external.ts";
import { issuers } from "../../apps/api/src/providers.ts";
import { resetPassword } from "../../apps/api/src/recovery.ts";
import { providerFixture } from "../provider-fixture.ts";
import { fixture, erase, issue } from "./lifecycle.ts";
import { contend, sql } from "./fixtures.ts";

const origin = "http://127.0.0.1:5189",
  host = origin.slice(7);
const bytes = SessionHandle.parameter;
const random = () => randomBytes(32);
type User = Awaited<ReturnType<typeof fixture>>;
const member = (f: User) => bytes(f.handle).toString("base64url");

export async function externalTests(t: TestContext) {
  const owner = new Database("test", "operator"),
    db = new Database("test", "issuer"),
    runtime = new Database("test"),
    migration = new Database("test", "migration");
  const read = (text: string, values: unknown[] = []) => sql(owner, text, values);
  try {
    await t.test(
      "provider rights and retention are restricted and cleanup is bounded",
      async () => {
        for (const role of [runtime, db]) {
          for (const query of [
            "SELECT * FROM tm.external_identity",
            "SELECT * FROM tm.external_attempt",
            "SELECT tm.external_actor(NULL,NULL)",
            "SELECT tm.clean_external()",
            "SELECT tm.local_control(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL)",
          ])
            await assert.rejects(sql(role, query), /database_42501/);
        }
        await assert.rejects(
          sql(runtime, "SELECT tm.external_links(NULL,NULL,NULL)"),
          /database_42501/,
        );
        await read(
          "INSERT INTO tm.external_attempt(state_hash,issuer,browser,issued) SELECT sha256(uuid_send(gen_random_uuid())),$1,$2,tm.now_ms()-300000 FROM generate_series(1,17)",
          [issuers.google, random()],
        );
        const start = performance.now();
        for (const expected of [16, 1, 0])
          assert.equal((await sql(migration, "SELECT tm.clean_external() AS n"))[0].n, expected);
        t.diagnostic(`17 attempts and empty repeat ms ${(performance.now() - start).toFixed(2)}`);
      },
    );

    await t.test(
      "protected HTTP link, replay, mismatch, cancellation, fresh login and unlink revocation",
      async () => {
        const f = await fixture(owner, db);
        const { adapters, consent, control } = providerFixture();
        const api = createApp({ port: 5189, environment: "test", testProviders: adapters });
        const session = async (cookie = "") => {
          const r = await api.inject({ url: `${prefix}/session`, headers: { host, cookie } });
          assert.equal(r.statusCode, 200);
          return {
            cookie: cookie || `tm-local-pre=${r.cookies[0]?.value}`,
            csrf: String(r.json().csrf),
          };
        };
        type State = Awaited<ReturnType<typeof session>>;
        const post = (s: State, op: string, payload: object) =>
          api.inject({
            url: `${prefix}/${op}`,
            method: "POST",
            payload,
            headers: { host, origin, cookie: s.cookie, "x-csrf-token": s.csrf },
          });
        const make = async (s: State, link = false) => {
          const r = await post(
            s,
            link ? "external-link" : "external-login",
            link
              ? { provider: "google", currentPassword: f.password, confirmation: "external-link" }
              : { provider: "google" },
          );
          assert.equal(r.statusCode, 200);
          const url = new URL(r.json().url, origin);
          assert.equal(url.origin, origin);
          assert.ok(!url.searchParams.has("code_verifier") && !r.body.includes(f.password));
          const state = url.searchParams.get("state");
          const code = consent(url.searchParams);
          const cookie = `${s.cookie}; tm-local-flow=${r.cookies[0]?.value}`;
          const path = `${callbackPath("google")}?state=${state}`;
          const get = (url = `${path}&code=${code}`, binding = cookie) =>
            api.inject({
              url,
              headers: {
                host,
                cookie: binding,
                "sec-fetch-site": "cross-site",
                "sec-fetch-mode": "navigate",
              },
            });
          return { get, path, url: `${path}&code=${code}`, cookie };
        };
        try {
          const signed = await session(`tm-local-account=${member(f)}`);
          const guest = await session();
          assert.equal(
            (await post({ ...guest, csrf: "" }, "external-login", { provider: "google" }))
              .statusCode,
            403,
          );
          assert.equal(
            (
              await post(signed, "external-link", {
                provider: "github",
                currentPassword: f.password,
                confirmation: "external-link",
              })
            ).statusCode,
            403,
          );
          assert.equal(
            (
              await post(signed, "external-link", {
                provider: "google",
                currentPassword: randomUUID(),
                confirmation: "external-link",
              })
            ).statusCode,
            401,
          );
          const cancel = await make(guest);
          assert.equal(
            (await cancel.get(`${cancel.path}&error=access_denied`)).headers.location,
            "/#provider-cancelled",
          );
          assert.equal((await cancel.get()).headers.location, "/#provider-error");
          const start = await make(signed, true);
          assert.equal(
            (await start.get(start.url.replace("google", "github"))).headers.location,
            "/security#provider-error",
          );
          assert.equal(
            (
              await start.get(
                start.url,
                start.cookie.replace(member(f), random().toString("base64url")),
              )
            ).headers.location,
            "/security#provider-error",
          );
          assert.equal(control.exchanges, 0);
          const r = await start.get();
          assert.equal(r.headers.location, "/security#provider-linked");
          assert.equal(r.statusCode, 303);
          assert.equal(r.headers["referrer-policy"], "no-referrer");
          assert.equal(r.headers["cache-control"], "no-store");
          assert.equal(r.body, "");
          assert.equal((await start.get()).headers.location, "/security#provider-error");
          const list = await post(signed, "external-list", {});
          assert.deepEqual(list.json().linked, ["google"]);
          assert.ok(!list.body.includes(control.subject));
          const login = await make(guest);
          const results = await Promise.all([login.get(), login.get()]);
          const fresh = results
            .flatMap((result) => result.cookies)
            .filter((c) => c.name === "tm-local-account");
          assert.equal(fresh.length, 1);
          assert.ok(fresh[0]?.httpOnly && fresh[0].sameSite?.toLowerCase() === "lax");
          const handle = SessionHandle.parse(fresh[0].value);
          assert.ok(
            handle && !guest.cookie.includes(fresh[0].value) && fresh[0].value !== member(f),
          );
          const info = await sessions(runtime).lookup(handle);
          assert.ok(info?.account === f.id && !info.fresh);
          assert.equal(
            (
              await read("SELECT count(*)::int n FROM tm.device WHERE account_session=$1", [
                info.device,
              ])
            )[0].n,
            0,
          );
          const deny = await sql(
            runtime,
            "SELECT tm.control('offer',$1,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL) AS r",
            [bytes(handle)],
          );
          assert.equal(deny[0].r.error, "denied");
          assert.equal(control.exchanges, 2);
          const removed = await post(signed, "external-unlink", {
            provider: "google",
            confirmation: "external-unlink",
            currentPassword: f.password,
          });
          assert.equal(removed.json().state, "guest");
          assert.ok(
            !(await sessions(runtime).lookup(handle)) &&
              !(await sessions(runtime).lookup(f.handle)),
          );
          assert.ok(await verify(db, f.email, f.password));
        } finally {
          await api.close();
        }
      },
    );

    await t.test(
      "timeout, state cutoff, interrupted exchange, stale session and missing address fail safely",
      async () => {
        const user = await fixture(owner, db);
        const { adapters, control, consent } = providerFixture();
        const expected = await verify(db, user.email, user.password);
        const ctx = {
          provider: "google" as const,
          adapter: adapters.google,
          actor: user.handle,
          browser: member(user),
          origin,
        };
        const flow = async () => {
          const a = await authorize(db, ctx, expected);
          assert.ok(a);
          const params = a.destination.searchParams;
          const state = params.get("state") ?? "";
          const code = consent(params);
          const raw = `${callbackPath("google")}?state=${state}&code=${code}`;
          const hash = createHash("sha256").update(state).digest();
          return { hash, run: (open = () => true) => callback(db, ctx, raw, a.flow, open) };
        };
        const expired = await flow();
        await read("UPDATE tm.external_attempt SET issued=tm.now_ms()-300000 WHERE state_hash=$1", [
          expired.hash,
        ]);
        assert.equal(await expired.run(), null);
        assert.equal(control.exchanges, 0);
        const timeout = await flow();
        control.fault = "timeout";
        await assert.rejects(timeout.run(), { name: "TimeoutError" });
        control.fault = "";
        assert.equal(await timeout.run(), null);
        const interrupted = await flow();
        let alive = true;
        control.before = async () => {
          assert.equal(db.busy, 0);
          alive = false;
        };
        assert.equal(await interrupted.run(() => alive), null);
        assert.equal(await interrupted.run(), null);
        const revoked = await flow();
        control.before = async () => {
          await sessions(runtime).logout(user.handle);
        };
        assert.equal(await revoked.run(), null);
        assert.equal(
          (await read("SELECT FROM tm.external_identity WHERE account=$1", [user.id])).length,
          0,
        );
        assert.ok(!(await authorize(db, ctx, expected)));
        const pending = await fixture(owner, db, false);
        assert.ok(
          !(await authorize(
            db,
            { ...ctx, actor: pending.handle, browser: member(pending) },
            await verify(db, pending.email, pending.password),
          )),
        );
      },
    );

    await t.test(
      "independent claimers spend state once and a changed session cannot finish a link",
      async () => {
        const f = await fixture(owner, db);
        const a = { provider: "google" as const, state: random(), browser: random() };
        assert.ok(await begin(db, a, f.handle, await verify(db, f.email, f.password)));
        const first = random(),
          second = random();
        const take = (ticket: Buffer) => async (c: Connection) =>
          (
            await c.query("SELECT tm.external_claim($1,$2,$3,$4) AS issued", [
              issuers.google,
              a.state,
              a.browser,
              ticket,
            ])
          ).rows[0].issued;
        const result = await contend(owner, db, take(first), take(second));
        assert.ok(result.first);
        assert.equal(result.second, null);
        const rotated = await sessions(runtime).renew(f.handle);
        assert.ok(rotated);
        const r = await sql(db, "SELECT tm.external_finish($1,$2,$3,$4,$5) AS ok", [
          a.state,
          first,
          randomUUID(),
          bytes(f.handle),
          Math.floor(Number(result.first) / 1000),
        ]);
        assert.equal(r[0].ok, false);
        assert.deepEqual(await links(db, rotated.handle), []);
      },
    );
    await t.test(
      "two accounts race for one subject, duplicate binding and issuer rollback",
      async () => {
        for (const rollback of [false, true]) {
          const one = await fixture(owner, db),
            two = await fixture(owner, db);
          const subject = randomUUID();
          async function prepare(f: User) {
            const a = { provider: "google" as const, state: random(), browser: random() };
            const ticket = random();
            assert.ok(await begin(db, a, f.handle, await verify(db, f.email, f.password)));
            const issued = await claim(db, a, ticket);
            assert.ok(issued);
            return async (c: Connection) =>
              (
                await c.query("SELECT tm.external_finish($1,$2,$3,$4,$5) AS ok", [
                  a.state,
                  ticket,
                  subject,
                  bytes(f.handle),
                  Math.floor(issued / 1000),
                ])
              ).rows[0].ok as boolean;
          }
          const outcome = await contend(
            owner,
            db,
            await prepare(one),
            await prepare(two),
            rollback,
          );
          assert.equal(outcome.first, rollback ? undefined : true);
          assert.equal(outcome.second, rollback);
          const winner = rollback ? two : one;
          assert.deepEqual(await links(db, winner.handle), ["google"]);
          assert.deepEqual(await links(db, rollback ? one.handle : two.handle), []);
          assert.equal(await db.transaction(await prepare(winner)), false);
        }
      },
    );

    await t.test(
      "subject-only login, private and changed email, recovery, suspension and deletion",
      async () => {
        const f = await fixture(owner, db);
        const { control, adapters, consent } = providerFixture();
        control.id = Number.parseInt(randomBytes(5).toString("hex"), 16) + 1;
        const linked = control.subject;
        const bind = async (p: Provider) =>
          read("INSERT INTO tm.external_identity VALUES($1,$2,$3,tm.now_ms()-10)", [
            issuers[p],
            p === "github" ? String(control.id) : linked,
            f.id,
          ]);
        async function start(provider: Provider) {
          const ctx = {
            provider,
            adapter: adapters[provider],
            origin,
            actor: null,
            browser: random().toString("base64url"),
          };
          const a = await authorize(db, ctx, null);
          assert.ok(a);
          const params = a.destination.searchParams;
          const raw = `${callbackPath(provider)}?state=${params.get("state")}&code=${consent(params)}`;
          return () => callback(db, ctx, raw, a.flow, () => true);
        }
        control.claims = { email: f.email, email_verified: true };
        assert.equal(await (await start("google"))(), null);
        await bind("google");
        await bind("github");
        control.subject = randomUUID();
        assert.equal(await (await start("google"))(), null);
        control.subject = linked;
        const times: number[] = [];
        const handles: SessionHandle[] = [];
        for (const p of ["github", "google"] as const) {
          for (let i = 0; i < 5; i++) {
            control.claims = i % 2 ? {} : { email: `${randomUUID()}@example.invalid` };
            const run = await start(p);
            const before = performance.now(),
              handle = await run();
            times.push(performance.now() - before);
            assert.ok(handle instanceof SessionHandle);
            handles.push(handle);
          }
        }
        t.diagnostic(
          "synthetic callbacks (5 GitHub then 5 Google) ms " +
            times.map((n) => n.toFixed(2)).join(", "),
        );
        const stale = await start("google");
        await read("UPDATE tm.account SET external_blocked=true WHERE id=$1", [f.id]);
        assert.equal(await (await start("google"))(), null);
        await read("UPDATE tm.account SET external_blocked=false WHERE id=$1", [f.id]);
        assert.equal(await stale(), null);
        const pending = await start("github");
        const next = randomUUID();
        assert.equal(await resetPassword(db, f.email, await issue(db, f.email), next), "updated");
        assert.equal(await pending(), null);
        for (const handle of handles) assert.ok(!(await sessions(runtime).lookup(handle)));
        assert.equal(await (await start("google"))(), null);
        await bind("github");
        const deleted = await start("github");
        const login = await passwordLogin(db, f.email, next);
        assert.ok(login);
        assert.equal(await erase(db, { ...f, handle: login.handle }, next), "updated");
        assert.equal(await deleted(), null);
        assert.equal(
          (await read("SELECT FROM tm.external_identity WHERE account=$1", [f.id])).length,
          0,
        );
        assert.equal(db.busy + runtime.busy + owner.busy + migration.busy, 0);
      },
    );
  } finally {
    await Promise.all([owner.close(), db.close(), runtime.close(), migration.close()]);
  }
}
