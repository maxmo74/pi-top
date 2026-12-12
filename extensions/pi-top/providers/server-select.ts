import type { Runner, ServerProvider } from "../types.ts";
import { createOmlxServer } from "./server-omlx.ts";
import { createVllmServer } from "./server-vllm.ts";
import { createLlamaCppServer } from "./server-llamacpp.ts";
import { createOllamaServer } from "./server-ollama.ts";
import { createTgiServer } from "./server-tgi.ts";
import { createOpenaiServer } from "./server-openai.ts";

export type ServerKind =
  | "omlx"
  | "vllm"
  | "llamacpp"
  | "ollama"
  | "tgi"
  | "openai"
  | "auto";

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
const looksOllama = (t: string) => /"version"\s*:/.test(t);
const looksTgi = (t: string) => t.includes("tgi_");
const looksOpenai = (t: string) => /"object"\s*:\s*"list"/.test(t) || (/"data"\s*:/.test(t) && /"id"/.test(t));

/**
 * Pick a server provider.
 *
 * - Explicit kind: probe that server's signature on host:port; use it only if it
 *   responds with the expected shape.
 * - "auto": probe specific signatures in order (omlx, vllm, tgi, llama.cpp,
 *   ollama), then the generic OpenAI-compatible /v1/models as a last resort, so
 *   the catch-all never shadows a specific server.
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
  const order: ServerKind[] =
    kind === "auto"
      ? ["omlx", "vllm", "tgi", "llamacpp", "ollama", "openai"]
      : [kind];

  for (const k of order) {
    if (k === "omlx" && (await probe(`${base}/health`, looksOmlx))) return createOmlxServer(host, port);
    if (k === "vllm" && (await probe(`${base}/metrics`, looksVllm))) return createVllmServer(host, port);
    if (k === "tgi" && (await probe(`${base}/metrics`, looksTgi))) return createTgiServer(host, port);
    if (k === "llamacpp" && (await probe(`${base}/props`, looksLlama))) return createLlamaCppServer(host, port);
    if (k === "ollama" && (await probe(`${base}/api/version`, looksOllama))) return createOllamaServer(host, port);
    if (k === "openai" && (await probe(`${base}/v1/models`, looksOpenai))) return createOpenaiServer(host, port);
  }
  return null;
}
