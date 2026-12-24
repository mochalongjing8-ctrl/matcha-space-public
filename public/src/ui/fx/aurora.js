// 首页精密示波器工程向量场 Canvas：
// 1) 瑞士十字准星坐标点阵（支持光标邻近高亮）
// 2) 动态双路傅里叶谐波扫描波（浓抹绿 + 信号橙）
// 3) 旋转测距游标雷达环（Vernier Reticle）
// 4) 微分向量流线粒子 + 鼠标引力场漩涡 + 实时十字游标坐标读数
// 遵循减动效降级与不可见休眠保护。
import {$,reducedMotion} from '../dom.js';

let rafId=0,observer=null,lastFrame=0,phase=0,particles=[];
let pointer={x:-9999,y:-9999,active:false};

function createParticles(w,h,count){
  const list=[];
  for(let i=0;i<count;i++){
    list.push({
      x:Math.random()*w,
      y:Math.random()*h,
      speed:0.9+Math.random()*1.25,
      hue:i%4===0?'signal':'matcha',
      alpha:0.28+Math.random()*0.42,
      life:Math.random()*140
    });
  }
  return list;
}

function drawEngineeringGrid(ctx,w,h,isNoir){
  const step=72;
  ctx.save();
  ctx.lineWidth=1;
  for(let x=step;x<w;x+=step){
    for(let y=step;y<h;y+=step){
      const d=pointer.active?Math.hypot(x-pointer.x,y-pointer.y):999;
      const near=d<150?1-d/150:0;
      ctx.strokeStyle=near>0.1
        ?(isNoir?`rgba(255,94,43,${0.25+near*0.55})`:`rgba(255,77,21,${0.22+near*0.65})`)
        :(isNoir?'rgba(159,232,91,0.10)':'rgba(17,22,18,0.12)');
      const size=4+near*4;
      ctx.beginPath();
      ctx.moveTo(x-size,y);ctx.lineTo(x+size,y);
      ctx.moveTo(x,y-size);ctx.lineTo(x,y+size);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawVernierReticle(ctx,w,h,t,isNoir){
  const cx=w*0.74,cy=h*0.48;
  const r1=Math.min(w,h)*0.34;
  const r2=r1*0.68;
  ctx.save();
  ctx.translate(cx,cy);

  ctx.save();
  ctx.rotate(t*0.22);
  ctx.setLineDash([4,10]);
  ctx.lineWidth=1;
  ctx.strokeStyle=isNoir?'rgba(159,232,91,0.18)':'rgba(27,77,46,0.18)';
  ctx.beginPath();ctx.arc(0,0,r1,0,Math.PI*2);ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.rotate(-t*0.35);
  ctx.setLineDash([2,6]);
  ctx.lineWidth=1.2;
  ctx.strokeStyle=isNoir?'rgba(255,94,43,0.20)':'rgba(255,77,21,0.22)';
  ctx.beginPath();ctx.arc(0,0,r2,0,Math.PI*2);ctx.stroke();
  ctx.restore();

  ctx.restore();
}

function drawHarmonicWaves(ctx,w,h,t,isNoir){
  const baseY=h*0.76;
  const waves=[
    {amp:16,freq:0.008,speed:1.9,phaseShift:0,color:isNoir?'rgba(159,232,91,0.26)':'rgba(27,77,46,0.24)',width:1.4},
    {amp:11,freq:0.013,speed:-2.5,phaseShift:1.4,color:isNoir?'rgba(255,94,43,0.28)':'rgba(255,77,21,0.26)',width:1.15}
  ];
  ctx.save();
  for(const wv of waves){
    ctx.strokeStyle=wv.color;
    ctx.lineWidth=wv.width;
    ctx.beginPath();
    for(let x=0;x<=w;x+=10){
      const pull=pointer.active?Math.exp(-Math.pow((x-pointer.x)/140,2))*(pointer.y-baseY)*0.22:0;
      const y=baseY
        +Math.sin(x*wv.freq+t*wv.speed+wv.phaseShift)*wv.amp
        +Math.cos(x*wv.freq*1.8-t*1.1)*wv.amp*0.42
        +pull;
      if(x===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);
    }
    ctx.stroke();
  }
  ctx.restore();
}

function drawLiveCrosshair(ctx,w,h,isNoir,dpr){
  if(!pointer.active)return;
  const x=pointer.x,y=pointer.y;
  ctx.save();
  ctx.strokeStyle=isNoir?'rgba(255,94,43,0.34)':'rgba(255,77,21,0.36)';
  ctx.lineWidth=1;
  ctx.setLineDash([4,5]);
  ctx.beginPath();
  ctx.moveTo(0,y);ctx.lineTo(w,y);
  ctx.moveTo(x,0);ctx.lineTo(x,h);
  ctx.stroke();

  ctx.setLineDash([]);
  ctx.strokeStyle=isNoir?'#ff5e2b':'#ff4d15';
  ctx.lineWidth=1.4;
  ctx.strokeRect(x-9,y-9,18,18);

  const fontSize=Math.round(10.5*dpr);
  ctx.font=`700 ${fontSize}px "Cascadia Code","JetBrains Mono",Consolas,monospace`;
  ctx.fillStyle=isNoir?'#f0f4ee':'#111612';
  const lx=Math.min(w-120*dpr,x+14*dpr);
  const ly=Math.max(16*dpr,y-12*dpr);
  const rx=String(Math.round(x/dpr)).padStart(4,'0');
  const ry=String(Math.round(y/dpr)).padStart(4,'0');
  ctx.fillText(`X:${rx} Y:${ry}`,lx,ly);
  ctx.restore();
}

function stepFlow(ctx,w,h,t,isNoir,animate){
  const scale=0.004;
  ctx.lineWidth=1.45;
  ctx.lineCap='square';

  for(const p of particles){
    const oldX=p.x,oldY=p.y;
    const angle=(Math.sin(p.x*scale+t*0.75)+Math.cos(p.y*scale-t*0.62))*Math.PI;
    let vx=Math.cos(angle)*p.speed;
    let vy=Math.sin(angle)*p.speed;

    if(pointer.active){
      const dx=p.x-pointer.x,dy=p.y-pointer.y;
      const dist=Math.hypot(dx,dy);
      if(dist>1&&dist<190){
        const force=(1-dist/190)*2.4;
        vx+=(-dy/dist)*force+(dx/dist)*force*0.32;
        vy+=(dx/dist)*force+(dy/dist)*force*0.32;
      }
    }

    p.x+=vx*(animate?2.5:14);
    p.y+=vy*(animate?2.5:14);
    p.life+=1;

    if(p.x<-20||p.x>w+20||p.y<-20||p.y>h+20||p.life>145){
      p.x=Math.random()*w;p.y=Math.random()*h;
      p.life=0;continue;
    }

    const fade=Math.sin(Math.min(1,p.life/145)*Math.PI);
    const alpha=p.alpha*fade*(isNoir?0.78:0.65);
    ctx.strokeStyle=p.hue==='signal'
      ?(isNoir?`rgba(255,94,43,${alpha})`:`rgba(255,77,21,${alpha})`)
      :(isNoir?`rgba(159,232,91,${alpha})`:`rgba(27,77,46,${alpha})`);
    ctx.beginPath();
    ctx.moveTo(oldX,oldY);
    ctx.lineTo(p.x,p.y);
    ctx.stroke();
  }
}

export function stopAurora(){
  if(rafId){cancelAnimationFrame(rafId);rafId=0;}
  if(observer){observer.disconnect();observer=null;}
}

export function startAurora(){
  stopAurora();
  const canvas=$('#aurora-canvas');
  if(!canvas)return;
  const ctx=canvas.getContext('2d');
  if(!ctx)return;

  const isTouch=matchMedia('(hover: none)').matches;
  const count=isTouch?28:58;
  const frameInterval=isTouch?45:24;
  let scale=1;

  const resize=()=>{
    const r=canvas.getBoundingClientRect();
    scale=Math.min(devicePixelRatio||1,1.5);
    canvas.width=Math.max(1,Math.floor(r.width*scale));
    canvas.height=Math.max(1,Math.floor(r.height*scale));
    particles=createParticles(canvas.width,canvas.height,count);
    const isNoir=document.documentElement.dataset.theme==='noir';
    ctx.clearRect(0,0,canvas.width,canvas.height);
    drawEngineeringGrid(ctx,canvas.width,canvas.height,isNoir);
    drawVernierReticle(ctx,canvas.width,canvas.height,phase,isNoir);
    drawHarmonicWaves(ctx,canvas.width,canvas.height,phase,isNoir);
    for(let i=0;i<5;i++)stepFlow(ctx,canvas.width,canvas.height,phase,isNoir,false);
  };
  resize();

  const hero=canvas.closest('.hero');
  if(hero&&!isTouch){
    hero.onpointermove=e=>{
      const r=canvas.getBoundingClientRect();
      pointer={x:(e.clientX-r.left)*scale,y:(e.clientY-r.top)*scale,active:true};
    };
    hero.onpointerleave=()=>{pointer.active=false;};
  }

  if(reducedMotion())return;

  let visible=true;
  if('IntersectionObserver'in window){
    observer=new IntersectionObserver(entries=>{visible=entries[0]?.isIntersecting??true;},{threshold:0.05});
    observer.observe(canvas);
  }

  const loop=now=>{
    rafId=requestAnimationFrame(loop);
    if(!visible||document.visibilityState==='hidden')return;
    if(now-lastFrame<frameInterval)return;
    lastFrame=now;
    phase+=0.022;
    const isNoir=document.documentElement.dataset.theme==='noir';
    ctx.globalCompositeOperation='destination-out';
    ctx.fillStyle='rgba(0,0,0,0.20)';
    ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.globalCompositeOperation='source-over';
    drawEngineeringGrid(ctx,canvas.width,canvas.height,isNoir);
    drawVernierReticle(ctx,canvas.width,canvas.height,phase,isNoir);
    drawHarmonicWaves(ctx,canvas.width,canvas.height,phase,isNoir);
    stepFlow(ctx,canvas.width,canvas.height,phase,isNoir,true);
    drawLiveCrosshair(ctx,canvas.width,canvas.height,isNoir,scale);
  };
  rafId=requestAnimationFrame(loop);
}
