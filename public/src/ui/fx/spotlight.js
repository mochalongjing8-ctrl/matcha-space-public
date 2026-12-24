// 全局机械互动与 3D 光学视差控制器：
// 1) 为所有玻璃/工业卡片更新光标坐标 (--mx / --my / --px) 与柔和 3D 微倾角 (--card-rx / --card-ry)
// 2) 为首页 .hero-stage 计算 3D 陀螺仪倾角 (--rx / --ry)
// 3) 实时驱动首页顶部工业遥测坐标屏 (#telemetry-readout)
// 4) 在点击交互元素时生成固定在隔离层内的精密十字锁定波纹 (.click-reticle)，零水平溢出风险
import {reducedMotion} from '../dom.js';

let wired=false;
let activeCard=null;
const CARD_SELECTOR='.question-card:not(.pending-card), .stat, .course, .atlas-card, .panel';

function ensureReticleLayer(){
  let layer=document.getElementById('reticle-fx-layer');
  if(!layer){
    layer=document.createElement('div');
    layer.id='reticle-fx-layer';
    layer.setAttribute('aria-hidden','true');
    document.body.appendChild(layer);
  }
  return layer;
}

function spawnReticle(x,y){
  const layer=ensureReticleLayer();
  const el=document.createElement('span');
  el.className='click-reticle';
  el.style.left=`${Math.round(x)}px`;
  el.style.top=`${Math.round(y)}px`;
  layer.appendChild(el);
  el.addEventListener('animationend',()=>el.remove(),{once:true});
  setTimeout(()=>{if(el.isConnected)el.remove();},480);
}

function resetCardTilt(card){
  if(!card)return;
  card.style.removeProperty('--card-rx');
  card.style.removeProperty('--card-ry');
}

export function initSpotlight(){
  if(wired||reducedMotion()||matchMedia('(hover: none)').matches)return;
  wired=true;

  document.addEventListener('pointermove',e=>{
    // 更新顶部遥测读数器
    const telemetry=document.getElementById('telemetry-readout');
    if(telemetry){
      const x=String(Math.max(0,Math.round(e.clientX))).padStart(4,'0');
      const y=String(Math.max(0,Math.round(e.clientY))).padStart(4,'0');
      telemetry.textContent=`XY // ${x} : ${y} · LIVE`;
    }

    // 更新卡片光学坐标与微倾角
    const card=e.target?.closest?.(CARD_SELECTOR);
    if(activeCard&&activeCard!==card)resetCardTilt(activeCard);
    activeCard=card||null;

    if(card){
      const rect=card.getBoundingClientRect();
      const lx=e.clientX-rect.left;
      const ly=e.clientY-rect.top;
      const nx=((lx/Math.max(1,rect.width))-0.5)*2;
      const ny=((ly/Math.max(1,rect.height))-0.5)*2;
      card.style.setProperty('--mx',`${Math.round(lx)}px`);
      card.style.setProperty('--my',`${Math.round(ly)}px`);
      card.style.setProperty('--px',`${Math.max(0,Math.min(100,Math.round((lx/Math.max(1,rect.width))*100)))}%`);
      if(card.matches('.course,.question-card,.atlas-card')){
        card.style.setProperty('--card-ry',`${(nx*3.2).toFixed(2)}deg`);
        card.style.setProperty('--card-rx',`${(-ny*2.6).toFixed(2)}deg`);
      }
    }

    // 更新 Hero 右侧精密仪器舞台 3D 视差
    const hero=e.target?.closest?.('.welcome.hero');
    const stage=hero?.querySelector('.hero-stage');
    if(stage){
      const r=hero.getBoundingClientRect();
      const nx=((e.clientX-r.left)/Math.max(1,r.width)-0.5)*2;
      const ny=((e.clientY-r.top)/Math.max(1,r.height)-0.5)*2;
      stage.style.setProperty('--ry',`${(nx*7.5).toFixed(2)}deg`);
      stage.style.setProperty('--rx',`${(-ny*6.2).toFixed(2)}deg`);
    }
  },{passive:true});

  document.addEventListener('pointerout',e=>{
    const hero=e.target?.closest?.('.welcome.hero');
    if(hero&&!hero.contains(e.relatedTarget)){
      const stage=hero.querySelector('.hero-stage');
      if(stage){stage.style.setProperty('--rx','0deg');stage.style.setProperty('--ry','0deg');}
    }
    if(activeCard&&!activeCard.contains(e.relatedTarget)){
      resetCardTilt(activeCard);
      activeCard=null;
    }
  },{passive:true});

  // 机械十字准星点击脉冲反馈
  document.addEventListener('pointerdown',e=>{
    if(e.button!==0)return;
    const hit=e.target?.closest?.('button, a, .question-card, .atlas-point');
    if(hit)spawnReticle(e.clientX,e.clientY);
  },{passive:true});
}
