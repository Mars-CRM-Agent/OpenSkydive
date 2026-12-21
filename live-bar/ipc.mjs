import http from 'node:http';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import {chmodSync,writeFileSync} from 'node:fs';
export function listen({port,IPC_FILE,ui,audit,x,desktop,approvalBroker,refreshNativeHealth,refreshModelHealth,startOrSteer,emergencyStop,reset}) {
  const ipcHost = '127.0.0.1';
  const ipcPort = port;
  const {sseClients} = desktop;
  const token = randomBytes(24).toString('hex');
  const tokenBuf = Buffer.from(`Bearer ${token}`);

  function authorized(req) {
    const got = Buffer.from(String(req.headers.authorization ?? ''));
    return got.length === tokenBuf.length && timingSafeEqual(got, tokenBuf);
  }

  function readJson(req) {
    return new Promise((resolve, reject) => {
      let data = '';
      req.setEncoding('utf8');
      req.on('data', (c) => {
        data += c;
        if (data.length > 64 * 1024) reject(new Error('payload_too_large'));
      });
      req.on('end', () => {
        if (!data) return resolve({});
        try { resolve(JSON.parse(data)); } catch (e) { reject(e); }
      });
      req.on('error', reject);
    });
  }

  function sendJson(res, code, obj) {
    const body = JSON.stringify(obj);
    res.writeHead(code, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
    res.end(body);
  }

  const server = http.createServer(async (req, res) => {
    if (req.headers.origin || !authorized(req)) return sendJson(res, 401, { ok: false, error: 'unauthorized' });
    const url = (req.url ?? '/').split('?', 1)[0];
    try {
      if (req.method === 'GET' && url === '/status') {
        await Promise.all([refreshNativeHealth(false), refreshModelHealth(false)]);
        const elapsedMs = ui.phase === 'running' && ui.startedAt ? Date.now() - ui.startedAt : null;
        return sendJson(res, 200, {
          phase: ui.phase,
          state: ui.state,
          detail: ui.phase === 'running' ? ui.progress.detail(ui.detail) : ui.detail,
          ...ui.progress,
          lastAnswer: ui.lastAnswer,
          elapsedMs,
          activeApp: ui.activeApp,
          modelReady: ui.modelReady,
          modelDetail: ui.modelDetail,
          nativeReady: ui.nativeReady,
          nativeSession: ui.nativeSession,
          nativeAccessibility: ui.nativeAccessibility,
          nativeScreenRecording: ui.nativeScreenRecording,
          runId: ui.runId,
          pendingApproval: ui.pendingApproval,
          steps: ui.steps,
          cursor: desktop.cursorState,
        });
      }
      if (req.method === 'GET' && url === '/events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
        });
        res.write(`data: ${JSON.stringify({ type: 'cursor', cursor: desktop.cursorState })}\n\n`);
        sseClients.add(res);
        const keepAlive = setInterval(() => {
          try { res.write(': ping\n\n'); } catch { sseClients.delete(res); clearInterval(keepAlive); }
        }, 15000);
        req.on('close', () => { clearInterval(keepAlive); sseClients.delete(res); });
        return;
      }
      if (req.method === 'POST' && url === '/reset') {
        if (ui.phase !== 'idle') return sendJson(res,409,{ok:false,error:'busy'});
        reset();
        ui.lastAnswer = '';
        ui.detail = '已清空旧任务记忆，请继续输入指令';
        audit({ type: 'thread_reset' });
        return sendJson(res, 200, { ok: true });
      }
      if (req.method === 'POST' && url === '/run') {
        const body = await readJson(req);
        const out = await startOrSteer(body.instruction);
        return sendJson(res, out.ok ? 200 : 409, out);
      }
      if (req.method === 'POST' && url === '/stop') {
        return sendJson(res, 200, emergencyStop('ipc'));
      }
      if (req.method === 'POST' && url === '/approve') {
        const body = await readJson(req);
        const found = approvalBroker.decide(String(body.id ?? ''), body.allow === true);
        return sendJson(res, found ? 200 : 404, { ok: found });
      }
      if (req.method === 'GET' && url === '/health') {
        return sendJson(res, 200, { ok: true, pid: process.pid });
      }
      sendJson(res, 404, { ok: false, error: 'not_found' });
    } catch (e) {
      sendJson(res, 500, { ok: false, error: String(e?.message ?? e) });
    }
  });

  server.listen(ipcPort, ipcHost, async () => {
    writeFileSync(IPC_FILE, JSON.stringify({ host: ipcHost, port: server.address().port, token, pid: process.pid }, null, 2) + '\n', { mode: 0o600 });
    chmodSync(IPC_FILE, 0o600);
    await Promise.all([refreshNativeHealth(true), refreshModelHealth(true)]);
    audit({ type: 'service_ready', host: ipcHost, port: server.address().port, modelReady: ui.modelReady, nativeReady: ui.nativeReady, nativeSession: ui.nativeSession });
    console.log(JSON.stringify({ ready: true, host: ipcHost, port: server.address().port, modelReady: ui.modelReady, nativeReady: ui.nativeReady, nativeSession: ui.nativeSession }));
  });

  if (!port) return server;
  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, () => {
      emergencyStop(sig);
      server.close(() => {
        try { x.client.close(); } catch {}
        process.exit(0);
      });
      setTimeout(() => process.exit(0), 1000).unref();
    });
  }
}
