import * as http from "node:http";
import { localRunner } from "./runner-local.ts";
import { toolExists } from "./detect.ts";
import { createMacmonHw } from "./providers/hw-mac.ts";
import { createLinuxHw } from "./providers/hw-linux.ts";
import { detectAmd } from "./providers/gpu-amd.ts";
import { createDiscovery } from "./providers/server-discovery.ts";
import { type ServerKind } from "./providers/server-select.ts";
import type { HwProvider } from "./types.ts";

/**
 * pi-top daemon — a tiny HTTP server that runs the SAME local collectors the
 * Pi extension uses and serves them as JSON. Run it on the GPU host; point the
 * Pi extension at it with PI_TOP_REMOTE. No Pi dependency.
 *
 *   GET /metrics  -> { v, ts, ...hw, ...server }   (the Metrics shape)
 *   GET /health   -> "ok"
 *
 * Security: bind 127.0.0.1 and reach it over an SSH tunnel, or set a token and
 * require `Authorization: Bearer <token>`.
 */
export interface ServeOptions {
  host: string;
  port: number;
  token?: string;
  server: ServerKind;
  serverPort?: number;
  /** Exit after this many ms with no requests (0/undefined = run forever). */
  idleMs?: number;
  /** Override the idle action (tests). Defaults to process.exit(0). */
  onIdle?: () => void;
}

export async function startDaemon(opts: ServeOptions): Promise<http.Server> {
  if (!opts.token && !["localhost", "127.0.0.1", "::1"].includes(opts.host)) {
    throw new Error("non-loopback listeners require a bearer token; prefer a loopback listener and SSH tunnel");
  }
  const platform = process.platform;
  let hw: HwProvider;
  if (platform === "darwin") {
    hw = createMacmonHw();
  } else {
    const hasNv = await toolExists(localRunner, "nvidia-smi");
    const hasAmd = hasNv ? false : await detectAmd(localRunner);
    hw = createLinuxHw(hasNv, hasAmd);
  }
  const discovery = createDiscovery("127.0.0.1", opts.serverPort, opts.server);

  async function collect(): Promise<Record<string, unknown>> {
    const [hwPart, server] = await Promise.all([hw.collect(localRunner), discovery.resolve()]);
    const serverPart = server ? await server.collect(localRunner).catch(() => ({})) : {};
    if (server) discovery.report(server, Object.keys(serverPart).length > 0);
    return { v: 1, ts: Date.now(), ...hwPart, ...serverPart };
  }

  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  const armIdle = () => {
    if (!opts.idleMs) return;
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => { httpServer.close(); (opts.onIdle ?? (() => process.exit(0)))(); }, opts.idleMs);
    idleTimer.unref?.();
  };

  const httpServer = http.createServer(async (req, res) => {
    armIdle();
    const path = req.url?.split("?", 1)[0];
    if (path === "/health") {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("ok");
      return;
    }
    if (path === "/metrics" || path === "/discovery") {
      if (opts.token) {
        const auth = req.headers.authorization;
        if (auth !== `Bearer ${opts.token}`) {
          res.writeHead(401, { "content-type": "text/plain" });
          res.end("unauthorized");
          return;
        }
      }
      try {
        if (path === '/discovery') await discovery.resolve(true);
        const data = path === '/discovery' ? { endpoints: discovery.describe() } : await collect();
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(data));
      } catch (e) {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: String((e as Error)?.message ?? e) }));
      }
      return;
    }
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("not found");
  });

  await new Promise<void>((resolve, reject) => { httpServer.once("error", reject); httpServer.listen(opts.port, opts.host, resolve); });
  armIdle();
  return httpServer;
}
