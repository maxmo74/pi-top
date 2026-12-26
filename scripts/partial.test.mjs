import test from 'node:test';
import assert from 'node:assert/strict';
import extension from '../extensions/pi-top/index.ts';
import {createAlerts} from '../extensions/pi-top/alerts.ts';
import {collectNvidia} from '../extensions/pi-top/providers/gpu-nvidia.ts';
import {createMacmonHw} from '../extensions/pi-top/providers/hw-mac.ts';
import {createOpenaiServer} from '../extensions/pi-top/providers/server-openai.ts';

test('hardware collectors preserve real zero and omit missing sensors', async () => {
  const gpu = await collectNvidia(async () => ({code:0, stdout:'0, N/A, 24576, [Not Supported], N/A'}));
  assert.deepEqual(gpu, {gpuUtil:0, gpuMemTotalGB:24});
  const mac = await createMacmonHw().collect(async () => ({code:0, stdout:JSON.stringify({
    sys_power:12.5, memory:{ram_total:2**34, swap_usage:0}, temp:{gpu_temp_avg:null}
  })}));
  assert.deepEqual(mac, {systemPowerW:12.5, ramTotalGB:16, gpuMemTotalGB:16, unifiedMemory:true, swapUsedMB:0});
});

test('independent alerts survive partial samples, escalate, and rearm only on recovery', () => {
  const alerts = createAlerts({ramWarn:85,ramCrit:93,swapWarnMB:2048,gpuMemWarn:92,kvWarn:90});
  const busy = {ramPressurePct:86,swapUsedMB:3000,gpuMemUsedGB:23,gpuMemTotalGB:24,kvUsagePct:95};
  assert.equal(alerts.update(busy).notifications.length,4);
  assert.equal(alerts.update({ramPressurePct:40,gpuMemTotalGB:24}).status.level,'unknown');
  assert.deepEqual(alerts.update(busy).notifications.map(a => a.reason),['RAM 86%']);
  assert.equal(alerts.update({...busy,ramPressurePct:98}).notifications[0].level,'crit');
  assert.equal(alerts.update(busy).notifications.length,0);
  assert.equal(alerts.update({ramPressurePct:0,swapUsedMB:0,gpuMemUsedGB:0,gpuMemTotalGB:24,kvUsagePct:0}).status.level,'ok');
  assert.equal(alerts.update(busy).notifications.length,4);
});

test('offline, idle, missing lsof and duplicate sockets are distinct', async t => {
  const server = createOpenaiServer('localhost',1234);
  let online = false;
  t.mock.method(globalThis,'fetch',async () => online ? Response.json({data:[]}) : new Response(null,{status:503}));
  const idle = async () => ({code:1,stdout:''});
  assert.deepEqual(await server.collect(idle),{});
  online = true;
  assert.deepEqual(await server.collect(idle),{availableModels:0,connections:0});
  assert.deepEqual(await server.collect(async () => ({code:127,stdout:''})),{availableModels:0});
  const sockets = 'p1\ncnode\nnlocalhost:2345->localhost:1234\nnlocalhost:2346->localhost:1234\np2\ncnode\nnlocalhost:1234->localhost:2345';
  assert.equal((await server.collect(async () => ({code:0,stdout:sockets}))).connections,1);
});

test('remote UI discovers sparse metrics, labels VRAM and distinguishes missing from zero °C', async t => {
  const old = {...process.env};
  process.env.PI_TOP_REMOTE = 'http://localhost:1';
  process.env.PI_TOP_TEMP_UNIT = 'F';
  t.after(() => {
    for (const key of ['PI_TOP_REMOTE','PI_TOP_TEMP_UNIT']) {
      if (old[key] == null) delete process.env[key]; else process.env[key] = old[key];
    }
  });
  let sample = {gpuTempC:0};
  t.mock.method(globalThis,'fetch',async () => Response.json({v:1,...sample}));
  const events = {}, commands = {};
  let footer, report;
  extension({on:(k,v)=>events[k]=v,registerCommand:(k,v)=>commands[k]=v.handler});
  const ctx = {mode:'tui',hasUI:true,ui:{notify:m=>report=m,setStatus:(_,m)=>footer=m}};
  await events.session_start({},ctx);
  t.after(()=>events.session_shutdown({},ctx));
  const poll = () => commands['pi-top-status']('',ctx);
  await poll();
  assert.match(footer,/32°F/);
  sample = {gpuMemUsedGB:23,gpuMemTotalGB:24,availableModels:2};
  await poll();
  assert.match(footer,/VRAM 23\/24G/);
  assert.doesNotMatch(report,/32°F/);
  assert.match(report,/2 available/);
  sample = {gpuMemTotalGB:24,ramPressurePct:20,unifiedMemory:true};
  await poll();
  assert.match(footer,/⚪.*—\/24G.*Server unavailable/);
  assert.doesNotMatch(footer,/VRAM|0 sessions/);
});
