import type { Runner } from "./types.ts";

/** Returns true if `tool` is resolvable on PATH. Probed once at startup. */
export async function toolExists(run: Runner, tool: string): Promise<boolean> {
  try {
    const r = await run("which", [tool], { timeout: 3000 });
    return r.code === 0 && r.stdout.trim().length > 0;
  } catch {
    return false;
  }
}

/** Returns true if an HTTP endpoint answers 2xx within `timeoutMs`. */
export async function httpReachable(url: string, timeoutMs = 2000): Promise<boolean> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    return res.ok;
  } catch {
    return false;
  }
}
