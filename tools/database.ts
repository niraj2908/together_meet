import { DatabaseError } from "../apps/api/src/database/config.ts";
import { Database } from "../apps/api/src/database/pool.ts";
import { start, status, stop } from "./cluster.ts";

async function main() {
  const [command, env, ...extra] = process.argv.slice(2);
  if ((env !== "dev" && env !== "test") || extra.length)
    throw new DatabaseError("choose_dev_or_test");
  const before = performance.now();
  if (command === "up" || command === "status") {
    const bytes = await (command === "up" ? start(env) : status(env));
    console.log(
      "PostgreSQL 18.7",
      env,
      "responding",
      bytes,
      "bytes",
      Math.round(performance.now() - before),
      "ms",
    );
    return;
  }
  if (command === "down") {
    await stop(env);
    console.log(env, "stopped");
    return;
  }
  if (command !== "migrate" && command !== "verify") throw new DatabaseError("unknown_command");
  const { migrate } = await import("../apps/api/src/database/migrations.ts");
  const db = new Database(env, "migration");
  try {
    const count = await migrate(db, command === "verify");
    if (command === "verify") {
      const runtime = new Database(env);
      try {
        await runtime.transaction(async (c) => {
          const access = await c.query(`SELECT 1 FROM pg_roles WHERE rolname=current_user
            AND NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication)
            AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member=pg_roles.oid)
            AND NOT has_schema_privilege('tm','CREATE')
            AND NOT has_schema_privilege('history','USAGE')
            AND NOT EXISTS (SELECT FROM pg_class WHERE relnamespace='tm'::regnamespace
              AND relkind='r' AND (has_any_column_privilege(oid,'SELECT,INSERT,UPDATE,REFERENCES')
                OR has_table_privilege(oid,'DELETE,TRUNCATE,TRIGGER,MAINTAIN')))
            AND has_function_privilege('tm.command(uuid,uuid,integer,text,uuid,integer,uuid,uuid,bytea)','EXECUTE')
            AND has_function_privilege('tm.session_action(text,bytea,bytea,uuid)','EXECUTE')
            AND (SELECT count(*) FROM pg_proc WHERE pronamespace='tm'::regnamespace
              AND has_function_privilege(oid,'EXECUTE'))=2`);
          if (access.rowCount !== 1) throw new DatabaseError("unsafe_runtime_access");
        });
      } finally {
        await runtime.close();
      }
    }
    console.log(env, "verified migrations", count, Math.round(performance.now() - before), "ms");
  } finally {
    await db.close();
  }
}

main().catch((e) => {
  console.error(e instanceof DatabaseError ? e.message : "database_command_failed");
  process.exitCode = 1;
});
