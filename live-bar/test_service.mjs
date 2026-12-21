import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtempSync, readFileSync, statSync, rmSync, existsSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { readModel, checkModel } from './model.mjs';
import { loadConfig } from './safety.mjs';
import { startService } from './agent-service.mjs';

const sample = () => loadConfig(new URL('config.example.json',import.meta.url));

test('only loopback HTTP or HTTPS without embedded credentials', () => {
  for (const baseUrl of ['http://model.example/v1','https://name@example.org/v1','https://example.org/v1?key=test']) {
    assert.throws(() => readModel({...sample().model,baseUrl}));
  }
  assert.equal(readModel({...sample().model,baseUrl:'https://example.org/v1/'}).baseUrl,'https://example.org/v1');
});

test('local IPC, model discovery, streaming, policy, cancellation and log privacy', {timeout:10000}, async t => {
  const cfg = sample();
  const dir = mkdtempSync(join(tmpdir(),'livebar-'));
  const savedFetch = globalThis.fetch;
  const key = process.env.OPENSKYDIVE_KEY_LIVEBAR;
  process.env.OPENSKYDIVE_KEY_LIVEBAR = 'synthetic';
  const requests = [];
  let hold = false;
  const modelServer = createServer(async (req,res) => {
    if (req.headers.authorization !== 'Bearer synthetic') return res.writeHead(401).end();
    if (req.url === '/v1/models') return res.end(JSON.stringify({data:[{id:cfg.model.model}]}));
    if (req.url !== '/v1/chat/completions') return res.writeHead(404).end();
    let body = '';
    for await (const chunk of req) body += chunk;
    requests.push(JSON.parse(body));
    if (hold) return;
    const delta = requests.length === 1 ? {tool_calls:[{index:0,id:'test',type:'function',
      function:{name:'observe',arguments:JSON.stringify({app:'Terminal'})}}]} : {content:'Policy respected'};
    res.writeHead(200,{'content-type':'text/event-stream'});
    res.end('data: '+JSON.stringify({choices:[{delta}]})+'\n\ndata: [DONE]\n\n');
  });
  let service;
  t.after(() => {
    for (const server of [service,modelServer]) { server?.close(); server?.closeAllConnections(); }
    globalThis.fetch = savedFetch;
    if (key == null) delete process.env.OPENSKYDIVE_KEY_LIVEBAR;
    else process.env.OPENSKYDIVE_KEY_LIVEBAR = key;
    rmSync(dir,{recursive:true,force:true});
  });
  modelServer.listen(0,'127.0.0.1');
  await once(modelServer,'listening');
  cfg.model.baseUrl = 'http://127.0.0.1:'+modelServer.address().port+'/v1';
  await assert.rejects(checkModel({...readModel(cfg.model),model:'missing'}),/missing/);
  let reads = 0;
  const executor = {
    client:{ call:async () => ({session:'active',accessibility:true,screenRecording:true}) },
    ax:async () => { reads++; return 'empty'; }, key:async()=>{}, reset:async()=>{},
  };
  service = startService({cfg,LOG_DIR:dir,executor,port:0});
  await once(service,'listening');
  const file = join(dir,'ipc.json');
  assert.equal(statSync(file).mode & 0o777,0o600);
  const {host,port,token} = JSON.parse(readFileSync(file));
  const endpoint = 'http://'+host+':'+port;
  const headers = {authorization:'Bearer '+token};
  const call = (path,body) => fetch(endpoint+path,{headers,...(body && {method:'POST',body:JSON.stringify(body)})}).then(r=>r.json());
  assert.equal((await fetch(endpoint+'/status')).status,401);
  assert.equal((await fetch(endpoint+'/status',{headers:{...headers,origin:'https://example.org'}})).status,401);
  const instruction = 'synthetic private request';
  assert.equal((await call('/run',{instruction})).ok,true);
  let status;
  for (let i=0;i<100;i++) {
    status = await call('/status');
    if (status.phase === 'idle') break;
    await delay(15);
  }
  assert.equal(status.lastAnswer,'Policy respected');
  assert.equal(requests[0].stream,true);
  assert.ok(requests[0].tools.length);
  assert.match(JSON.stringify(requests[1].messages),/blocked by safety guardrail/);
  assert.equal(reads,0);
  assert.equal((await call('/reset',{})).ok,true);
  hold = true;
  const before = requests.length;
  await call('/run',{instruction:'one more task'});
  for (let i=0;i<100 && requests.length===before;i++) await delay(10);
  assert.ok(requests.length>before);
  assert.equal((await call('/stop',{})).abortedFetches,1);
  await delay(150);
  assert.equal((await call('/status')).phase,'idle');
  assert.ok(!readFileSync(join(dir,'actions.jsonl'),'utf8').includes(instruction));
  assert.equal(existsSync(join(dir,'mars','agent-memory.json')),false);
});
