import type { Runner, Metrics, HwProvider } from "../types.ts";

/**
 * Remote hardware+server provider: fetches the JSON produced by the pi-top
 * daemon (`pi-top serve`) and returns it as Metrics. Because the daemon merges
 * hardware + server fields into one /metrics response, this single provider can
 * fill the whole UI — the caller sets caps.system/gpu/server from the probe.
 *
 * Activated by PI_TOP_REMOTE.
 */
export function createRemoteProvider(url: string, token?: string): HwProvider {
  const base = url.replace(/\/$/, "");
  return {
    async collect(_run: Runner): Promise<Partial<Metrics>> {
      try {
        const headers: Record<string, string> = {};
        if (token) headers.Authorization = `Bearer ${token}`;
        const res = await fetch(`${base}/metrics`, { headers, signal: AbortSignal.timeout(4000) });
        if (!res.ok) return {};
        const j = (await res.json()) as Record<string, unknown>;
        // Drop daemon envelope fields; keep only Metrics keys.
        const { v: _v, ts: _ts, error: _e, ...rest } = j;
        return rest as Partial<Metrics>;
      } catch {
        return {};
      }
    },
  };
}
