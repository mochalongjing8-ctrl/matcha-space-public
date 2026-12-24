import {thumb,cropPhoto,requestAI} from './input.js';
export {requestAI} from './input.js';
import {attachWritingPad} from '../ui/writing-pad.js';
import {token,local} from './account.js';
import {esc as e,toast,rich} from '../ui/dom.js';
import {apply,audit,blank,canonical,check,defaultOp,demo,explain,label,matrixText,normalize,readMatrix,variant,verifyCandidate} from './math.js';
import {mountTools} from './tools.js';
import {PRAISE_LINES} from '../ui/praise-lines.js';

const key='matcha.lab.v1',memoryKey='matcha.lab.preference';
const copy=structuredClone;
const fresh=(matrix=copy(demo))=>({matrix,mode:'练习',steps:[],at:0,title:'',point:'初等行变换',node:'',flags:[],confirmed:false,started:false,history:[]});
const button=(action,title,cls='',disabled=false)=>`<button type="button" data-do="${action}" class="${cls}" ${disabled?'disabled':''}>${title}</button>`;
const option=(v,t,current)=>`<option value="${e(v)}" ${current===v?'selected':''}>${e(t)}</option>`;
function load(){
  try{return JSON.parse(local.getItem(key))||fresh();}catch{return fresh();}
}
function persist(d){
  try{local.setItem(key,JSON.stringify(d));return true;}
  catch{toast('设备存储不足，草稿仅在当前页面。请先导出。');return false;}
}
export function bringRecord(c){
  if(load().started&&!confirm('将替换工作台当前草稿，原卡片不变。继续？'))return false;
  const d=fresh([['',''],['','']]);
  d.title=c.statement.slice(0,1500);
  try{
    d.matrix=readMatrix(c.statement);
    if(!c.statement.includes('\\begin{bmatrix}'))d.title=d.title.replace(/\[([-+\d−/,\s]+)\]/g,'').replace(/\n依次进行 .*/,'').trim();
  }catch{}
  const photo=c.images?.find(x=>/^data:image\/(jpeg|webp|png);base64,/.test(x.data));
  if(photo)d.original=d.photo=photo.data;
  d.source=c.id;d.started=true;
  d.point=c.knowledgePoints[0]||d.point;
  return persist(d);
}
function row(m){return m.map((r,i)=>`<div><small>R${i+1}</small>${r.map(x=>`<b>${e(x)}</b>`).join('')}</div>`).join('');}
function path(d){
  const out=[];
  for(const s of d.steps){
    if(!s.sent)break;
    out.push(s);
  }
  return out.length?audit(d.matrix,out):[];
}
function step(m,op=defaultOp()){
  return {before:copy(m),op,answer:blank(m,op),sent:false};
}
const isExam=d=>d.mode==='考试'&&d.confirmed&&!d.graded;
const current=d=>d.steps[d.at];
const target=d=>d.confirmed?current(d).answer:d.matrix;
export function mountLab(root,hooks){
  let d=load(),focus='',undo=[],redo=[],msg='',busy=false,zoom=false,crop=false,temporary=true;
  let okRun=0;const praise=new Map(); // 答题回应：只在本次打开页面内记，不写入草稿
  const $=s=>root.querySelector(s);
  const save=()=>{d.started=true;persist(d);};
  const recent=()=>{try{return JSON.parse(local.getItem('lab.recent')||'[]');}catch{return [];}};
  let privacyOpen=false;
  const remember=()=>{undo.push(copy(d));if(undo.length>15)undo.shift();redo=[];};
  const node=()=>hooks.nodes.find(n=>n.id===d.node);
  if(!d.node&&!d.unlinked)d.node=hooks.nodes.find(n=>n.name===d.point)?.id||'';
  function touch(){
    if(d.confirmed){
      const s=current(d);
      delete s.request;
      if(s.sent){if(!s.miss)s.draft=copy(s.answer);s.sent=false;}
      for(const t of d.steps.slice(d.at+1))t.sent=false;
      if(d.mode==='考试'&&d.graded)d.mode='练习';
      d.graded=false;
    }
    msg='';d.advice='';
  }
  function selection(){
    return `<label>知识点标签<input maxlength="100" id="lab-point" value="${e(d.point)}"></label>
    <label>关联我的知识网络<select id="lab-node">${option('','仅保存标签',d.node)}${hooks.nodes.map(n=>option(n.id,n.name,d.node)).join('')}</select></label>`;
  }
  function grid(m,flags){
    return `<div class="ml-grid" style="--cols:${m[0].length}">${m.map((r,i)=>r.map((x,j)=>{
      const id=i+','+j,marked=flags.includes(id);
      return `<input class="ml-cell ${marked?'ml-warn':''}" data-cell="${id}" aria-label="第${i+1}行第${j+1}列${marked?' 待核对':''}" value="${e(x)}" inputmode="${d.native?'text':'none'}" maxlength="98" autocomplete="off" placeholder="·">`;
    }).join('')).join('')}</div>`;
  }
  function editor(){
    return `<div class="ml-flex">${button('undo','撤销','',!undo.length)}${button('redo','重做','',!redo.length)}
      ${button('native',d.native?'切回数字键盘':'系统键盘')}</div>
      ${d.native?'':`<div class="ml-pad">${['7','8','9','⌫','4','5','6','±','1','2','3','/','清空','0','←','→'].map(x=>button('key:'+x,x)).join('')}</div>`}`;
  }
  function photo(){
    return `<div class="ml-flex">
      <label class="ml-file">拍照<input type="file" accept="image/*" capture="environment" hidden></label>
      <label class="ml-file">从相册选取<input type="file" accept="image/jpeg,image/png,image/webp" hidden></label>
      ${button('empty','手动录入')}${button('demo','例题')}</div>
      ${d.photo?`<div class="ml-photo ${zoom?'zoom':''}"><img alt="题图预览" src="${e(d.photo)}"></div>
      <div class="ml-flex">${button('zoom',zoom?'缩小':'放大')}${button('rotate','旋转')}${button('crop',crop?'取消框选':'裁剪')}${button('restore','还原')}${button('remove','移除图片')}</div>
      ${crop?'<p>在图上拖出要识别的矩阵区域。</p>':''}
      ${button('scan','识别矩阵','ml-go')} ${button('text','识别题干与选项')}<p>仅在点击并授权后发送当前选区到本机模型。请核对负号和分数。</p>`:''}
      <label>题干或备注<textarea id="lab-title" rows="2" maxlength="1500" placeholder="例：消去第二行首项">${e(d.title)}</textarea></label>
      ${d.mode!=='考试'?`<div class="ml-flex">${button('toQuiz','转为选择或填空')}${button('toInbox','存入待整理')}</div>`:''}`;
  }
  function operation(s){
    const {kind,to,from,k}=s.op;
    const rows=(id,n,t)=>`<label>${t}<select data-op="${id}">${s.before.map((_,i)=>option(i,'R'+(i+1),n)).join('')}</select></label>`;
    return `<div class="ml-op"><label>行操作<select data-op="kind">${[['','请选择'],['add','倍加'],['scale','倍乘'],['swap','交换']].map(([v,t])=>option(v,t,kind)).join('')}</select></label>
    ${rows('to',to,'目标行')}${kind!=='scale'?rows('from',from,'来源行'):''}
    ${kind!=='swap'?`<label>系数<input data-cell="k" inputmode="${d.native?'text':'none'}" value="${e(k)}" maxlength="98"></label>`:''}</div>`;
  }
  function feedback(r,s){
    if(!r||isExam(d))return '';
    if(r.status==='ok'){
      const p=praise.get(s);
      return `<div class="ml-note ml-ok">${p?`<b class="ml-praise ${p.streak?'is-streak':''}">${e(p.text)}</b>`:''}<svg class="ml-tick" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12.5l5 5L20 6.5"/></svg>本步正确 · 已按你选择的操作验算。整题结论仍需自行检查。</div>`;
    }
    if(r.status!=='error')return `<div class="ml-note">${e(r.message||'请从前面的步骤重新验算。')}</div>`;
    const [i,j]=r.misses[0];
    return `<div class="ml-note bad" role="status"><b>第 ${d.at+1} 步 · 第 ${i+1} 行第 ${j+1} 列</b>
      <p>${d.mode==='教学'&&!s.level?'先想想这一列用到了哪两个数。':e(explain(s.before,s.op,i,j,s.level===2))}</p>
      <div class="ml-flex">${!s.level?button('hint','提示'):s.level===1?button('detail','再提示：看本格计算'):''}${button('retry','重新填写')}</div></div>
      <details class="ml-ai"><summary>还是不懂？问 AI</summary><div class="ml-flex">${button('ai:hint','AI 轻提示')}${button('ai:detail','AI 详解')}${button('ai:other','反向验算')}</div></details>
      ${d.advice?`<p class="ml-note">AI 建议 · 请核对<br>${e(d.advice)}</p>`:''}`;
  }
  function timeline(results){
    return d.steps.map((s,i)=>{
      const state=isExam(d)?(s.sent?'已记下':'待填写'):({ok:'通过',error:'请订正',ask:'待确认'}[results[i]?.status]||'待重验');
      return button('at:'+i,`${i+1}. ${e(label(s.op))} · ${state}`,d.at===i?'active':'',i>d.at&&!current(d).sent);
    }).join('');
  }
  function lesson(){
    return `<h3>初等行变换</h3><p>换行要交换整行。倍乘的系数不能为零。倍加时，来源行保持原样，目标行每一列都要更新。</p>
      ${button('network',node()?'回看「'+e(node().name)+'」':'打开线代知识网络')}
      ${d.source?button('source','回原题'):''}`;
  }
  function render(){
    if(!root.isConnected)return;
    const exam=isExam(d),s=current(d),results=exam?[]:path(d),r=results[d.at],ok=r?.status==='ok';
    root.classList.toggle('ml-exam',exam);
    const flags=d.confirmed?(!exam&&r?.misses||[]).map(p=>p.join(',')):d.flags;
    const matrix=target(d);
    root.classList.toggle('ml-solving',d.confirmed);
    root.innerHTML=`<div class="ml-top"><div><small>抹茶学习空间　/　线性代数</small><h1>${d.parent?'独立加练':'解题工作台'}</h1></div>
    <div class="ml-flex">${exam?button('new','退出考试'):`<details class="ml-more"><summary aria-label="更多操作：新题、修改题目、更多学科、返回今日">⋯</summary><div class="ml-more-menu">${button('new','新题')}${d.confirmed&&!d.parent?button('edit','修改题目'):''}${button('tools','更多学科')}${button('home','返回今日')}</div></details>`}</div></div>
    <div class="ml-modes">${['练习','教学','考试'].map(v=>button('mode:'+v,v,d.mode===v?'active':'',exam||!!d.parent)).join('')}
    <small>${exam?'交卷前隐藏所有提示':d.parent?'与原题同类 · 已逆算核验':'自动保存到此浏览器'}</small></div>
    <fieldset ${busy?'disabled':''}><div class="ml-layout">
    <section class="ml-paper"><div class="ml-kicker">${s&&d.confirmed?'步骤 '+(d.at+1):'01　录入与校对'}</div>
    ${!d.confirmed?photo():`<div class="ml-question">${e(d.title||'按选定的操作，填入变换后的矩阵。')}</div><div class="ml-matrix">${row(s.before)}</div>
    ${!d.parent?operation(s):''}<div id="ml-expression">${e(label(s.op))}</div>`}
    ${!d.confirmed?`<div class="ml-flex">${button('row-','− 行','',matrix.length<=2)}${button('row+','＋ 行','',matrix.length>=4)}
    ${button('col-','− 列','',matrix[0].length<=2)}${button('col+','＋ 列','',matrix[0].length>=4)}</div>`:''}
    ${grid(matrix,flags)}
    <div class="ml-mobile-keys"></div>
    ${flags.length&&!d.confirmed?`<p class="ml-alert">请核对 ${flags.map(f=>f.split(',').map(n=>Number(n)+1).join('行')+'列').join('、')}</p>`:''}
    <div class="ml-notice" role="status">${e(busy?'正在使用本机模型…':msg)}</div>
    ${!d.confirmed?button('start','已核对，开始解题 →','ml-go'):`<div class="ml-flex">
      ${button('check',exam?'记录本步':'验算这一步','ml-go')}
      ${exam?button('grade','交卷'):''}
      ${(exam&&s.sent||!exam&&ok)&&!d.parent?button('next',d.steps[d.at+1]?'重验下一步':'＋ 下一步'):''}
      </div>${feedback(r,s)}`}
    ${!exam&&ok&&!d.parent?`<div class="ml-flex">${button('variant','本地同类加练')}${button('ai:variant','AI 生成变式')}</div>`:''}
    ${d.parent?button('back','返回原题'):''}
    </section>
    <aside class="ml-rail"><section class="ml-keyboard"><div class="ml-kicker">矩阵键盘　/　整数与分数</div>${editor()}</section>
    ${d.confirmed?`<section class="ml-log"><h3>解题记录</h3>${timeline(results)}
    ${!exam&&s.draft?`<details><summary>查看上次作答</summary><pre>${e(matrixText(s.draft))}</pre></details>`:''}</section>`:''}
    ${!exam?`<section>${selection()}${d.confirmed?lesson():''}
    <div class="ml-flex">${!node()&&!d.parent?button('createPoint','新建并关联知识点'):''}${!d.parent||d.wrong?button('card',d.wrong?'收录错题':'转存学习记录'):''}${button('export','导出草稿')}</div>
    ${d.history.length?`<small>本题同类加练首次独立答对 ${d.history.filter(Boolean).length} / ${d.history.length}</small>`:''}</section>
    <details id="ml-privacy" ${privacyOpen?'open':''}><summary>个性化与隐私</summary>
    <p>本机草稿独立保存，不进入 V4/V5 备份。新题可清除当前草稿。</p>
    <label><input id="ml-temp" type="checkbox" ${temporary?'checked':''}> 临时辅导，不读取或更新长期偏好</label>
    ${temporary?'':`<label>我希望 AI 这样讲<textarea id="ml-pref" maxlength="240">${e(local.getItem(memoryKey)||'')}</textarea></label><p>根据本机作答记录的最近偏差，最多 5 条。仅在开启个性化时记录和发送。</p>
    ${recent().map(t=>'<p>'+e(t)+'</p>').join('')}${button('forget','清除偏好和偏差记录')}`}</details>`:''}
    </aside></div></fieldset>`;
    if($('#lab-title'))attachWritingPad([$('#lab-title')],()=>'线性代数');
    if($('.ml-question')&&d.title)rich($('.ml-question'),d.title);
    if($('#ml-privacy'))$('#ml-privacy').ontoggle=()=>{if($('#ml-privacy'))privacyOpen=$('#ml-privacy').open;};
    const placeKeys=()=>{
      const holder=$('.ml-mobile-keys'),keys=$('.ml-keyboard'),rail=$('.ml-rail');
      if(!holder||!keys||!rail)return;
      if(innerWidth<=760)holder.append(keys);else rail.prepend(keys);
    };
    placeKeys();
    const img=$('.ml-photo img');
    if(img&&crop)wireCrop(img);
    if(!focus||!$(`[data-cell="${focus}"]`))focus=(d.confirmed?s.op.to:0)+',0';
    $(`[data-cell="${focus}"]`)?.classList.add('ml-selected');
  }
  function wireCrop(img){
    img.style.touchAction='none';img.draggable=false;
    const point=ev=>{
      const r=img.getBoundingClientRect();
      return [(ev.clientX-r.left)/r.width,(ev.clientY-r.top)/r.height].map(x=>Math.max(0,Math.min(1,x)));
    };
    img.onpointerdown=ev=>{
      const [x,y]=point(ev);
      img.setPointerCapture(ev.pointerId);
      const rect=document.createElement('div');rect.className='ml-rect';img.after(rect);
      let box;
      img.onpointermove=v=>{
        const [u,w]=point(v);box={x:Math.min(x,u),y:Math.min(y,w),w:Math.abs(x-u),h:Math.abs(y-w)};
        rect.style.cssText=`left:${box.x*100}%;top:${box.y*100}%;width:${box.w*100}%;height:${box.h*100}%`;
      };
      img.onpointerup=()=>{
        try{if(box){d.photo=cropPhoto(img,0,box);crop=false;save();}}
        catch(err){msg=err.message;}render();
      };
    };
  }
  function editCell(id,v){
    if(id==='k')current(d).op.k=v;
    else{
      const [i,j]=id.split(',').map(Number);
      target(d)[i][j]=v;
      d.flags=d.flags.filter(f=>f!==id);
    }
  }
  function keypad(x){
    const cells=[...root.querySelectorAll('[data-cell]')],el=$(`[data-cell="${focus}"]`);
    if(!el)return;
    if(x==='←'||x==='→'){
      focus=cells[(cells.indexOf(el)+(x==='←'?-1:1)+cells.length)%cells.length].dataset.cell;
      render();return;
    }
    remember();touch();
    const v=el.value;
    const value=x==='清空'?'':x==='⌫'?v.slice(0,-1):x==='±'?v.startsWith('-')?v.slice(1):'-'+v:v+x;
    editCell(focus,value.slice(0,98));save();render();
  }
  function submit(grade=false){
    const s=current(d);
    normalize(s.answer);
    if(!isExam(d))apply(s.before,s.op);
    if(grade&&d.steps.some((x,i)=>i!==d.at&&!x.sent))throw Error('请先记录所有步骤后再交卷');
    s.sent=true;
    if(grade){
      d.graded=true;
      const index=path(d).findIndex(r=>r.status!=='ok');
      if(index>=0)d.at=index;
    }
    if(!isExam(d)){
      const r=path(d)[d.at];
      if(r?.status==='error'){
        const errorStep=current(d);
        d.wrong=true;if(!errorStep.miss)errorStep.draft=copy(errorStep.answer);
        if(!temporary&&!errorStep.miss){
          const [i,j]=r.misses[0];
          const entry=d.point.slice(0,32)+' '+label(errorStep.op)+' 第'+(i+1)+'行第'+(j+1)+'列';
          local.setItem('lab.recent',JSON.stringify([entry,...recent()].slice(0,5)));
        }
        errorStep.miss=errorStep.miss||r.misses[0];
      }
      if(d.parent&&!d.counted){
        d.parent.history.push(r?.status==='ok');d.counted=true;
      }
    }
    focus='';
  }
  function advance(){
    const s=current(d);
    if(!s.sent||!isExam(d)&&path(d)[d.at]?.status!=='ok')return;
    if(d.at>=49)throw Error('单次最多 50 步，请导出后新建');
    const m=normalize(s.answer);
    d.at++;
    const next=current(d)||step(m,{...defaultOp(),kind:''});
    next.before=m;next.sent=false;d.steps[d.at]=next;focus='';
  }
  function practice(seed,origin,candidate){
    const s=current(d);
    const q=candidate?verifyCandidate(s.before,s.op,candidate):variant(s.before,s.op,seed);
    d={...fresh(q.matrix),title:'请独立完成指定行操作',point:d.point,node:d.node,
      confirmed:true,steps:[step(q.matrix,q.op)],parent:d,version:q.version,seed,origin};
    undo=[];redo=[];focus='';
  }
  async function ask(task,style){
    const scan=task==='scan';
    if(task==='variant'&&!token())throw Error('请在更多学科 → 我的账户登录，或选择本地加练。');
    if(task==='variant'){current(d).request??=crypto.randomUUID();save();}
    if(!confirm(scan?'仅将当前显示的题图交给本机 Ollama 识别，识别值会替换矩阵。继续？':
      (task==='variant'?'成功生成将使用 1 次额度。':'')+'把本步矩阵、操作、知识点和偏差位置'+(task==='coach'?'和本次作答':'')+(temporary?'':'及讲解偏好与最近偏差')+'发送给本机 Ollama？'))return;
    const s=current(d);
    busy=true;render();
    try{
      const result=await requestAI(scan?{task,image:d.photo}:{task,style,token:task==='variant'?token():undefined,request:s.request,point:d.point,miss:s.miss,before:s.before,op:s.op,answer:task==='coach'?s.answer:undefined,memory:temporary?'':[local.getItem(memoryKey),...recent()].filter(Boolean).join(' / ')});
      if(!root.isConnected)return;
      if(scan){
        remember();d.matrix=result.matrix;d.flags=[];focus='';
        for(const [i,r] of d.matrix.entries())for(const [j,x] of r.entries()){
          let suspect=!Array.isArray(result.uncertain)||result.uncertain.includes((i+1)+','+(j+1))||/[-−/]/.test(x);
          try{canonical(x);}catch{suspect=true;}
          if(suspect)d.flags.push(i+','+j);
        }
        if(!d.title)d.title=result.title;
        msg='识别结果未经核实。请逐格对照原图，包括未标红的数字。';
      }else if(task==='variant'){delete s.request;practice(result.seed,'本机 AI 生成',result.matrix);msg='剩余 '+result.balance+' 次 AI 出题';}
      else d.advice=result.advice;
    }finally{busy=false;}
  }
  function card(){
    const results=path(d);
    const verified=results.length===d.steps.length&&results.length>0&&results.every(r=>r.status==='ok');
    const type=verified?(d.wrong?'mistake':'learning_process'):'pending';
    const analysis=results.map((r,i)=>`第 ${i+1} 步　${label(d.steps[i].op)}\n${matrixText(r.expected||d.steps[i].answer)}`).join('\n');
    const title=d.point||'矩阵行变换';
    const statement=(d.title?d.title+'\n':'')+matrixText(normalize(d.matrix))+(d.steps.length?'\n依次进行 '+d.steps.map(t=>label(t.op)).join('，'):'');
    const mistakes=d.steps.map((t,i)=>t.miss&&t.draft?{number:i+1,row:t.miss[0]+1,col:t.miss[1]+1,answer:matrixText(t.draft)}:null).filter(Boolean);
    const originalAnswer=mistakes.map(t=>'第 '+t.number+' 步\n'+t.answer).join('\n');
    const errorReason=mistakes.map(t=>'第 '+t.number+' 步，首次偏差在第 '+t.row+' 行第 '+t.col+' 列').join('\n');
    const attach=d.original&&confirm('将本机保留的题图副本一起存入复习卡？若已开启原有记录云同步，图片会按原有设置同步。');
    const images=attach?[{name:'题图.jpg',data:d.original}]:[];
    if(!confirm('将以下内容预填至'+(verified?(d.wrong?'错题':'学习过程'):'待整理')+'。学习卡由本浏览器共享。\n'+statement+'\n'+originalAnswer+'\n'+(verified?analysis:'请补充解析')))return;
    hooks.openEditor(null,{lab:true,images,originalAnswer,errorReason,recordType:type,subject:'线性代数',title:title+' · 行变换',statement,
      contentStatus:verified?'complete':'needs_source',analysis:verified?analysis:'',
      source:d.parent?`${d.origin} · 验算 v${d.version} ${d.seed||''} · 原题 ${matrixText(d.parent.matrix)}`:'矩阵工作台',
      knowledgePoints:[title],autoLinkNodeId:node()?.id,autoLinkNodeName:node()?.name});
  }
  root.onfocusin=ev=>{
    const id=ev.target.dataset.cell;
    if(!id)return;
    focus=id;$('.ml-selected')?.classList.remove('ml-selected');ev.target.classList.add('ml-selected');
  };
  root.oninput=ev=>{
    const el=ev.target;
    if(el.dataset.cell){
      remember();touch();editCell(el.dataset.cell,el.value);
      const at=el.selectionStart;
      render();
      const next=$(`[data-cell="${focus}"]`);
      next.focus({preventScroll:true});next.setSelectionRange(at,at);
    }else if(el.id==='lab-title')d.title=el.value;
    else if(el.id==='lab-point'){d.point=el.value;d.node='';$('#lab-node').value='';}
    else if(el.id==='ml-pref'&&!temporary)local.setItem(memoryKey,el.value);
    else return;
    save();
  };
  root.onchange=async ev=>{
    const el=ev.target;
    try{
      if(el.dataset.op){
        remember();touch();
        const s=current(d),field=el.dataset.op;
        s.op[field]=field==='kind'?el.value:Number(el.value);
        if(field==='kind'||field==='to'||s.op.kind==='swap')s.answer=blank(s.before,s.op);
        focus='';
      }else if(el.type==='file'&&el.files[0]){
        const url=await thumb(el.files[0]);
        if(!root.isConnected||d.confirmed)return;
        d.original=d.photo=url;d.matrix=[['',''],['','']];d.flags=[];d.title='';crop=false;d.source='';undo=[];redo=[];
      }else if(el.id==='lab-node'){d.node=el.value;d.unlinked=!d.node;if(node())d.point=node().name;}
      else if(el.id==='ml-temp'){temporary=el.checked;d.advice='';}
      else return;
      save();
    }catch(err){msg=err.message;}
    render();
  };
  root.onclick=async ev=>{
    const action=ev.target.closest('[data-do]')?.dataset.do;
    if(!action||busy)return;
    const [a,b]=action.split(':'),s=current(d);
    msg='';
    try{
      if(a==='home')return hooks.navigate('home');
      if(a==='tools')return mountTools(root,()=>mountLab(root,hooks),hooks);
      if(a==='key')return keypad(b);
      if(a==='source')return hooks.openDetail(d.source);
      if(a==='createPoint'){
        const name=d.point.trim();
        if(!name)throw Error('请填写知识点标签');
        let item=hooks.nodes.find(n=>n.name===name);
        if(!item){
          if(!confirm('在当前浏览器线代知识网络中创建「'+name+'」？'))return;
          item=await hooks.createPoint(name);hooks.nodes.push(item);
        }
        d.node=item.id;d.unlinked=false;msg='已选中知识点，保存卡片时建立关联。';
      }
      if(a==='network')return hooks.navigateKnowledge({mode:'logic',nodeId:node()?.id,subjectId:'subject-linear-algebra'});
      if(a==='card')return card();
      if(a==='export'){
        const link=document.createElement('a');link.download='抹茶-解题草稿.json';
        link.href=URL.createObjectURL(new Blob([JSON.stringify(d,null,2)],{type:'application/json'}));link.click();
        setTimeout(()=>URL.revokeObjectURL(link.href),1000);return;
      }
      if(a==='new'){
        if(!confirm('清除本次工作台草稿和图片？已保存的学习卡不受影响。'))return;
        d=fresh();privacyOpen=false;undo=[];redo=[];focus='';temporary=true;
      }
      if(a==='mode'&&b!==d.mode){
        if(d.confirmed&&(b==='考试'||d.mode==='考试')){
          if(!confirm('切换将清空当前作答，保留题目。继续？'))return;
          d.steps=[];d.at=0;d.confirmed=false;d.graded=false;d.wrong=false;d.advice='';undo=[];redo=[];
        }
        d.mode=b;
      }
      if(a==='forget'){local.removeItem(memoryKey);local.removeItem('lab.recent');d.advice='';}
      if(a==='demo'||a==='empty'){
        remember();d.matrix=a==='demo'?copy(demo):[['',''],['','']];d.flags=[];focus='';
      }
      if(a==='native')d.native=!d.native;
      if(a==='undo'||a==='redo'){
        const src=a==='undo'?undo:redo,dst=a==='undo'?redo:undo;
        if(src.length){dst.push(copy(d));d=src.pop();focus='';}
      }
      if(/^(row|col)/.test(a)){
        remember();
        if(a==='row+')d.matrix.push(d.matrix[0].map(()=>''));
        if(a==='row-')d.matrix.pop();
        if(a==='col+')d.matrix.forEach(r=>r.push(''));
        if(a==='col-')d.matrix.forEach(r=>r.pop());
        d.flags=d.flags.filter(f=>{const [i,j]=f.split(',');return d.matrix[i]?.[j]!==undefined;});
      }
      if(a==='scan')await ask('scan');
      if(a==='text'){
        if(!confirm('仅把当前题图交给本机模型转写题干和选项，确认后可编辑。'))return;
        busy=true;render();
        try{
          const {text}=await requestAI({task:'transcribe',image:d.photo});
          if(!root.isConnected)return;
          if(!text.trim())throw Error('没有读到题干，请重新裁剪');
          if(!d.title||confirm('用本次转写结果替换当前题干？可撤销。')){
            remember();d.title=text.slice(0,1500);
            msg='已预填，请对照题图校对。模糊处可能标为 [?]。';
          }
        }finally{busy=false;}
      }
      if(a==='toQuiz'){
        if(!d.title.trim())throw Error('请先填写或识别题干');
        return mountTools(root,()=>mountLab(root,hooks),hooks,{text:d.title});
      }
      if(a==='toInbox'){
        if(!d.title.trim()&&!d.original)throw Error('请先填写题干或选取照片');
        if(!confirm('将题干和原题图副本预填为待整理卡片？保存后本浏览器共享，原有云同步设置也适用。'))return;
        return hooks.openEditor(null,{lab:true,subject:'其他',title:d.title.slice(0,48)||'拍照待整理',statement:d.title,source:'拍照收录',recordType:'pending',contentStatus:'needs_source',images:d.original?[{name:'题图.jpg',data:d.original}]:[]});
      }
      if(a==='rotate')d.photo=cropPhoto($('.ml-photo img'),1);
      if(a==='restore')d.photo=d.original;
      if(a==='zoom')zoom=!zoom;
      if(a==='crop')crop=!crop;
      if(a==='remove'){delete d.photo;delete d.original;undo=[];redo=[];}
      if(a==='start'){
        const m=normalize(d.matrix);
        d.advice='';d.steps=[step(m)];d.at=0;d.confirmed=true;d.graded=false;d.wrong=false;d.flags=[];
        undo=[];redo=[];focus='';window.scrollTo(0,0);
      }
      if(a==='edit'&&confirm('回到校对会清空解题步骤，保留题目。继续？')){
        d.confirmed=false;d.steps=[];d.at=0;undo=[];redo=[];focus='';
      }
      if(a==='check'||a==='grade'){
        d.advice='';submit(a==='grade');undo=[];redo=[];
        if(a==='check'&&!isExam(d)){
          const st=path(d)[d.at]?.status,cur=current(d);
          if(st==='ok'){
            okRun++;const streak=okRun%3===0;const pool=streak?PRAISE_LINES.streak:PRAISE_LINES.correct;
            praise.set(cur,{text:pool[Math.floor(Math.random()*pool.length)],streak});
          }else if(st==='error')okRun=0;
        }
      }
      if(a==='next'){d.advice='';advance();undo=[];redo=[];}
      if(a==='at'){
        const idx=Number(b);
        if(idx>d.at&&d.steps.slice(0,idx).some(x=>!x.sent))throw Error('请先重验前面的步骤');
        if(!isExam(d)&&path(d).slice(0,idx).some(x=>x.status!=='ok'))throw Error('请先订正首次错误');
        if(idx>d.at&&!d.steps[idx].sent){
          if(idx!==d.at+1)throw Error('请按顺序重验');
          advance();
        }else d.at=idx;
        focus='';d.advice='';undo=[];redo=[];
      }
      if(a==='hint'||a==='detail')s.level=a==='detail'?2:1;
      if(a==='retry'){remember();touch();s.answer=blank(s.before,s.op);focus='';}
      if(a==='variant')practice(1+Math.floor(Math.random()*999999),'本地模板');
      if(a==='ai')await ask(b==='variant'?'variant':'coach',b);
      if(a==='back'){d=d.parent;undo=[];redo=[];focus='';}
      save();
    }catch(err){msg=err.message;toast(msg);}
    render();
  };
  render();
}

