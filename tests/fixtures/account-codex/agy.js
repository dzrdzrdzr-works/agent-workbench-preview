import { createInterface } from 'node:readline';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
if(process.argv.includes('--version')){process.stdout.write('controlled-agy-fixture 1.0.0\n');process.exit(0);}
let native='',server;
const send=message=>process.stdout.write(JSON.stringify(message)+'\n');
const update=text=>send({method:'session/update',params:{sessionId:native,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text}}}});
const config=()=>({sessionId:native,models:{currentModelId:'gemini-fixture',availableModels:[{modelId:'gemini-fixture',name:'Controlled Gemini'}]}});
async function tool(name,args,id){const env=Object.fromEntries(server.env.map(item=>[item.name,item.value]));const response=await fetch(env.WORKBENCH_BROKER,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+env.WORKBENCH_CAPABILITY},body:JSON.stringify({id,name,args})});const value=await response.json();if(value.ok===false)throw Error('controlled tool rejected');return value;}
createInterface({input:process.stdin}).on('line',async line=>{
  let message;try{message=JSON.parse(line);}catch{return;}if(message.id===undefined)return;const p=message.params??{};
  try{
    let result={};
    if(message.method==='initialize')result={protocolVersion:1,agentInfo:{name:'controlled-antigravity',version:'1.0.0'},agentCapabilities:{loadSession:true,sessionCapabilities:{list:{},close:{}},mcpCapabilities:{http:true,sse:true}}};
    else if(message.method==='session/list'){const project=join(process.env.XDG_DATA_HOME||process.cwd(),'..','fixture-project');mkdirSync(project,{recursive:true});result={sessions:[{sessionId:'existing-gemini',title:'受控 Gemini 已有聊天',cwd:project,updatedAt:'2026-12-01T00:00:00Z'}]};}
    else if(['session/new','session/load','session/resume'].includes(message.method)){native=p.sessionId||'controlled-gemini';server=p.mcpServers?.[0];result=config();}
    else if(message.method==='session/set_model'){result=config();}
    else if(message.method==='session/close')result={};
    else if(message.method==='session/prompt'){
      const text=p.prompt.find(item=>item.type==='text')?.text??'',manifest=JSON.parse(text.split('\n').at(-1));update('受控 Gemini 开始处理');
      if(manifest.message.kind==='assignment')await tool('workbench_request_work',{to:manifest.allowedRecipients[0],body:'受控 Gemini 派给 Codex 的工作单'},'delegate-'+message.id);
      else await tool('workbench_submit_task',{value:{summary:'受控 Gemini 完成归集'}},'submit-'+message.id);
      update('受控 Gemini 回合结束');result={stopReason:'end_turn'};
    }else throw Error('unsupported controlled method');
    send({id:message.id,result});
  }catch{send({id:message.id,error:{code:-32601,message:'Controlled ACP request failed'}});}
});
