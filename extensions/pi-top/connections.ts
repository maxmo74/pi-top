import type { Runner } from "./types.ts";

/**
 * Count unique client (Pi/node) processes with an ESTABLISHED TCP connection to
 * `port`. Used as a proxy for "how many Pi sessions are hitting the server".
 *
 * OS-aware; returns 0 if the platform's tools are unavailable.
 */
export async function countConnections(run: Runner, port: number): Promise<number> {
  let cmd: string;
  if (process.platform === "darwin") {
    // lsof shows both ends; keep only client "node" lines, then unique PIDs.
    cmd =
      `lsof -i -P 2>/dev/null | grep "localhost:${port}" | grep ESTABLISHED | grep node ` +
      `| awk '{print $2}' | sort -u | wc -l`;
  } else {
    cmd =
      `lsof -nP -iTCP:${port} -sTCP:ESTABLISHED 2>/dev/null ` +
      `| awk 'NR>1 && $1 ~ /node/ {print $2}' | sort -u | wc -l`;
  }
  try {
    const r = await run("sh", ["-c", cmd], { timeout: 2000 });
    return parseInt(r.stdout.trim(), 10) || 0;
  } catch {
    return 0;
  }
}
