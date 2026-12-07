import { test,expect } from '@playwright/test';
import { mkdtempSync,mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join,resolve } from 'node:path';
import { startService } from '../../apps/runtime/server.ts';
import { mockConnections } from './mock-connections.ts';
test.beforeEach(async({page})=>mockConnections(page));
test('账号入口与连接状态：保留未发送草稿，配置新账号不派发，并显示 Agent 与 SSH',async({page})=>{
  const srv=await startService({dir:mkdtempSync(join(tmpdir(),'aw-account-ui-')),web:resolve('dist/web')});
  try{
    const title='账号与状态 · 合成界面验收';srv.engine.create({title,members:[{key:'worker',name:'合成执行者'}]});
    await page.route('**/api/call-options',route=>route.fulfill({json:{models:[],skills:[],source:'controlled fixture',checked:new Date().toISOString()}}));
    const connections={fixture:true,agents:[{id:'fixture-agent',provider:'codex',name:'Codex',account:'合成工作账号',connected:true,state:'connected',protocol:'Codex app-server v2',purpose:'受控界面状态',lastActivity:new Date().toISOString()},{id:'fixture-agent-2',provider:'codex',name:'Codex',account:'合成备用连接',connected:true,state:'connected',protocol:'Codex app-server v2',purpose:'第二条受控连接',lastActivity:new Date().toISOString()},{id:'fixture-antigravity',provider:'google',name:'Antigravity ACP',account:'合成反重力账号',connected:true,state:'connected',protocol:'ACP',purpose:'受控界面状态'},{id:'fixture-closed',provider:'gemini',name:'Gemini CLI',account:'已关闭',connected:false,state:'closed'}],ssh:{available:true,items:[{id:'fixture-ssh',pid:1234,host:'示例 SSH 主机',port:22,state:'network_connected',endpoints:[{address:'203.0.113.10',port:22}]}],checked:new Date().toISOString()}};
    await page.unroute('**/api/connections');await page.route('**/api/connections',route=>route.fulfill({json:{...connections,tools:['codex','google'].map(provider=>({provider,installed:true,state:connections.agents.some(item=>item.provider===provider&&item.connected)?'connected':'found'}))}}));
    await page.goto(srv.origin+'/#open='+srv.bootstrap);
    await expect(page.locator('.agent-connection-count strong')).toHaveText('3');
    await expect(page.locator('.agent-connected-tool')).toHaveText(['Codex','Antigravity（反重力）']);
    await expect(page.locator('.sidebar-tool-name')).toHaveText(['Codex','反重力']);
    await expect(page.locator('.connection-total')).toContainText('3 条活动连接 · 涉及 2 个 Agent 工具');
    await page.screenshot({path:'docs/evidence/connected-tools-synthetic.png',animations:'disabled'});
    await page.getByRole('region',{name:'最近任务'}).getByRole('button',{name:title}).click();
    await page.getByRole('button',{name:'过程控制',exact:true}).click();
    await page.locator('.process-compose > summary').click();await page.getByLabel('消息正文').fill('需要保留的未发送草稿');
    await page.getByRole('button',{name:'账号',exact:true}).click();await expect(page.getByRole('heading',{name:'账号',exact:true})).toBeVisible();
    await page.getByLabel('账号别名',{exact:true}).fill('合成备用账号');await page.getByRole('button',{name:'添加独立账号环境'}).click();
    await expect(page.locator('.account-card').filter({hasText:'合成备用账号'})).toBeVisible();
    await page.getByRole('button',{name:'工作台',exact:true}).click();await page.getByRole('region',{name:'最近任务'}).getByRole('button',{name:title}).click();
    await page.getByRole('button',{name:'过程控制',exact:true}).click();
    await expect(page.getByLabel('消息正文')).toHaveValue('需要保留的未发送草稿');
    await page.locator('.agent-account').click();const form=page.getByRole('dialog');
    await form.getByLabel('目标账号').selectOption(srv.store.need("SELECT id FROM accounts WHERE name='合成备用账号'").id);
    await form.getByRole('button',{name:'预览续接材料'}).click();await expect(form.getByRole('heading',{name:'将移交的内容'})).toBeVisible();
    await form.getByRole('button',{name:'保存账号并准备续接'}).click();await expect(form).toHaveCount(0);
    await expect(page.getByLabel('消息正文')).toHaveValue('需要保留的未发送草稿');
    await page.getByRole('button',{name:'查看当前连接',exact:true}).click();
    await expect(page.getByRole('dialog')).toContainText('合成工作账号');await expect(page.getByRole('dialog')).toContainText('示例 SSH 主机:22');
    await expect(page.locator('.connection-totals')).toContainText('涉及 2 个 Agent 工具');await expect(page.locator('.connection-totals')).toContainText('3 条活动连接');
    await page.screenshot({path:'docs/evidence/connections-synthetic.png',animations:'disabled'});
    connections.agents=connections.agents.filter(item=>item.provider!=='codex');await page.getByRole('dialog').getByRole('button',{name:'刷新',exact:true}).click();
    await expect(page.locator('.agent-connected-tool')).toHaveText(['Antigravity（反重力）']);
    await expect(page.locator('.sidebar-tool-row').filter({hasText:'Codex'})).toContainText('已发现');
    await expect(page.locator('.agent-connection-count strong')).toHaveText('1');
    expect(srv.store.all('SELECT id FROM model_turns')).toHaveLength(0);
  }finally{await page.close();await srv.close();}
});

