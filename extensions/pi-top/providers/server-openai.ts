import type { Runner, Metrics, ServerProvider } from "../types.ts";
import { countConnections } from "../connections.ts";

/**
 * Generic OpenAI-compatible provider — a catch-all for any server that exposes
 * the standard `GET /v1/models` (LM Studio, MLC-LLM, text-generation-webui's
 * OpenAI server, Triton, Triton-like gateways, etc.).
 *
 * It can only report model id(s) + connection count (no KV/mem metrics are
 * standardised across these servers), so it is selected LAST in auto-detect and
 * never shadows the specific providers. Also acts as graceful fallback when a
 * vLLM/llama.cpp server has its /metrics disabled — you still see the model.
 */
export function createOpenaiServer(host: string, port: number): ServerProvider {
  const base = `http://${host}:${port}`;
  return {
    async collect(run: Runner): Promise<Partial<Metrics>> {
      const out: Partial<Metrics> = {};
      try {
        const r = await fetch(`${base}/v1/models`, { signal: AbortSignal.timeout(2000) });
        if (r.ok) {
          const j = (await r.json()) as any;
          const ids = Array.isArray(j?.data)
            ? j.data.map((m: any) => m?.id).filter(Boolean)
            : [];
          if (ids.length) {
            out.defaultModel = String(ids[0]);
            out.modelLoaded = ids.length;
            out.modelTotal = ids.length;
          }
        }
      } catch {
        /* starting */
      }
      out.connections = await countConnections(run, port);
      return out;
    },
  };
}
