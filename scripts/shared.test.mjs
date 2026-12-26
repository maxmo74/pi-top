import test from 'node:test';
import assert from 'node:assert/strict';
import extension from '../extensions/pi-top/index.ts';
import { startDaemon } from '../extensions/pi-top/serve.ts';
import { ensureSharedDaemon } from '../extensions/pi-top/providers/shared-daemon.ts';

test('shared mode attaches to a running daemon and skips local server discovery', async t => {
  const env = { PI_TOP_SHARED: '1', PI_TOP_REMOTE: '', PI_TOP_PROM_URL: '', PI_TOP_SHARED_PORT: '8799' };
  const prev = Object.entries(env).map(([k, v]) => [k, process.env[k], (process.env[k] = v)]);
  t.after(() => { for (const [k, old] of prev) { if (old === undefined) delete process.env[k]; else process.env[k] = old; } });

  const urls = [];
  t.mock.method(globalThis, 'fetch', async url => {
    urls.push(url);
    if (url.endsWith('/health')) return new Response('ok');
    if (url.endsWith('/metrics')) return Response.json({ v: 1, cpuUtil: 5, ramPressurePct: 40, gpuUtil: 10, gpuMemTotalGB: 24, gpuMemUsedGB: 1, availableModels: 2 });
    return new Response(null, { status: 404 });
  });

  const events = {}, commands = {}; let footer; const notes = [];
  extension({ on: (k, v) => (events[k] = v), registerCommand: (k, v) => (commands[k] = v.handler) });
  const ctx = { mode: 'tui', hasUI: true, ui: { notify: (m) => notes.push(m), setStatus: (_, m) => (footer = m) } };
  await events.session_start({}, ctx);
  t.after(() => events.session_shutdown({}, ctx));
  await commands['pi-top-status']('', ctx);

  assert.match(footer, /CPU 5%/);
  assert.match(footer, /VRAM 1\/24G/);
  assert.match(notes.join('\n'), /2 available/); // model inventory via daemon, no local lsof
  // Attaches to the shared loopback port; never probes default server ports.
  assert.ok(urls.every(u => u.startsWith('http://127.0.0.1:8799')), urls.join(','));
});

test('shared mode is ON by default (PI_TOP_SHARED unset)', async t => {
  const prev = { PI_TOP_SHARED: process.env.PI_TOP_SHARED, PI_TOP_REMOTE: process.env.PI_TOP_REMOTE, PI_TOP_PROM_URL: process.env.PI_TOP_PROM_URL };
  delete process.env.PI_TOP_SHARED; process.env.PI_TOP_REMOTE = ''; process.env.PI_TOP_PROM_URL = '';
  t.after(() => { for (const [k, v] of Object.entries(prev)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
  const urls = [];
  t.mock.method(globalThis, 'fetch', async url => {
    urls.push(url);
    if (url.endsWith('/health')) return new Response('ok');
    if (url.endsWith('/metrics')) return Response.json({ v: 1, cpuUtil: 7, ramPressurePct: 30, gpuUtil: 9, gpuMemTotalGB: 16, gpuMemUsedGB: 2 });
    return new Response(null, { status: 404 });
  });
  const events = {}, commands = {}; let footer;
  extension({ on: (k, v) => (events[k] = v), registerCommand: (k, v) => (commands[k] = v.handler) });
  const ctx = { mode: 'tui', hasUI: true, ui: { notify() {}, setStatus: (_, m) => (footer = m) } };
  await events.session_start({}, ctx);
  t.after(() => events.session_shutdown({}, ctx));
  await commands['pi-top-status']('', ctx);
  assert.match(footer, /CPU 7%/); // data came from the shared daemon, not local collectors
  assert.ok(urls.every(u => u.startsWith('http://127.0.0.1:8799')), urls.join(','));
});

test('PI_TOP_SHARED=off disables shared mode and does not touch the shared port', async t => {
  const prev = { PI_TOP_SHARED: process.env.PI_TOP_SHARED, PI_TOP_REMOTE: process.env.PI_TOP_REMOTE, PI_TOP_PROM_URL: process.env.PI_TOP_PROM_URL };
  process.env.PI_TOP_SHARED = 'off'; process.env.PI_TOP_REMOTE = ''; process.env.PI_TOP_PROM_URL = '';
  t.after(() => { for (const [k, v] of Object.entries(prev)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
  const urls = [];
  t.mock.method(globalThis, 'fetch', async url => { urls.push(url); return new Response(null, { status: 404 }); });
  const events = {}, commands = {};
  extension({ on: (k, v) => (events[k] = v), registerCommand: (k, v) => (commands[k] = v.handler) });
  const ctx = { mode: 'tui', hasUI: true, ui: { notify() {}, setStatus() {} } };
  await events.session_start({}, ctx);
  t.after(() => events.session_shutdown({}, ctx));
  await commands['pi-top-status']('', ctx);
  assert.ok(!urls.some(u => u.includes(':8799')), 'off must never contact the shared port: ' + urls.join(','));
});

test('ensureSharedDaemon returns the URL of an already-running daemon without spawning', async t => {
  let health = 0;
  t.mock.method(globalThis, 'fetch', async url => { if (url.endsWith('/health')) { health++; return new Response('ok'); } return new Response(null, { status: 404 }); });
  const url = await ensureSharedDaemon({ port: 8799, idleMs: 1000, server: 'auto' });
  assert.equal(url, 'http://127.0.0.1:8799');
  assert.equal(health, 1); // one probe, no spawn-then-poll loop
});

test('daemon self-reaps when idle and stays alive while polled', async () => {
  let closed = false;
  const server = await startDaemon({ host: '127.0.0.1', port: 0, server: 'auto', idleMs: 150, onIdle: () => { closed = true; } });
  const port = server.address().port;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  // Poll faster than the idle window: must stay alive.
  for (let i = 0; i < 5; i++) { await fetch(`http://127.0.0.1:${port}/health`); await sleep(60); }
  assert.equal(closed, false);
  // Stop polling: idle timer must fire and close the listener.
  await sleep(250);
  assert.equal(closed, true);
  assert.equal(server.listening, false);
});

test('ensureSharedDaemon really spawns a working daemon (CLI --idle passthrough) and it self-reaps', async () => {
  const port = 20000 + (process.pid % 20000);
  const url = await ensureSharedDaemon({ port, idleMs: 5000, server: 'auto', waitMs: 8000 });
  assert.ok(url, 'a shared daemon should have started');
  const res = await fetch(`${url}/metrics`);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).v, 1);
  await new Promise(r => setTimeout(r, 5600)); // stop polling, exceed idleMs
  let up = true;
  try { await fetch(`${url}/health`, { signal: AbortSignal.timeout(600) }); } catch { up = false; }
  assert.equal(up, false, 'daemon must self-reap once no Pi is polling');
});
