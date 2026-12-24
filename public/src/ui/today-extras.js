// 今日页的几个小互动所需的纯数据计算：错题回访、抹茶苗、一周回顾。
// 只读卡片和复习记录，不改任何数据；不访问 DOM 或存储，便于单元测试。
import {studyTitle} from '../lessons.js';

const DAY=86400000;
const keyOf=at=>new Date(at).toLocaleDateString('sv-SE');
const dayNum=key=>Math.round(new Date(key+'T12:00:00').getTime()/DAY);
const ok=r=>r.rating==='good'||r.rating==='easy';

function sortedHistory(c){return [...(c.reviewHistory||[])].sort((a,b)=>String(a.at).localeCompare(String(b.at)));}

/**
 * 错题回访：两到五天前评过“没想起来”、之后还没答对、今天也不在到期队列里的题，按日期挑一道。
 * @returns {{card:object,daysAgo:number}|null}
 */
export function revisitPick(cards,todayKey,isDue=()=>false){
  const t=dayNum(todayKey);
  const pool=[];
  for(const c of cards){
    if(c.recordType==='pending'||c.deleted||isDue(c))continue;
    const h=sortedHistory(c);
    let lastMiss=-1;
    h.forEach((r,i)=>{if(r.rating==='again')lastMiss=i;});
    if(lastMiss<0)continue;
    if(h.slice(lastMiss+1).some(ok))continue;
    const daysAgo=t-dayNum(keyOf(h[lastMiss].at));
    if(daysAgo>=2&&daysAgo<=5)pool.push({card:c,daysAgo});
  }
  if(!pool.length)return null;
  pool.sort((a,b)=>String(a.card.id).localeCompare(String(b.card.id)));
  return pool[t%pool.length];
}

/** 今天“毕业”的回访题：曾经评过“没想起来”，今天答对了。 */
export function graduatedToday(cards,todayKey){
  const out=[];
  for(const c of cards){
    if(c.deleted)continue;
    const h=sortedHistory(c);
    const todayOk=h.findIndex(r=>keyOf(r.at)===todayKey&&ok(r));
    if(todayOk>0&&h.slice(0,todayOk).some(r=>r.rating==='again'&&keyOf(r.at)!==todayKey))out.push(c);
  }
  return out;
}

/**
 * 抹茶苗：每复习一次长一点（0–5 级），超过 7 天没有任何复习就有点蔫。
 * @returns {{stage:number,droop:boolean,total:number}}
 */
export function sproutState(cards,todayKey){
  let total=0,last=null;
  for(const c of cards)for(const r of c.reviewHistory||[]){
    total++;const k=keyOf(r.at);if(!last||k>last)last=k;
  }
  const stage=Math.min(5,Math.floor(total/3)+(total>0?1:0));
  const droop=Boolean(last)&&dayNum(todayKey)-dayNum(last)>=7;
  return {stage,droop,total};
}

/** 本周（周一到今天，或 rolling 时最近 7 天）的回顾：复习次数、攻下的知识点、最难的一题。 */
export function weeklyRecap(cards,todayKey,{rolling=false}={}){
  const t=new Date(todayKey+'T12:00:00');
  const offset=rolling?6:(t.getDay()+6)%7; // 周一为 0；rolling 时取最近 7 天
  const startKey=keyOf(t.getTime()-offset*DAY);
  let reviews=0;const points=new Map();let hardest=null;
  for(const c of cards){
    if(c.deleted)continue;
    const week=(c.reviewHistory||[]).filter(r=>{const k=keyOf(r.at);return k>=startKey&&k<=todayKey;});
    if(!week.length)continue;
    reviews+=week.length;
    if(week.some(ok))for(const p of c.knowledgePoints||[])points.set(p,(points.get(p)||0)+1);
    const misses=week.filter(r=>r.rating==='again'||r.rating==='hard').length;
    if(misses&&(!hardest||misses>hardest.misses))hardest={card:c,title:studyTitle(c),misses};
  }
  const conquered=[...points.entries()].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).slice(0,5).map(([p])=>p);
  return {startKey,endKey:todayKey,reviews,conquered,hardest};
}
