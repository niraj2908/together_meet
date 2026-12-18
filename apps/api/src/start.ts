import type { FastifyInstance } from "fastify";
import { host, port } from "./config.ts";

export async function start(create: () => FastifyInstance | Promise<FastifyInstance>) {
  try {
    const apiPort = port(process.env.API_PORT, 5173);
    const app = await create();
    try {
      await app.listen({ host, port: apiPort });
    } catch (error) {
      await app.close();
      throw error;
    }
    console.info(JSON.stringify({ event: "listening", url: `http://${host}:${apiPort}` }));
    let stopping = false;
    const shutdown = async () => {
      if (stopping) return;
      stopping = true;
      try {
        await app.close();
        console.info(JSON.stringify({ event: "stopped" }));
      } catch {
        console.error(JSON.stringify({ event: "shutdown_failed" }));
        process.exitCode = 1;
      }
    };
    if (process.channel) {
      process.once("disconnect", shutdown);
      process.channel.unref();
    }
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
  } catch (error) {
    const reason =
      error instanceof Error && "code" in error && error.code === "EADDRINUSE"
        ? "Port in use. Stop the other listener or change API_PORT."
        : "Check API_PORT (1024–65535), build and listener permissions.";
    console.error(JSON.stringify({ event: "startup_failed", reason }));
    process.exitCode = 1;
  }
}
