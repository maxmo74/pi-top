import type { Capabilities } from "./types.ts";
import type { ServerKind } from "./providers/server-select.ts";

export interface Requirement {
  key: string;
  label: string;
  present: boolean;
  /** Whether this source is essential for pi-top to be useful at all. */
  required: boolean;
  /** Actionable install/config hint when `present` is false. */
  hint?: string;
}

/**
 * Build the requirement matrix for the current platform + config. Used both by
 * the session-start setup notice and the /pi-top-doctor command so the user is
 * always told exactly what to install or configure.
 */
export function evaluateRequirements(
  caps: Capabilities,
  cfg: { host: string; port?: number; server: ServerKind; promUrl?: string; remoteUrl?: string; sharedActive?: boolean; sharedPort?: number },
): Requirement[] {
  const reqs: Requirement[] = [];

  if (cfg.sharedActive) {
    // Shared mode: one local daemon serves every Pi process on this host.
    reqs.push({
      key: "shared",
      label: `Hardware (shared pi-top daemon @ http://127.0.0.1:${cfg.sharedPort ?? 8799})`,
      present: caps.system || caps.gpu,
      required: true,
      hint: "shared daemon did not start — check the port is free, or set PI_TOP_SHARED=off to read hardware locally",
    });
    reqs.push({
      key: "server",
      label: "Server (reported by shared daemon)",
      present: caps.server,
      required: false,
      hint: "start your model server on this host",
    });
    return reqs;
  }

  if (cfg.remoteUrl) {
    // Remote mode: a pi-top daemon on the GPU host provides everything.
    reqs.push({
      key: "daemon",
      label: `Hardware (pi-top daemon @ ${cfg.remoteUrl})`,
      present: caps.system || caps.gpu,
      required: true,
      hint: "start it on the GPU host: `pi-top serve` (or npx @maxmo74/pi-top serve), and check PI_TOP_REMOTE",
    });
    reqs.push({
      key: "server",
      label: "Server (reported by daemon)",
      present: caps.server,
      required: false,
      hint: "start your model server on the GPU host, or pass --server/--server-port to the daemon",
    });
    return reqs;
  }

  if (cfg.promUrl) {
    // Remote mode: hardware comes from Prometheus, not local tools.
    reqs.push({
      key: "prometheus",
      label: `Hardware (Prometheus @ ${cfg.promUrl})`,
      present: caps.system || caps.gpu,
      required: true,
      hint: "check PI_TOP_PROM_URL and that Prometheus scrapes node_exporter / DCGM / macmon on the GPU host",
    });
  } else if (caps.os === "darwin") {
    reqs.push({
      key: "macmon",
      label: "CPU / RAM / GPU (macmon)",
      present: caps.system && caps.gpu,
      required: true,
      hint: "brew install macmon",
    });
  } else if (caps.os === "linux") {
    reqs.push({
      key: "proc",
      label: "CPU / RAM (procfs)",
      present: caps.system,
      required: true,
      hint: "reading /proc failed — pi-top needs a standard Linux /proc",
    });
    reqs.push({
      key: "gpu",
      label: "GPU (nvidia-smi / amdgpu)",
      present: caps.gpu,
      required: false,
      hint: "NVIDIA: install the driver (nvidia-smi on PATH). AMD: amdgpu driver exposes /sys/class/drm (works for ROCm and Vulkan); rocm-smi optional as fallback",
    });
  } else {
    reqs.push({
      key: "os",
      label: `Platform (${caps.os})`,
      present: false,
      required: true,
      hint: "pi-top currently supports macOS (Apple Silicon) and Linux",
    });
  }

  const serverLabel =
    cfg.server === "vllm" ? "vLLM"
    : cfg.server === "llamacpp" ? "llama.cpp"
    : cfg.server === "omlx" ? "oMLX"
    : cfg.server === "ollama" ? "Ollama"
    : cfg.server === "tgi" ? "TGI"
    : cfg.server === "openai" ? "OpenAI-compatible"
    : "LLM server";
  reqs.push({
    key: "server",
    label: `Server (${serverLabel} @ ${cfg.host}:${cfg.port ?? (cfg.promUrl ? 18971 : 'auto')})`,
    present: caps.server,
    required: false,
    hint: `start your model server (${serverLabel}), or set PI_TOP_SERVER / PI_TOP_PORT (omlx:18971, vllm:8000, llama.cpp:8080)`,
  });

  return reqs;
}

/** One-line setup summary; returns null when everything essential is present. */
export function setupNotice(reqs: Requirement[]): string | null {
  const missingRequired = reqs.filter((r) => r.required && !r.present);
  const missingOptional = reqs.filter((r) => !r.required && !r.present);

  if (missingRequired.length === 0 && missingOptional.length === 0) return null;

  const lines: string[] = ["pi-top setup:"];
  for (const r of reqs) {
    if (r.present) {
      lines.push(`  ok   ${r.label}`);
    } else {
      const tag = r.required ? "MISSING" : "optional";
      lines.push(`  ${tag} ${r.label}${r.hint ? ` — ${r.hint}` : ""}`);
    }
  }
  return lines.join("\n");
}
