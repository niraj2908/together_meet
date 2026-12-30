import { DatabaseError, directory } from "../apps/api/src/database/config.ts";
import { dbSpace, StorageError } from "./resources.ts";
import { Database } from "../apps/api/src/database/pool.ts";
import { ensureIssuer, start, status, stop } from "./cluster.ts";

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
  if (command === "clean-accounts") {
    dbSpace("db-clean", directory(env));
    const db = new Database(env, "migration");
    try {
      const records = await db.transaction(
        async (c) =>
          (await c.query("SELECT tm.clean_recovery()+tm.clean_external()+tm.clean_passkeys() AS n"))
            .rows[0]?.n,
      );
      if (!Number.isInteger(records) || records < 0 || records > 64)
        throw new DatabaseError("invalid_cleanup");
      let units = 0;
      while (units < 16) {
        const changed = await db.transaction(
          async (c) => (await c.query("SELECT tm.clean_one_account() AS changed")).rows[0]?.changed,
        );
        if (typeof changed !== "boolean") throw new DatabaseError("invalid_cleanup");
        if (!changed) break;
        units++;
      }
      console.log(
        env,
        "expired recovery, external, passkey and fence records retired",
        records,
        "account work units",
        units,
      );
    } finally {
      await db.close();
    }
    return;
  }
  if (command === "clean-sessions" || command === "clean-meetings") {
    const meetings = command === "clean-meetings";
    dbSpace("db-clean", directory(env));
    const maintenance = new Database(env, meetings ? "migration" : "issuer");
    try {
      if (!meetings) {
        const count = await maintenance.transaction(
          async (c) => (await c.query("SELECT tm.clean_email_challenges() AS n")).rows[0]?.n,
        );
        if (!Number.isInteger(count) || count < 0 || count > 16)
          throw new DatabaseError("invalid_cleanup");
        console.log(env, "expired email challenges retired", count);
      }
      let count = 0;
      while (count < 16) {
        const changed = await maintenance.transaction(async (c) => {
          const { rows } = await c.query(
            meetings
              ? "SELECT tm.clean_instant() AS changed"
              : "SELECT tm.clean_one_session() AS changed",
          );
          if (typeof rows[0]?.changed !== "boolean") throw new DatabaseError("invalid_cleanup");
          return rows[0].changed;
        });
        if (!changed) break;
        count++;
      }
      console.log(env, meetings ? "meetings closed or purged" : "sessions retired", count);
    } finally {
      await maintenance.close();
    }
    return;
  }
  if (command !== "migrate" && command !== "verify") throw new DatabaseError("unknown_command");
  const { migrate } = await import("../apps/api/src/database/migrations.ts");
  if (command === "migrate") await ensureIssuer(env);
  const db = new Database(env, "migration");
  try {
    const count = await migrate(db, command === "verify");
    if (command === "verify") {
      for (const login of ["runtime", "issuer"] as const) {
        const runtime = new Database(env, login);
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
            AND NOT has_function_privilege('tm.transfer_owner(text,bytea,text,integer,integer,uuid,integer,uuid)','EXECUTE')
            AND NOT has_function_privilege('tm.peer_control(text,bytea,bytea,bytea,bytea,text,integer,integer,uuid,integer,uuid)','EXECUTE')
            AND NOT has_function_privilege('tm.root_control(text,bytea,bytea,bytea,bytea,text,integer,integer,uuid,integer,uuid)','EXECUTE')
            AND NOT has_function_privilege('tm.change_breakout(tm.room,tm.member,text,uuid,text,uuid,integer)','EXECUTE')
            AND NOT has_function_privilege('tm.original_instant(text,bytea,bytea,bytea,text,uuid,integer,bytea,bytea)','EXECUTE')
            AND NOT has_function_privilege('tm.plan_action(bytea,text,jsonb,text,bytea,bytea)','EXECUTE')
            AND CASE WHEN current_user='tm_runtime' THEN
            NOT has_function_privilege('tm.continue_meeting(bytea,bytea,text,uuid,integer,integer,bytea,bytea)','EXECUTE') AND
            has_function_privilege('tm.planner(bytea,text,jsonb,text,bytea,bytea)','EXECUTE') AND
            has_function_privilege('tm.command(uuid,uuid,integer,text,uuid,integer,uuid,uuid,bytea)','EXECUTE')
            AND has_function_privilege('tm.session_action(text,bytea,bytea,uuid)','EXECUTE')
            AND has_function_privilege('tm.guest_request(bytea,bytea,bytea,bytea,uuid,text)','EXECUTE')
            AND has_function_privilege('tm.control(text,bytea,bytea,bytea,bytea,text,integer,integer,uuid,integer,uuid,uuid,text)','EXECUTE')
            AND has_function_privilege('tm.instant(text,bytea,bytea,bytea,text,uuid,integer,bytea,bytea)','EXECUTE')
            AND (SELECT count(*) FROM pg_proc WHERE pronamespace='tm'::regnamespace
              AND has_function_privilege(oid,'EXECUTE'))=6
            ELSE current_user='tm_issuer'
              AND NOT has_function_privilege('tm.planner(bytea,text,jsonb,text,bytea,bytea)','EXECUTE')
              AND has_function_privilege('tm.enroll(text,bytea,bytea)','EXECUTE')
              AND has_function_privilege('tm.password_for(text)','EXECUTE')
              AND has_function_privilege('tm.password_session(text,bytea,bytea)','EXECUTE')
              AND has_function_privilege('tm.current_email(bytea)','EXECUTE')
              AND has_function_privilege('tm.security_list(bytea)','EXECUTE')
              AND has_function_privilege('tm.secure_action(bytea,text,uuid,bytea,bytea,bytea)','EXECUTE')
              AND has_function_privilege('tm.password_recovery(text,text,bytea,bytea,bytea,bytea)','EXECUTE')
              AND has_function_privilege('tm.delete_account(bytea,bytea)','EXECUTE')
              AND has_function_privilege('tm.email_proof(text,bytea,text,bytea,bytea,bytea,bytea)','EXECUTE')
              AND has_function_privilege('tm.clean_email_challenges()','EXECUTE')
              AND has_function_privilege('tm.clean_one_session()','EXECUTE')
            AND has_function_privilege('tm.external_begin(text,bytea,bytea,bytea,bytea)','EXECUTE')
            AND has_function_privilege('tm.external_claim(text,bytea,bytea,bytea)','EXECUTE')
            AND has_function_privilege('tm.external_finish(bytea,bytea,text,bytea,bigint)','EXECUTE')
            AND has_function_privilege('tm.external_links(bytea,text,bytea)','EXECUTE')
            AND has_function_privilege('tm.passkey_begin(text,bytea,bytea,bytea,bytea)','EXECUTE')
            AND has_function_privilege('tm.passkey_claim(text,bytea,bytea,bytea,bytea,bytea)','EXECUTE')
            AND has_function_privilege('tm.passkey_enroll(bytea,bytea,bytea,bytea,bytea,bigint,boolean,boolean,text)','EXECUTE')
            AND has_function_privilege('tm.passkey_login(bytea,bytea,bytea,bytea,bigint,boolean,boolean)','EXECUTE')
            AND has_function_privilege('tm.passkey_manage(bytea,uuid,bytea)','EXECUTE')
            AND (SELECT count(*) FROM pg_proc WHERE pronamespace='tm'::regnamespace
                AND has_function_privilege(oid,'EXECUTE'))=21
            AND has_function_privilege('tm.continue_meeting(bytea,bytea,text,uuid,integer,integer,bytea,bytea)','EXECUTE') END`);
            if (access.rowCount !== 1) throw new DatabaseError("unsafe_database_access");
          });
        } finally {
          await runtime.close();
        }
      }
    }
    console.log(env, "verified migrations", count, Math.round(performance.now() - before), "ms");
  } finally {
    await db.close();
  }
}

main().catch((e) => {
  console.error(
    e instanceof DatabaseError || e instanceof StorageError ? e.message : "database_command_failed",
  );
  process.exitCode = 1;
});
