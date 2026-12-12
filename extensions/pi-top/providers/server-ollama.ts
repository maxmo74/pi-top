import type { Runner, Metrics, ServerProvider } from "../types.ts";
import { countConnections } from "../connections.ts";

/**
 * Ollama server provider.
 *
 * Endpoints (Ollama, default port 11434):
 *   GET /api/ps    -> { models: [{ name, model, size, size_vram, ... }] }  (loaded now)
 *   GET /api/tags  -> { models: [{ name, model, size, ... }] }             (available)
 *   GET /api/version -> { version }                                        (signature)
 *
 * Ollama exposes no KV-cache metric, so this fills the oMLX-style model fields:
 * modelLoaded = models in memory, modelTotal = models on disk, modelMemGB =
 * sum of size_vram (VRAM footprint; falls back to size). connections = client
 * sockets on the port.
 */
export function createOllamaServer(host: string, port: number): ServerProvider {
  const base = `http://${host}:${port}`;
  return {
    async collect(run: Runner): Promise<Partial<Metrics>> {
      const out: Partial<Metrics> = {};
      try {
        const r = await fetch(`${base}/api/ps`, { signal: AbortSignal.timeout(2500) });
        if (r.ok) {
          const j = (await r.json()) as any;
          const models = Array.isArray(j?.models) ? j.models : [];
          out.modelLoaded = models.length;
          if (models[0]?.name) out.defaultModel = String(models[0].name);
          out.modelMemGB =
            models.reduce((s: number, m: any) => s + (m?.size_vram ?? m?.size ?? 0), 0) / 2 ** 30;
        }
      } catch {
        /* server may be starting */
      }
      try {
        const r = await fetch(`${base}/api/tags`, { signal: AbortSignal.timeout(2500) });
        if (r.ok) {
          const j = (await r.json()) as any;
          out.modelTotal = Array.isArray(j?.models) ? j.models.length : 0;
        }
      } catch {
        /* ignore */
      }
      out.connections = await countConnections(run, port);
      return out;
    },
  };
}
