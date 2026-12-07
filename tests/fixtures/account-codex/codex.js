import { createInterface } from 'node:readline';
import { createHash } from 'node:crypto';
import { mkdirSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { toolSpecs } from '../../../packages/contracts/tools.ts';
if (process.argv.includes('--version')) { process.stdout.write('controlled-codex-fixture 1.0.0\n'); process.exit(0); }
let thread = '', configuration = {}, serial = 0;
const send = message => process.stdout.write(JSON.stringify(message) + '\n');
const notice = (method, params) => send({ jsonrpc: '2.0', method, params });
const home = process.env.CODEX_HOME || process.cwd();
const email = 'fixture-' + createHash('sha256').update(home).digest('hex').slice(0,8) + '@example.invalid';
function identity() { return { type: 'chatgpt', email, planType: 'controlled-fixture' }; }
async function tool(name, args, turn) {
  const server = configuration['mcp_servers.agent_workbench'];
  if (!server) throw Error('The controlled native session did not receive its collaboration channel');
  const response = await fetch(server.env.WORKBENCH_BROKER, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + server.env.WORKBENCH_CAPABILITY }, body: JSON.stringify({ id: turn + ':' + (++serial), name, args }) });
  const value = await response.json();
  if (!response.ok || value.ok === false) throw Error('Controlled workbench tool rejected: ' + value.code);
  return value;
}
createInterface({ input: process.stdin }).on('line', async line => {
  let message; try { message = JSON.parse(line); } catch { return; }
  if (message.id === undefined) return;
  const method = message.method, p = message.params ?? {};
  try {
    let result = {};
    if (method === 'initialize') result = { capabilities: {} };
    else if (method === 'account/read') result = { account: identity() };
    else if (method === 'thread/list') { const project=join(home,'..','fixture-project');mkdirSync(project,{recursive:true});result = { data: ['existing-a','existing-b'].map((id,index) => ({ id, name: '受控已有聊天 ' + (index+1), cwd: project, updatedAt: 1700000000 + index, status: { type: 'idle' }, model: 'fixture-model' })), nextCursor: null }; }
    else if (method === 'thread/read') result = { thread: { id: p.threadId, turns: [{ items: [{ type:'userMessage',content:[{type:'text',text:'合成历史任务'}] }, { type:'reasoning',text:'hidden-reasoning-fixture',encrypted_content:'never-transfer-fixture' }, { type:'agentMessage',text:'合成历史公开回复' }] }] } };
    else if (method === 'thread/resume' && p.threadId === 'empty-native') {send({id:message.id,error:{code:-32000,message:'no rollout found for thread id empty-native'}});return;}
    else if (['thread/start','thread/resume','thread/fork'].includes(method)) { thread = p.threadId || 'controlled-' + createHash('sha256').update(home).digest('hex').slice(0,12); configuration = p.config ?? {}; result = { thread:{ id:thread,status:{type:'idle'},turns:[] },model:'fixture-model',modelProvider:'openai',reasoningEffort:'low',approvalPolicy:'never',sandbox:{type:'readOnly',networkAccess:false} }; }
    else if (method === 'model/list') result = { data:[{id:'fixture-model',displayName:'Controlled model',isDefault:true,supportedReasoningEfforts:[{reasoningEffort:'low'}],defaultReasoningEffort:'low',inputModalities:['text']}], nextCursor:null };
    else if (method === 'skills/list') result = { data:[] };
    else if (method === 'permissionProfile/list') result = { data:[] };
    else if (method === 'mcpServerStatus/list') result = { data: configuration['mcp_servers.agent_workbench'] ? [{ name:'agent_workbench',tools:Object.fromEntries(toolSpecs.map(tool => [tool.name,tool])),authStatus:'unsupported' }] : [] };
    else if (method === 'turn/start') {
      const turn = 'controlled-turn-' + (++serial);
      const input = p.input?.find(item => item.type === 'text')?.text ?? '';
      const manifest = JSON.parse(input.split('\n').at(-1));
      mkdirSync(home,{recursive:true}); appendFileSync(join(home,'controlled-prompts.jsonl'),JSON.stringify({member:manifest.member,kind:manifest.message.kind})+'\n');
      send({id:message.id,result:{turn:{id:turn,status:'inProgress'}}}); notice('turn/started',{threadId:thread,turn:{id:turn}});
      try {
        if (manifest.member === 'chat_1' && manifest.message.kind === 'assignment') await tool('workbench_request_work',{to:manifest.allowedRecipients[0],body:'受控派单，请核对合成结果'},turn);
        else if (manifest.member === 'chat_2') { await tool('workbench_send_message',{to:manifest.allowedRecipients[0],body:'受控结果已核对，可以归集'},turn); await tool('workbench_submit_task',{value:{summary:'受控执行成员完成'}},turn); }
        else await tool('workbench_submit_task',{value:{summary:'受控协调成员完成归集'}},turn);
        notice('item/completed',{threadId:thread,item:{id:turn+'-output',type:'agentMessage',text:'受控协议回合结束'}});
        notice('turn/completed',{threadId:thread,turn:{id:turn,status:'completed'}});
      } catch { notice('turn/completed',{threadId:thread,turn:{id:turn,status:'failed',error:{message:'Controlled tool flow failed'}}}); }
      return;
    }
    else if (method === 'turn/interrupt') result = {};
    else throw Error('Unsupported controlled method');
    send({id:message.id,result});
  } catch { send({id:message.id,error:{code:-32601,message:'Controlled protocol request failed'}}); }
});
