import {recordDefaults,normalizeCard,validateRecordFields,validatePendingSources} from './records.js';
import {canReview} from './study.js';
export {organizeRecord,canReview,studyStats,completeRecord,confirmedSolutionStatus} from './study.js';
export {normalizeCard} from './records.js';
export const SUBJECTS=['高等数学','线性代数','C语言','其他'];
export const STATUSES=['未掌握','学习中','已理解','复习通过','待确认'];
export const today=(at=new Date())=>new Date(at).toLocaleDateString('sv-SE');
export const uid=()=>crypto.randomUUID();
export function newCard(fields={}) {return {id:uid(),title:'未命名错题',subject:'高等数学',chapter:'',statement:'',originalAnswer:'',errorReason:'',analysis:'',knowledgePoints:[],pitfalls:'',variation:'',status:'未掌握',nextReview:today(),interval:0,images:[],reviewHistory:[],createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),deleted:false,source:'手动录入',...recordDefaults('manual'),...fields};}
export function validDate(s){if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;const d=new Date(s+'T12:00:00Z');return !isNaN(d)&&d.toISOString().slice(0,10)===s;}
const str=(x,max)=>typeof x==='string'&&x.length<=max;
export function validateCard(c){
 validateRecordFields(c);
 if(!c||!str(c.id,180)||!c.id||!str(c.title,200)||!c.title.trim()||!SUBJECTS.includes(c.subject)||!STATUSES.includes(c.status))throw Error('题目编号、标题、学科或掌握状态不正确。');
 for(const k of ['statement','originalAnswer','errorReason','analysis','pitfalls','variation','chapter','source'])if(!str(c[k],100000))throw Error('题目文字格式不正确或超过 10 万字。');
 if(!validDate(c.nextReview)||!Number.isFinite(c.interval)||c.interval<0||c.interval>36500||typeof c.deleted!=='boolean')throw Error('复习日期或间隔不正确。');
 if(!Array.isArray(c.knowledgePoints)||c.knowledgePoints.length>100||!c.knowledgePoints.every(x=>str(x,120)))throw Error('知识点格式不正确。');
 if(!Array.isArray(c.images)||c.images.length>10||!c.images.every(i=>i&&str(i.name,200)&&str(i.data,2800000)&&/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]*={0,2}$/.test(i.data))||JSON.stringify(c.images).length>7000000)throw Error('图片需为 PNG/JPEG/WebP/GIF，每张不超过 2 MB，每题总计不超过 5 MB。');
 if(!Array.isArray(c.reviewHistory)||c.reviewHistory.length>10000||!c.reviewHistory.every(r=>r&&str(r.id,180)&&['again','hard','good','easy'].includes(r.rating)&&str(r.answer,100000)&&typeof r.at==='string'&&!isNaN(Date.parse(r.at))))throw Error('复习记录格式不正确。');
 if(![c.createdAt,c.updatedAt].every(d=>typeof d==='string'&&!isNaN(Date.parse(d))))throw Error('记录时间不正确。');
 return c;
}
export const legacyQuestions=[
 {q:'当 $x \\to 0$ 时，$\\sin x/x$ 的极限是？',options:['0','1','∞','不存在'],correct:1,explain:'角度使用弧度。利用重要极限：$$\\lim_{x\\to0}\\frac{\\sin x}{x}=1.$$左右极限相同。不能直接以 0/0 作为答案。'},
 {q:'函数 $f(x)=x^2$ 在 $x=2$ 处的导数是？',options:['2','4','6','8'],correct:1,explain:'先求一般导函数 $f\'(x)=2x$，再代入 $x=2$：$f\'(2)=4$。导数值代表这一点切线的斜率。'},
 {q:'当 $x\\to0$ 时，$(1-\\cos x)/x$ 的极限是？',options:['0','1','2','不存在'],correct:0,explain:'先用半角公式 $1-\\cos x=2\\sin^2(x/2)$。原式等于 $\\frac{\\sin(x/2)}{x/2}\\sin(x/2)$，两因子分别趋于 1 和 0，因此极限为 0。'},
 {q:'函数 $f(x)=3x+2$ 的导数是？',options:['0','2','3','3x'],correct:2,explain:'求导具有线性性。$(3x)\'=3$，常数 $2$ 的导数为 0，故 $f\'(x)=3$。'},
 {q:'当 $x\\to+\\infty$ 时，$1/x$ 的极限是？',options:['1','0','+∞','−1'],correct:1,explain:'任取 $\\varepsilon>0$，当 $x>1/\\varepsilon$ 时有 $0<1/x<\\varepsilon$。所以极限为 0。'}];
