import { test, expect, type Page } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { startService } from '../../apps/runtime/server.ts';
import { mockConnections } from './mock-connections.ts';

async function open(page: Page) {
  const srv = await startService({ dir: mkdtempSync(join(tmpdir(), 'aw-board-')), web: resolve('dist/web') });
  await mockConnections(page);
  await page.route('**/api/call-options', route => route.fulfill({ json: {
    models: [{ id:'model-a', name:'Model A', efforts:['high'] }, { id:'model-b', name:'Model B', efforts:[] }],
    skills:[], source:'受控目录', checked:new Date().toISOString(),
  } }));
  await page.goto(srv.origin + '/#open=' + srv.bootstrap);
  await page.getByRole('button',{name:'启动选项',exact:true}).click();
  return srv;
}

test('自由组队画线、切换模型、保存广播权限、改线及人工群发', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  const srv = await open(page);
  try {
    await page.setViewportSize({ width:1366, height:850 });
    await page.getByRole('button',{name:'配置任务',exact:true}).click();
    const form = page.getByRole('dialog');
    await form.getByLabel('任务目标').fill('核对三个独立来源');
    await form.getByLabel('显示名称').fill('问题分析');
    await form.getByRole('button',{name:'Model B',exact:true}).click();
    await expect(form.getByLabel('模型',{exact:true})).toHaveValue('model-b');
    await form.locator('.tool-shelf button').first().click();
    await form.getByLabel('显示名称').fill('证据复核');
    await form.getByLabel('当前成员').selectOption('0');
    const board = form.locator('.routing-board');
    await board.scrollIntoViewIfNeeded();
    const a = board.locator('.react-flow__node').nth(0).locator('.react-flow__handle-right');
    const b = board.locator('.react-flow__node').nth(1).locator('.react-flow__handle-left');
    await expect(a).toBeVisible();
    await a.dragTo(b);
    await expect(board.locator('.route-peers input').first()).toBeChecked();
    await board.getByRole('checkbox',{name:'证据复核',exact:true}).check();
    await board.getByLabel('允许此成员群发和广播').check();
    await expect(board.locator('.react-flow__edge')).toHaveCount(2);
    await expect(board).toContainText('model-b');
    await page.setViewportSize({ width:1366, height:1050 });
    await board.evaluate(e => e.scrollIntoView({ block:'center' }));
    await board.screenshot({ path:info.outputPath('communication.png') });
    await board.getByRole('button',{name:/交付后自动传给/}).click();
    await board.getByRole('button',{name:'把此成员的交付自动发给全组'}).click();
    await expect(board.locator('.react-flow__edge')).toHaveCount(2);
    await form.getByText('另存为可复用团队',{exact:true}).click();
    await form.getByLabel('模板名称').fill('交叉核对小组');
    await form.getByRole('button',{name:'保存团队模板'}).click();
    await expect(form.getByRole('status').filter({hasText:'已保存'})).toBeVisible();
    const template = JSON.parse(srv.store.need("SELECT body FROM definitions WHERE json_extract(body,'$.name')='交叉核对小组'").body);
    expect(template.members[0]).toMatchObject({ broadcast:true, targets:['B','C'] });
    expect(template.members[1].needs).toEqual(['A']);
    await form.getByRole('button',{name:'预览启动计划'}).click();
    await form.getByRole('button',{name:'创建任务', exact:true}).click();
    await page.getByRole('button',{name:'通信关系',exact:true}).click();
    await expect(board.getByLabel('允许此成员群发和广播')).toBeChecked();
    await board.getByRole('checkbox',{name:'证据复核',exact:true}).uncheck();
    await form.getByRole('button',{name:'保存通信关系'}).click();
    await expect(form).toHaveCount(0);
    const first = srv.store.need("SELECT * FROM runs WHERE name='问题分析'");
    expect(JSON.parse(first.spec)).toMatchObject({ model:'model-b', targets:['B'], broadcast:true });
    await page.getByRole('button',{name:'聊天与产物'}).click();
    await page.getByLabel('消息接收方').selectOption('@group');
    await page.locator('.audience input').first().check();
    await page.locator('.audience input').last().check();
    await page.getByLabel('消息正文').fill('只发给所选两人');
    await page.getByRole('button',{name:'发送给 2 人'}).click();
    await expect(page.getByText('只发给所选两人',{exact:true})).toHaveCount(2);
    await page.getByLabel('消息接收方').selectOption('@all');
    await page.getByLabel('消息正文').fill('全体核对范围');
    await page.getByRole('button',{name:'发送给 3 人'}).click();
    await expect(page.getByText('全体核对范围',{exact:true})).toHaveCount(3);
    await page.getByLabel('消息接收方').selectOption('@speaker/' + first.id);
    await page.getByLabel('消息正文').fill('请广播自己的分析');
    await page.getByRole('button',{name:'请它广播'}).click();
    await expect.poll(() => srv.store.all("SELECT id FROM messages WHERE body LIKE '%请广播自己的分析%'").length).toBe(1);
    const requested = srv.store.need("SELECT m.recipient,m.sender,e.body FROM messages m JOIN events e ON e.id=m.event WHERE m.body LIKE '%请广播自己的分析%'");
    expect(requested.recipient).toBe(first.id);
    expect(requested.sender).toBeNull();
    expect(JSON.parse(requested.body).broadcastTargets).toEqual(['B']);
    expect(srv.store.all('SELECT id FROM model_turns')).toHaveLength(0);
    expect(errors).toEqual([]);
  } finally { await page.close(); await srv.close(); }
});

