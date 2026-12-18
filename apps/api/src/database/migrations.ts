import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseError } from "./config.ts";
import type { Connection, Database } from "./pool.ts";

const directory = resolve("apps/api/migrations");
function hash(text: string) {
  return createHash("sha256").update(text).digest("hex");
}

export function migrations() {
  return readdirSync(directory)
    .sort()
    .map((name, i) => {
      if (!/^\d{4}_[a-z_]+\.sql$/.test(name) || Number(name.slice(0, 4)) !== i + 1)
        throw new DatabaseError("migration_order");
      return { name, sql: readFileSync(resolve(directory, name), "utf8") };
    });
}

// Compare logical definitions, never catalog OIDs or physical statistics.
// The transaction fixes search_path, including while deparsing definitions.
export async function fingerprint(c: Connection) {
  const { rows } = await c.query(`
    WITH objects AS (
      SELECT oid,relname,relkind,relowner,relacl,relrowsecurity,relforcerowsecurity
        FROM pg_class WHERE relnamespace='tm'::regnamespace
    ), definitions(value) AS (
      SELECT jsonb_build_array('schema',pg_get_userbyid(nspowner),nspacl)
        FROM pg_namespace WHERE nspname='tm'
      UNION ALL SELECT jsonb_build_array('relation',relname,relkind,pg_get_userbyid(relowner),
          relacl,relrowsecurity,relforcerowsecurity) FROM objects
      UNION ALL SELECT jsonb_build_array('column',o.relname,a.attnum,a.attname,
        format_type(a.atttypid,a.atttypmod),a.attnotnull,a.attgenerated,a.attacl,
        pg_get_expr(d.adbin,d.adrelid))
        FROM objects o JOIN pg_attribute a ON a.attrelid=o.oid
        LEFT JOIN pg_attrdef d ON d.adrelid=o.oid AND d.adnum=a.attnum
        WHERE a.attnum>0 AND NOT a.attisdropped
      UNION ALL SELECT jsonb_build_array('constraint',o.relname,k.conname,k.convalidated,
        pg_get_constraintdef(k.oid)) FROM pg_constraint k JOIN objects o ON k.conrelid=o.oid
      UNION ALL SELECT jsonb_build_array('index',pg_get_indexdef(i.indexrelid),i.indisvalid)
        FROM pg_index i JOIN objects o ON i.indrelid=o.oid
      UNION ALL SELECT jsonb_build_array('trigger',pg_get_triggerdef(t.oid),t.tgenabled)
        FROM pg_trigger t JOIN objects o ON t.tgrelid=o.oid WHERE NOT t.tgisinternal
      UNION ALL SELECT jsonb_build_array('function',pg_get_functiondef(oid),pg_get_userbyid(proowner),proacl)
        FROM pg_proc WHERE pronamespace='tm'::regnamespace
    )
    SELECT value::text AS definition FROM definitions ORDER BY value::text COLLATE "C"`);
  if (!rows.length || !rows.every((r) => typeof r.definition === "string"))
    throw new DatabaseError("invalid_catalog");
  return hash(JSON.stringify(rows.map((r) => r.definition)));
}

export async function migrate(db: Database, verifyOnly = false, plan = migrations()) {
  if (!plan.length) throw new DatabaseError("missing_migrations");
  return db.transaction(async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(21871,1)");
    const { rows } = await c.query(
      'SELECT name,checksum,fingerprint FROM history.versions ORDER BY name COLLATE "C"',
    );
    for (const [i, applied] of rows.entries()) {
      const file = plan[i];
      if (!file || file.name !== applied.name) throw new DatabaseError("migration_history");
      if (hash(file.sql) !== applied.checksum) throw new DatabaseError("migration_checksum");
    }
    if (rows.length) {
      if ((await fingerprint(c)) !== rows.at(-1).fingerprint)
        throw new DatabaseError("schema_drift");
    } else {
      const empty = await c.query(`SELECT 1 FROM pg_class WHERE relnamespace='tm'::regnamespace
        UNION ALL SELECT 1 FROM pg_proc WHERE pronamespace='tm'::regnamespace`);
      if (empty.rowCount) throw new DatabaseError("migration_history");
    }
    if (verifyOnly && rows.length !== plan.length) throw new DatabaseError("pending_migrations");
    for (const file of plan.slice(rows.length)) {
      // Each reviewed block is one DDL statement. Extended protocol rejects
      // additional top-level statements, including a smuggled COMMIT.
      for (const statement of file.sql.split("\n-- next\n")) {
        if (
          !/^\s*(CREATE|ALTER|GRANT|REVOKE|DROP|COMMENT)\s/i.test(statement) ||
          /\bCONCURRENTLY\b/i.test(statement)
        )
          throw new DatabaseError("unsupported_migration");
        const query = { text: statement, queryMode: "extended" };
        await c.query(query);
      }
      await c.query("INSERT INTO history.versions(name,checksum,fingerprint) VALUES($1,$2,$3)", [
        file.name,
        hash(file.sql),
        await fingerprint(c),
      ]);
    }
    return plan.length;
  });
}
