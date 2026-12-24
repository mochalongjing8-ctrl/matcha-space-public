// 称呼与到访记录：只保存在本机浏览器（localStorage），不进备份、不上传。
import {today} from '../core.js';

const NAME_KEY='matcha.nickname.v1',ASKED_KEY='matcha.nickname.asked.v1',VISIT_KEY='matcha.lastVisit.v1';
const store=()=>{try{return globalThis.localStorage||null;}catch{return null;}};

export function getNickname(){
  try{return (store()?.getItem(NAME_KEY)||'').trim().slice(0,12);}catch{return '';}
}
export function setNickname(value){
  const v=String(value||'').replace(/\s+/g,' ').trim().slice(0,12);
  try{const s=store();if(!s)return v;if(v)s.setItem(NAME_KEY,v);else s.removeItem(NAME_KEY);s.setItem(ASKED_KEY,'1');}catch{}
  return v;
}
/** 第一次打开时是否该问一句称呼（问过或跳过后不再问）。 */
export function shouldAskNickname(){
  try{const s=store();return Boolean(s)&&!s.getItem(ASKED_KEY)&&!getNickname();}catch{return false;}
}
export function skipNickname(){try{store()?.setItem(ASKED_KEY,'1');}catch{}}

let visit=null;
/** 本次打开页面时距上次打开的天数（同一次打开内结果固定），并记下今天。 */
export function visitInfo(){
  if(visit)return visit;
  const now=today();let daysAway=0;
  try{
    const s=store(),last=s?.getItem(VISIT_KEY);
    if(last&&/^\d{4}-\d{2}-\d{2}$/.test(last))daysAway=Math.max(0,Math.round((new Date(now+'T12:00:00')-new Date(last+'T12:00:00'))/86400000));
    s?.setItem(VISIT_KEY,now);
  }catch{}
  visit={daysAway};
  return visit;
}

/** 接线：今日页的首次称呼条和「我的」里的称呼表单。onChange 在保存或跳过后调用，用来重绘。 */
export function wireNickname(root,onChange){
  if(!root)return;
  root.querySelectorAll('form[data-nickname-form]').forEach(form=>{
    form.onsubmit=ev=>{
      ev.preventDefault();
      const input=form.querySelector('input');
      setNickname(input?.value||'');
      onChange?.();
    };
    const skip=form.querySelector('[data-nickname-skip]');
    if(skip)skip.onclick=()=>{skipNickname();onChange?.();};
  });
}