test('逐线规则、分组抄送和运行成员管理', async ({ page }, info) => {
  const srv=await open(page);
  try {
    await page.setViewportSize({width:1366,height:960});
    await page.getByRole('button',{name:'配置任务',exact:true}).click();
    const form=page.getByRole('dialog');
    await form.getByLabel('任务目标').fill('路由验证');
    const board=form.locator('.routing-board');
    await board.getByRole('button',{name:'全部互通'}).click();
    await board.getByLabel('所属组，逗号分隔').fill('核对组');
    await board.getByLabel('所属组，逗号分隔').press('Tab');
    await board.locator('.link-detail summary').first().click();
    const rule=board.locator('.link-detail[open]');
    await rule.getByLabel('接收方式').selectOption('required');
    await rule.getByLabel('频道').fill('数据核对');
    await rule.getByLabel('共享范围').selectOption('pick');
    await rule.getByLabel('本次授权只允许发一次').check();
    await page.setViewportSize({width:1366,height:1150});
    await rule.evaluate(e=>e.scrollIntoView({block:'center'}));
    await rule.screenshot({path:info.outputPath('link-rule.png')});
    await form.getByRole('button',{name:'预览启动计划'}).click();
    await form.getByRole('button',{name:'创建任务',exact:true}).click();
    await page.getByRole('button',{name:'通信关系',exact:true}).click();
    await expect(board).toContainText('数据核对');
    await expect(board).toContainText('仅一次');
    await form.getByText('调整在组成员',{exact:true}).click();
    await form.getByLabel('新成员名称').fill('待命复核');
    await form.getByRole('button',{name:'添加待邀请成员'}).click();
    await expect(form).toHaveCount(0);
    await page.getByRole('button',{name:'通信关系',exact:true}).click();
    await form.getByText('调整在组成员',{exact:true}).click();
    await form.getByLabel('移出哪位成员').selectOption({label:'待命复核'});
    await form.getByRole('button',{name:'移出并保留历史'}).click();
    await expect(form).toHaveCount(0);
    await page.getByRole('button',{name:'聊天与产物'}).click();
    await page.getByLabel('消息接收方').selectOption('@named/核对组');
    await page.locator('.compose-tools summary').filter({hasText:'接收方式与频道'}).click();
    await page.getByLabel('本条消息的频道').fill('通知');
    await page.locator('.delivery-choices select').selectOption('copy');
    await page.getByLabel('消息正文').fill('稍后阅读');
    await page.getByRole('button',{name:'发送给 1 人'}).click();
    await page.getByLabel('筛选频道').selectOption('#通知');
    await expect(page.locator('.chatlog')).toContainText('已存入收件箱');
    expect(srv.store.all('SELECT id FROM outbox')).toHaveLength(0);
    expect(srv.store.all('SELECT id FROM model_turns')).toHaveLength(0);
    await page.getByRole('button',{name:/新开独立话题/}).click();
    await form.getByLabel('任务目标').fill('单独讨论另一个问题');
    await form.getByRole('button',{name:'预览启动计划'}).click();
    await form.getByRole('button',{name:'创建任务',exact:true}).click();
    await expect(form).toHaveCount(0);
    const topic=srv.store.need("SELECT * FROM runs WHERE parent IS NULL AND name='单独讨论另一个问题'");
    expect(srv.store.all('SELECT id FROM messages WHERE root=?',topic.id)).toHaveLength(0);
    expect(srv.store.all('SELECT id FROM runs WHERE parent=?',topic.id)).toHaveLength(1);
    expect(topic.spec).not.toContain('稍后阅读');
  } finally {await page.close();await srv.close();}
});

