import type { Store, Row } from '../storage/store.ts';
import { Artifacts } from '../tools/artifacts.ts';
import { conditionMatches,selectFields } from '../contracts/communication.ts';
import { linkRule } from '../domain/communication.ts';

export function prerequisites(s:Store,run:string,spec:Row) {
  const rows=s.all(`SELECT n.id,n.name,n.status,n.reason,json_extract(n.spec,'$.key') AS key
    FROM dependencies d JOIN runs n ON n.id=d.needs WHERE d.run=? ORDER BY n.rowid`,run);
  const relevant=rows.filter(n=>!(n.status==='skipped' && n.reason==='本阶段没有符合条件的材料'));
  const failed=(n:Row)=>n.status==='failed' && linkRule(spec.inputRules,n.key).condition==='failed';
  const blocked=relevant.find(n=>['cancelled','failed','skipped'].includes(n.status) && !failed(n));
  return {rows:relevant,blocked,ready:relevant.every(n=>n.status==='succeeded'||failed(n))};
}

// A scheduling dependency does not by itself grant access to a report in a custom phase.
export function dependencyInputs(s:Store,run:string,spec:Row) {
  const result:Row[]=[];
  for(const source of prerequisites(s,run,spec).rows) {
    if(spec.phaseIndex!==undefined && !Object.hasOwn(spec.inputRules ?? {},source.key))continue;
    const rule=linkRule(spec.inputRules,source.key);
    if(source.status==='failed' && rule.condition==='failed'){
      const value=selectFields({status:'failed',passed:false,reason:source.reason},rule.fields);
      if(Object.keys(value).length)result.push({member:source.name,failed:true,value});
      continue;
    }
    const a=s.one(`SELECT id,hash,status FROM artifacts WHERE run=? AND name='交付结果' ORDER BY version DESC LIMIT 1`,source.id);
    if(!a || a.status!=='accepted')continue;
    const raw=new Artifacts(s).read(a.hash);
    if(!conditionMatches(rule,raw))continue;
    const value=selectFields(raw,rule.fields);
    if(!rule.fields || Object.keys(value).length)result.push({member:source.name,id:a.id,hash:a.hash,value});
  }
  return result;
}
