import {test,expect} from '@playwright/test';
import {mkdtempSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {startService} from '../../apps/runtime/server.ts';
import {mockConnections} from './mock-connections.ts';

test('按职责规划的预览与保存后的画布显示成员任务和验收条件', async ({page}) => {
  const dir=mkdtempSync(join(tmpdir(),'aw-role-canvas-'));
  const srv=await startService({dir,web:resolve('dist/web')});
  const oldPath=process.env.WORKBENCH_CODEX_PATH;
  const fixture=join(dir,process.platform==='win32'?'codex.exe':'codex');
  writeFileSync(fixture,'controlled executor entrance');
  process.env.WORKBENCH_CODEX_PATH=fixture;
  const plan={title:'合成发布核对',strategy:'dependency',members:[
    {key:'A',name:'需求整理',provider:'codex',responsibilityPlan:{role:'记录需求',tasks:['整理清单'],
      deliverables:['带来源的核对表'],acceptance:['每项提供来源']}},
    {key:'B',name:'质量复核',provider:'google',needs:['A'],responsibilityPlan:{role:'复核',tasks:['逐项核实原始依据'],
      inputs:['需求整理的核对表'],deliverables:['差异列表'],acceptance:['标注未核实的项目', '阅读报告源标识 REVIEW_FIXTURE_REFERENCE_WITHOUT_SPACES_0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ']}},
  ]};
  try{
    srv.engine.adapter=async turn=>{
      turn.session('responsibility-canvas-controlled','fixture');
      turn.dispatch();turn.accepted('responsibility-canvas-turn');
      turn.tool('preview','workbench_preview_config',{plan});
      turn.tool('create','workbench_create_draft',{plan});
      turn.tool('submit','workbench_submit_task',{value:{summary:'已保存职责规划'}});
      return {text:'合成配置结果'};
    };
    await mockConnections(page);
    await page.setViewportSize({width:900,height:620});
    await page.goto(srv.origin+'/#open='+srv.bootstrap);
    const button=(name:string)=>page.getByRole('button',{name,exact:true});
    await button('配置助手').click();
    await expect(page.getByLabel('按职责拆分工作')).toBeChecked();
    await page.getByLabel('配置要求',{exact:true}).fill('期望得到一份逐项可追溯的核对表和复核意见。');
    await button('发给配置助手').click();
    const preview=page.getByRole('region',{name:'配置预览'});
    await expect(preview).toContainText('每项提供来源');
    await expect(preview).toContainText('标注未核实的项目');
    await button('打开任务画布').click();
    const members=page.locator('.agent-block');
    await members.getByText('质量复核',{exact:true}).click();
    await button('职责').click();
    await expect(page.locator('.canvas-inspector .member-responsibility')).toContainText('差异列表');
    await expect(page.locator('.canvas-inspector .member-responsibility')).toContainText('逐项核实原始依据');
    await expect(page.locator('.canvas-inspector .thread-tools')).toHaveCount(0);
    await expect(page.locator('.canvas-inspector .node-compose')).toHaveCount(0);
    const separator=page.getByRole('separator',{name:'调整右侧详情宽度',exact:true});
    const oldWidth=Number(await separator.getAttribute('aria-valuenow'));
    await separator.press('ArrowRight');
    await expect(separator).toHaveAttribute('aria-valuenow',String(oldWidth-10));
    const reading=page.locator('.canvas-inspector .canvas-scroll');
    const end=reading.getByText(/REVIEW_FIXTURE_REFERENCE_WITHOUT_SPACES/);
    await end.scrollIntoViewIfNeeded();
    expect(await reading.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    const [view,item]=await Promise.all([reading.boundingBox(),end.boundingBox()]);
    expect(item!.y+item!.height).toBeLessThanOrEqual(view!.y+view!.height+1);
    expect(srv.store.all('SELECT id FROM model_turns')).toHaveLength(1);
  }finally{
    if(oldPath===undefined)delete process.env.WORKBENCH_CODEX_PATH;else process.env.WORKBENCH_CODEX_PATH=oldPath;
    await page.close();await srv.close();
  }
});

test('主画布从零组队、拖入、删除、撤销、连线并查看独立会话',async({page},info)=>{
 const srv=await startService({dir:mkdtempSync(join(tmpdir(),'canvas-')),web:resolve('dist/web')});
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 try{
 srv.engine.adapter=async t=>{const m=JSON.parse(t.prompt.split('\n').at(-1)!);t.session(m.member,'sample');t.dispatch();t.accepted('turn-'+m.member);t.tool('submit','workbench_submit_task',{value:{summary:'完成 '+m.member}});return {text:'独立输出 '+m.member};};
 await mockConnections(page);
 await page.route('**/api/call-options',r=>r.fulfill({json:{models:[{id:'sample',name:'示例模型',efforts:[]}],skills:[],source:'fixture'}}));
 await page.setViewportSize({width:1440,height:900});
 await page.goto(srv.origin+'/#open='+srv.bootstrap);
 const b=(name:string)=>page.getByRole('button',{name,exact:true});
 const blocks=page.locator('.agent-block');
 await b('添加 Codex').click();await expect(blocks).toHaveCount(1);
 const picker=page.getByRole('dialog',{name:'选择模型',exact:true});
 await expect(blocks.first()).toHaveClass(/chosen/);
 await blocks.first().locator('.block-model').click();
 await expect(picker).toBeVisible();
 await picker.getByRole('button',{name:'关闭',exact:true}).click();
 await expect(picker).toHaveCount(0);
 await blocks.first().locator('.block-model').click();
 await picker.getByRole('button',{name:'示例模型',exact:true}).click();
 await expect(picker.getByLabel('推理档位',{exact:true})).toBeDisabled();
 await picker.getByRole('button',{name:'应用',exact:true}).click();
 await expect(picker).toHaveCount(0);
 await expect(blocks.first()).toContainText('sample');
 await b('删除成员块 Codex A').click();await expect(blocks).toHaveCount(0);
 await b('撤销画布操作').click();
 await page.locator('.canvas-palette button').nth(1).dragTo(page.locator('.canvas-map'),{targetPosition:{x:550,y:350}});
 await expect(blocks).toHaveCount(2);
 await expect(blocks.first()).toContainText('sample');
 await blocks.first().locator('.main-port.source').dragTo(blocks.last().locator('.main-port.target'));
 await expect(page.locator('.wire-inspector')).toBeVisible();
 await page.getByLabel('接收方式').selectOption('copy');
 await b('删除此方向连线').click();await expect(page.locator('.react-flow__edge')).toHaveCount(0);
 await b('撤销画布操作').click();await expect(page.locator('.react-flow__edge')).toHaveCount(1);
 await page.getByLabel('开始工作目标').fill('分别检查数据和评估方法');
 await b('另存为团队').click();
 await expect(blocks).toHaveCount(2);
 await expect(page.locator('.react-flow__edge')).toHaveCount(1);
 await page.getByLabel('团队名称').fill('证据核对模板');
 await b('保存团队版本').click();
 await expect(page.locator('.team-template').filter({hasText:'证据核对模板'})).toBeVisible();
 await b('工作台').click();
 await expect(page.getByLabel('开始工作目标')).toHaveValue('分别检查数据和评估方法');
 await blocks.first().click({position:{x:88,y:24}});
 await page.screenshot({path:info.outputPath('builder.png')});
 await b('预览并创建').click();await b('确认保存草稿').click();
 await expect(b('启动')).toBeVisible();
 expect(srv.store.all('SELECT id FROM model_turns')).toHaveLength(0);
 await b('启动').click();
 await expect.poll(()=>srv.store.need('SELECT status FROM runs WHERE parent IS NULL').status).toBe('succeeded');
 await blocks.first().click({position:{x:80,y:25}});
 await expect(page.locator('.canvas-inspector')).toContainText('独立输出 A');
 await expect(page.locator('.canvas-inspector')).not.toContainText('独立输出 B');
 await page.screenshot({path:info.outputPath('conversation.png')});
 await b('执行过程').click();
 const firstTurn=page.locator('.step-record').filter({hasText:'Codex A · 模型回合'});
 await expect(firstTurn).toBeVisible();
 await expect(page.locator('.step-record').filter({hasText:'Gemini B · 模型回合'})).toHaveCount(0);
 await firstTurn.locator(':scope > summary').click();
 await expect(firstTurn).toContainText('独立输出 A');
 await page.screenshot({path:info.outputPath('steps.png')});
 await blocks.last().click({position:{x:80,y:25}});
 await expect(page.locator('.canvas-inspector')).toContainText('独立输出 B');
 expect(errors).toEqual([]);
 }finally{await page.close();await srv.close();}
});

test('新建团队直接进入面板，保存的成员与方向可以重新编辑',async({page},info)=>{
 const srv=await startService({dir:mkdtempSync(join(tmpdir(),'canvas-team-')),web:resolve('dist/web')});
 try{
  await mockConnections(page);
  await page.route('**/api/call-options',r=>r.fulfill({json:{models:[],skills:[]}}));
  await page.setViewportSize({width:900,height:620});
  await page.goto(srv.origin+'/#open='+srv.bootstrap);
  const b=(name:string)=>page.getByRole('button',{name,exact:true});
  await b('团队与职责').click();await b('新建团队').click();
  await page.getByLabel('团队名称').fill('画布核对组');
  await b('添加 Codex').click();await b('添加 Codex').click();
  const blocks=page.locator('.agent-block');
  await blocks.last().locator('.main-port.source').dragTo(blocks.first().locator('.main-port.target'));
  await expect(page.locator('.react-flow__edge')).toHaveCount(1);
  await b('删除成员块 Codex A').click();
  await expect(page.locator('.react-flow__edge')).toHaveCount(0);
  await b('撤销画布操作').click();
  await page.screenshot({path:info.outputPath('team.png')});
  await b('保存团队版本').click();
  await page.locator('.team-template').filter({hasText:'画布核对组'}).getByRole('button',{name:'编辑团队'}).click();
  await expect(page.locator('.agent-block')).toHaveCount(2);
  await expect(page.locator('.react-flow__edge')).toHaveCount(1);
  await b('返回团队库').click();
  await b('新建团队').click();
  await expect(page.getByLabel('团队名称')).toHaveValue('');
  await expect(page.locator('.agent-block')).toHaveCount(0);
  await b('返回团队库').click();
  await expect(page.locator('.team-template').filter({hasText:'画布核对组'})).toBeVisible();
  expect(srv.store.all('SELECT id FROM model_turns')).toHaveLength(0);
 }finally{await page.close();await srv.close();}
});

test('悬停说明禁用原因和两种连线，运行中为下一条消息选模型', async ({page}) => {
  const srv=await startService({dir:mkdtempSync(join(tmpdir(),'canvas-next-model-')),web:resolve('dist/web')});
  const received: { model: string | undefined; effort: string | null | undefined }[] = [];
  let finishFirst = () => {};
  const first = new Promise<void>(resolve => { finishFirst = resolve; });
  try {
    srv.engine.adapter=async t=>{
      received.push({model:t.model,effort:t.call?.effort});
      t.session('test-session',t.model);
      t.dispatch();
      t.accepted('test-turn-'+received.length);
      if (received.length === 1) await first;
      t.tool('submit','workbench_submit_task',{value:{summary:'调用 '+t.model}});
      return {text:'使用 '+t.model};
    };
    const root=srv.engine.create({title:'切换模型验证',strategy:'dependency',members:[
      {key:'A',name:'成员甲',provider:'codex',model:'initial-model',callRules:{human:{model:'human-default',effort:'medium'}}},
    ]});
    await mockConnections(page);
    await page.route('**/api/call-options',r=>{
      const models=r.request().postDataJSON().refresh ? [
        {id:'plain-model',name:'无可选档位的模型',efforts:[]},
        {id:'listed-model',name:'目录模型',efforts:['low','high']},
      ] : [];
      return r.fulfill({json:{models,skills:[],source:'fixture',warning:models.length ? undefined : '测试目录无法连接'}});
    });
    await page.setViewportSize({width:900,height:620});
    await page.goto(srv.origin+'/#open='+srv.bootstrap);
    const button=(name:string)=>page.getByRole('button',{name,exact:true});
    const tooltip=page.getByRole('tooltip');
    const picker=page.getByRole('dialog',{name:'选择模型',exact:true});
    const modelButton=(name:string)=>picker.getByRole('button',{name,exact:true});
    await button('工作台').click();
    await button('预览并创建').hover();
    await expect(tooltip).toHaveCount(0);
    await expect(tooltip).toHaveText('请先填写任务目标。');
    await page.keyboard.press('Escape');
    await expect(tooltip).toHaveCount(0);
    await page.getByLabel('当前任务').selectOption(root.id);
    await button('消息连线').hover();
    await expect(tooltip).toContainText('允许 A 主动给 B 发消息');
    await button('交付连线').hover();
    await expect(tooltip).toContainText('B 等待 A 的交付');
    await button('启动').click();
    await expect.poll(() => received).toEqual([{model:'initial-model',effort:undefined}]);
    await button('交付连线').hover();
    await expect(tooltip).toContainText('任务启动后，交付依赖已锁定。');
    await button('交付连线').click();
    await page.locator('.main-port.source').hover();
    await expect(tooltip).toHaveText('任务启动后，交付依赖已锁定。');
    await button('选择模型 成员甲').click();
    await expect(picker).toBeVisible();
    await expect(modelButton('继承成员设置 · human-default')).toHaveAttribute('aria-pressed','true');
    await expect(picker.getByRole('status').filter({hasText:'测试目录无法连接'})).toBeVisible();
    await modelButton('刷新模型列表').click();
    const effort=picker.getByLabel('推理档位',{exact:true});
    await modelButton('无可选档位的模型').click();
    await expect(effort).toBeDisabled();
    await effort.hover();
    await expect(tooltip).toHaveText('此模型未返回可选推理档位，将使用默认档位。');
    await modelButton('目录模型').click();
    await expect(effort).toBeEnabled();
    await expect(effort).toHaveValue('@default');
    await effort.selectOption('high');
    await modelButton('应用').click();
    await expect(picker).toHaveCount(0);
    const applied='本条消息模型 · listed-model · 推理档位 high';
    await button(applied).click();
    await expect(effort).toHaveValue('high');
    await modelButton('手动填写模型 ID').click();
    await picker.getByLabel('模型 ID',{exact:true}).clear();
    await modelButton('使用此模型').hover();
    await expect(tooltip).toHaveText('请先填写模型 ID。');
    await picker.getByLabel('模型 ID',{exact:true}).fill('next-model');
    await modelButton('使用此模型').click();
    await modelButton('关闭').click();
    await expect(picker).toHaveCount(0);
    await expect(button(applied)).toBeVisible();
    await button('发送给该成员').hover();
    await expect(tooltip).toHaveText('请先填写消息。');
    await page.getByLabel('成员消息').fill('下一条消息');
    await button('发送给该成员').click();
    await expect(page.getByLabel('成员消息')).toHaveValue('');
    expect(received).toEqual([{model:'initial-model',effort:undefined}]);
    finishFirst();
    await expect.poll(() => received).toEqual([{model:'initial-model',effort:undefined},{model:'listed-model',effort:'high'}]);
    await expect(page.locator('.canvas-inspector')).toContainText('使用 listed-model');
    await expect(button('本条消息模型 · human-default · 推理档位 medium')).toBeVisible();
  } finally { finishFirst(); await page.close(); await srv.close(); }
});

test('子团队画布从过程页返回后仍可保存原成员的连线', async ({page}) => {
  const srv=await startService({dir:mkdtempSync(join(tmpdir(),'canvas-nested-')),web:resolve('dist/web')});
  try {
    const child=srv.engine.command('publish',{kind:'team',body:{name:'证据小组',strategy:'parallel',members:[
      {key:'A',name:'数据复核',provider:'codex'}, {key:'B',name:'方法复核',provider:'google'},
    ]}});
    const root=srv.engine.create({title:'核对跨团队结果',strategy:'parallel',members:[
      {key:'group',name:'证据小组',teamId:child.id}, {key:'lead',name:'总任务成员',provider:'codex'},
    ]});
    const childRun=srv.store.need("SELECT id FROM runs WHERE parent=? AND kind='team'",root.id);
    await mockConnections(page);
    await page.goto(srv.origin+'/#open='+srv.bootstrap);
    const button=(name:string)=>page.getByRole('button',{name,exact:true});
    await page.getByLabel('当前任务').selectOption(root.id);
    await button('打开子团队 证据小组').click();
    await expect(page.getByLabel('画布团队')).toHaveValue(childRun.id);
    const blocks=page.locator('.agent-block');
    await blocks.filter({hasText:'数据复核'}).locator('.main-port.source').dragTo(blocks.filter({hasText:'方法复核'}).locator('.main-port.target'));
    await page.getByLabel('接收方式').selectOption('copy');
    await expect(page.getByLabel('画布团队')).toBeDisabled();
    await button('过程控制').click();
    await button('画布 · 未保存').click();
    await expect(page.getByLabel('画布团队')).toHaveValue(childRun.id);
    await expect(page.locator('.wire-inspector')).toContainText('方法复核');
    await expect(page.getByLabel('接收方式')).toHaveValue('copy');
    await button('保存连线').click();
    await expect(page.locator('.react-flow__edge')).toHaveCount(1);
    await expect(button('保存连线')).toHaveCount(0);
    const sender=srv.store.need("SELECT spec FROM runs WHERE parent=? AND json_extract(spec,'$.key')='A'",childRun.id);
    expect(JSON.parse(sender.spec)).toMatchObject({targets:['B'],links:{B:{mode:'copy'}}});
    await page.getByLabel('画布团队').selectOption(root.id);
    await expect(blocks.filter({hasText:'总任务成员'})).toBeVisible();
    expect(srv.store.all('SELECT id FROM model_turns')).toHaveLength(0);
  } finally { await page.close(); await srv.close(); }
});

test('交叉分析画布区分阶段等待和材料交付，并在选中阶段内保存消息连线', async ({page}, info) => {
  const srv=await startService({dir:mkdtempSync(join(tmpdir(),'canvas-phases-')),web:resolve('dist/web')});
  try {
    const root=srv.engine.create({title:'核对证据的不同解释',analysisLead:'A',members:[
      {key:'A',name:'样本检查',provider:'codex'}, {key:'B',name:'口径检查',provider:'google'},
    ],phases:[
      {name:'各自核对',goal:'独立检查',members:['A','B'],routes:{},inputs:[]},
      {name:'交叉比对',goal:'对照证据',members:['A','B'],routes:{},inputs:[{phase:0,from:'A',to:'A',rule:{fields:['evidence']}}]},
    ]});
    await mockConnections(page);
    await page.setViewportSize({width:1440,height:900});
    await page.goto(srv.origin+'/#open='+srv.bootstrap);
    const button=(name:string)=>page.getByRole('button',{name,exact:true});
    await page.getByLabel('当前任务').selectOption(root.id);
    await expect(page.locator('.agent-block')).toHaveCount(4);
    await button('交付连线').click();
    const from=button('配置连线 各自核对 · 样本检查 → 交叉比对 · 口径检查');
    await expect(from).toHaveText('等待阶段');
    await from.click({timeout:5000});
    await expect(page.locator('.wire-inspector')).toContainText('此连线仅等待前序阶段完成。');
    const handoff=button('配置连线 各自核对 · 样本检查 → 交叉比对 · 样本检查');
    await expect(handoff).toHaveText('转交');
    await handoff.click({timeout:5000});
    await expect(page.getByLabel('共享范围')).toHaveValue('pick');
    await expect(page.getByRole('checkbox',{name:'证据与数据',exact:true})).toBeChecked();
    await page.screenshot({path:info.outputPath('phases.png')});
    await page.getByLabel('分析阶段').selectOption({label:'交叉比对'});
    await button('消息连线').click();
    const blocks=page.locator('.agent-block');
    await expect(blocks).toHaveCount(2);
    await blocks.filter({hasText:'样本检查'}).locator('.main-port.source').dragTo(blocks.filter({hasText:'口径检查'}).locator('.main-port.target'));
    await page.getByLabel('接收方式').selectOption('copy');
    await button('保存连线').click();
    await expect(button('保存连线')).toHaveCount(0);
    const spec=(key:string)=>JSON.parse(srv.store.need("SELECT spec FROM runs WHERE root=? AND json_extract(spec,'$.key')=?",root.id,key).spec);
    expect(spec('p2_A')).toMatchObject({targets:['p2_B'],links:{p2_B:{mode:'copy'}}});
    expect(spec('p1_A').targets).toEqual([]);
    expect(srv.store.all('SELECT id FROM model_turns')).toHaveLength(0);
  } finally { await page.close(); await srv.close(); }
});
