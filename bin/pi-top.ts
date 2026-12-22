#!/usr/bin/env node
/**
 * pi-top standalone CLI.
 *
 *   pi-top serve [--host 127.0.0.1] [--port 8787] [--token SECRET]
 *                [--server KIND] [--server-port PORT]
 *
 * Runs the pi-top daemon on a GPU/model host so a remote Pi instance can read
 * its metrics with PI_TOP_REMOTE. npm ships the standalone CLI as JavaScript.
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
      "               [--server auto|omlx|vllm|llamacpp|ollama|tgi|openai] [--server-port PORT] [--idle MS]",
      "  --idle MS  exit after MS ms with no requests (Pi's shared-daemon mode self-reaps).",
      "  By default discover servers on this host's loopback interface. --server-port pins one port.",
      "",
      "  Then on the Pi machine:",
      "    PI_TOP_REMOTE=http://<this-host>:<port> [PI_TOP_REMOTE_TOKEN=SECRET] pi",
    ].join("\n"),
  );
}

if (cmd === "serve") {
  const host = flag("host", "127.0.0.1") as string;
  const port = Number(flag("port", "8787"));
  const token = flag("token") || process.env.PI_TOP_REMOTE_TOKEN;
  const server = (flag("server", "auto") as ServerKind) || "auto";
  const rawPort = flag("server-port");
  const serverPort = rawPort === undefined ? undefined : Number(rawPort);
  const rawIdle = flag("idle");
  const idleMs = rawIdle === undefined ? undefined : Number(rawIdle);
  if (idleMs !== undefined && (!Number.isFinite(idleMs) || idleMs < 0)) { console.error('invalid --idle'); process.exit(1); }
  if (serverPort !== undefined && (!Number.isInteger(serverPort) || serverPort < 1 || serverPort > 65535)) {
    console.error('invalid --server-port'); process.exit(1);
  }
  if (!['omlx','vllm','llamacpp','ollama','openai','tgi','auto'].includes(server)) { console.error('invalid --server'); process.exit(1); }

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error(`invalid --port: ${port}`);
    process.exit(1);
  }

  startDaemon({ host, port, token, server, serverPort, idleMs })
    .then(() => {
      console.log(`pi-top daemon listening on http://${host}:${port}  (/metrics, /health)`);
    })
    .catch((e) => {
      console.error(`failed to start: ${String((e as Error)?.message ?? e)}`);
      process.exit(1);
    });
} else {
  usage();
}