// Stable content IDs make repeated legacy imports safe without discarding the source archive.
export function hash(value){const s=typeof value==='string'?value:canonical(value);let h=2166136261;for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619);}return (h>>>0).toString(16);}
export function canonical(v){if(Array.isArray(v))return '['+v.map(canonical).join(',')+']';if(v&&typeof v==='object')return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';return JSON.stringify(v);}
export const same=(a,b)=>canonical(a)===canonical(b);
export function parseImport(raw){
 let cards=[],pendingSources=[],migrationId,history={days:[],sessions:[]};const epoch='2026-11-11T00:00:00.000Z';
 if(raw?.schemaVersion!==undefined){
  if(![3,4].includes(raw.schemaVersion)||!Array.isArray(raw.cards))throw Error('不支持这个备份版本。请选择 V3/V4 JSON 或旧版原始导出。');
  cards=raw.cards.map(c=>validateCard(normalizeCard(structuredClone(c))));history=raw.history??history;
  pendingSources=validatePendingSources(structuredClone(raw.pendingSources??[]));
  if(!history||!Array.isArray(history.days)||!history.days.every(validDate)||!Array.isArray(history.sessions))throw Error('学习历史格式不正确。');
 }else if(raw&&Array.isArray(raw.mistakes)&&raw.answers){
  if(!validDate(raw.date)||!raw.answers||Array.isArray(raw.answers)||typeof raw.answers!=='object'||!Object.entries(raw.answers).every(([i,a])=>/^[0-4]$/.test(i)&&Number.isInteger(a)&&a>=0&&a<4)||!Array.isArray(raw.read)||!raw.read.every(s=>['limit','derivative','matrix','determinant'].includes(s))||!Array.isArray(raw.days)||!raw.days.every(validDate)||!raw.mistakes.every(m=>m&&Number.isInteger(m.id)&&m.id>=0&&m.id<5&&Number.isInteger(m.answer)&&m.answer>=0&&m.answer<4))throw Error('旧版学习记录损坏；原有数据未改动。');
  history={days:[...raw.days],sessions:[{date:raw.date,answers:raw.answers,read:raw.read}]};
  cards=raw.mistakes.map(m=>{const q=legacyQuestions[m.id];return newCard({...recordDefaults('legacy'),id:`legacy-v1-${m.id}-${m.answer}`,title:['正弦重要极限','幂函数在一点的导数','半角公式与极限','一次函数求导','无穷远处的倒数极限'][m.id],statement:q.q,originalAnswer:q.options[m.answer],analysis:q.explain,errorReason:'旧版仅保存选项，尚未记录错误原因。',knowledgePoints:[m.id===1||m.id===3?'导数':'极限'],source:'旧版 V1/V2 学习记录',createdAt:epoch,updatedAt:epoch,nextReview:raw.date,legacy:structuredClone(m)});});
 }else if(Array.isArray(raw)||Array.isArray(raw?.questions)){
  const rows=Array.isArray(raw)?raw:raw.questions;
  cards=rows.map((r)=>{
   if(!r||!str(r.title,200)||!str(r.statement,100000)||!str(r.answer,100000))throw Error('旧题库须包含 title、statement、answer。');
   return validateCard(newCard({...recordDefaults('legacy'),id:String(r.id??'legacy-question-'+hash(r)),title:r.title,statement:r.statement,analysis:r.answer,subject:SUBJECTS.includes(r.subject)?r.subject:'高等数学',knowledgePoints:r.topic?[String(r.topic)]:[],source:r.source_note||'旧 Supabase 题库',createdAt:r.created_at||epoch,updatedAt:r.updated_at||epoch,nextReview:(r.created_at||epoch).slice(0,10),legacy:structuredClone(r)}));
  });
 }else throw Error('无法识别该 JSON。请使用旧版学习记录、questions 数组或 V3 备份。');
 if(new Set(cards.map(c=>c.id)).size!==cards.length)throw Error('文件中有重复题目编号，未导入。');
 if(raw?.migration!==undefined){
  const m=raw.migration;
  if(!m||m.kind!=='study-records'||m.version!==1||!str(m.id,120)||!m.id||!cards.every(c=>c.migrationKey.startsWith(m.id+':')))throw Error('学习迁移包标识或版本不正确。');
  if(new Set(cards.map(c=>c.migrationKey)).size!==cards.length)throw Error('迁移包中有重复的学习记录标识。');
  migrationId=m.id;
 }
 return {cards,history,pendingSources,migrationId,raw:structuredClone(raw)};
}
export function mergePendingSources(existing,incoming){
 const map=new Map(existing.map(item=>[item.id,item])),idMap=Object.create(null);let added=0;
 for(const item of incoming){
  const equivalent=[...map.values()].find(saved=>same({...saved,id:item.id},item));
  if(equivalent){idMap[item.id]=equivalent.id;continue;}
  const copy=structuredClone(item),base=copy.id.slice(0,120)+'-source-'+hash(copy);let n=0;
  while(map.has(copy.id)){if(same(map.get(copy.id),copy))break;copy.id=base+(n++?'-'+n:'');}
  if(map.has(copy.id)){idMap[item.id]=copy.id;continue;}map.set(copy.id,copy);idMap[item.id]=copy.id;added++;
 }
 return {pendingSources:[...map.values()],added,idMap};
}
export function remapSourceLeads(cards,idMap){return cards.map(c=>({...c,sourceLeadIds:(c.sourceLeadIds??[]).map(id=>Object.hasOwn(idMap,id)?idMap[id]:id)}));}
export function mergeImportWithIdMap(existing,incoming,{migrationId}={}){
 const map=new Map(existing.map(c=>[c.id,c])),idMap=Object.create(null);let added=0,copies=0;
 const setMap=(fromId,toId)=>Object.defineProperty(idMap,fromId,{value:toId,writable:true,enumerable:true,configurable:true});
 for(const original of incoming){let c=structuredClone(original);const fingerprint=original.id+'|'+hash(original);
  // Only an explicit migration package uses semantic identity. Normal backups
  // still preserve divergent edits as copies, including cards with these keys.
  if(migrationId&&c.migrationKey?.startsWith(migrationId+':')){
   const matched=[...map.values()].find(saved=>saved.migrationKey===c.migrationKey);
   if(matched){setMap(original.id,matched.id);continue;}
  }
  const existingCopy=[...map.values()].find(saved=>saved.importOrigin===fingerprint);
  if(existingCopy){setMap(original.id,existingCopy.id);continue;}
  if(map.has(c.id)){if(same(map.get(c.id),c)){setMap(original.id,c.id);continue;}const base=c.id.slice(0,120)+'-import-'+hash(c);c.id=base;c.title=(c.title+'（导入副本）').slice(0,200);c.importOrigin=fingerprint;let suffix=0;
   while(map.has(c.id)){if(same(map.get(c.id),c))break;c.id=base+'-'+(++suffix);}
   if(map.has(c.id)&&same(map.get(c.id),c)){setMap(original.id,c.id);continue;}copies++;
  }validateCard(c);map.set(c.id,c);setMap(original.id,c.id);added++;
 }
 return {cards:[...map.values()],added,copies,idMap};
}
export function mergeImport(existing,incoming,opts){const {cards,added,copies}=mergeImportWithIdMap(existing,incoming,opts);return {cards,added,copies};}
export function scheduleReview(card,rating,answer='',at=new Date().toISOString()){
 if(!card||!canReview(card))throw Error('此记录已删除或尚待整理，不能提交复习。');
 if(!['again','hard','good','easy'].includes(rating))throw Error('未知复习评价');
 const interval=rating==='again'?1:rating==='hard'?Math.max(1,Math.ceil(card.interval*1.2)):rating==='good'?Math.max(3,Math.ceil(card.interval*2)):Math.max(7,Math.ceil(card.interval*3));
 const d=new Date(today(at)+'T12:00:00');d.setDate(d.getDate()+Math.min(36500,interval));
 return {...card,interval:Math.min(36500,interval),status:{again:'未掌握',hard:'学习中',good:'已理解',easy:'复习通过'}[rating],nextReview:today(d),updatedAt:new Date(at).toISOString(),reviewHistory:[...card.reviewHistory,{id:uid(),at:new Date(at).toISOString(),rating,answer}]};
}
export function reconcile(local,remote){if(!local)return 'pull';if(same(local.data,remote.payload))return 'ack';if(!local.dirty)return remote.version!==local.baseVersion?'pull':'keep';return remote.version!==local.baseVersion?'conflict':'keep';}
