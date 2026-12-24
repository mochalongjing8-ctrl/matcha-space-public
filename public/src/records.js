// Additive metadata: neutral defaults preserve what old records actually say.
export const RECORD_TYPES={mistake:'错题',unsolved:'不会',knowledge_gap:'知识盲区',correct_solution:'正确解题',learning_process:'学习过程',pending:'待整理',unclassified:'未分类'};
export const CONTENT_STATUSES={complete:'内容已录入',needs_source:'待补原始材料'};
const text=(s,max=100000)=>typeof s==='string'&&s.length<=max;
export function recordDefaults(kind='legacy'){
 return {recordType:'unclassified',contentStatus:'complete',organization:null,prerequisites:[],reviewAdvice:'',sourceLimitations:'',missingFields:[],evidence:[],sourceLeadIds:[],migrationKey:'',mathAudit:{status:'not_checked',summary:''},provenance:{kind,verification:kind==='manual'?'user_provided':'unverified',conversationId:'',messageId:'',quote:''}};
}
export function normalizeCard(card){return {...recordDefaults(),...card};}
export function validateRecordFields(card){
 const c=normalizeCard(card),p=c.provenance;
 if(!Object.hasOwn(RECORD_TYPES,c.recordType)||!Object.hasOwn(CONTENT_STATUSES,c.contentStatus))throw Error('记录分类或内容完整性不正确。');
 if(c.organization!==null&&(!c.organization||c.organization.version!==1||!Object.hasOwn(RECORD_TYPES,c.organization.previousType)||!['missing_material','title_only','completed'].includes(c.organization.reason)))throw Error('整理信息格式不正确。');
 if(!Array.isArray(c.prerequisites)||c.prerequisites.length>100||!c.prerequisites.every(s=>text(s,120)))throw Error('前置知识格式不正确。');
 if(!p||!['manual','builtin','legacy','conversation'].includes(p.kind)||!['unverified','user_provided','confirmed','pending_source'].includes(p.verification))throw Error('来源或核实状态不正确。');
 for(const key of ['conversationId','messageId','quote'])if(p[key]!==undefined&&!text(p[key]))throw Error('来源证据格式不正确。');
 if(p.kind==='conversation'&&p.verification==='confirmed'&&(!p.conversationId?.trim()||!p.messageId?.trim()||!p.quote?.trim()))throw Error('已确认的对话记录须包含对话、消息编号及原文证据。');
 for(const k of ['reviewAdvice','sourceLimitations'])if(!text(c[k]))throw Error('复习建议或来源范围格式不正确。');
 if(!text(c.migrationKey,180))throw Error('迁移标识格式不正确。');
 if(!Array.isArray(c.sourceLeadIds)||c.sourceLeadIds.length>20||!c.sourceLeadIds.every(s=>text(s,180)&&s))throw Error('历史线索编号不正确。');
 if(!Array.isArray(c.missingFields)||c.missingFields.length>20||!c.missingFields.every(s=>['originalStatement','originalAnswer','originalImage','specificError','occurredAt','recurrence','answerResult'].includes(s)))throw Error('缺失材料字段不正确。');
 if(!c.mathAudit||!['not_checked','checked_concept','awaiting_original'].includes(c.mathAudit.status)||!text(c.mathAudit.summary))throw Error('数学核对状态不正确。');
 if(!Array.isArray(c.evidence)||c.evidence.length>20)throw Error('学习证据格式不正确。');
 for(const e of c.evidence){
  if(!e||!['user_message','assistant_message','current_request'].includes(e.kind)||!text(e.quote)||!e.quote.trim()||!text(e.scope,1000))throw Error('学习证据内容不正确。');
  if(e.kind!=='current_request'&&!['conversationId','messageId'].every(k=>text(e[k],180)&&e[k].trim()))throw Error('对话证据缺少原始编号。');
 }
}
export function validatePendingSources(items){
 if(!Array.isArray(items))throw Error('待核实清单格式不正确。');
 const ids=new Set();
 for(const item of items){
  const s=item?.source;
  if(!item||!text(item.id,180)||!item.id||ids.has(item.id)||!text(item.title,200)||!item.title.trim()||!['高等数学','线性代数','C语言','其他'].includes(item.subject))throw Error('待核实条目编号、标题或学科不正确。');
  if(!s||s.kind!=='assistant_recap'||!['conversationId','messageId','quote'].every(k=>text(s[k])&&s[k].trim()))throw Error('待核实条目须保留助手回顾的原文出处。');
  if(!Array.isArray(item.missingFields)||!item.missingFields.length||!item.missingFields.every(k=>['statement','originalAnswer','recordType','occurredAt','analysis'].includes(k)))throw Error('待核实条目的缺失字段不正确。');
  ids.add(item.id);
 }
 return items;
}
