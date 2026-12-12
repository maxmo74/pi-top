/**
 * Minimal Prometheus HTTP client: runs instant PromQL queries and returns the
 * first scalar result. Optional bearer token for authenticated endpoints.
 */
export class PromClient {
  private base: string;
  private token?: string;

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
      const v = j?.data?.result?.[0]?.value?.[1];
      const n = v == null ? NaN : Number(v);
      return Number.isFinite(n) ? n : undefined;
    } catch {
      return undefined;
    }
  }

  /** True if a metric returns at least one series for the current selector. */
  async exists(promql: string): Promise<boolean> {
    return (await this.query(promql)) !== undefined;
  }
}
