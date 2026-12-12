import type { Runner, Metrics, ServerProvider } from "../types.ts";
import { countConnections } from "../connections.ts";
import { promValue } from "./prom.ts";

/**
 * vLLM server provider.
 *
 * Endpoints (vLLM OpenAI-compatible server, default port 8000):
 *   GET /v1/models  -> { data: [{ id: "<model>" }] }
 *   GET /metrics    -> Prometheus text with:
 *        vllm:gpu_cache_usage_perc      KV cache usage, 0..1
 *        vllm:num_requests_running      requests currently decoding
 *        vllm:num_requests_waiting      queued requests
 *
 * vLLM reports KV cache as a percentage (not GB), so this provider fills
 * `kvUsagePct` instead of the oMLX-style modelMemGB/ceilingGB pair.
 */
export function createVllmServer(host: string, port: number): ServerProvider {
  const base = `http://${host}:${port}`;
  return {
    async collect(run: Runner): Promise<Partial<Metrics>> {
      const out: Partial<Metrics> = {};

      try {
        const r = await fetch(`${base}/v1/models`, { signal: AbortSignal.timeout(2000) });
        if (r.ok) {
          const j = (await r.json()) as any;
          const id = j?.data?.[0]?.id;
          if (id) {
            out.defaultModel = String(id);
            out.modelLoaded = 1;
            out.modelTotal = 1;
          }
        }
      } catch {
        /* server may be starting */
      }

      try {
        const r = await fetch(`${base}/metrics`, { signal: AbortSignal.timeout(2000) });
        if (r.ok) {
          const t = await r.text();
          const kv = promValue(t, "vllm:gpu_cache_usage_perc");
          if (kv != null) out.kvUsagePct = kv * 100;
          const running = promValue(t, "vllm:num_requests_running");
          const waiting = promValue(t, "vllm:num_requests_waiting");
          if (running != null || waiting != null) {
            if (running != null) out.activeRequests = running;
            if (waiting != null) out.queuedRequests = waiting;
          }
        }
      } catch {
        /* metrics may be disabled via --disable-log-requests etc. */
      }

      if (out.activeRequests == null && out.queuedRequests == null) out.connections = await countConnections(run, port);
      return out;
    },
  };
}
