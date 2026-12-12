/**
 * pi-top — cross-platform hardware + LLM-server resource monitor for Pi.
 *
 * UI:
 *   - Footer: one compact status line (always visible).
 *   - Detail panel: toggleable with /pi-top (hidden by default).
 *   - Alerts: toast notifications on threshold crossings (deduplicated).
 *
 * Sources are auto-detected at session start via pluggable providers:
 *   - macOS  -> macmon (CPU/RAM/swap/GPU)
 *   - Linux  -> /proc (CPU/RAM/swap) + nvidia-smi (GPU)
 *   - Server -> oMLX /health (model info + connection count)
 *
 * Configure with env vars (see README): PI_TOP_HOST, PI_TOP_PORT, PI_TOP_SERVER,
 * PI_TOP_INTERVAL, PI_TOP_RAM_WARN, PI_TOP_RAM_CRIT, PI_TOP_SWAP_WARN_MB,
 * PI_TOP_GPU_MEM_WARN.
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  emptyMetrics,
  type Capabilities,
  type HwProvider,
  type Metrics,
  type Runner,
  type ServerProvider,
} from "./types.ts";
import { httpReachable, toolExists } from "./detect.ts";
import { createMacmonHw } from "./providers/hw-mac.ts";
import { createLinuxHw } from "./providers/hw-linux.ts";
import { createOmlxServer } from "./providers/server-omlx.ts";

interface Config {
  host: string;
  port: number;
  server: string;
  intervalMs: number;
  ramWarn: number;
  ramCrit: number;
  swapWarnMB: number;
  gpuMemWarn: number;
}

function envNum(name: string, def: number): number {
  const raw = process.env[name];
  const n = raw !== undefined && raw !== "" ? Number(raw) : NaN;
  return Number.isFinite(n) ? n : def;
}

function loadConfig(): Config {
  return {
    host: process.env.PI_TOP_HOST || "localhost",
    port: envNum("PI_TOP_PORT", 18971),
    server: (process.env.PI_TOP_SERVER || "omlx").toLowerCase(),
    intervalMs: envNum("PI_TOP_INTERVAL", 5000),
    ramWarn: envNum("PI_TOP_RAM_WARN", 85),
    ramCrit: envNum("PI_TOP_RAM_CRIT", 93),
    swapWarnMB: envNum("PI_TOP_SWAP_WARN_MB", 2048),
    gpuMemWarn: envNum("PI_TOP_GPU_MEM_WARN", 92),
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

  let timer: ReturnType<typeof setInterval> | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;
  let prevAlert = "";
  let metrics: Metrics | null = null;
  let widgetVisible = false;

  let hw: HwProvider | null = null;
  let server: ServerProvider | null = null;
  const caps: Capabilities = { system: false, gpu: false, server: false, os: "unknown" };

  const run: Runner = (cmd, args, opts) => pi.exec(cmd, args, opts ?? {});

  const stop = () => {
    generation++;
    if (timer) clearInterval(timer);
    if (timeout) clearTimeout(timeout);
    timer = undefined;
    timeout = undefined;
  };

  async function detect(): Promise<void> {
    const platform = process.platform;
    caps.os = platform === "darwin" ? "darwin" : platform === "linux" ? "linux" : "unknown";

    if (caps.os === "darwin") {
      if (await toolExists(run, "macmon")) {
        hw = createMacmonHw();
        caps.system = true;
        caps.gpu = true;
      }
    } else if (caps.os === "linux") {
      const hasNv = await toolExists(run, "nvidia-smi");
      hw = createLinuxHw(hasNv);
      caps.system = true;
      caps.gpu = hasNv;
    }

    if (cfg.server === "omlx" && (await httpReachable(`http://${cfg.host}:${cfg.port}/health`))) {
      server = createOmlxServer(cfg.host, cfg.port);
      caps.server = true;
    }
  }

  function alert(m: Metrics): { level: "ok" | "warn" | "crit"; reason: string } {
    if (caps.system && m.ramPressurePct >= cfg.ramCrit) return { level: "crit", reason: `RAM ${m.ramPressurePct}%` };
    if (caps.system && m.swapUsedMB >= cfg.swapWarnMB) return { level: "crit", reason: `Swap ${m.swapUsedMB.toFixed(0)} MB` };
    if (caps.system && m.ramPressurePct >= cfg.ramWarn) return { level: "warn", reason: `RAM ${m.ramPressurePct}%` };
    if (caps.gpu && m.gpuMemTotalGB > 0 && (m.gpuMemUsedGB / m.gpuMemTotalGB) * 100 >= cfg.gpuMemWarn)
      return { level: "warn", reason: `GPU mem ${m.gpuMemUsedGB.toFixed(0)}/${m.gpuMemTotalGB.toFixed(0)} GB` };
    return { level: "ok", reason: "" };
  }

  function formatFooter(m: Metrics): string {
    const a = alert(m);
    const icon = a.level === "crit" ? "🔴" : a.level === "warn" ? "🟡" : "🟢";
    const parts: string[] = [icon];
    if (caps.system) parts.push(`CPU ${m.cpuUtil.toFixed(0)}%`);
    if (caps.gpu) parts.push(`GPU ${m.gpuUtil.toFixed(0)}%`);
    if (caps.system) parts.push(`RAM ${m.ramPressurePct}%`);
    if (caps.gpu && m.gpuMemTotalGB > 0) parts.push(`${m.gpuMemUsedGB.toFixed(0)}/${m.gpuMemTotalGB.toFixed(0)}G`);
    if (caps.gpu && m.gpuTempC > 0) parts.push(`${m.gpuTempC.toFixed(0)}°`);
    if (caps.server) parts.push(`${m.connections}c`);
    return parts.join(" │ ");
  }

  function formatWidget(m: Metrics): string[] {
    const lines: string[] = [];
    if (caps.server) {
      const model = shortModel(m.defaultModel) || "—";
      const kvFree = m.ceilingGB ? (m.ceilingGB - m.modelMemGB).toFixed(0) : "?";
      lines.push(
        ` Server: ${model} (${m.modelLoaded}/${m.modelTotal}) │ ${m.connections} session(s) │ KV ~${kvFree} GB free`,
      );
    }
    if (caps.system) {
      lines.push(
        ` CPU ${m.cpuUtil.toFixed(0)}% │ RAM ${m.ramUsedGB.toFixed(0)}/${m.ramTotalGB.toFixed(0)} GB (${m.ramPressurePct}%) │ swap ${m.swapUsedMB.toFixed(0)} MB`,
      );
    }
    if (caps.gpu) {
      lines.push(
        ` GPU ${m.gpuUtil.toFixed(0)}% │ ${m.gpuMemUsedGB.toFixed(0)}/${m.gpuMemTotalGB.toFixed(0)} GB │ ${m.gpuPowerW.toFixed(0)}W │ ${m.gpuTempC.toFixed(0)}°C`,
      );
    }
    const a = alert(m);
    if (a.level !== "ok") lines.push(` ⚠ ${a.level === "crit" ? "CRITICAL" : "WARNING"}: ${a.reason}`);
    return lines;
  }

  async function tick(ctx: ExtensionContext, gen: number): Promise<void> {
    const [hwPart, serverPart] = await Promise.all([
      hw ? hw.collect(run) : Promise.resolve({}),
      server ? server.collect(run) : Promise.resolve({}),
    ]);

    if (gen !== generation) return; // session was replaced during await

    const m: Metrics = { ...emptyMetrics(), ...hwPart, ...serverPart };
    metrics = m;

    // Guard against a stale ctx that went invalid between the check and here.
    try {
      if (ctx.hasUI) {
        ctx.ui.setStatus("pi-top", formatFooter(m));
        if (widgetVisible) ctx.ui.setWidget("pi-top", formatWidget(m));
      }
      const a = alert(m);
      const key = `${a.level}:${a.reason}`;
      if (a.level !== "ok" && key !== prevAlert) {
        const msg = a.level === "crit" ? `🔴 ${a.reason} — resource critical` : `🟡 ${a.reason}`;
        ctx.ui.notify(msg, a.level === "crit" ? "error" : "warning");
      }
      prevAlert = a.level === "ok" ? "" : key;
    } catch {
      // ctx became stale — ignore this tick
    }
  }

  pi.on("session_start", async (_event, ctx) => {
    stop();
    if (ctx.mode !== "tui") return;

    await detect();

    if (!caps.system && !caps.gpu && !caps.server) {
      ctx.ui.notify(
        "pi-top: nothing to monitor (need macmon/nvidia-smi and/or a reachable server). See README.",
        "warning",
      );
      return;
    }

    const gen = generation;
    timeout = setTimeout(() => tick(ctx, gen), 1000);
    timeout.unref?.();
    timer = setInterval(() => tick(ctx, gen), cfg.intervalMs);
    timer.unref?.();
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
      await tick(ctx, generation);
      if (!metrics) {
        ctx.ui.notify("No metrics collected — are the monitor tools running?", "warning");
        return;
      }
      const m = metrics;
      const a = alert(m);
      const lines: string[] = [`pi-top (${caps.os}${caps.gpu ? " + gpu" : ""}${caps.server ? " + server" : ""})`];
      if (caps.system) {
        lines.push(
          `CPU: ${m.cpuUtil.toFixed(1)}% │ RAM: ${m.ramUsedGB.toFixed(1)}/${m.ramTotalGB.toFixed(0)} GB (${m.ramPressurePct}%) │ Swap: ${m.swapUsedMB.toFixed(0)} MB`,
        );
      }
      if (caps.gpu) {
        lines.push(
          `GPU: ${m.gpuUtil.toFixed(1)}% │ ${m.gpuMemUsedGB.toFixed(1)}/${m.gpuMemTotalGB.toFixed(1)} GB │ ${m.gpuPowerW.toFixed(0)}W │ ${m.gpuTempC.toFixed(0)}°C`,
        );
      }
      if (caps.server) {
        const kvFree = m.ceilingGB ? (m.ceilingGB - m.modelMemGB).toFixed(1) : "?";
        lines.push(
          `Model: ${m.defaultModel || "—"} (${m.modelLoaded}/${m.modelTotal}) │ Sessions: ${m.connections} │ KV headroom: ~${kvFree} GB`,
        );
      }
      lines.push(`Status: ${a.level === "ok" ? "✓ OK" : `⚠ ${a.reason}`}`);
      ctx.ui.notify(lines.join("\n"), "info");
    },
  });
}
