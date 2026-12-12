import type { Runner, Metrics, ServerProvider } from "../types.ts";
import { countConnections } from "../connections.ts";
import { promValue } from "./prom.ts";

/**
 * Hugging Face Text Generation Inference (TGI) provider.
 *
 * Endpoints (TGI, default port 80/3000):
 *   GET /info    -> { model_id, ... }
 *   GET /metrics -> Prometheus text with:
 *        tgi_slot_usage            KV/token-slot usage, 0..1
 *        tgi_queue_size            requests waiting in queue
 *        tgi_batch_current_size    requests currently in the batch
 *
 * TGI reports KV as a fraction, so this fills kvUsagePct (like vLLM).
 */
export function createTgiServer(host: string, port: number): ServerProvider {
  const base = `http://${host}:${port}`;
  return {
    async collect(run: Runner): Promise<Partial<Metrics>> {
      const out: Partial<Metrics> = {};
      try {
        const r = await fetch(`${base}/info`, { signal: AbortSignal.timeout(2000) });
        if (r.ok) {
          const j = (await r.json()) as any;
          const id = j?.model_id || j?.model?.model_id || j?.model?.path;
          if (id) {
            out.defaultModel = String(id);
            out.modelLoaded = 1;
            out.modelTotal = 1;
          }
        }
      } catch {
        /* starting */
      }
      try {
        const r = await fetch(`${base}/metrics`, { signal: AbortSignal.timeout(2000) });
        if (r.ok) {
          const t = await r.text();
          const kv = promValue(t, "tgi_slot_usage");
          if (kv != null) out.kvUsagePct = kv * 100;
          const q = promValue(t, "tgi_queue_size");
          const cur = promValue(t, "tgi_batch_current_size");
          if (cur != null) out.activeRequests = cur;
          if (q != null) out.queuedRequests = q;
        }
      } catch {
        /* metrics may be disabled */
      }
      if (out.activeRequests == null && out.queuedRequests == null) out.connections = await countConnections(run, port);
      return out;
    },
  };
}
