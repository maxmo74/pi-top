/**
 * pi-top — cross-platform hardware + LLM-server resource monitor for Pi.
 *
 * UI:
 *   - Footer: one compact status line (always visible).
 *   - Detail panel: toggleable with /pi-top (hidden by default).
 *   - Alerts: toast notifications on threshold crossings (deduplicated).
 *   - Setup notice: tells the user what to install/configure when a source is
 *     missing (shown on session start / reload; full matrix via /pi-top-doctor).
 *
 * Sources are auto-detected at session start via pluggable providers:
 *   - macOS  -> macmon (CPU/RAM/swap/GPU)
 *   - Linux  -> /proc (CPU/RAM/swap) + nvidia-smi (GPU)
 *   - Server -> oMLX /health, vLLM /metrics + /v1/models, llama.cpp /props + /metrics
 *
 * Configure with env vars (see README): PI_TOP_HOST, PI_TOP_PORT, PI_TOP_SERVER,
 * PI_TOP_INTERVAL, PI_TOP_RAM_WARN, PI_TOP_RAM_CRIT, PI_TOP_SWAP_WARN_MB,
 * PI_TOP_GPU_MEM_WARN, PI_TOP_KV_WARN.
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  type Capabilities,
  type HwProvider,
  type Metrics,
  type Runner,
  type ServerProvider,
} from "./types.ts";
import { toolExists } from "./detect.ts";
import { createMacmonHw } from "./providers/hw-mac.ts";
import { createLinuxHw } from "./providers/hw-linux.ts";
import { detectAmd } from "./providers/gpu-amd.ts";
import { createDiscovery } from "./providers/server-discovery.ts";
import { type ServerKind } from "./providers/server-select.ts";
import { createPrometheusHw } from "./providers/hw-prometheus.ts";
import { createRemoteProvider } from "./providers/hw-remote.ts";
import { evaluateRequirements, setupNotice } from "./requirements.ts";

interface Config {
  host: string;
  port?: number;
  server: ServerKind;
  intervalMs: number;
  ramWarn: number;
  ramCrit: number;
  swapWarnMB: number;
  gpuMemWarn: number;
  kvWarn: number;
  tempUnit: "c" | "f";
  promUrl: string;
  promToken?: string;
  promInstance: string;
  remoteUrl: string;
  remoteToken?: string;
}

function envNum(name: string, def: number): number {
  const raw = process.env[name];
  const n = raw !== undefined && raw !== "" ? Number(raw) : NaN;
  return Number.isFinite(n) ? n : def;
}

function envServer(name: string): ServerKind {
  const v = (process.env[name] || "auto").toLowerCase();
  if (v === "llama") return "llamacpp";
  if (v === "text-generation" || v === "hf") return "tgi";
  const valid: ServerKind[] = ["omlx", "vllm", "llamacpp", "ollama", "tgi", "openai", "auto"];
  return (valid as string[]).includes(v) ? (v as ServerKind) : "auto";
}

function loadConfig(): Config {
  return {
    host: process.env.PI_TOP_HOST || "localhost",
    port: process.env.PI_TOP_PORT ? envNum("PI_TOP_PORT", 18971) : undefined,
    server: envServer("PI_TOP_SERVER"),
    intervalMs: envNum("PI_TOP_INTERVAL", 5000),
    ramWarn: envNum("PI_TOP_RAM_WARN", 85),
    ramCrit: envNum("PI_TOP_RAM_CRIT", 93),
    swapWarnMB: envNum("PI_TOP_SWAP_WARN_MB", 2048),
    gpuMemWarn: envNum("PI_TOP_GPU_MEM_WARN", 92),
    kvWarn: envNum("PI_TOP_KV_WARN", 90),
    tempUnit: ["f", "°f", "f", "fahrenheit", "fahr"].includes((process.env.PI_TOP_TEMP_UNIT || "").trim().toLowerCase()) ? "f" : "c",
    promUrl: (process.env.PI_TOP_PROM_URL || "").replace(/\/$/, ""),
    promToken: process.env.PI_TOP_PROM_TOKEN || undefined,
    promInstance: process.env.PI_TOP_PROM_INSTANCE || "",
    remoteUrl: (process.env.PI_TOP_REMOTE || "").replace(/\/$/, ""),
    remoteToken: process.env.PI_TOP_REMOTE_TOKEN || undefined,
  };
}

function shortModel(name: string): string {
  return name
    .replace(/-oQ\d+e(-mtp)?$/i, "")
    .replace(/-Q\d(\.\d)?(-[A-Za-z]\d+B)?(-mtp)?$/i, "")
    .replace(/-Flash-Next|-Flash/i, "");
}

export default function (pi: ExtensionAPI) {
  const cfg = loadConfig();

  let pending: Promise<void> | undefined;
  let stale = false;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;
  let prevAlert = "";
  // Latest sample holds ONLY the fields a source actually reported; absent
  // fields stay undefined and render as "—" (never a misleading 0).
  let metrics: Partial<Metrics> | null = null;
  let widgetVisible = false;

  let hw: HwProvider | null = null;
  let server: ServerProvider | null = null;
  const caps: Capabilities = { system: false, gpu: false, server: false, os: "unknown" };

  const run: Runner = (cmd, args, opts) => pi.exec(cmd, args, opts ?? {});

  const discovery = createDiscovery(cfg.host, cfg.port ?? (cfg.promUrl ? 18971 : undefined), cfg.server);
  const stop = () => {
    generation++;
    pending = undefined;
    stale = false;
    metrics = null;
    prevAlert = "";
    if (timeout) clearTimeout(timeout);
    timeout = undefined;
  };

  async function detect(force = false): Promise<void> {
    const gen = generation;
    const result = await probeSources(force);
    if (gen !== generation) return;
    hw = result.hw;
    server = result.server;
    Object.assign(caps, result.caps);
  }

  async function probeSources(force: boolean) {
    let hw: HwProvider | null = null;
    let server: ServerProvider | null = null;
    const caps: Capabilities = { system: false, gpu: false, server: false, os: "unknown" };
    const platform = process.platform;
    caps.os = platform === "darwin" ? "darwin" : platform === "linux" ? "linux" : "unknown";

    if (cfg.remoteUrl) {
      // Remote mode: a pi-top daemon on the GPU host serves hw + server in one JSON.
      const remote = createRemoteProvider(cfg.remoteUrl, cfg.remoteToken);
      const probe = await remote.collect(run);
      hw = remote;
      server = null; // daemon response already carries server fields
      caps.system = "cpuUtil" in probe || "ramTotalGB" in probe;
      caps.gpu = "gpuUtil" in probe || "gpuMemTotalGB" in probe;
      caps.server = "defaultModel" in probe || "connections" in probe || "activeRequests" in probe || "queuedRequests" in probe;
      return { hw, server, caps };
    }

    if (cfg.promUrl) {
      // Remote mode: read hardware from an existing Prometheus instead of local tools.
      const prom = createPrometheusHw({ url: cfg.promUrl, token: cfg.promToken, instance: cfg.promInstance });
      const probe = await prom.collect(run);
      hw = prom;
      caps.system = "cpuUtil" in probe || "ramTotalGB" in probe;
      caps.gpu = "gpuUtil" in probe || "gpuMemTotalGB" in probe;
    } else if (caps.os === "darwin") {
      if (await toolExists(run, "macmon")) {
        hw = createMacmonHw();
        caps.system = true;
        caps.gpu = true;
      }
    } else if (caps.os === "linux") {
      const hasNv = await toolExists(run, "nvidia-smi");
      const hasAmd = hasNv ? false : await detectAmd(run);
      hw = createLinuxHw(hasNv, hasAmd);
      caps.system = true;
      caps.gpu = hasNv || hasAmd;
    }

    server = await discovery.resolve(force);
    caps.server = !!server;
    return { hw, server, caps };
  }

  /** KV cache readout: GB-free (oMLX-style) or percent (vLLM-style), else null. */
  function kvLabel(m: Partial<Metrics>): string | null {
    if (m.ceilingGB != null && m.ceilingGB > 0 && m.modelMemGB != null) return `KV ~${(m.ceilingGB - m.modelMemGB).toFixed(0)} GB free`;
    if (m.kvUsagePct != null) return `KV ${m.kvUsagePct.toFixed(0)}%`;
    return null;
  }

  // "—" for anything the last sample did not report; never a fake 0.
  const fmt = (v: number | undefined, digits = 0): string =>
    v != null && Number.isFinite(v) ? v.toFixed(digits) : "—";

  // GPU temperature in the configured unit. Metrics are always stored in °C.
  const fmtTemp = (v: number | undefined, compact = false): string => {
    if (v == null || !Number.isFinite(v)) return "—";
    const n = Math.round(cfg.tempUnit === "f" ? (v * 9) / 5 + 32 : v);
    if (compact) return cfg.tempUnit === "f" ? `${n}°F` : `${n}°`;
    return `${n}°${cfg.tempUnit === "f" ? "F" : "C"}`;
  };

  function powerLabel(m: Partial<Metrics>): string | null {
    if (m.systemPowerW != null && m.systemPowerW > 0) return `Mac ${m.systemPowerW.toFixed(1)}W`;
    if (m.gpuPowerW != null && m.gpuPowerW > 0) return `GPU ${m.gpuPowerW.toFixed(m.gpuPowerW < 1 ? 2 : 0)}W`;
    return null;
  }

  // Evaluates only fields the sample actually reported. Returns "unknown" when
  // nothing could be assessed, so a vanished sensor never clears a live alert.
  function alert(m: Partial<Metrics>): { level: "ok" | "warn" | "crit" | "unknown"; reason: string } {
    if (caps.system && m.ramPressurePct != null) {
      if (m.ramPressurePct >= cfg.ramCrit) return { level: "crit", reason: `RAM ${m.ramPressurePct}%` };
    }
    if (caps.system && m.swapUsedMB != null && m.swapUsedMB >= cfg.swapWarnMB)
      return { level: "crit", reason: `Swap ${m.swapUsedMB.toFixed(0)} MB` };
    if (caps.system && m.ramPressurePct != null && m.ramPressurePct >= cfg.ramWarn)
      return { level: "warn", reason: `RAM ${m.ramPressurePct}%` };
    if (caps.gpu && m.gpuMemTotalGB && m.gpuMemUsedGB != null && (m.gpuMemUsedGB / m.gpuMemTotalGB) * 100 >= cfg.gpuMemWarn)
      return { level: "warn", reason: `GPU mem ${m.gpuMemUsedGB.toFixed(0)}/${m.gpuMemTotalGB.toFixed(0)} GB` };
    if (m.kvUsagePct != null && m.kvUsagePct >= cfg.kvWarn)
      return { level: "warn", reason: `KV cache ${m.kvUsagePct.toFixed(0)}%` };
    // None fired. Only claim "ok" if we could actually see the sensors we rely
    // on; a missing RAM/GPU reading is "unknown", not a healthy "ok".
    const required = (!caps.system || m.ramPressurePct != null) && (!caps.gpu || m.gpuMemTotalGB != null);
    return required ? { level: "ok", reason: "" } : { level: "unknown", reason: "" };
  }

  const ICON = { crit: "🔴", warn: "🟡", ok: "🟢", unknown: "⚪" } as const;

  function activity(m: Partial<Metrics>): string {
    const counts = [m.activeRequests != null && `${m.activeRequests} active`, m.queuedRequests != null && `${m.queuedRequests} queued`].filter(Boolean);
    return counts.length ? counts.join(" / ") : `${m.connections ?? 0} client proc.`;
  }

  function modelLabel(m: Partial<Metrics>): string {
    const name = m.defaultModel ? shortModel(m.defaultModel) : "—";
    const count = m.availableModels != null ? ` (${m.availableModels} available)` : m.modelTotal && m.modelTotal > 1 ? ` (${m.modelLoaded}/${m.modelTotal})` : "";
    return `${name}${count}`;
  }

  function formatFooter(m: Partial<Metrics>): string {
    const a = alert(m);
    const parts: string[] = [ICON[a.level]];
    if (caps.system) parts.push(`CPU ${fmt(m.cpuUtil)}%`);
    if (caps.gpu) parts.push(`GPU ${fmt(m.gpuUtil)}%`);
    if (caps.system) parts.push(`RAM ${fmt(m.ramPressurePct)}%`);
    if (caps.gpu && m.gpuMemTotalGB) parts.push(`${fmt(m.gpuMemUsedGB)}/${fmt(m.gpuMemTotalGB)}G`);
    if (caps.gpu && m.gpuTempC) parts.push(fmtTemp(m.gpuTempC, true));
    const power = powerLabel(m);
    if (power) parts.push(power);
    if (caps.server) parts.push(activity(m));
    return parts.join(" │ ");
  }

  function formatWidget(m: Partial<Metrics>): string[] {
    const lines: string[] = [];
    if (caps.server) {
      const kv = kvLabel(m);
      lines.push(` Server: ${modelLabel(m)} │ ${activity(m)}${kv ? ` │ ${kv}` : ""}`);
    }
    if (caps.system) {
      lines.push(
        ` CPU ${fmt(m.cpuUtil)}% │ RAM ${fmt(m.ramUsedGB)}/${fmt(m.ramTotalGB)} GB (${fmt(m.ramPressurePct)}%) │ swap ${fmt(m.swapUsedMB)} MB`,
      );
    }
    if (caps.gpu) {
      const power = powerLabel(m);
      lines.push(
        ` GPU ${fmt(m.gpuUtil)}% │ ${fmt(m.gpuMemUsedGB)}/${fmt(m.gpuMemTotalGB)} GB${power ? ` │ ${power}` : ""} │ ${fmtTemp(m.gpuTempC)}`,
      );
    }
    const a = alert(m);
    if (a.level === "crit" || a.level === "warn") lines.push(` ⚠ ${a.level === "crit" ? "CRITICAL" : "WARNING"}: ${a.reason}`);
    return stale ? ["Stale — showing last sample", ...lines] : lines;
  }

  function tick(ctx: ExtensionContext, gen: number): Promise<void> {
    return pending ??= sample(ctx, gen).finally(() => { if (gen === generation) pending = undefined; });
  }

  async function sample(ctx: ExtensionContext, gen: number): Promise<void> {
    if (!cfg.remoteUrl && !server) {
      const found = await discovery.resolve();
      if (gen !== generation) return;
      server = found;
      caps.server = !!server;
    }
    const [hwPart, serverPart] = await Promise.all([
      hw ? hw.collect(run).catch(() => ({})) : Promise.resolve({}),
      server ? server.collect(run).catch(() => ({})) : Promise.resolve({}),
    ]);

    if (gen !== generation) return; // session was replaced during await

    if (cfg.remoteUrl && Object.keys(hwPart).length) {
      // Monotonic: a partial poll must not flicker a previously-seen source off.
      caps.server = caps.server || ['defaultModel','connections','activeRequests','queuedRequests'].some(k => k in hwPart);
      caps.system = caps.system || 'cpuUtil' in hwPart || 'ramTotalGB' in hwPart;
      caps.gpu = caps.gpu || 'gpuUtil' in hwPart || 'gpuMemTotalGB' in hwPart;
    }
    // Stale only when literally nothing came back; partial samples render with
    // "—" for the missing fields rather than blanking the whole line.
    stale = !Object.keys(hwPart).length && !Object.keys(serverPart).length;
    if (stale) {
      if (ctx.hasUI) {
        ctx.ui.setStatus("pi-top", "⚪ pi-top: source unavailable");
        if (widgetVisible && metrics) ctx.ui.setWidget("pi-top", formatWidget(metrics));
      }
      return; // Preserve last sample and alert state until a source recovers.
    }
    const m: Partial<Metrics> = { ...hwPart, ...serverPart };
    metrics = m;

    // Guard against a stale ctx that went invalid between the check and here.
    try {
      if (ctx.hasUI) {
        ctx.ui.setStatus("pi-top", formatFooter(m));
        if (widgetVisible) ctx.ui.setWidget("pi-top", formatWidget(m));
      }
      const a = alert(m);
      // "unknown" (no assessable field) leaves the prior alert state untouched.
      if (a.level !== "unknown") {
        const key = `${a.level}:${a.reason.split(/ \d/)[0]}`;
        if (a.level !== "ok" && key !== prevAlert) {
          const msg = a.level === "crit" ? `🔴 ${a.reason} — resource critical` : `🟡 ${a.reason}`;
          ctx.ui.notify(msg, a.level === "crit" ? "error" : "warning");
        }
        prevAlert = a.level === "ok" ? "" : key;
      }
    } catch {
      // ctx became stale — ignore this tick
    }
  }

  pi.on("session_start", async (_event, ctx) => {
    stop();
    if (ctx.mode !== "tui") return;

    const gen = generation;
    await detect();
    if (gen !== generation) return;

    // Tell the user exactly what is missing / how to make pi-top useful.
    if (ctx.hasUI) {
      const notice = setupNotice(evaluateRequirements(caps, cfg));
      if (notice) ctx.ui.notify(notice, "warning");
    }

    const schedule = (delay: number) => {
      timeout = setTimeout(async () => {
        try { await tick(ctx, gen); } finally { if (generation === gen) schedule(Math.max(250, cfg.intervalMs)); }
      }, delay);
      timeout.unref?.();
    };
    schedule(1000);
  });

  pi.on("session_shutdown", () => {
    stop();
    widgetVisible = false;
  });

  pi.registerCommand("pi-top", {
    description: "Toggle the pi-top resource detail panel",
    handler: async (_args, ctx) => {
      if (!metrics) {
        ctx.ui.notify("No metrics yet — wait a few seconds.", "warning");
        return;
      }
      widgetVisible = !widgetVisible;
      if (widgetVisible) {
        ctx.ui.setWidget("pi-top", formatWidget(metrics));
        ctx.ui.notify("pi-top detail panel shown. Run /pi-top again to hide.", "info");
      } else {
        ctx.ui.setWidget("pi-top", undefined);
        ctx.ui.notify("pi-top detail panel hidden.", "info");
      }
    },
  });

  pi.registerCommand("pi-top-status", {
    description: "Print a full pi-top resource report",
    handler: async (_args, ctx) => {
      const gen = generation;
      await tick(ctx, gen);
      if (generation !== gen) return;
      if (!metrics) {
        ctx.ui.notify("No metrics collected — are the monitor tools running? Try /pi-top-doctor.", "warning");
        return;
      }
      const m = metrics;
      const a = alert(m);
      const lines: string[] = [`pi-top (${caps.os}${caps.gpu ? " + gpu" : ""}${caps.server ? " + server" : ""})`];
      if (caps.system) {
        lines.push(
          `CPU: ${fmt(m.cpuUtil, 1)}% │ RAM: ${fmt(m.ramUsedGB, 1)}/${fmt(m.ramTotalGB)} GB (${fmt(m.ramPressurePct)}%) │ Swap: ${fmt(m.swapUsedMB)} MB`,
        );
      }
      if (caps.gpu) {
        const power = powerLabel(m);
        lines.push(
          `GPU: ${fmt(m.gpuUtil, 1)}% │ ${fmt(m.gpuMemUsedGB, 1)}/${fmt(m.gpuMemTotalGB, 1)} GB${power ? ` │ ${power}` : ""} │ ${fmtTemp(m.gpuTempC)}`,
        );
      }
      if (caps.server) {
        const kv = kvLabel(m);
        lines.push(`Model: ${modelLabel(m)} │ ${activity(m)}${kv ? ` │ ${kv}` : ""}`);
      }
      if (stale) lines.unshift("Stale — showing last sample");
      lines.push(`Last sample status: ${a.level === "ok" ? "✓ OK" : a.level === "unknown" ? "— no assessable metric" : `⚠ ${a.reason}`}`);
      ctx.ui.notify(lines.join("\n"), "info");
    },
  });

  pi.registerCommand("pi-top-doctor", {
    description: "Diagnose pi-top: detected sources, config, and what to install",
    handler: async (_args, ctx) => {
      await detect(true); // re-probe live
      const reqs = evaluateRequirements(caps, cfg);
      const lines: string[] = [`pi-top doctor (os: ${caps.os})`, "Sources:"];
      if (!cfg.remoteUrl) lines.push(`Server discovery: ${discovery.describe() || 'no match'}; pin with PI_TOP_SERVER and PI_TOP_PORT.`);
      for (const r of reqs) {
        const mark = r.present ? "✓" : r.required ? "✗" : "·";
        lines.push(`  ${mark} ${r.label}${!r.present && r.hint ? `\n      → ${r.hint}` : ""}`);
      }
      lines.push(
        `Config: server=${cfg.server} host=${cfg.host} port=${cfg.port ?? 'auto'} interval=${cfg.intervalMs}ms`,
      );
      if (cfg.remoteUrl) {
        lines.push(`Scope: REMOTE via pi-top daemon (${cfg.remoteUrl}).`);
        try {
          const response = await fetch(`${cfg.remoteUrl}/discovery`, { redirect: 'error', signal: AbortSignal.timeout(5000), headers: cfg.remoteToken ? {Authorization: `Bearer ${cfg.remoteToken}`} : {} });
          if (response.ok) lines.push(`Server discovery (daemon): ${(await response.json()).endpoints || 'no match'}; pin on the daemon with --server and --server-port.`);
        } catch { /* older or offline daemon */ }
      } else if (cfg.promUrl) {
        lines.push(`Scope: REMOTE hardware via Prometheus (${cfg.promUrl}${cfg.promInstance ? `, instance=~"${cfg.promInstance}"` : ""}).`);
      } else {
        lines.push(
          `Scope: pi-top reads THIS host's hardware (where Pi runs). For a remote GPU host use PI_TOP_PROM_URL (Prometheus) or PI_TOP_HOST for the server — see README.`,
        );
      }
      lines.push(
        `Alerts: RAM ${cfg.ramWarn}/${cfg.ramCrit}%  swap ${cfg.swapWarnMB}MB  GPUmem ${cfg.gpuMemWarn}%  KV ${cfg.kvWarn}%`,
      );
      const anySource = caps.system || caps.gpu || caps.server;
      lines.push(anySource ? "Status: monitoring active." : "Status: nothing to monitor yet — see hints above.");
      ctx.ui.notify(lines.join("\n"), anySource ? "info" : "warning");
    },
  });
}
