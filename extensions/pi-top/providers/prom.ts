/**
 * Minimal Prometheus text-format parser.
 *
 * Matches lines like:
 *   metric_name{label="value",...} 12.3
 *   metric_name 12.3
 * and returns the first numeric value. Used by vLLM and llama.cpp providers,
 * which expose their live state via a /metrics Prometheus endpoint.
 */

export function promValue(text: string, name: string): number | undefined {
  const re = new RegExp(`^${escapeRe(name)}(?:\\{[^}]*\\})?[ \\t]+([0-9eE+.\\-]+)`, "m");
  const m = text.match(re);
  if (!m) return undefined;
  const v = Number(m[1]);
  return Number.isFinite(v) ? v : undefined;
}

/** True if `text` contains the metric name at all (used for endpoint probing). */
export function promHas(text: string, name: string): boolean {
  return new RegExp(`^${escapeRe(name)}(?:[ \\t{])`, "m").test(text);
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
