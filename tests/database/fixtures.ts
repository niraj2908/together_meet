import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { DatabaseError } from "../../apps/api/src/database/config.ts";
import { execute, type Command } from "../../apps/api/src/database/meetings.ts";
import type { Connection, Database } from "../../apps/api/src/database/pool.ts";

export function sql(db: Database, text: string, values: unknown[] = []) {
  return db.transaction(async (c) => (await c.query(text, values)).rows);
}

export async function reset(db: Database) {
  if (process.env.TM_DB_TEST !== "isolated") throw new DatabaseError("test_opt_in_required");
  await db.transaction(async (c) => {
    const guard = await c.query(`SELECT 1 FROM guard.identity
      WHERE current_database()='together_meet_test' AND current_user='tm_operator'
      AND marker=current_setting('cluster_name') AND marker ~ '^together_test_[0-9a-f]{32}$'
      AND inet_server_addr() IS NULL`);
    if (guard.rowCount !== 1) throw new DatabaseError("refuse_test_reset");
    await c.query("DROP SCHEMA tm CASCADE");
    await c.query("CREATE SCHEMA tm AUTHORIZATION tm_migration");
    await c.query("TRUNCATE history.versions");
  });
}

function person() {
  return { id: randomUUID(), device: randomUUID(), invite: randomUUID() };
}
export type Room = Awaited<ReturnType<typeof seed>>;

export async function seed(db: Database, seats = 1, remaining = 2400000) {
  const room = randomUUID();
  const host = person(),
    a = person(),
    b = person();
  const account = randomUUID();
  return db.transaction(async (c) => {
    await c.query("INSERT INTO tm.account VALUES ($1)", [account]);
    const created = await c.query(
      `INSERT INTO tm.room(id,host,host_role,started)
      VALUES($1,$2,'host',tm.now_ms()-2400000+$3::integer) RETURNING deadline`,
      [room, host.id, remaining],
    );
    await c.query(
      `INSERT INTO tm.member(room,person,account,role,device,state)
      VALUES($1,$2,$3,'host',$4,'connected')`,
      [room, host.id, account, host.device],
    );
    await c.query(
      `INSERT INTO tm.member(room,person,role,device,state)
      SELECT $1,gen_random_uuid(),'guest',gen_random_uuid(),'connected'
      FROM generate_series(2,$2::integer)`,
      [room, seats],
    );
    for (const guest of [a, b]) {
      await c.query("INSERT INTO tm.invite VALUES ($1,$2,$3,tm.now_ms()+3600000)", [
        room,
        guest.invite,
        guest.id,
      ]);
      await c.query(
        `INSERT INTO tm.member(room,person,role,device,state,invite)
        VALUES($1,$2,'guest',$3,'waiting',$4)`,
        [room, guest.id, guest.device, guest.invite],
      );
    }
    await c.query(
      `INSERT INTO tm.device(room,id,person,expires)
      SELECT room,device,person,tm.now_ms()+3600000 FROM tm.member WHERE room=$1`,
      [room],
    );
    return { room, host, account, a, b, deadline: Number(created.rows[0].deadline) };
  });
}

export function context(q: Room, person = q.host, subject = person, revision = 1) {
  return { room: q.room, device: person.device, epoch: 1, subject: subject.id, revision };
}
export function reserve(q: Room, p = q.a) {
  return {
    ...context(q, q.host, p),
    action: "reserve",
    reference: p.invite,
    request: randomUUID(),
  } as const;
}

export async function count(db: Database, q: Room) {
  const rows = await sql(
    db,
    `SELECT count(*)::int AS n,count(distinct person)::int AS people
    FROM tm.member WHERE room=$1 AND state IN ('connected','reconnecting','approved','admitted')
    AND (until_ms IS NULL OR until_ms>tm.now_ms())`,
    [q.room],
  );
  assert.equal(rows[0].n, rows[0].people);
  return rows[0].n as number;
}

// Hold a real transaction after its write. Do not release it until PostgreSQL
// reports that the other backend is actually waiting on this one.
export async function blocked<T>(
  observer: Database,
  app: Database,
  first: (c: Connection) => Promise<T>,
  second: Command,
  rollback = false,
  until?: number,
) {
  const ready = Promise.withResolvers<number>();
  const release = Promise.withResolvers<void>();
  const one = app.transaction(async (c) => {
    const pid = await c.query("SELECT pg_backend_pid() AS pid");
    const result = await first(c);
    ready.resolve(pid.rows[0].pid);
    await release.promise;
    if (rollback) throw new DatabaseError("injected_rollback");
    return result;
  });
  one.catch(ready.reject);
  const holder = await ready.promise;
  const waiting = Promise.withResolvers<number>();
  const before = performance.now();
  const two = app.transaction(async (c) => {
    const pid = await c.query("SELECT pg_backend_pid() AS pid");
    waiting.resolve(pid.rows[0].pid);
    return execute(c, second);
  });
  two.catch(waiting.reject);
  try {
    const waiter = await waiting.promise;
    assert.notEqual(holder, waiter);
    for (;;) {
      const rows = await sql(
        observer,
        "SELECT $1::integer=ANY(pg_blocking_pids($2)) AS waiting, tm.now_ms() AS moment",
        [holder, waiter],
      );
      if (rows[0].waiting && (until === undefined || Number(rows[0].moment) >= until)) break;
      if (performance.now() - before > 1700) throw new Error("lock barrier failed");
      await delay(3);
    }
  } finally {
    release.resolve();
    await Promise.allSettled([one, two]);
  }
  const [firstResult, secondResult] = await Promise.allSettled([one, two]);
  if (rollback) {
    assert.equal(firstResult.status, "rejected");
    if (firstResult.status === "rejected")
      assert.equal(firstResult.reason.message, "injected_rollback");
  } else if (firstResult.status === "rejected") throw firstResult.reason;
  if (secondResult.status === "rejected") throw secondResult.reason;
  return {
    first: firstResult.status === "fulfilled" ? firstResult.value : undefined,
    second: secondResult.value,
    elapsed: performance.now() - before,
  };
}
