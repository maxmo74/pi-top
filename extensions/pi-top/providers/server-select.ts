import type { ServerProvider } from "../types.ts";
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

/** A concrete server type (excludes "auto"). */
export type SpecificKind = Exclude<ServerKind, "auto">;

/** Probe a URL and run `test` on the response body. */
async function probe(url: string, test: (body: string) => boolean): Promise<boolean> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(2000), redirect: "error" });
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

// One probe per concrete kind. The search ORDER lives in server-discovery.ts,
// not here — this file only answers "does host:port match this kind?".
const probes: Record<
  SpecificKind,
  { path: string; test: (t: string) => boolean; make: (h: string, p: number) => ServerProvider }
> = {
  omlx: { path: "/health", test: looksOmlx, make: createOmlxServer },
  vllm: { path: "/metrics", test: looksVllm, make: createVllmServer },
  tgi: { path: "/metrics", test: looksTgi, make: createTgiServer },
  llamacpp: { path: "/props", test: looksLlama, make: createLlamaCppServer },
  ollama: { path: "/api/version", test: looksOllama, make: createOllamaServer },
  openai: { path: "/v1/models", test: looksOpenai, make: createOpenaiServer },
};

/**
 * Return a provider for `kind` only if `host:port` responds with that server's
 * signature; otherwise null. Callers that want to search multiple kinds/ports
 * (see server-discovery.ts) call this once per candidate.
 */
export async function detectServerProvider(
  host: string,
  port: number,
  kind: SpecificKind,
): Promise<ServerProvider | null> {
  if (host === "::1") host = "[::1]";
  const p = probes[kind];
  return (await probe(`http://${host}:${port}${p.path}`, p.test)) ? p.make(host, port) : null;
}
