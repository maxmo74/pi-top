import type { Runner, Metrics, ServerProvider } from "../types.ts";
import { withConnections } from "../connections.ts";

/**
 * oMLX server provider. Reads the /health endpoint for loaded-model info and
 * counts live client connections.
 *
 * /health shape (oMLX):
 *   { default_model, engine_pool: { loaded_count, model_count,
 *     current_model_memory, final_ceiling } }
 *
 * Future servers (vLLM, Ollama, llama.cpp) should implement the same
 * ServerProvider interface and be selected in detect.ts.
 */
export function createOmlxServer(host: string, port: number): ServerProvider {
  const base = `http://${host}:${port}`;
  return {
    async collect(run: Runner): Promise<Partial<Metrics>> {
      const out: Partial<Metrics> = {};
      try {
        const res = await fetch(`${base}/health`, { signal: AbortSignal.timeout(2000) });
        if (res.ok) {
          const h = (await res.json()) as any;
          const ep = h.engine_pool ?? {};
          if (Number.isFinite(ep.loaded_count)) out.modelLoaded = ep.loaded_count;
          if (Number.isFinite(ep.model_count)) out.modelTotal = ep.model_count;
          if (Number.isFinite(ep.current_model_memory)) out.modelMemGB = ep.current_model_memory / 2 ** 30;
          if (Number.isFinite(ep.final_ceiling)) out.ceilingGB = ep.final_ceiling / 2 ** 30;
          out.defaultModel = h.default_model ?? "";
        }
      } catch {
        // server may be mid-restart; leave model fields empty
      }
      return withConnections(out, run, port);
    },
  };
}
