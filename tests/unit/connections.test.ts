import { it, expect } from 'vitest';
import { sshDestination, sshObservations, SshMonitor } from '../../packages/adapters/ssh-status.ts';
import { publicChatMessages } from '../../packages/adapters/chat-history.ts';
import { Store } from '../../packages/storage/store.ts';
import { Workbench } from '../../packages/orchestrator/workbench.ts';
import { executorTools } from '../../packages/orchestrator/connections.ts';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
it('工具名称常驻，实际连接优先，未知状态不被已发现程序掩盖', async () => {
  const s=new Store(mkdtempSync(join(tmpdir(),'aw-tools-'))),w=new Workbench(s);
  try {
    s.exec('INSERT INTO provider_locations VALUES(?,?)','opencode','/fixture/unavailable-program');
    const tools=executorTools(w,[{provider:'qwen',connected:true,state:'connected'},{provider:'codex',connected:false,state:'unknown'}],new Set(['codex','google']));
    expect(tools.map(item=>item.provider)).toEqual(['qwen','codex','google','opencode']);
    expect(tools[0]).toMatchObject({state:'connected',connections:1});expect(tools[1]).toMatchObject({state:'unknown',connections:0});
    expect(tools[2]).toMatchObject({state:'found',connections:0});expect(tools[3]).toMatchObject({state:'missing',configured:true});
    expect(JSON.stringify(tools)).not.toContain('unavailable-program');expect(s.all('SELECT id FROM model_turns')).toHaveLength(0);
  }finally{await w.close();s.close();}
});
it('SSH 只暴露主机、端口和连接状态，丢弃用户名、密钥路径和远程命令', () => {
  const command = 'ssh.exe -T -i "/fixture/private-key" -p 2202 -o "ProxyCommand ssh jump-host" user@example-host remote-command private-value';
  expect(sshDestination(command)).toEqual({host:'example-host',port:2202});
  const observed = sshObservations([{pid:42,command,tcp:[{address:'203.0.113.10',port:2202}]}]);
  expect(observed[0]).toMatchObject({host:'example-host',port:2202,state:'network_connected'});
  const text = JSON.stringify(observed); expect(text).not.toContain('private-key'); expect(text).not.toContain('private-value'); expect(text).not.toContain('user@');
  expect(sshDestination('ssh -N -D51900 -o ServerAliveInterval=15 destination')).toEqual({host:'destination',port:null});
});
it('SSH 观测失败显示不可用，不伪造零连接，重复读取复用同一次采样', async () => {
  let calls=0; const monitor = new SshMonitor(async () => {calls++;throw Error('private collector details');});
  const first = await monitor.snapshot(), second = await monitor.snapshot();
  expect(first.available).toBe(false); expect(first.reason).not.toContain('private collector'); expect(second.available).toBe(false); expect(calls).toBe(1);
});
it('已有聊天正文只保留公开用户与回复，不复制隐藏推理、加密内容和凭据', () => {
  const secret='controlled-private-value-12345';
  const messages=publicChatMessages({turns:[{items:[{type:'userMessage',content:[{type:'text',text:'hello'}]},{type:'reasoning',text:'hidden-reasoning',encrypted_content:'encrypted-fixture'},{type:'agentMessage',text:secret}]}]},[secret]);
  expect(messages).toHaveLength(2); expect(messages[0]).toEqual({role:'user',text:'hello'}); expect(JSON.stringify(messages)).not.toContain(secret); expect(JSON.stringify(messages)).not.toContain('hidden-reasoning'); expect(JSON.stringify(messages)).not.toContain('encrypted-fixture');
});
