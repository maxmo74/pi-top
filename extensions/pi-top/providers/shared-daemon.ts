import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * Shared-daemon client. Lets many Pi processes on ONE host share a single set
 * of collectors: the first Pi to start spawns a detached `pi-top serve`, the
 * rest attach to it. Collapses N× hardware/server polling down to 1×.
 *
 * Cross-platform: the daemon is spawned with `process.execPath` (the same node
 * running Pi) and the package's own CLI — no shell, no PATH assumptions, so the
 * behaviour is identical on macOS and Linux.
 */

async function healthy(url: string, ms = 800): Promise<boolean> {
  try {
    const r = await fetch(`${url}/health`, { signal: AbortSignal.timeout(ms) });
    return r.ok;
  } catch {
    return false;
  }
}

/** Locate the standalone CLI relative to this module (installed JS, or repo TS). */
function cliEntry(): string[] | null {
  const js = fileURLToPath(new URL("../../../dist/bin/pi-top.js", import.meta.url));
  if (existsSync(js)) return [js];
  // Dev/repo fallback: run the TS directly. Safe here because the repo is not
  // under node_modules, where Node refuses type-stripping.
  const ts = fileURLToPath(new URL("../../../bin/pi-top.ts", import.meta.url));
  if (existsSync(ts)) return ["--experimental-strip-types", ts];
  return null;
}

export interface SharedOptions {
  port: number;
  idleMs: number;
  server: string;
  serverPort?: number;
  waitMs?: number;
}

/** Ensure a shared daemon is reachable at the loopback port; return its URL or null. */
export async function ensureSharedDaemon(opts: SharedOptions): Promise<string | null> {
  const url = `http://127.0.0.1:${opts.port}`;
  if (await healthy(url)) return url;

  const entry = cliEntry();
  if (!entry) return null;
  const args = [...entry, "serve", "--host", "127.0.0.1", "--port", String(opts.port), "--idle", String(opts.idleMs)];
  if (opts.server && opts.server !== "auto") args.push("--server", opts.server);
  if (opts.serverPort) args.push("--server-port", String(opts.serverPort));
  try {
    const child = spawn(process.execPath, args, { detached: true, stdio: "ignore" });
    child.on("error", () => {}); // spawn failure (ENOENT, etc.) → fall back to local
    child.unref();
  } catch {
    return null;
  }

  // Wait for the winner to bind; a concurrent Pi may have won the race (its
  // loser exits on EADDRINUSE) — either way /health becomes reachable.
  const deadline = Date.now() + (opts.waitMs ?? 3000);
  while (Date.now() < deadline) {
    if (await healthy(url)) return url;
    await new Promise((r) => setTimeout(r, 150));
  }
  return null;
}
