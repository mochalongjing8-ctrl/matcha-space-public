// 今日页与知识网络的小互动：抹茶苗图形、长按问候图标换句、一周回顾存成图片、知识点点亮。
// 全部本地实现，离线可用；“减少动态效果”时只换内容不做动画。
import {GREETING_LINES} from './greeting-lines.js';
import {fillLine} from './greeting.js';
import {getNickname} from './nickname.js';
import {esc} from './dom.js';

/** 细线抹茶苗：stage 0–5 越来越高、叶子越来越多。 */
export function sproutSVG(stage=0){
  const s=Math.max(0,Math.min(5,stage|0));
  const top=38-s*5.2;
  const leaves=[
    'M20 34c-5 0-8-3-8-7 5 0 8 3 8 7z','M20 30c5 0 8-3 8-7-5 0-8 3-8 7z',
    'M20 25c-4.5 0-7.5-2.8-7.5-6.5 4.5 0 7.5 2.8 7.5 6.5z','M20 21c4.5 0 7.5-2.8 7.5-6.5-4.5 0-7.5 2.8-7.5 6.5z',
    'M20 16c-4 0-6.5-2.5-6.5-5.8 4 0 6.5 2.5 6.5 5.8z'
  ].slice(0,s);
  return `<svg viewBox="0 0 40 48" aria-hidden="true"><path class="sp-pot" d="M11 40h18l-2 6H13z"/>${s?`<path class="sp-stem" d="M20 40V${top.toFixed(1)}"/>`:'<path class="sp-seed" d="M18 38.5a2 1.4 0 1 0 4 0 2 1.4 0 1 0-4 0"/>'}${leaves.map(d=>`<path class="sp-leaf" d="${d}"/>`).join('')}</svg>`;
}

/** 一周回顾卡片（今日页周日显示，「我的」里随时可看）。 */
export function recapHTML(r,label='本周回顾'){
  const range=`${r.startKey.slice(5).replace('-','.')} – ${r.endKey.slice(5).replace('-','.')}`;
  return `<section class="kh-section kh-recap" aria-label="${esc(label)}" data-recap='${esc(JSON.stringify({label,range,reviews:r.reviews,conquered:r.conquered,hardest:r.hardest?.title||''}))}'>
    <div class="kh-label"><span>${esc(label)}</span><span>${esc(range)}</span></div>
    <p class="kh-recap-big"><strong>${r.reviews}</strong> 次复习</p>
    <p class="kh-recap-line"><span>攻下的知识点</span>${r.conquered.length?r.conquered.map(p=>`<em>${esc(p)}</em>`).join(''):'<i>这周还没有，下周见</i>'}</p>
    <p class="kh-recap-line"><span>最难的一题</span>${r.hardest?`<b>${esc(r.hardest.title)}</b>`:'<i>这周没有卡住的题</i>'}</p>
    <button type="button" class="secondary kh-recap-save" data-recap-save>存成图片</button>
  </section>`;
}

const reduced=()=>{try{return matchMedia('(prefers-reduced-motion: reduce)').matches;}catch{return false;}};

function swapGreeting(btn){
  const p=btn.closest('.kh-greet');if(!p)return;
  const group=GREETING_LINES[p.dataset.greet]||GREETING_LINES.morning;
  const i=(Number(p.dataset.greetI)||0)+1;p.dataset.greetI=String(i);
  const text=p.querySelector('.kh-greet-text');
  if(text)text.textContent=fillLine(group.lines[i%group.lines.length],{name:getNickname(),n:Number(p.dataset.n)||0});
  wiggle(btn);
}
function wiggle(btn){
  if(reduced())return;
  btn.classList.remove('is-wiggle');void btn.offsetWidth;btn.classList.add('is-wiggle');
}

