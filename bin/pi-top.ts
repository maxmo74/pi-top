#!/usr/bin/env node
/**
 * pi-top standalone CLI.
 *
 *   pi-top serve [--host 127.0.0.1] [--port 8787] [--token SECRET]
 *                [--server auto|omlx|vllm|llamacpp] [--server-port 18971]
 *
 * Runs the pi-top daemon on a GPU/model host so a remote Pi instance can read
 * its metrics with PI_TOP_REMOTE. Uses Node's native TypeScript execution
 * (Node >= 22.18); no build step.
 */
import { startDaemon } from "../extensions/pi-top/serve.ts";
import type { ServerKind } from "../extensions/pi-top/providers/server-select.ts";

const [cmd, ...rest] = process.argv.slice(2);

function flag(name: string, def?: string): string | undefined {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 && rest[i + 1] !== undefined ? rest[i + 1] : def;
}

function usage(): void {
  console.log(
    [
      "pi-top — resource monitor for Pi",
      "",
      "Commands:",
      "  serve   Run the metrics daemon on this (GPU/model) host",
      "",
      "  pi-top serve [--host 127.0.0.1] [--port 8787] [--token SECRET]",
      "               [--server auto|omlx|vllm|llamacpp] [--server-port 18971]",
      "",
      "  Then on the Pi machine:",
      "    PI_TOP_REMOTE=http://<this-host>:<port> [PI_TOP_REMOTE_TOKEN=SECRET] pi",
    ].join("\n"),
  );
}

if (cmd === "serve") {
  const host = flag("host", "127.0.0.1") as string;
  const port = Number(flag("port", "8787"));
  const token = flag("token");
  const server = (flag("server", "auto") as ServerKind) || "auto";
  const serverPort = Number(flag("server-port", "18971"));

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error(`invalid --port: ${port}`);
    process.exit(1);
  }

  startDaemon({ host, port, token, server, serverPort })
    .then(() => {
      console.log(`pi-top daemon listening on http://${host}:${port}  (/metrics, /health)`);
      if (host !== "127.0.0.1" && host !== "localhost" && !token) {
        console.log("warning: bound to a non-localhost address with no --token; anyone who can reach the port can read these metrics.");
      }
    })
    .catch((e) => {
      console.error(`failed to start: ${String((e as Error)?.message ?? e)}`);
      process.exit(1);
    });
} else {
  usage();
}
