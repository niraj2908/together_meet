import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  statfsSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";
import {
  DatabaseError,
  directory,
  type Environment,
  localConfig,
  port,
  privatePath,
} from "../apps/api/src/database/config.ts";
import { Database } from "../apps/api/src/database/pool.ts";

const bin = resolve(".cache/postgres/native/bin");

export function postgresTool(
  env: Environment,
  name: "pg_ctl" | "initdb" | "psql" | "pg_dump" | "pg_restore" | "postgres",
  args: string[],
  input?: string,
) {
  const host = directory(env);
  const run = spawnSync(resolve(bin, name), args, {
    input: name === "pg_restore" && input ? Buffer.from(input, "base64") : input,
    timeout: 40000,
    env: {
      PATH: "/usr/bin:/bin",
      LC_ALL: "C",
      PGHOST: host,
      PGPORT: String(port),
      PGUSER: "tm_operator",
      PGDATABASE: `together_meet_${env}`,
      PGPASSFILE: resolve(host, "passfile"),
      PGCONNECT_TIMEOUT: "3",
      HOME: host,
    },
  });
  if (run.status !== 0)
    throw new DatabaseError(
      run.error && "code" in run.error && run.error.code === "ENOENT"
        ? "postgres_binaries_missing_run_db_build"
        : `${name}_failed`,
    );
  return name === "pg_dump" ? run.stdout.toString("base64") : run.stdout.toString("utf8").trim();
}

function create(env: Environment) {
  const host = directory(env);
  mkdirSync(resolve(".local-data"), { mode: 0o700, recursive: true });
  privatePath(resolve(".local-data"), true);
  mkdirSync(host, { mode: 0o700 });
  const save = (name: string, value: string) =>
    writeFileSync(resolve(host, name), `${value}\n`, { flag: "wx", mode: 0o600 });
  const marker = `together_${env}_${randomBytes(16).toString("hex")}`;
  save("marker", marker);
  for (const role of ["operator", "migration", "runtime"])
    save(role, randomBytes(32).toString("hex"));
  save("passfile", `*:*:*:tm_operator:${localConfig(env, "operator").connection.password}`);
  postgresTool(env, "initdb", [
    "-D",
    resolve(host, "data"),
    "-U",
    "tm_operator",
    `--pwfile=${resolve(host, "operator")}`,
    "--auth-local=scram-sha-256",
    "--auth-host=reject",
    "--encoding=UTF8",
    "--locale=C",
  ]);
  appendFileSync(
    resolve(host, "data/postgresql.conf"),
    `
listen_addresses = ''
unix_socket_directories = '${host}'
unix_socket_permissions = 0700
port = ${port}
cluster_name = '${marker}'
shared_buffers = '16MB'
max_connections = 16
work_mem = '1MB'
password_encryption = 'scram-sha-256'
log_statement = 'none'
log_min_error_statement = panic
log_min_messages = fatal
log_error_verbosity = terse
log_parameter_max_length_on_error = 0
`,
  );
}

function bootstrap(env: Environment) {
  const { marker, connection } = localConfig(env, "operator");
  const db = connection.database;
  const login = (role: "runtime" | "migration") => {
    const secret = localConfig(env, role).connection.password;
    return `CREATE ROLE tm_${role} LOGIN PASSWORD '${secret}';`;
  };
  // Only fixed identifiers and locally generated, validated hex go to stdin.
  const sql = (database: string, input: string) =>
    postgresTool(env, "psql", ["-X", "-w", "-q", "-v", "ON_ERROR_STOP=1", "-d", database], input);
  sql(
    "postgres",
    `
    CREATE ROLE tm_owner NOLOGIN;
    ${login("migration")}
    ${login("runtime")}
    REVOKE CONNECT ON DATABASE postgres, template1 FROM PUBLIC;
    CREATE DATABASE ${db} OWNER tm_owner;
    REVOKE ALL ON DATABASE ${db} FROM PUBLIC;
    GRANT CONNECT ON DATABASE ${db} TO tm_runtime,tm_migration;
  `,
  );
  sql(
    db,
    `
    BEGIN;
    REVOKE ALL ON SCHEMA public FROM PUBLIC;
    CREATE SCHEMA guard;
    CREATE TABLE guard.identity(marker text PRIMARY KEY);
    INSERT INTO guard.identity VALUES ('${marker}');
    GRANT USAGE ON SCHEMA guard TO tm_migration,tm_runtime;
    GRANT SELECT ON guard.identity TO tm_migration,tm_runtime;
    CREATE SCHEMA history;
    CREATE TABLE history.versions (
      name text PRIMARY KEY, checksum text NOT NULL, fingerprint text NOT NULL
    );
    GRANT USAGE ON SCHEMA history TO tm_migration;
    GRANT SELECT,INSERT ON history.versions TO tm_migration;
    CREATE SCHEMA tm AUTHORIZATION tm_migration;
    ALTER DEFAULT PRIVILEGES FOR ROLE tm_migration REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
    COMMIT;
  `,
  );
}

