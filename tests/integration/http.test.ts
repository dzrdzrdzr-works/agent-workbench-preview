import { it, expect } from 'vitest';
import { mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { startService } from '../../apps/runtime/server.ts';
import { currentNativeConnections } from '../../packages/adapters/live-connections.ts';
it('空闲时发现 Codex 与反重力，不运行 CLI、不假报连接，也不返回程序路径', async () => {
  const base=mkdtempSync(join(tmpdir(),'aw-tool-discovery-')),marker=join(base,'unexpected-launch');
  const before={codex:process.env.WORKBENCH_CODEX_PATH,google:process.env.WORKBENCH_AGY_PATH};
  for(const [provider,name] of [['codex','codex'],['google','agy']]){
    const file=join(base,name+'.js');writeFileSync(file,"import{writeFileSync}from'node:fs';writeFileSync("+JSON.stringify(marker)+",'must not launch');");
    process.env[provider==='codex'?'WORKBENCH_CODEX_PATH':'WORKBENCH_AGY_PATH']=file;
  }
  const nativeBefore=currentNativeConnections().length;
  const srv=await startService({dir:join(base,'workspace'),web:resolve('dist/web')});
  try {
    const login=await fetch(srv.origin+'/api/unlock',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({key:srv.bootstrap})});
    const result=await(await fetch(srv.origin+'/api/connections',{headers:{cookie:login.headers.get('set-cookie')!.split(';')[0]}})).json();
    for(const provider of ['codex','google'])expect(result.tools.find((item:any)=>item.provider===provider)).toMatchObject({installed:true,connections:0,state:'found'});
    expect(result.agents).toHaveLength(0);expect(currentNativeConnections()).toHaveLength(nativeBefore);expect(existsSync(marker)).toBe(false);
    expect(JSON.stringify(result.tools)).not.toContain(base);expect(srv.store.all('SELECT id FROM model_turns')).toHaveLength(0);
  } finally {await srv.close();for(const[key,value]of Object.entries({WORKBENCH_CODEX_PATH:before.codex,WORKBENCH_AGY_PATH:before.google})){if(value===undefined)delete process.env[key];else process.env[key]=value;}}
});
it('回环身份、Origin 校验、SSE 游标补发与命令幂等', async () => {
  const srv = await startService({
    dir: mkdtempSync(join(tmpdir(), 'aw-http-')),
    web: resolve('dist/web'),
  });
  try {
    expect((await fetch(srv.origin + '/api/state')).status).toBe(401);
    const login = await fetch(srv.origin + '/api/unlock', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key: srv.bootstrap }),
    });
    const cookie = login.headers.get('set-cookie')!.split(';')[0];
    expect(
      (
        await fetch(srv.origin + '/api/state', {
          headers: { cookie, origin: 'https://foreign.example' },
        })
      ).status,
    ).toBe(403);
    const request = {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json', 'idempotency-key': 'http-reconnect' },
      body: JSON.stringify({
        action: 'create',
        expected: 0,
        data: { title: '只读历史', members: [{ key: 'A' }] },
      }),
    };
    const created = await (await fetch(srv.origin + '/api/command', request)).json();
    expect((await (await fetch(srv.origin + '/api/command', request)).json()).id).toBe(created.id);
    const baseline = srv.store.events();
    const cursor = baseline.at(-2)!.seq;
    const controller = new AbortController();
    const stream = await fetch(srv.origin + '/api/stream', {
      headers: { cookie, 'last-event-id': String(cursor) },
      signal: controller.signal,
    });
    const bytes = await stream.body!.getReader().read();
    const lines = new TextDecoder().decode(bytes.value);
    expect(lines).toContain('id: ' + baseline.at(-1)!.seq);
    expect(lines).not.toContain('id: ' + cursor + '\n');
    controller.abort();
    expect(srv.store.all('SELECT * FROM model_turns')).toHaveLength(0);
  } finally {
    await srv.close();
  }
});
