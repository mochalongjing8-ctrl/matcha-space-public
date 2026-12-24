import {normalizeCard} from './records.js';
import {studyContentValue,lessonFor,hasStudyMaterial} from './lessons.js';

const referenceOnly=s=>/^(?:高数)?(?:习题\s*\d+(?:-\d+)?\s*)?第\s*\d+\s*题[。\s]*$/.test(s);
export function hasProblemMaterial(c){const statement=studyContentValue(c,'statement');return c.images?.length>0||!referenceOnly(statement)&&hasStudyMaterial(statement);}
export function hasExplanation(c){return !!lessonFor(c)||hasStudyMaterial(studyContentValue(c,'analysis'));}
const confirmedExperience=c=>c.migrationKey==='matcha-phase1-real-2026-11-14:calculus-18'&&c.recordType==='correct_solution'&&!!c.confirmedResult;
export function confirmedSolutionStatus(c){return {original:hasProblemMaterial(c)?'原题已补充':'原题待补全',derivation:'完整推导待核验',review:'暂不参与正式复习'};}
export function organizeRecord(input){
 let c=normalizeCard(input);
 const prefix='matcha-phase1-real-2026-11-14:';
 if(!c.phase1Finalized&&!c.deleted&&c.organization?.reason!=='completed'){
  if(c.migrationKey===prefix+'calculus-18'&&(c.recordType==='correct_solution'||c.recordType==='pending'&&c.organization?.previousType==='correct_solution'))c={...c,recordType:'correct_solution',confirmedResult:'$a=\\frac12,\\quad b=1,\\quad c=1$',confirmedResultSource:{kind:'current_request',quote:'先修正高数第18题分类为正确解题记录（仅使用已确认答案 a=1/2、b=1、c=1，不编造缺失题干或推导）',scope:'本轮用户确认答案与正确解题经历，不支持复原原题或推导',confirmedAt:'2026-11-14'},phase1Finalized:1};
  if(c.migrationKey===prefix+'higher-derivative'&&(c.recordType==='learning_process'||c.recordType==='pending'&&c.organization?.previousType==='learning_process'))c={...c,recordType:'learning_process',contentStatus:'complete',teachingSupplement:'phase1-final-v1',phase1Finalized:1};
 }
 // An acknowledged correct experience can lack the original problem. Keep its type,
 // while canReview still requires complete material and a usable explanation.
 if(confirmedExperience(c)){
  const state=confirmedSolutionStatus(c);
  c={...c,currentMissingFields:c.missingFields.filter(k=>k!=='answerResult'&&!(k==='originalStatement'&&hasProblemMaterial(c))&&!(k==='originalImage'&&c.images.length)),mathAudit:{...c.mathAudit,summary:`已确认答案 a=1/2、b=1、c=1；${state.original}；${state.derivation}；${state.review}。`}};
  if(c.contentStatus==='needs_source')return c;
 }
 if(c.recordType==='pending')return {...c,contentStatus:'needs_source'};
 const incomplete=c.contentStatus==='needs_source';
 const titleOnly=['mistake','unsolved','correct_solution','learning_process','unclassified'].includes(c.recordType)&&!hasProblemMaterial(c)&&!(c.teachingSupplement&&lessonFor(c));
 const emptyConcept=c.recordType==='knowledge_gap'&&!hasExplanation(c);
 const invalidCompletion=c.organization?.reason==='completed'&&!hasExplanation(c);
 const unfinished=c.organization&&c.organization.reason!=='completed'&&!(c.teachingSupplement&&lessonFor(c))&&!confirmedExperience(c);
 if(!incomplete&&!titleOnly&&!emptyConcept&&!invalidCompletion&&!unfinished)return c;
 return {...c,recordType:'pending',contentStatus:'needs_source',organization:{version:1,previousType:c.organization?.previousType??c.recordType,reason:incomplete||emptyConcept?'missing_material':'title_only'}};
}
export function canReview(c){const r=organizeRecord(c);return !r.deleted&&r.recordType!=='pending'&&r.contentStatus==='complete'&&hasExplanation(r)&&!confirmedExperience(r);}
export function studyStats(cards,date){
 const active=cards.map(organizeRecord).filter(c=>!c.deleted);
 return {mistakes:active.filter(c=>c.recordType==='mistake').length,knowledge:active.filter(c=>c.recordType==='knowledge_gap').length,pending:active.filter(c=>c.recordType==='pending').length,due:active.filter(c=>canReview(c)&&c.nextReview<=date).length};
}
export function completeRecord(card,type){
 if(!['mistake','unsolved','knowledge_gap','correct_solution','learning_process'].includes(type))throw Error('请选择整理后的学习分类。');
 if(type!=='knowledge_gap'&&!hasProblemMaterial(card))throw Error('请先补全原题或上传题目图片。');
 if(!hasExplanation(card))throw Error(type==='knowledge_gap'?'请先写下可学习的概念解释，不能只保留整理说明。':'请先补充真实的解题步骤。');
 return {...card,recordType:type,contentStatus:'complete',organization:{version:1,previousType:card.organization?.previousType??card.recordType,reason:'completed'}};
}
