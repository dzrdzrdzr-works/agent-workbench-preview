import { test, expect } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { startService } from '../../apps/runtime/server.ts';
import { guidedId } from '../../packages/contracts/calls.ts';
import { executors } from '../../packages/contracts/executors.ts';
import { mockConnections } from './mock-connections.ts';

for(const dark of [false,true]) test('桌面全页导航、搜索、分区和图形布局 '+(dark?'dark':'light'),async({page},info)=>{
  test.setTimeout(120000);
  const srv=await startService({dir:mkdtempSync(join(tmpdir(),'aw-interface-')),web:resolve('dist/web')});
  const errors:string[]=[];
  page.on('pageerror',err=>errors.push(err.message));
  try{
    const {engine:w}=srv;
    w.adapter=async t=>{
      const m=JSON.parse(t.prompt.split('\n').at(-1)!);
      t.session('example-'+m.member,'controlled');t.dispatch();t.accepted('turn-'+m.member);
      const value:Record<string,unknown>=Object.fromEntries(m.outputSchema.required.map((k:string)=>[k,[]]));
      value.summary=m.member==='conclusion'?'两次评估使用了不同的样本范围。先固定同一组预测，再对照评估结果。':
        m.member.endsWith('1')?'先核对数据划分和实际参与评估的样本。':'核对评估入口和缺失样本的处理方式。';
      value.evidence=['示例评估清单和两次运行日志'];
      value.unresolved=['统一样本范围后，差异是否仍然存在？'];
      if('agreement' in value)value.agreement=['两次结果需要在同一组样本上重算。'];
      if('disagreements' in value)value.disagreements=['当前证据无法区分样本变化和计算方法的影响。'];
      if('nextChecks' in value)value.nextChecks=['固定预测文件，逐项比较两次评估配置。'];
      t.tool('submit','workbench_submit_task',{value});
      return {text:'示例报告已提交，可在分析对照中核对证据。'};
    };
    const analysis=w.create({title:'两次评估结果为什么不同？',analysisLead:'A',
      members:[{key:'A',name:'数据分析',provider:'codex'},{key:'B',name:'独立复核',provider:'google'}]});
    w.launch(analysis.id);
    await expect.poll(()=>srv.store.need('SELECT status FROM runs WHERE id=?',analysis.id).status).toBe('succeeded');
    w.create({title:'梳理项目依赖和构建步骤',teamId:guidedId});
    w.create({title:'核对日志与实验配置',members:[{key:'A',name:'日志核对',provider:'codex'},{key:'B',name:'实验复核',provider:'google'}]});
    await mockConnections(page);
    const example={id:'interface-example',name:'Vector Lab',directory:'D:/Examples/VectorLab',revision:1,archived:false};
    await page.route('**/api/state',async route=>{
      const res=await route.fetch();
      await route.fulfill({response:res,json:{...await res.json(),projects:[example]}});
    });
    await page.route('**/api/projects/interface-example',r=>r.fulfill({json:{project:example,available:true,checked:new Date().toISOString(),
      worktrees:[{branch:'main',directory:example.directory,available:true},{branch:'analysis',directory:'D:/Examples/VectorLab-analysis',available:true}]}}));
    await page.route('**/api/connections',r=>r.fulfill({json:{agents:[],tools:Object.keys(executors).map(provider=>({provider,state:'found',installed:true})),ssh:{available:true,items:[]}}}));
    await page.route('**/api/accounts',r=>r.fulfill({json:{isolatedProviders:['codex','gemini'],items:Object.keys(executors).map(provider=>({provider,id:'default:'+provider,name:executors[provider as keyof typeof executors].label+' · 示例环境',state:'unverified'}))}}));
    await page.route('**/api/call-options',r=>r.fulfill({json:{models:[{id:'example-1',name:'示例模型 A',efforts:[]},{id:'example-2',name:'示例模型 B',efforts:[]}],skills:[],source:'受控目录',checked:new Date().toISOString()}}));
    await page.setViewportSize({width:dark?900:1440,height:dark?720:900});
    await page.goto(srv.origin+'/#open='+srv.bootstrap);
    const button=(name:string)=>page.getByRole('button',{name,exact:true});
    const nav=(name:string)=>page.getByRole('navigation',{name:'主导航'}).getByRole('button',{name,exact:true}).click();
    const dialog=page.getByRole('dialog');
    const close=()=>dialog.getByRole('button',{name:'关闭',exact:true}).click();
    async function shot(name:string){
      await page.evaluate(()=>document.fonts.ready);
      const overflow=await page.evaluate(()=>Array.from(document.querySelectorAll<HTMLElement>('.app,.page,.modal,.sidebar,.setup-block,.route-layout,.process-columns,.home-screen,.data-list,.dialog-title,.provider-entry'))
        .filter(n=>n.clientWidth>0 && n.scrollWidth>n.clientWidth+2).map(n=>[n.className,n.clientWidth,n.scrollWidth]));
      await page.screenshot({path:info.outputPath(name+'.png'),animations:'disabled'});
      expect.soft(overflow,name).toEqual([]);
    }
    await button('启动选项').click();
    await expect(button('自由组队')).toBeVisible();
    if(dark)await button('切换亮暗主题').click();
    await shot('home');
    await button('查看当前连接').click();await shot('connections');await close();
    await button('从已有聊天开始').click();await shot('existing');await close();
    await button('收起导航').click();await expect(page.locator('.sidebar')).toHaveCSS('width','68px');
    await button('展开导航').click();
    await page.getByRole('button',{name:'配置任务',exact:true}).click();
    await dialog.getByLabel('任务目标').fill('核对三个来源的差异');
    await dialog.locator('.tool-shelf button').first().click();
    await dialog.getByLabel('当前成员').selectOption('0');
    await dialog.getByRole('button',{name:'允许当前成员向全组广播'}).click();
    await dialog.locator('.peer-choice button').first().click();
    await dialog.locator('.link-detail[open]').getByLabel('接收方式').selectOption('required');
    await dialog.locator('.link-detail[open]').getByLabel('共享范围').selectOption('pick');
    await shot('link');
    await dialog.locator('.routing-board').evaluate(n=>n.scrollIntoView({block:'start'}));
    await shot('routing');
    await dialog.getByRole('button',{name:'放大窗口'}).click();
    await dialog.getByRole('button',{name:/项目与目标/}).click();
    await shot('new-task');
    await dialog.getByRole('button',{name:'预览启动计划'}).click();
    await expect(dialog.getByRole('heading',{name:'启动预览'})).toBeVisible();
    await shot('preview');
    await dialog.getByRole('button',{name:'关闭',exact:true}).click();
    await button('独立交叉分析').click();
    await dialog.getByLabel('自定义阶段、通信关系与可见材料').check();
    await dialog.locator('.phase-editor').getByRole('button',{name:/验证分歧/}).click();
    await dialog.locator('.phase-editor').evaluate(n=>n.scrollIntoView({block:'start'}));
    await shot('phases');await close();
    const paths=[['项目','projects'],['任务','tasks'],['团队与职责','teams'],['会话','sessions'],['账号','accounts'],['活动','activity'],['连接与设置','settings']];
    for(const [label,file] of paths){
      await nav(label);
      await expect(page.getByRole('heading',{name:label,exact:true})).toBeVisible();
      if(label==='账号')await expect(page.locator('.account-card').first()).toBeVisible();
      await shot(file);
      if(label==='项目'){await button('添加本地项目').click();await shot('project-editor');await close();}
      if(label==='团队与职责'){
        await button('新建团队').click();await button('高级配置').click();await shot('team-editor');await close();
        await button('返回团队库').click();
        await button('新建职责').click();await shot('role-editor');await close();
      }
      if(label==='会话'){
        await button('连接原生会话').click();await shot('native');await close();
        await button('查看会话').first().click();await shot('member');await close();
      }
      if(label==='活动'){
        await page.getByLabel('当前任务').selectOption(analysis.id);
        await button('实际因果图').click();await expect(page.locator('.react-flow__node').first()).toBeVisible();
        await shot('causes');
        await button('历史重放').click();await shot('history');
        await button('从此记录分支重跑').click();await shot('branch');await close();
      }
      if(label==='任务'){
        await page.getByLabel('搜索任务或项目').fill('评估');
        await expect(page.locator('.task-list .data-entry')).toHaveCount(1);
        await page.getByLabel('搜索任务或项目').clear();
        await button('看板').click();await shot('board');
        await button('依赖').click();await shot('dependencies');
        await button('列表').click();
      }
    }
    await nav('工作台');
    await button('启动选项').click();await page.locator('.recent-entry').filter({hasText:'梳理项目依赖'}).click();
    await button('过程控制').click();await expect(page.locator('.agent-node').first()).toBeVisible();await shot('process');
    await button('设置项目与成员').click();await shot('draft');await close();
    await button('通信关系').click();await shot('live-routes');await close();
    await page.locator('.agent-account').first().click();await shot('switch');await close();
    await button('检查点').click();await shot('checkpoints');await button('检查点').click();
    await nav('工作台');
    await button('启动选项').click();await page.locator('.recent-entry').filter({hasText:'两次评估'}).click();
    await button('聊天与产物').click();await shot('chat');
    await button('交付与产物').click();await page.locator('.artifact-card').first().click();
    await expect(dialog.locator('.record-view')).toContainText('示例评估清单');
    await shot('artifact');await close();
    await button('分析对照').click();
    await expect(page.locator('.analysis-results')).toContainText('统一样本范围后');
    await shot('analysis');
    await button('按字段对照').click();
    await page.getByLabel('筛选分析阶段').selectOption('独立分析');
    await expect(page.locator('.compare-table thead th')).toHaveCount(3);
    await shot('comparison');
    await page.getByLabel('对照内容').selectOption('evidence');
    await expect(page.locator('.compare-table tbody tr')).toHaveCount(1);
    await expect(page.locator('.compare-table tbody')).toContainText('示例评估清单');
    await button('搜索').click();await page.getByLabel('搜索关键词').fill('评估');
    await shot('search');await page.keyboard.press('Escape');await expect(dialog).toHaveCount(0);
    expect(srv.store.all('SELECT id FROM model_turns')).toHaveLength(5);
    w.adapter=async t=>{await t.beforeDispatch?.();throw Error('本项检查不应放行模型请求');};
    const gated=w.create({title:'复核前请确认本次输入',checkpoints:['before_dispatch'],members:[{key:'A',name:'复核成员'}]});
    await page.reload();
    await button('启动选项').click();await page.locator('.recent-entry').filter({hasText:'复核前请确认本次输入'}).click();
    await button('启动').click();
    await button('过程控制').click();await expect(button('放行本次检查点')).toBeVisible();
    await shot('approval');
    await page.locator('.task-controls').getByRole('button',{name:'停止',exact:true}).click();
    await shot('stop');await close();
    await button('拒绝本次检查点').click();
    expect(srv.store.all("SELECT id FROM events WHERE root=? AND type='turn.dispatched'",gated.id)).toHaveLength(0);
    expect(errors).toEqual([]);
  }finally{await page.close();await srv.close();}
});
