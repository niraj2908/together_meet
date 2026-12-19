import { type ChildProcess, fork } from "node:child_process";
import { watch } from "node:fs";

// Node --watch prints absolute paths and waits even after a bind failure.
// Limit restart triggers to backend sources and wait for the old listener to exit.
const controller = new AbortController();
let debounce: NodeJS.Timeout | undefined;
let restarting = false;
let server: ChildProcess | undefined;

function stop() {
  controller.abort();
  clearTimeout(debounce);
  server?.kill("SIGTERM");
}

function failed() {
  console.error("Source watcher failed. Check file permissions and open file limits.");
  process.exitCode = 1;
  stop();
}

function launch() {
  server = fork(new URL("./dev.ts", import.meta.url));
  server.once("error", failed);
  server.once("exit", (code) => {
    server = undefined;
    if (controller.signal.aborted) return;
    if (restarting) {
      restarting = false;
      launch();
    } else {
      process.exitCode = code ?? 1;
      stop();
    }
  });
}

process.once("SIGINT", stop);
process.once("SIGTERM", stop);
try {
  for (const directory of ["apps/api/src", "packages/contracts/src"]) {
    watch(directory, { recursive: true, signal: controller.signal }, (_, file) => {
      // During teardown the replacement child will read the latest sources.
      if (restarting || (file && !file.endsWith(".ts"))) return;
      clearTimeout(debounce);
      debounce = setTimeout(() => {
        restarting = true;
        server?.kill("SIGTERM");
      }, 100);
    }).on("error", failed);
  }
  launch();
} catch {
  failed();
}