test('多阶段只传证据，争议审批后继续，空验证阶段跳过',async({page},info)=>{
  const srv=await open(page);
  const inputs:any[]=[];
  srv.engine.adapter=async t=>{
    const m=JSON.parse(t.prompt.split('\n').at(-1)!);inputs.push(m);
    t.session('stage-'+m.member,'controlled');t.dispatch();t.accepted('stage-'+m.member);
    const value=Object.fromEntries(m.outputSchema.required.map((k:string)=>[k,k==='summary'?'独立意见 '+m.member:k==='evidence'?['相同依据']:[]]));
    t.tool('submit','workbench_submit_task',{value});return {text:'受控答复'};
  };
  try{
    await page.setViewportSize({width:1100,height:900});
    await page.getByRole('button',{name:/独立交叉分析/}).click();
    const form=page.getByRole('dialog');
    await form.getByLabel('任务目标').fill('对照各方来源');
    await form.getByLabel('自定义阶段、通信关系与可见材料').check();
    const phases=form.locator('.phase-editor');
    await phases.getByRole('button',{name:/2 · 交叉质疑/}).click();
    await phases.locator('.phase-inputs summary').first().click();
    await phases.locator('.phase-inputs details[open]').getByLabel('共享范围').selectOption('pick');
    await phases.getByLabel(/未给出新证据时/).check();
    await phases.getByRole('button',{name:/3 · 验证分歧/}).click();
    await phases.locator('.route-modes').first().evaluate(e=>e.scrollIntoView({block:'center'}));
    await phases.locator('.route-modes').first().screenshot({path:info.outputPath('phase-steps.png')});
    await page.setViewportSize({width:980,height:1100});
    await phases.locator('.phase-inputs').evaluate(e=>e.scrollIntoView({block:'center'}));
    await phases.locator('.phase-inputs').screenshot({path:info.outputPath('phase-inputs.png')});
    await expect(phases).toContainText('disagreements');
    await form.getByRole('button',{name:'预览启动计划'}).click();
    await form.getByRole('button',{name:'创建任务',exact:true}).click();
    await page.getByRole('button',{name:'启动',exact:true}).click();
    await expect(page.locator('.hold-list button')).toHaveCount(2,{timeout:15000});
    expect(inputs.find(m=>m.member==='p2_A').dependencies[0].value).toEqual({evidence:['相同依据']});
    for(let i=0;i<2;i++){
      await page.locator('.hold-list button').first().click();
      await form.getByRole('button',{name:'批准此版本'}).click();
      await form.getByRole('button',{name:'关闭',exact:true}).click();
    }
    await expect.poll(()=>srv.store.need('SELECT status FROM runs WHERE parent IS NULL').status,{timeout:15000}).toBe('succeeded');
    expect(inputs).toHaveLength(5);
    await page.getByRole('button',{name:'分析对照'}).click();
    await expect(page.locator('.analysis-results')).toContainText('验证分歧');
    await page.getByRole('button',{name:'通信关系',exact:true}).click();
    await expect(form).toContainText('证据汇总');
  }finally{await page.close();await srv.close();}
});

test('窄窗口交叉分析预览与阶段对照', async ({ page }, info) => {
  const srv = await open(page);
  try {
    srv.engine.adapter = async t => {
      const m = JSON.parse(t.prompt.split('\n').at(-1)!);
      t.session('controlled-' + m.member, 'controlled');
      t.dispatch(); t.accepted('step-' + m.member);
      const value = Object.fromEntries(m.outputSchema.required.map((k: string) =>
        [k, k === 'summary' ? '受控报告 ' + m.member : k === 'unresolved' ? ['还需要一份独立证据'] : []]));
      t.tool('submit', 'workbench_submit_task', { value });
      return { text:'controlled' };
    };
    await page.setViewportSize({ width:900, height:720 });
    await page.getByRole('button',{name:/独立交叉分析/}).click();
    const form = page.getByRole('dialog');
    await form.getByLabel('任务目标').fill('对照证据');
    await form.getByLabel('由谁汇总').selectOption('B');
    await form.getByRole('button',{name:'预览启动计划'}).click();
    await expect(form.locator('.launch-preview')).toContainText('证据汇总');
    expect(await form.evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
    await form.getByRole('button',{name:'创建任务',exact:true}).click();
    await page.getByRole('button',{name:'分析对照'}).click();
    await expect(page.locator('.analysis-results article')).toHaveCount(5);
    expect(srv.store.all('SELECT id FROM model_turns')).toHaveLength(0);
    await page.getByRole('button',{name:'启动',exact:true}).click();
    await expect(page.getByText('受控报告 conclusion',{exact:true})).toBeVisible({timeout:15000});
    await expect(page.getByText('还需要一份独立证据',{exact:true})).toHaveCount(5);
    await page.screenshot({path:info.outputPath('analysis.png')});
  } finally { await page.close(); await srv.close(); }
});
