import { detectServerProvider, type SpecificKind } from './server-select.ts';
import type { ServerProvider } from '../types.ts';

// Ordered by preference, not by network response time. No port ranges or LAN scans.
const defaults = { omlx:18971, vllm:8000, llamacpp:8080, ollama:11434, tgi:3000, openai:1234 } as const;
type Kind = keyof typeof defaults;
type Match = { kind:Kind; port:number; provider:ServerProvider };
export function createDiscovery(host:string, port:number | undefined, kind:import('./server-select.ts').ServerKind) {
  const local = ['localhost','127.0.0.1','::1','[::1]'].includes(host);
  const kinds = kind === 'auto' ? Object.keys(defaults) as Kind[] : [kind];
  const pinned = port ?? (local ? undefined : 18971);
  let matches:Match[] = [], selected:Match | undefined, pending:Promise<void> | undefined;
  let retryAt = 0, delay = 1000, failures = 0;
  let failed: Match | undefined;
  async function scan() {
    const probe = async (k:Kind) => {
      const p = pinned ?? defaults[k];
      const provider = await detectServerProvider(host, p, k);
      return provider ? {kind:k,port:p,provider} : undefined;
    };
    if (pinned !== undefined) {
      matches = [];
      for (const k of kinds) { const hit = await probe(k); if (hit) {matches.push(hit); break;} }
    } else {
      matches = (await Promise.all(kinds.map(probe))).filter((m): m is Match => !!m);
    }
    selected = matches.find(m => m.port === selected?.port && m.kind === selected.kind)
      ?? matches.find(m => m.port !== failed?.port || m.kind !== failed.kind) ?? matches[0];
    failed = undefined;
    failures = 0;
    retryAt = Date.now() + delay;
    delay = selected ? 1000 : Math.min(60000, delay * 2);
  }
  return {
    async resolve(force=false) {
      if (pending || force || (!selected && Date.now() >= retryAt)) await (pending ??= scan().finally(()=>{pending=undefined;}));
      return selected?.provider ?? null;
    },
    report(provider: ServerProvider, hasData: boolean) {
      if (provider !== selected?.provider) return;
      failures = hasData ? 0 : failures + 1;
      if (failures < 3) return;
      // The next resolve rescans using the original kind/port constraints.
      failed = selected;
      selected = undefined;
      retryAt = 0;
    },
    describe() { return matches.map(m => `${m.kind}:${m.port}${m === selected ? ' (selected)' : ''}`).join(', '); },
  };
}
