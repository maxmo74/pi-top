import type { Metrics } from "./types.ts";

type Limits = { ramWarn: number; ramCrit: number; swapWarnMB: number; gpuMemWarn: number; kvWarn: number };
type Alert = { level: "crit" | "warn"; reason: string };
export type Status = Alert | { level: "unknown" | "ok"; reason: string };

/** Only a valid reading for the same resource can resolve an alert. */
export function createAlerts(cfg: Limits) {
  const active = new Map<string, Alert>();
  return {
    reset() { active.clear(); },
    update(m: Partial<Metrics>) {
      const notifications: Alert[] = [];
      const current: Alert[] = [];
      let assessed = false;
      function check(name: string, value: number | undefined, warn: number, crit: number, label: string) {
        if (value == null || !Number.isFinite(value)) return;
        assessed = true;
        const previous = active.get(name);
        if (value < warn && value < crit) {
          active.delete(name);
          return;
        }
        const alert: Alert = { level: value >= crit ? "crit" : "warn", reason: `${name} ${label}` };
        if (!previous || (previous.level === "warn" && alert.level === "crit")) notifications.push(alert);
        active.set(name, alert);
        current.push(alert);
      }
      const { ramPressurePct: ram, swapUsedMB: swap, gpuMemTotalGB: total, gpuMemUsedGB: used, kvUsagePct: kv } = m;
      check("RAM", ram, cfg.ramWarn, cfg.ramCrit, `${ram}%`);
      check("Swap", swap, Infinity, cfg.swapWarnMB, `${swap?.toFixed(0)} MB`);
      if (total != null && total > 0 && used != null)
        check("GPU mem", 100 * used / total, cfg.gpuMemWarn, Infinity, `${used.toFixed(0)}/${total.toFixed(0)} GB`);
      check("KV cache", kv, cfg.kvWarn, Infinity, `${kv?.toFixed(0)}%`);
      const status: Status = current.find(a => a.level === "crit") ?? current[0] ??
        { level: assessed && !active.size ? "ok" : "unknown", reason: "" };
      return { status, notifications };
    },
  };
}
