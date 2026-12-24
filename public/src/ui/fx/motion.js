// 按键与转场的小互动：按下涟漪 + 轻震动、“开始复习”推门展开、主栏目切换时红色斜带一扫而过。
// 全部本地实现；系统开启“减少动态效果”时一律不做。只加装饰元素（无文字），不改业务 DOM。
const reduced=()=>{try{return matchMedia('(prefers-reduced-motion: reduce)').matches;}catch{return false;}};
const PRESS='.primary,.secondary,.ml-go,#add,.kh-cta';

function ripple(ev){
  const btn=ev.target.closest?.(PRESS);
  if(!btn||btn.disabled||reduced())return;
  const r=btn.getBoundingClientRect(),size=Math.max(r.width,r.height)*2;
  const dot=document.createElement('span');
  dot.className='fx-ripple';dot.setAttribute('aria-hidden','true');
  dot.style.cssText=`width:${size}px;height:${size}px;left:${ev.clientX-r.left-size/2}px;top:${ev.clientY-r.top-size/2}px`;
  btn.append(dot);
  dot.addEventListener('animationend',()=>dot.remove(),{once:true});
  setTimeout(()=>dot.remove(),900);
  try{if(ev.pointerType!=='mouse')navigator.vibrate?.(8);}catch{}
}

let sweepEl=null;
/** 红色斜带一扫而过（约 380ms），不挡点击。 */
export function sweep(){
  if(reduced())return;
  if(!sweepEl){sweepEl=document.createElement('div');sweepEl.className='fx-sweep';sweepEl.setAttribute('aria-hidden','true');document.body.append(sweepEl);}
  sweepEl.classList.remove('go');void sweepEl.offsetWidth;sweepEl.classList.add('go');
}

let doorFrom=null;
function watchDoor(){
  const dlg=document.getElementById('detail');
  if(!dlg)return;
  new MutationObserver(()=>{
    if(!dlg.open){
      if(dlg.dataset.wasReview==='1'){delete dlg.dataset.wasReview;sweep();}
      return;
    }
    if(dlg.classList.contains('is-review'))dlg.dataset.wasReview='1';
    if(!doorFrom||Date.now()-doorFrom.at>1500||reduced()){doorFrom=null;return;}
    const b=doorFrom.rect,d=dlg.getBoundingClientRect();doorFrom=null;
    const px=v=>Math.max(0,Math.round(v))+'px';
    dlg.style.setProperty('--door-t',px(b.top-d.top));
    dlg.style.setProperty('--door-r',px(d.right-b.right));
    dlg.style.setProperty('--door-b',px(d.bottom-b.bottom));
    dlg.style.setProperty('--door-l',px(b.left-d.left));
    dlg.classList.remove('fx-door');void dlg.offsetWidth;dlg.classList.add('fx-door');
    dlg.addEventListener('animationend',()=>dlg.classList.remove('fx-door'),{once:true});
  }).observe(dlg,{attributes:true,attributeFilter:['open']});
}

export function initMotion(){
  document.addEventListener('pointerdown',ripple,{passive:true});
  document.addEventListener('click',ev=>{
    const start=ev.target.closest?.('[data-action="start-review"]');
    if(start)doorFrom={rect:start.getBoundingClientRect(),at:Date.now()};
    const nav=ev.target.closest?.('.sidebar nav [data-nav-entry]');
    if(nav&&!nav.classList.contains('active'))sweep();
  },true);
  watchDoor();
}
