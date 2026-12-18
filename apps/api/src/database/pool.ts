import { randomInt } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { Pool, type PoolClient } from "pg";
import { DatabaseError, type Environment, localConfig, type Login } from "./config.ts";

export type Connection = PoolClient;

function sqlState(e: unknown) {
  return e instanceof Error &&
    "code" in e &&
    typeof e.code === "string" &&
    /^[0-9A-Z]{5}$/.test(e.code) &&
    /[0-9]/.test(e.code)
    ? e.code
    : undefined;
}

// A Database represents one role in a single local cluster. Only runtime is
// used by the application. Maintenance and tests explicitly own their pools.
export class Database {
  private readonly pool: Pool;
  private readonly marker: string;
  private readonly user: string;
  private readonly database: string;
  private shutdown?: Promise<void>;

  constructor(environment: Environment, login: Login = "runtime") {
    const { marker, connection } = localConfig(environment, login);
    this.marker = marker;
    this.user = connection.user;
    this.database = connection.database;
    this.pool = new Pool({ ...connection, max: login === "runtime" ? 4 : 2 });
    // pg-pool removes failed idle clients. Never log a driver error object.
    this.pool.on("error", () => console.error("database_idle_disconnect"));
  }

  get busy() {
    return this.pool.totalCount - this.pool.idleCount + this.pool.waitingCount;
  }

  close() {
    this.shutdown ??= this.pool.end();
    return this.shutdown;
  }

  async transaction<T>(work: (client: Connection) => Promise<T>, retry = false): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      if (this.shutdown) throw new DatabaseError("pool_closed");
      let client: Connection | undefined;
      let broken = false;
      let committing = false;
      const lost = () => {
        broken = true;
      };
      try {
        client = await this.pool.connect();
        client.on("error", lost);
        await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
        const check = await client.query(
          `SELECT 1 FROM guard.identity WHERE marker=$1 AND current_setting('cluster_name')=$1
             AND current_database()=$2 AND current_user=$3 AND inet_server_addr() IS NULL
             AND current_setting('server_version_num')='180007'`,
          [this.marker, this.database, this.user],
        );
        if (check.rowCount !== 1) throw new DatabaseError("wrong_database");
        const result = await work(client);
        committing = true;
        const completed = await client.query("COMMIT");
        if (completed.command !== "COMMIT") throw new DatabaseError("transaction_aborted");
        return result;
      } catch (e) {
        const state = sqlState(e);
        if (client && !broken) {
          try {
            await client.query("ROLLBACK");
          } catch {
            broken = true;
          }
        }
        if (e instanceof DatabaseError) throw e;
        if (!state || state.startsWith("08") || state.startsWith("57")) broken = true;
        if (retry && attempt < 2 && (state === "40001" || state === "40P01")) {
          // Retry only when PostgreSQL has definitively aborted the transaction.
        } else if (committing && broken) {
          throw new DatabaseError("commit_unknown");
        } else {
          throw new DatabaseError(state ? `database_${state}` : "database_unavailable");
        }
      } finally {
        if (client) {
          if (!broken) {
            try {
              await client.query("DISCARD ALL");
            } catch {
              broken = true;
            }
          }
          client.off("error", lost);
          client.release(broken);
        }
      }
      await delay(randomInt(5, 31) * (attempt + 1));
    }
  }
}
