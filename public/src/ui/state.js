// 全局界面状态与派生数据。负责人：Claude。
// 所有视图都从这里读取状态；只有 reload() 会从 IndexedDB 重新读取。
import * as db from '../db.js';
import {canReview,today} from '../core.js';

export const VIEWS=['home','library','review','knowledge','network','lab','settings'];
export const VIEW_NAMES={home:'今日',library:'我的学习记录',review:'今日复习',knowledge:'知识索引',network:'知识网络',lab:'解题工作台',settings:'设置与数据'};

export const S={
  rows:[],cards:[],conflicts:[],history:{days:[],sessions:[]},pendingSources:[],
  view:'home',subject:'',query:'',status:'',typeFilter:'',sort:'updated',
  remote:null,syncing:false,syncMessage:'云同步未配置',knowledgeSyncMessage:'',retry:0,
  registration:null,installPrompt:null,
};

export const active=()=>S.cards.filter(c=>!c.deleted);
export const due=()=>active().filter(c=>canReview(c)&&c.nextReview<=today()).sort((a,b)=>a.nextReview.localeCompare(b.nextReview));

export async function reload(){
  S.rows=await db.allRecords();S.cards=S.rows.map(r=>r.data);
  S.conflicts=await db.allConflicts();
  S.history=await db.meta('history',{days:[],sessions:[]});
  S.pendingSources=await db.meta('pendingSources',[]);
}

/** 清空学习记录筛选，可附带新的筛选值。 */
export function resetFilters(patch={}){Object.assign(S,{subject:'',query:'',status:'',typeFilter:''},patch);}

/** 连续学习天数（与 3.4.1 算法一致）。 */
export function streak(){
  const days=new Set([...S.history.days,...active().flatMap(c=>c.reviewHistory.map(r=>today(r.at)))]);
  let n=0,d=new Date();if(!days.has(today()))d.setDate(d.getDate()-1);
  while(days.has(today(d))){n++;d.setDate(d.getDate()-1);}
  return n;
}
