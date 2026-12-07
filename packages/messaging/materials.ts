import { requireThat, type Row, type Store } from '../storage/store.ts';
import { Artifacts } from '../tools/artifacts.ts';
import { Inputs } from '../tools/inputs.ts';
import { selectFields } from '../contracts/communication.ts';
import { validateLink } from '../domain/communication.ts';

// Only the local operator can select public records. Model tools cannot request arbitrary histories.
export function selectedMaterials(s:Store,root:string,refs:unknown) {
  const items:Row[]=[],files:Row[]=[],causes:string[]=[];
  requireThat(Array.isArray(refs) && refs.length<=200,'INPUT_LIMIT','一次最多选择 200 条材料');
  for (const ref of refs) {
    if(ref.kind==='question'){
      items.push({kind:'question',value:JSON.parse(s.need('SELECT spec FROM runs WHERE id=?',root).spec).taskTitle});
    } else if(ref.kind==='report'){
      const a=s.need(`SELECT a.*,r.name AS member FROM artifacts a JOIN runs r ON r.id=a.run
        WHERE r.root=? AND a.id=? AND a.hash=? AND a.status IN ('accepted','published')`,root,ref.id,ref.hash);
      validateLink({fields:ref.fields});
      const value=selectFields(new Artifacts(s).read(a.hash),ref.fields);
      requireThat(Object.keys(value).length,'INPUT_DENIED','所选报告中没有指定字段');
      items.push({kind:'report',id:a.id,hash:a.hash,member:a.member,value});causes.push(a.event);
    } else if(ref.kind==='reply'){
      const t=s.need(`SELECT t.id,t.reply,t.event,r.name FROM model_turns t JOIN sessions ss ON ss.id=t.session
        JOIN runs r ON r.id=ss.run WHERE r.root=? AND t.id=? AND t.state='completed' AND t.reply IS NOT NULL`,root,ref.id);
      items.push({kind:'reply',id:t.id,member:t.name,value:t.reply});causes.push(t.event);
    } else {
      const m=s.need('SELECT id,body,event,sender FROM messages WHERE root=? AND id=?',root,ref.id);
      if(ref.kind==='message')items.push({kind:'message',id:m.id,value:m.body,from:m.sender?s.need('SELECT name FROM runs WHERE id=?',m.sender).name:'用户'});
      else {
        requireThat(ref.kind==='file','INPUT_DENIED','未知材料类型');
        const inputs=new Inputs(s),info=inputs.list(m.id).find(f=>f.digest===ref.digest && f.name===ref.name);
        requireThat(info,'INPUT_DENIED','附件来源不匹配');
        files.push({name:info.name,mimeType:info.mimeType,data:inputs.read(info).data.toString('base64')});
        items.push({kind:'file',id:m.id,name:info.name,digest:info.digest});
      }
      causes.push(m.event);
    }
  }
  requireThat(Buffer.byteLength(JSON.stringify(items))<=120000,'INPUT_LIMIT','本次共享超过 120 KB，请减少所选材料');
  return {items,files,causes};
}
