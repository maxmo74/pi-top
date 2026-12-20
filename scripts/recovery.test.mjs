import test from 'node:test';
import assert from 'node:assert/strict';
import { createPrometheusHw } from '../extensions/pi-top/providers/hw-prometheus.ts';
import { createDiscovery } from '../extensions/pi-top/providers/server-discovery.ts';

const row = (instance, value) => ({metric:{instance}, value:[0,String(value)]});
function prometheus(t, answer) {
  t.mock.method(globalThis,'fetch',async url => {
    const query = new URL(url).searchParams.get('query');
    const result = answer(query);
    return result == null ? new Response(null,{status:503}) : Response.json({data:{result}});
  });
  return createPrometheusHw({url:'http://localhost:9090',instance:''});
}

test('Prometheus startup backoff and late GPU discovery without reload', async t => {
  let now=0, probes=0;
  t.mock.method(Date,'now',()=>now);
  const hw = prometheus(t, q => {
    if (q.startsWith('count(')) probes++;
    if (now < 3000) return null;
    if (q.startsWith('count(node_cpu')) return [row(undefined,32)];
    if (q.includes('avg by (instance)')) return [row('a:9100',7)];
    if (now >= 4000 && q.includes('DCGM_FI_DEV_GPU_UTIL')) return [row('a:9400',55)];
    return [];
  });
  assert.deepEqual(await hw.collect(),{});
  now=999; await hw.collect(); assert.equal(probes,4);
  now=1000; await hw.collect(); assert.equal(probes,8);
  now=2999; await hw.collect(); assert.equal(probes,8);
  now=3000; assert.deepEqual(await hw.collect(),{cpuUtil:7});
  now=62000; assert.deepEqual(await hw.collect(),{cpuUtil:7});
  now=63000; assert.deepEqual(await hw.collect(),{cpuUtil:7,gpuUtil:55});
  assert.equal(hw.issue,undefined);
});

test('Prometheus rejects multi-series and mixed hosts, then clears the warning', async t => {
  let rows = [row('a:9100',20),row('b:9100',30)];
  const hw = prometheus(t,q => {
    if (q.startsWith('count(node_cpu')) return [row(undefined,16)];
    if (q.includes('avg by (instance)')) return rows;
    if (q.includes('MemTotal')) return [row('a:9100',2**30)];
    return [];
  });
  assert.deepEqual(await hw.collect(),{});
  assert.match(hw.issue,/PI_TOP_PROM_INSTANCE/);
  rows = [row('b:9100',30)];
  assert.deepEqual(await hw.collect(),{});
  assert.match(hw.issue,/hosts/);
  rows = [row('a:9100',20)];
  assert.deepEqual(await hw.collect(),{cpuUtil:20,ramTotalGB:1});
  assert.equal(hw.issue,undefined);
});

test('three consecutive failures trigger constrained failover, not an isolated outage', async t => {
  let scans=0;
  t.mock.method(globalThis,'fetch',async url => {
    if (url.endsWith('/health')) { scans++; return Response.json({engine_pool:{}}); }
    if (url.endsWith('/api/version')) return Response.json({version:'1'});
    return new Response(null,{status:404});
  });
  const d=createDiscovery('localhost',undefined,'auto');
  const first=await d.resolve();
  assert.match(d.describe(),/omlx:18971 \(selected\)/);
  for (const success of [false,false,true,false,false]) {
    d.report(first,success);
    assert.equal(await d.resolve(),first);
  }
  assert.equal(scans,1);
  d.report(first,false);
  await d.resolve();
  assert.match(d.describe(),/ollama:11434 \(selected\)/);
  const pinned=createDiscovery('localhost',18971,'omlx');
  const only=await pinned.resolve();
  for(let i=0;i<3;i++) pinned.report(only,false);
  await pinned.resolve();
  assert.equal(pinned.describe(),'omlx:18971 (selected)');
});