test('连接数量明确显示零，读取失败显示待核对而不伪造为零',async({page})=>{
  const srv=await startService({dir:mkdtempSync(join(tmpdir(),'aw-count-ui-')),web:resolve('dist/web')});
  try{
    await page.setViewportSize({width:900,height:600});
    await page.goto(srv.origin+'/#open='+srv.bootstrap);await expect(page.locator('.agent-connection-count strong')).toHaveText('0');
    await expect(page.locator('.connection-total')).toContainText('0 条活动连接 · 涉及 0 个 Agent 工具');
    await expect(page.locator('.sidebar-tool-name')).toHaveText(['Codex','反重力']);
    await expect(page.locator('.sidebar-tool-state')).toHaveText(['已发现','已发现']);
    await page.getByRole('separator',{name:'调整导航宽度',exact:true}).press('Home');
    expect(await page.locator('.sidebar footer').evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight)).toBe(true);
    await page.screenshot({path:'docs/evidence/idle-tools-synthetic.png',animations:'disabled'});
    expect(await page.locator('.connection-total').evaluate(el=>{
      const walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);let node:Node|null;
      const unit='条活动连接';
      while((node=walker.nextNode())){const start=node.textContent?.indexOf(unit)??-1;if(start>=0){const range=document.createRange();range.setStart(node,start);range.setEnd(node,start+unit.length);return range.getBoundingClientRect().height;}}
      throw new Error('Connection label is missing');
    })).toBeLessThan(30);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await page.unroute('**/api/connections');await page.route('**/api/connections',route=>route.abort('failed'));
    await page.reload();await expect(page.locator('.agent-connection-count strong')).toHaveText('?');await expect(page.locator('.connection-total')).toContainText('连接状态待核对');
  }finally{await page.close();await srv.close();}
});
test('读取已有 Codex 和 Gemini 聊天，配置双向通信，手动启动后经受控原生协议完成互发',async({page})=>{
  const base=mkdtempSync(join(tmpdir(),'aw-existing-ui-')),home=join(base,'native-default');mkdirSync(home);
  const previous={codex:process.env.WORKBENCH_CODEX_PATH,agy:process.env.WORKBENCH_AGY_PATH,home:process.env.CODEX_HOME,xdg:process.env.XDG_DATA_HOME};
  process.env.WORKBENCH_CODEX_PATH=resolve('tests/fixtures/account-codex/codex.js');process.env.WORKBENCH_AGY_PATH=resolve('tests/fixtures/account-codex/agy.js');process.env.CODEX_HOME=home;process.env.XDG_DATA_HOME=join(base,'native-data');
  const srv=await startService({dir:join(base,'workbench'),web:resolve('dist/web')});
  try{
    await page.goto(srv.origin+'/#open='+srv.bootstrap);await page.getByLabel('开始工作目标').fill('让已有合成聊天协作交付');
    await page.getByRole('button',{name:/从已有聊天开始/}).click();const form=page.getByRole('dialog');
    await form.getByRole('button',{name:'读取已有聊天',exact:true}).click();
    const codex=form.locator('.native-chat-row').filter({hasText:'受控已有聊天 2'});
    await codex.getByRole('checkbox').check();await codex.getByRole('button',{name:'预览聊天'}).click();await expect(form.locator('.chat-preview')).toContainText('合成历史公开回复');
    await form.getByLabel('聊天执行器').selectOption('google');await form.getByRole('button',{name:'读取已有聊天',exact:true}).click();
    await form.locator('.native-chat-row').filter({hasText:'受控 Gemini 已有聊天'}).getByRole('checkbox').check();
    await form.getByRole('button',{name:'允许所选聊天互相发送'}).click();
    await form.getByLabel('由哪个聊天先协调').selectOption({label:'受控 Gemini 已有聊天'});
    await expect(form.getByLabel('这次协作要完成什么')).toHaveValue('让已有合成聊天协作交付');
    await form.getByRole('checkbox',{name:/我已在原工具中停稳/}).check();
    await form.getByRole('button',{name:'创建聊天协作草稿'}).click();await expect(form).toHaveCount(0);
    expect(srv.store.all('SELECT id FROM model_turns')).toHaveLength(0);
    const root=srv.store.need('SELECT id,status FROM runs WHERE parent IS NULL');expect(root.status).toBe('draft');
    await page.getByRole('button',{name:'过程控制',exact:true}).click();
    await expect(page.locator('.agent-children .agent-branch')).toHaveCount(1);
    await page.screenshot({path:'docs/evidence/existing-chats-synthetic.png',animations:'disabled'});
    await page.getByRole('button',{name:'启动',exact:true}).click();
    await expect.poll(()=>srv.store.need('SELECT status FROM runs WHERE id=?',root.id).status,{timeout:20000}).toBe('succeeded');
    expect(srv.store.all("SELECT id FROM operations WHERE tool IN ('workbench_request_work','workbench_send_message') AND state='confirmed'")).toHaveLength(2);
  }finally{await page.close();await srv.close();for(const[key,value]of Object.entries({WORKBENCH_CODEX_PATH:previous.codex,WORKBENCH_AGY_PATH:previous.agy,CODEX_HOME:previous.home,XDG_DATA_HOME:previous.xdg})){if(value===undefined)delete process.env[key];else process.env[key]=value;}}
});
