import { test, expect } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OptionSessions } from '../../packages/adapters/acp-catalog.ts';
import { Store } from '../../packages/storage/store.ts';
import { Workbench } from '../../packages/orchestrator/workbench.ts';
import { NativePermissions } from '../../packages/tools/native-permissions.ts';
import { Inputs, acpInputBlocks, codexInputBlocks } from '../../packages/tools/inputs.ts';

test('maintains one option session across model switches and out-of-band native config updates', async () => {
  const base = mkdtempSync(join(tmpdir(), 'aw-acp-options-')),
    fixture = join(base, 'agy.js');
  writeFileSync(
    fixture,
    `import {createInterface} from 'node:readline';
let native=0,model='gemini-test-a',mode='default';
const emit=(x)=>console.log(JSON.stringify({jsonrpc:'2.0',...x}));
const state=()=>({configOptions:[
 {id:'model',type:'select',category:'model',currentValue:model,options:[{value:'gemini-test-a',name:'A'},{value:'gemini-test-b',name:'B'}]},
 {id:'thought_level',type:'select',category:'thought_level',currentValue:'low',options:[{value:'low',name:'Low'},...(model.endsWith('-b')?[{value:'xhigh',name:'Extra'}]:[])]},
 {id:'mode',category:'mode',type:'select',currentValue:mode,options:[{value:'default',name:'Default'},{value:'plan',name:'Plan'}]}]});
const io=createInterface({input:process.stdin});
io.on('line',line=>{
 const req=JSON.parse(line);if(!req.id)return;
 let result={};
 if(req.method==='initialize')result={protocolVersion:1,agentCapabilities:{sessionCapabilities:{close:{}}}};
 else if(req.method==='session/new'){native++;result={sessionId:'probe-'+native,...state()};}
 else if(req.method==='session/set_config_option'){
   if(req.params.configId==='model')model=req.params.value;
   if(req.params.configId==='mode')mode=req.params.value;
   result=state();
 }else if(req.method==='session/prompt'){process.exitCode=78;io.close();return;}
 emit({id:req.id,result});
});
`,
  );
  const prior = process.env.WORKBENCH_AGY_PATH;
  process.env.WORKBENCH_AGY_PATH = fixture;
  const options = new OptionSessions();
  try {
    const opening = options.inspect('google', base, true);
    await expect(options.inspect('google', base, true)).rejects.toThrow('正在连接');
    const initial = await opening;
    expect(initial.created).toBe(true);
    const handle = initial.catalog.optionSession!;
    const after = await options.inspect('google', base, false, handle, {
      model: 'gemini-test-b',
      native: { mode: 'plan' },
    });
    expect(after.created).toBe(false);
    expect(after.catalog.optionSession).toBe(handle);
    expect(after.catalog.currentModel).toBe('gemini-test-b');
    expect(after.catalog.models.find((x) => x.id === 'gemini-test-b')?.efforts).toEqual(['low', 'xhigh']);
    expect(after.catalog.models.find((x) => x.isDefault)?.id).toBe('gemini-test-a');
    expect(after.catalog.nativeOptions?.find((o) => o.id === 'mode')?.current).toBe('plan');
    expect((await options.inspect('google', base, true)).created).toBe(false);
    const restored = await options.inspect('google', base, false, handle, { model: 'gemini-test-a' });
    expect(restored.catalog.currentModel).toBe('gemini-test-a');
    expect(restored.catalog.models.find((x) => x.isDefault)?.efforts).toEqual(['low']);
    await options.close(handle);
    await expect(options.inspect('google', base, false, handle)).rejects.toThrow('过期');
  } finally {
    await options.shutdown();
    if (prior === undefined) delete process.env.WORKBENCH_AGY_PATH;
    else process.env.WORKBENCH_AGY_PATH = prior;
  }
});

test('native approvals are transaction-bound and cancelled before granting a stale tool', async () => {
  const store = new Store(mkdtempSync(join(tmpdir(), 'aw-native-approval-'))),
    inbox = new NativePermissions(store),
    signal = new AbortController();
  try {
    let owned = true;
    const job = { root: 'r', run: 'm' },
      opts = [
        { optionId: 'yes', kind: 'allow_once', name: 'once' },
        { optionId: 'always', kind: 'allow_always', name: 'always' },
      ];
    const pending = inbox.wait(
      job,
      'turn',
      { toolCall: { title: 'Read a project file' }, options: opts },
      signal.signal,
      () => {
        if (!owned) throw Error('lease');
      },
    );
    const item = inbox.list()[0];
    expect(item.options.map((x: any) => x.optionId)).toEqual(['yes']);
    expect(() => inbox.respond(item.id, 'always')).toThrow();
    store.tx(() => inbox.respond(item.id, 'yes'));
    owned = false;
    expect((await pending).outcome.outcome).toBe('cancelled');
    expect(inbox.list()).toHaveLength(0);
  } finally {
    inbox.cancelAll();
    store.close();
  }
});

test('binary and text inputs remain bound to one queued delivery and modality is checked', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'aw-attachment-')),
    s = new Store(folder),
    w = new Workbench(s);
  try {
    const root = s.tx(() =>
      w.create({
        title: 'fixture',
        members: [
          { key: 'A', provider: 'google' },
          { key: 'B', provider: 'codex' },
        ],
      }),
    ).id;
    const a = s.need("SELECT id FROM runs WHERE root=? AND json_extract(spec,'$.key')='A'", root).id;
    const msg = s.tx(() =>
      w.command('message', {
        id: a,
        body: 'review',
        attachments: [
          {
            name: 'note.md',
            mimeType: 'text/plain',
            data: Buffer.from('chosen note').toString('base64'),
          },
        ],
      }),
    );
    const inputs = new Inputs(s),
      meta = inputs.list(msg.messageId);
    expect(meta[0].name).toBe('note.md');
    expect(acpInputBlocks('task', [inputs.read(meta[0])], {})[1].text).toContain('chosen note');
    const empty = s.tx(() => w.command('message', { id: a, body: 'next' }));
    expect(inputs.list(empty.messageId)).toEqual([]);
    const image = {
      name: 'tiny.png',
      mimeType: 'image/png' as const,
      data: Buffer.from('synthetic image'),
      path: join(folder, 'sample'),
    };
    expect(() => acpInputBlocks('task', [image], { promptCapabilities: { image: false } })).toThrow(
      '图片',
    );
    expect(() => codexInputBlocks([image], ['text'])).toThrow('图片');
    expect(codexInputBlocks([image], ['image'])[0].type).toBe('image');
  } finally {
    await w.close();
    s.close();
  }
});
