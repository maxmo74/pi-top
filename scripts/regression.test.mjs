import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {collectAmdSysfs} from '../extensions/pi-top/providers/gpu-amd.ts';
import {createTgiServer} from '../extensions/pi-top/providers/server-tgi.ts';
import {createOpenaiServer} from '../extensions/pi-top/providers/server-openai.ts';
import extension from '../extensions/pi-top/index.ts';

test('AMD sysfs uses the same binary units as NVIDIA', t => {
  const root = mkdtempSync(join(tmpdir(), 'gpu-test-')); t.after(() => rmSync(root,{recursive:true}));
  const dev = join(root,'card0/device'); mkdirSync(dev,{recursive:true});
  for (const [key,value] of Object.entries({gpu_busy_percent:37, mem_info_vram_used:2**33,mem_info_vram_total:2**34})) writeFileSync(join(dev,key),String(value));
  assert.deepEqual(collectAmdSysfs(root),{gpuUtil:37,gpuMemUsedGB:8,gpuMemTotalGB:16});
  rmSync(join(dev,'mem_info_vram_used'));
  rmSync(join(dev,'gpu_busy_percent'));
  assert.deepEqual(collectAmdSysfs(root),{gpuMemTotalGB:16});
});
test('TGI model ID and request gauges are distinct from generic model inventory', async t => {
  t.mock.method(globalThis,'fetch',async url => url.endsWith('/info') ? Response.json({model_id:'test'}) : url.endsWith('/metrics') ? new Response('tgi_queue_size 3\ntgi_batch_current_size 2\n') : Response.json({data:[{id:'test'}]}));
  const run = async () => ({stdout:'0',code:0});
  const tgi = await createTgiServer('localhost',1).collect(run);
  assert.equal(tgi.defaultModel,'test'); assert.equal(tgi.activeRequests,2); assert.equal(tgi.queuedRequests,3); assert.equal(tgi.connections,undefined);
  const inventory = await createOpenaiServer('localhost',1).collect(run);
  assert.equal(inventory.availableModels,1); assert.equal(inventory.modelLoaded,undefined);
});
test('concurrent polls share a sample and an outage does not reset the RAM alert', async t => {
  const old = process.env.PI_TOP_REMOTE; process.env.PI_TOP_REMOTE='http://localhost:1';
  t.after(()=>{if(old===undefined) delete process.env.PI_TOP_REMOTE; else process.env.PI_TOP_REMOTE=old;});
  let calls=0, offline=false;
  t.mock.method(globalThis,'fetch',async()=>{calls++;return offline ? new Response(null,{status:503}) : Response.json({v:1,cpuUtil:1,ramPressurePct:99,gpuUtil:10,gpuPowerW:0.24});});
  const events={},commands={},notes=[],statuses=[];
  extension({on:(k,v)=>events[k]=v,registerCommand:(k,v)=>commands[k]=v.handler});
  const ctx={mode:'tui',hasUI:true,ui:{notify:m=>notes.push(m),setStatus:(_,m)=>statuses.push(m)}};
  await events.session_start({},ctx); t.after(()=>events.session_shutdown({},ctx));
  const poll=()=>commands['pi-top-status']('',ctx);
  await Promise.all([poll(),poll()]); assert.equal(calls,2); // detection + one collection
  assert.match(statuses.at(-1), /0\.24W/);
  offline=true; await poll(); assert.match(statuses.at(-1),/unavailable/); assert.match(notes.at(-1),/Stale/);
  offline=false; await poll(); assert.equal(notes.filter(m=>m.includes('resource critical')).length,1);
});

test('a vanished sensor renders as — and never clears a live alert', async t => {
  const old = process.env.PI_TOP_REMOTE; process.env.PI_TOP_REMOTE='http://localhost:1';
  t.after(()=>{if(old===undefined) delete process.env.PI_TOP_REMOTE; else process.env.PI_TOP_REMOTE=old;});
  let n=0; const full={v:1,cpuUtil:1,ramPressurePct:99,gpuUtil:80,gpuMemTotalGB:24,gpuMemUsedGB:1};
  t.mock.method(globalThis,'fetch',async()=>{n++;return Response.json(n===3?{v:1,cpuUtil:1}:full);});
  const events={},commands={},notes=[],statuses=[];
  extension({on:(k,v)=>events[k]=v,registerCommand:(k,v)=>commands[k]=v.handler});
  const ctx={mode:'tui',hasUI:true,ui:{notify:m=>notes.push(m),setStatus:(_,m)=>statuses.push(m)}};
  await events.session_start({},ctx); t.after(()=>events.session_shutdown({},ctx));
  const poll=()=>commands['pi-top-status']('',ctx);
  await poll(); assert.match(statuses.at(-1),/GPU 80%/); // RAM crit fires here (count 1)
  await poll(); // n=3: only cpu reported -> ram/gpu sensors "vanished"
  assert.match(statuses.at(-1),/RAM —%/); assert.match(statuses.at(-1),/GPU —%/);
  assert.ok(!statuses.at(-1).includes('0%'), 'missing sensors must not read as 0%');
  await poll(); // sensors return, still critical -> same key, must NOT re-notify (proves not cleared)
  assert.equal(notes.filter(m=>m.includes('resource critical')).length,1);
});

test('PI_TOP_TEMP_UNIT=f renders GPU temperature in Fahrenheit', async t => {
  const oldR=process.env.PI_TOP_REMOTE, oldT=process.env.PI_TOP_TEMP_UNIT;
  process.env.PI_TOP_REMOTE='http://localhost:1'; process.env.PI_TOP_TEMP_UNIT='f';
  t.after(()=>{if(oldR===undefined)delete process.env.PI_TOP_REMOTE;else process.env.PI_TOP_REMOTE=oldR; if(oldT===undefined)delete process.env.PI_TOP_TEMP_UNIT;else process.env.PI_TOP_TEMP_UNIT=oldT;});
  t.mock.method(globalThis,'fetch',async()=>Response.json({v:1,cpuUtil:1,ramPressurePct:50,gpuUtil:10,gpuMemTotalGB:24,gpuTempC:58}));
  const events={},commands={},statuses=[];
  extension({on:(k,v)=>events[k]=v,registerCommand:(k,v)=>commands[k]=v.handler});
  const ctx={mode:'tui',hasUI:true,ui:{notify(){},setStatus:(_,m)=>statuses.push(m)}};
  await events.session_start({},ctx); t.after(()=>events.session_shutdown({},ctx));
  await commands['pi-top-status']('',ctx); // 58C -> 136F
  assert.match(statuses.at(-1), /136°F/);
});
