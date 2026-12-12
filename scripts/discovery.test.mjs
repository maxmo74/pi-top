import test from 'node:test';
import assert from 'node:assert/strict';
import {createDiscovery} from '../extensions/pi-top/providers/server-discovery.ts';
import {startDaemon} from '../extensions/pi-top/serve.ts';

test('loopback discovery retries late startup, stays sticky and enumerates on demand', async t => {
  let now=0, ollama=false, omlx=false;
  const calls=[];
  t.mock.method(Date,'now',()=>now);
  t.mock.method(globalThis,'fetch',async url=>{
    calls.push(url);
    if(ollama && url==='http://localhost:11434/api/version') return Response.json({version:'1'});
    if(omlx && url==='http://localhost:18971/health') return Response.json({engine_pool:{}});
    return new Response(null,{status:404});
  });
  const d=createDiscovery('localhost',undefined,'auto');
  assert.equal(await d.resolve(),null); const count=calls.length;
  ollama=true; await d.resolve(); assert.equal(calls.length,count);
  now=2000; assert.ok(await d.resolve()); assert.match(d.describe(),/ollama:11434 \(selected\)/);
  omlx=true; const after=calls.length; await d.resolve(); assert.equal(calls.length,after);
  await d.resolve(true); assert.match(d.describe(),/omlx:18971, ollama:11434 \(selected\)/);
  for (const [host,port,expected] of [['localhost',4123,'4123'],['remote.example',undefined,'18971']]) {
    calls.length=0; await createDiscovery(host,port,'auto').resolve();
    assert.deepEqual([...new Set(calls.map(u=>new URL(u).port))],[expected]);
  }
});
test('daemon performs discovery on its own loopback interface', async t=>{
  const clientFetch=globalThis.fetch;
  t.mock.method(globalThis,'fetch',async url=>url==='http://127.0.0.1:11434/api/version' ? Response.json({version:'1'}) : new Response(null,{status:404}));
  const daemon=await startDaemon({host:'127.0.0.1',port:0,server:'ollama'});
  t.after(()=>new Promise(resolve=>daemon.close(resolve)));
  const r=await clientFetch(`http://127.0.0.1:${daemon.address().port}/discovery`);
  assert.deepEqual(await r.json(),{endpoints:'ollama:11434 (selected)'});
});
