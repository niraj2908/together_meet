import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";

export type Environment = "dev" | "test";
export type Login = "runtime" | "migration" | "operator" | "issuer";
export const port = 5432; // Unix socket filename only. TCP is disabled.

export class DatabaseError extends Error {
  constructor(code: string) {
    super(code);
    this.name = "DatabaseError";
  }
}

export function clusterName(
  environment: Environment,
  trial: string | undefined,
  optIn: string | undefined,
) {
  if (trial === undefined) return environment;
  if (environment !== "test" || optIn !== "isolated" || !/^[0-9a-f]{16}$/.test(trial))
    throw new DatabaseError("invalid_test_instance");
  return `trial-${trial}`;
}

export function directory(environment: Environment) {
  if (
    (environment !== "dev" && environment !== "test") ||
    Object.keys(process.env).some((k) => /^(PG[A-Z_]+|DATABASE_URL|NODE_PG_FORCE_NATIVE)$/.test(k))
  )
    throw new DatabaseError("conflicting_database_environment");
  const path = resolve(
    ".local-data",
    clusterName(environment, process.env.TM_DB_TRIAL, process.env.TM_DB_TEST),
  );
  if (Buffer.byteLength(path) > 88 || /[\s,'\\]/.test(path))
    throw new DatabaseError("unsupported_socket_path");
  return path;
}

export function privatePath(path: string, folder = false) {
  const info = lstatSync(path);
  if (
    realpathSync(path) !== path ||
    info.uid !== process.getuid?.() ||
    (info.mode & 0o777) !== (folder ? 0o700 : 0o600) ||
    (folder ? !info.isDirectory() : !info.isFile() || info.nlink !== 1)
  )
    throw new DatabaseError("unsafe_local_configuration");
}

export function localConfig(environment: Environment, login: Login) {
  const host = directory(environment);
  if (!["migration", "runtime", "operator", "issuer"].includes(login))
    throw new DatabaseError("invalid_role");
  try {
    privatePath(resolve(".local-data"), true);
    privatePath(host, true);
    const read = (name: string) => {
      const path = resolve(host, name);
      privatePath(path);
      return readFileSync(path, "utf8").trim();
    };
    const marker = read("marker");
    const password = read(login);
    if (
      !new RegExp(`^together_${environment}_[0-9a-f]{32}$`).test(marker) ||
      !/^[a-f0-9]{64}$/.test(password)
    )
      throw new DatabaseError("invalid_local_configuration");
    return {
      marker,
      connection: {
        host,
        port,
        user: `tm_${login}`,
        password,
        database: `together_meet_${environment}`,
        ssl: false,
        connectionTimeoutMillis: 2000,
        idleTimeoutMillis: 5000,
        options:
          "-c search_path=pg_catalog -c lock_timeout=2000 -c statement_timeout=5000 -c idle_in_transaction_session_timeout=5000 -c transaction_timeout=12000",
      },
    };
  } catch (e) {
    if (e instanceof DatabaseError) throw e;
    throw new DatabaseError("local_database_not_initialized");
  }
}
