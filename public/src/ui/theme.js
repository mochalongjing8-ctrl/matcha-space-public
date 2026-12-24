// 瑞士暖岩工业纸本（paper，默认）/ 工业碳黑（noir）主题切换与持久化。
// 只读取和写入界面偏好 localStorage['matcha-theme-v4']，绝不触碰学习数据。
import {$} from './dom.js';
import {icon} from './icons.js';

const KEY='matcha-theme-v4';

export function getTheme(){
  return document.documentElement.dataset.theme==='noir'?'noir':'paper';
}

function syncUI(theme){
  document.documentElement.dataset.theme=theme;
  const meta=document.querySelector('meta[name="theme-color"]');
  if(meta)meta.setAttribute('content',theme==='noir'?'#090d0b':'#f3f0ea');
  const btn=$('#theme-toggle');
  if(btn){
    btn.innerHTML=icon(theme==='paper'?'theme':'sun');
    btn.title=theme==='paper'?'切换到工业碳黑（深色）':'切换到瑞士暖岩纸本（浅色）';
    btn.setAttribute('aria-label',btn.title);
  }
}

export function toggleTheme(){
  const next=getTheme()==='paper'?'noir':'paper';
  try{localStorage.setItem(KEY,next);}catch{}
  syncUI(next);
  return next;
}

export function initTheme(){
  let saved='paper';
  try{
    const v=localStorage.getItem(KEY);
    if(v==='paper'||v==='noir')saved=v;
  }catch{}
  syncUI(saved);
  $('#theme-toggle')?.addEventListener('click',toggleTheme);
}