async function saveRecap(section){
  let data;try{data=JSON.parse(section.dataset.recap||'{}');}catch{return;}
  const W=1080,H=1350,c=document.createElement('canvas');c.width=W;c.height=H;
  const g=c.getContext('2d');if(!g)return;
  const sans='"PingFang SC","HarmonyOS Sans SC","Microsoft YaHei",sans-serif',serif='"Songti SC","Noto Serif SC","SimSun",serif';
  g.fillStyle='#f3f0ea';g.fillRect(0,0,W,H);
  g.save();g.translate(0,250);g.rotate(-9*Math.PI/180);g.fillStyle='#b23a2c';g.fillRect(-100,-60,W+300,110);g.restore();
  g.fillStyle='#ffffff';g.font=`700 34px ${sans}`;g.save();g.translate(520,170);g.rotate(-9*Math.PI/180);g.fillText((data.label||'本周回顾')+' · '+data.range,0,0);g.restore();
  g.fillStyle='#1b1a18';g.font=`900 150px ${sans}`;g.fillText('一周',72,520);
  g.fillRect(72,575,W-144,6);
  g.font=`500 120px ${sans}`;const num=String(data.reviews||0),numW=g.measureText(num).width;g.fillText(num,72,760);
  g.font=`400 40px ${sans}`;g.fillStyle='#6a665e';g.fillText('次复习',72+numW+20,760);
  g.fillStyle='#6a665e';g.font=`400 34px ${sans}`;g.fillText('攻下的知识点',72,860);
  g.fillStyle='#2f4724';g.font=`600 44px ${serif}`;
  const pts=(data.conquered||[]).slice(0,5);(pts.length?pts:['这周还没有，下周见']).forEach((p,i)=>g.fillText(p.slice(0,18),72,930+i*62));
  g.fillStyle='#6a665e';g.font=`400 34px ${sans}`;g.fillText('最难的一题',72,1250-80);
  g.fillStyle='#1b1a18';g.font=`600 42px ${serif}`;g.fillText((data.hardest||'这周没有卡住的题').slice(0,20),72,1240);
  g.fillStyle='#4a6b3a';g.font=`600 28px ${sans}`;g.fillText('抹茶学习空间',W-72-g.measureText('抹茶学习空间').width,H-48);
  const blob=await new Promise(res=>c.toBlob(res,'image/png'));if(!blob)return;
  const url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download=`本周回顾-${(data.range||'').replace(/[^\d.]+/g,'_')}.png`;document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),4000);
}

/** 接线今日页（与「我的」）里的互动元素。 */
export function wireTodayFx(root){
  if(!root)return;
  root.querySelectorAll('[data-greet-swap]').forEach(btn=>{
    let timer=0,long=false;
    const start=()=>{long=false;clearTimeout(timer);timer=setTimeout(()=>{long=true;swapGreeting(btn);},450);};
    const cancel=()=>clearTimeout(timer);
    btn.addEventListener('pointerdown',start);
    ['pointerup','pointerleave','pointercancel'].forEach(t=>btn.addEventListener(t,cancel));
    btn.addEventListener('contextmenu',e=>e.preventDefault());
    btn.onclick=()=>{if(long){long=false;return;}wiggle(btn);};
    btn.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();swapGreeting(btn);}});
  });
  root.querySelectorAll('[data-recap-save]').forEach(b=>b.onclick=()=>saveRecap(b.closest('[data-recap]')));
}

/** 知识网络：掌握（基本掌握、熟练掌握）的节点由 CSS 按 data-mastery-level 亮起来；
 *  这里只做一件事：自上次看过后新点亮的节点，闪一下。去抖处理，尽量少碰 DOM。 */
const LIT_KEY='matcha.lit.v1';
export function initGraphGlow(){
  let timer=0;
  const scan=()=>{
    const nodes=document.querySelectorAll('.nk-gnode[data-mastery-level="basic"],.nk-gnode[data-mastery-level="proficient"]');
    if(!nodes.length)return;
    let raw=null;try{raw=localStorage.getItem(LIT_KEY);}catch{}
    let seen;try{seen=new Set(JSON.parse(raw||'[]'));}catch{seen=new Set();}
    const fresh=[];
    nodes.forEach(n=>{const id=n.dataset.graphNodeId;if(id&&!seen.has(id)){seen.add(id);fresh.push(n);}});
    if(!fresh.length&&raw)return;
    if(raw)fresh.forEach(n=>n.classList.add('is-lit-new'));
    try{localStorage.setItem(LIT_KEY,JSON.stringify([...seen].slice(-5000)));}catch{}
  };
  const main=document.getElementById('main');
  if(!main)return;
  new MutationObserver(()=>{clearTimeout(timer);timer=setTimeout(scan,600);}).observe(main,{childList:true,subtree:true});
}
