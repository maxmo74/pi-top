/** One client per sample so parallel queries must agree on the source host. */
export class PromClient {
  private base: string;
  private token?: string;
  private host?: string;
  issue?: string;

  constructor(base: string, token?: string) {
    this.base = base;
    this.token = token;
  }

  async query(promql: string, timeoutMs = 3000): Promise<number | undefined> {
    try {
      const url = `${this.base}/api/v1/query?query=${encodeURIComponent(promql)}`;
      const headers: Record<string, string> = {};
      if (this.token) headers.Authorization = `Bearer ${this.token}`;
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) return undefined;
      const j = (await res.json()) as any;
      const rows = j?.data?.result;
      if (!Array.isArray(rows) || !rows.length) return undefined;
      if (rows.length > 1) {
        this.issue = "Multiple Prometheus series: narrow PI_TOP_PROM_INSTANCE or filter duplicate/GPU series upstream.";
        return undefined;
      }
      const instance = rows[0]?.metric?.instance;
      if (typeof instance === "string") {
        // node_exporter and DCGM typically use different ports on the same host.
        const host = instance.replace(/^(\[[^\]]+\]|[^:]+):\d+$/, "$1");
        this.host ??= host;
        if (this.host !== host) {
          this.issue = "Multiple Prometheus hosts: set PI_TOP_PROM_INSTANCE to match one host.";
          return undefined;
        }
      }
      const value = rows[0]?.value?.[1];
      const n = value == null ? NaN : Number(value);
      return Number.isFinite(n) ? n : undefined;
    } catch {
      return undefined;
    }
  }

  async exists(promql: string): Promise<boolean> {
    // Presence probes need only a count, not all CPU cores/modes or GPU series.
    return (await this.query(`count(${promql})`) ?? 0) > 0;
  }
}