// Existing clusters predate the issuer. Provision the login only during
// explicit migration, outside application startup. No credential on argv.
export async function ensureIssuer(env: Environment) {
  await status(env);
  const path = resolve(directory(env), "issuer");
  const query = (text: string) =>
    postgresTool(env, "psql", ["-X", "-w", "-qAt", "-v", "ON_ERROR_STOP=1"], text);
  if (query("SELECT count(*) FROM pg_roles WHERE rolname='tm_issuer'") === "0") {
    if (!existsSync(path))
      writeFileSync(path, `${randomBytes(32).toString("hex")}\n`, { flag: "wx", mode: 0o600 });
    const { connection } = localConfig(env, "issuer");
    query(`BEGIN;
      CREATE ROLE tm_issuer LOGIN NOINHERIT CONNECTION LIMIT 3 PASSWORD '${connection.password}';
      GRANT CONNECT ON DATABASE ${connection.database} TO tm_issuer;
      GRANT USAGE ON SCHEMA guard TO tm_issuer;
      GRANT SELECT ON guard.identity TO tm_issuer;
      COMMIT;`);
  }
  const issuer = new Database(env, "issuer");
  try {
    await issuer.transaction(async (c) => {
      const result = await c.query(`SELECT 1 FROM pg_roles WHERE rolname=current_user
        AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls OR rolinherit)
        AND NOT EXISTS(SELECT FROM pg_auth_members WHERE member=pg_roles.oid)`);
      if (result.rowCount !== 1) throw new DatabaseError("unsafe_issuer");
    });
  } finally {
    await issuer.close();
  }
}

function checkStorage(env: Environment) {
  const host = directory(env);
  localConfig(env, "operator");
  privatePath(resolve(host, "data"), true);
  privatePath(resolve(host, "passfile"));
  if (
    realpathSync(host) !== host ||
    readFileSync(resolve(host, "data/PG_VERSION"), "utf8").trim() !== "18"
  )
    throw new DatabaseError("invalid_cluster");
}

export async function status(env: Environment) {
  checkStorage(env);
  const db = new Database(env, "operator");
  try {
    return await db.transaction(async (c) => {
      const { rows } = await c.query(
        `SELECT current_setting('data_directory') AS path, pg_database_size(current_database())::text AS bytes
          WHERE current_setting('listen_addresses')='' AND current_setting('unix_socket_permissions')='0700'
            AND NOT EXISTS(SELECT FROM pg_hba_file_rules WHERE error IS NOT NULL
              OR auth_method<>CASE WHEN type='local' THEN 'scram-sha-256' ELSE 'reject' END)`,
      );
      if (rows[0]?.path !== resolve(directory(env), "data") || !/^\d+$/.test(rows[0]?.bytes))
        throw new DatabaseError("wrong_cluster");
      return Number(rows[0].bytes);
    });
  } finally {
    await db.close();
  }
}

export async function start(env: Environment) {
  const host = directory(env);
  const disk = statfsSync(".");
  const hosted =
    process.platform === "linux" &&
    process.env.GITHUB_ACTIONS === "true" &&
    process.env.RUNNER_ENVIRONMENT === "github-hosted" &&
    process.env.GITHUB_WORKSPACE === process.cwd();
  if (disk.bavail * disk.bsize < (hosted ? 2 : 15.5) * 1024 ** 3)
    throw new DatabaseError("insufficient_disk");
  if (postgresTool(env, "postgres", ["--version"]) !== "postgres (PostgreSQL) 18.7")
    throw new DatabaseError("unexpected_postgres_version");
  const fresh = !existsSync(host);
  if (fresh) create(env);
  checkStorage(env);
  if (!existsSync(resolve(host, "data/postmaster.pid"))) {
    postgresTool(env, "pg_ctl", [
      "-D",
      resolve(host, "data"),
      "-l",
      resolve(host, "postgres.log"),
      "-w",
      "-t",
      "25",
      "start",
    ]);
    if (fresh) {
      try {
        bootstrap(env);
        return await status(env);
      } catch (e) {
        // Only the new data directory started by this call. Never delete it.
        postgresTool(env, "pg_ctl", [
          "-D",
          resolve(host, "data"),
          "-w",
          "-t",
          "25",
          "-m",
          "fast",
          "stop",
        ]);
        throw e;
      }
    }
  }
  return status(env);
}

export async function stop(env: Environment) {
  checkStorage(env);
  const path = resolve(directory(env), "data");
  if (!existsSync(resolve(path, "postmaster.pid"))) return;
  await status(env);
  postgresTool(env, "pg_ctl", ["-D", path, "-w", "-t", "25", "-m", "fast", "stop"]);
}
