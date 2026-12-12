import type { Runner, ServerProvider } from "../types.ts";
import { createOmlxServer } from "./server-omlx.ts";
import { createVllmServer } from "./server-vllm.ts";
import { createLlamaCppServer } from "./server-llamacpp.ts";

export type ServerKind = "omlx" | "vllm" | "llamacpp" | "auto";

/** Probe a URL and run `test` on the response body. */
async function probe(url: string, test: (body: string) => boolean): Promise<boolean> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
    if (!res.ok) return false;
    return test(await res.text());
  } catch {
    return false;
  }
}

const looksOmlx = (t: string) => t.includes("engine_pool");
const looksVllm = (t: string) => t.includes("vllm:") || t.includes("vllm_");
const looksLlama = (t: string) =>
  t.includes("model_alias") || t.includes("model_path") || t.includes("total_slots");

/**
 * Pick a server provider.
 *
 * - Explicit kind ("omlx" | "vllm" | "llamacpp"): probe that server's signature
 *   on host:port; use it only if it responds with the expected shape.
 * - "auto": try omlx, then vllm, then llama.cpp, first signature wins.
 *
 * Returns null if nothing matching is reachable.
 */
export async function detectServerProvider(
  _run: Runner,
  host: string,
  port: number,
  kind: ServerKind,
): Promise<ServerProvider | null> {
  const base = `http://${host}:${port}`;
  const order: ServerKind[] = kind === "auto" ? ["omlx", "vllm", "llamacpp"] : [kind];

  for (const k of order) {
    if (k === "omlx" && (await probe(`${base}/health`, looksOmlx))) return createOmlxServer(host, port);
    if (k === "vllm" && (await probe(`${base}/metrics`, looksVllm))) return createVllmServer(host, port);
    if (k === "llamacpp" && (await probe(`${base}/props`, looksLlama))) return createLlamaCppServer(host, port);
  }
  return null;
}
