import type { Runner, Metrics, ServerProvider } from "../types.ts";
import { countConnections } from "../connections.ts";
import { promValue } from "./prom.ts";

/**
 * llama.cpp (llama-server) provider.
 *
 * Endpoints (llama-server, default port 8080):
 *   GET /props    -> { model_alias, model_path, total_slots, slots: [...] }
 *   GET /metrics  -> Prometheus text with:
 *        llamacpp:requests_processing   requests currently being served
 *        llamacpp:requests_deferred     queued requests
 *
 * llama.cpp does not expose a single clean KV-cache-usage percentage, so
 * `kvUsagePct` is left unset and the UI omits the KV readout for this server.
 */
export function createLlamaCppServer(host: string, port: number): ServerProvider {
  const base = `http://${host}:${port}`;
  return {
    async collect(run: Runner): Promise<Partial<Metrics>> {
      const out: Partial<Metrics> = {};

      try {
        const r = await fetch(`${base}/props`, { signal: AbortSignal.timeout(2000) });
        if (r.ok) {
          const j = (await r.json()) as any;
          const alias = j?.model_alias;
          const path = j?.model_path;
          const fromPath = typeof path === "string" ? path.split("/").pop() : undefined;
          const model = alias || fromPath;
          if (model) {
            out.defaultModel = String(model);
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
          const proc = promValue(t, "llamacpp:requests_processing");
          const deferred = promValue(t, "llamacpp:requests_deferred");
          if (proc != null || deferred != null) {
            if (proc != null) out.activeRequests = proc;
            if (deferred != null) out.queuedRequests = deferred;
          }
        }
      } catch {
        /* metrics may be unavailable */
      }

      if (out.activeRequests == null && out.queuedRequests == null) out.connections = await countConnections(run, port);
      return out;
    },
  };
}
