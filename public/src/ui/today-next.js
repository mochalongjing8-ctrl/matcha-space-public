// 今日页的两条“接着做”：继续上次的工作台草稿，和一条可以跳过的薄弱建议（PRD 4.1 五入口：今日突出继续学习、到期复习和一条可跳过的薄弱建议）。
// 只读：不改卡片、不改掌握等级；“跳过”只记在本机，当天有效。
import {local} from '../lab/account.js';
import {esc} from './dom.js';

const LAB_KEY='matcha.lab.v1';
export const WEAK_SKIP_KEY='matcha.weakSkip.v1';

/** 读工作台草稿，返回可继续的摘要；没开始或读不到就返回 null。 */
export function labResume(raw=(()=>{try{return local.getItem(LAB_KEY);}catch{return null;}})()){
  let d;
  try{d=JSON.parse(raw||'null');}catch{return null;}
  if(!d||!d.started)return null;
  const steps=Array.isArray(d.steps)?d.steps.filter(s=>s&&s.sent).length:0;
  const title=String(d.title||'').replace(/\\begin\{bmatrix\}[\s\S]*?\\end\{bmatrix\}/g,'矩阵').replace(/\s+/g,' ').trim();
  if(!title&&!steps&&!d.confirmed)return null;
  return {title:title.length>28?title.slice(0,28)+'…':title||'一道矩阵题',steps,exam:d.mode==='考试'&&d.confirmed&&!d.graded};
}

/** 读今天跳过的薄弱节点；日期不是今天就当作没跳过。 */
export function readWeakSkip(dateKey,store=globalThis.localStorage){
  try{
    const v=JSON.parse(store?.getItem(WEAK_SKIP_KEY)||'null');
    return v&&v.date===dateKey&&Array.isArray(v.ids)?v.ids:[];
  }catch{return [];}
}
export function addWeakSkip(dateKey,id,store=globalThis.localStorage){
  const ids=[...new Set([...readWeakSkip(dateKey,store),id])].slice(-50);
  try{store?.setItem(WEAK_SKIP_KEY,JSON.stringify({date:dateKey,ids}));}catch{}
  return ids;
}

/** 从薄弱排序里挑第一条今天没跳过的。 */
export function pickWeak(candidates,skipped=[]){
  const skip=new Set(skipped);
  return (candidates||[]).find(c=>c?.node?.id&&!skip.has(c.node.id))||null;
}

export function resumeHTML(r){
  if(!r)return '';
  return `<button type="button" class="kh-next kh-resume" data-view="lab"><span class="kh-next-tag">继续</span><span class="kh-next-main">${r.exam?'考试未交卷：':'工作台：'}${esc(r.title)}</span><small>${r.steps?`已做 ${r.steps} 步`:'接着做'}</small><span aria-hidden="true">→</span></button>`;
}

export function weakHTML(w){
  if(!w)return '';
  return `<div class="kh-next kh-weak" data-weak-node="${esc(w.node.id)}"><button type="button" class="kh-weak-go" data-weak-open="${esc(w.node.id)}" data-weak-subject="${esc(w.node.subjectId||'')}"><span class="kh-next-tag">薄弱</span><span class="kh-next-main">${esc(w.node.name)}</span><small>${esc(w.suggestedAction)}</small></button><button type="button" class="kh-weak-skip" data-weak-skip="${esc(w.node.id)}" aria-label="今天跳过这条建议">跳过</button></div>`;
}
