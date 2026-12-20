import type { Metrics, Runner } from "./types.ts";

/** Only count client processes after a server actually returned metrics. */
export async function withConnections(out: Partial<Metrics>, run: Runner, port: number): Promise<Partial<Metrics>> {
  if (!Object.keys(out).length || out.activeRequests != null || out.queuedRequests != null) return out;
  try {
    const r = await run("lsof", ["-nP", "-a", `-iTCP:${port}`, "-sTCP:ESTABLISHED", "-Fpcn"], { timeout: 2000 });
    // lsof exits 1 for no matching sockets. Other failures aren't an idle reading.
    if (r.code === 1 && !r.stdout.trim()) out.connections = 0;
    if (r.code !== 0) return out;
    const clients = new Set<string>();
    let pid = "", node = false;
    for (const line of r.stdout.split("\n")) {
      if (line.startsWith("p")) { pid = line.slice(1); node = false; }
      if (line.startsWith("c")) node = line === "cnode";
      if (node && line.startsWith("n") && line.includes("->") && line.endsWith(`:${port}`)) clients.add(pid);
    }
    out.connections = clients.size;
  } catch {
    // Missing lsof: leave the count unknown.
  }
  return out;
}
