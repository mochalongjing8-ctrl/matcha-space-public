import {mountRecallLinks} from './card-links.js';
import {esc} from './dom.js';
import {builtinSubjectIdForCardSubject} from '../knowledge/model.js';
import {apply,readMatrix,check,verifyCandidate,variant,defaultOp,label,blank,explain,matrixText} from '../lab/math.js';
import {token} from '../lab/account.js';
import {requestAI} from '../lab/input.js';

// Only infer operations written by the workbench. Other cards require a choice.
function firstStep(card,base){
  const source=card.statement.split('\n依次进行 ')[1]?.split('，')[0];
  const match=source?.match(/^R([1-4]) (?:↔ R([1-4])|← (?:R\1 \+ )?\(([-+\d/−]+)\) × R([1-4]))$/);
  if(!match)return;
  const op={to:+match[1]-1,from:+(match[2]||match[4])-1,kind:match[2]?'swap':source.includes(' + ')?'add':'scale',k:match[3]||'1'};
  if(label(op)!==source)return;
  try{apply(base,op);return op;}catch{return;}
}

export async function mountFollowup(root,card,edit){
  const host=document.createElement('div');
  root.append(host);
  let nodes=[];
  try{nodes=await mountRecallLinks(host,card);}
  catch{host.textContent='暂时无法读取关联知识点。';}
  if(!root.isConnected||card.subject!=='线性代数')return;
  let base;
  try{base=readMatrix(card.statement);}catch{return;}
  const linked=nodes.filter(n=>n.subjectId===builtinSubjectIdForCardSubject(card.subject));
  const topics=linked.length?linked.map(n=>n.name):card.knowledgePoints.length?card.knowledgePoints:['初等行变换'];
  const saved=firstStep(card,base),initial=saved||defaultOp();
  const rows=base.map((_,i)=>`<option value="${i}">R${i+1}</option>`).join('');
  const panel=document.createElement('details');
  panel.className='retry';
  root.append(panel);
  panel.innerHTML=`<summary>再练一道矩阵行变换</summary>
    <fieldset><label>知识点<select class="retry-topic">${topics.map(t=>'<option>'+esc(t)+'</option>').join('')}</select></label>
    <div class="retry-ops">
    <label>操作<select class="retry-kind"><option value="add">倍加</option><option value="scale">倍乘</option><option value="swap">交换</option></select></label>
    <label>目标行<select class="retry-to">${rows}</select></label>
    <label>来源行<select class="retry-from">${rows}</select></label>
    <label>系数<input class="retry-k" maxlength="98"></label></div>
    <small>${saved?'已带入原题第一步，可调整':'请按需要选择操作'} · <output></output></small>
    <div class="cap-tools"><button class="primary retry-local">本地出题</button><button class="retry-ai">本机 AI 出题 · 1 次</button></div></fieldset>
    <div class="retry-msg" role="status"></div><div class="retry-run"></div>
    <small>加练仅在本次窗口内保留，下方评分只针对原题。</small>`;
  const $=s=>panel.querySelector(s),input=k=>$('.retry-'+k);
  const run=input('run'),msg=input('msg'),settings=$('fieldset');
  for(const k of ['kind','from','to','k'])input(k).value=initial[k];
  function read(){
    return {kind:input('kind').value,to:+input('to').value,from:+input('from').value,k:input('k').value.trim()};
  }
  function update(){
    const op=read();
    input('from').parentElement.hidden=op.kind==='scale';
    input('k').parentElement.hidden=op.kind==='swap';
    $('output').textContent=label(op);
  }
  settings.oninput=update;update();
  const requests=new Map();
  async function generate(ai){
    const index=input('topic').selectedIndex,point=topics[index],op=read();
    const key=JSON.stringify([index,op]);
    msg.textContent='';
    try{
      apply(base,op);
      if(ai&&!token())throw Error('请先在解题工作台的「我的账户」登录，或选择本地出题。');
      if(run.childElementCount&&!confirm('换题将清除这次加练的作答，继续？'))return;
      if(ai&&!confirm('向本机服务提交原矩阵、行变换、知识点和匹配的首步错格。成功出题消耗 1 次额度，继续？'))return;
      settings.disabled=true;run.inert=true;
      root.setAttribute('aria-busy','true');
      let q;
      if(ai){
        msg.textContent='本机正在出题…';
        if(!requests.has(key))requests.set(key,crypto.randomUUID());
        const m=card.errorReason.match(/^第 1 步，首次偏差在第 ([1-4]) 行第 ([1-4]) 列/);
        const miss=m&&saved&&label(saved)===label(op)?[+m[1]-1,+m[2]-1]:undefined;
        const result=await requestAI({task:'variant',token:token(),request:requests.get(key),before:base,op,point,miss});
        q=verifyCandidate(base,op,result.matrix);
        requests.delete(key);
        msg.textContent='本机 AI 出题，已通过逆变换核验。';
      }else{
        q=variant(base,op,1+Math.floor(Math.random()*999999));
        msg.textContent='本地出题，已通过逆变换核验。';
      }
      if(root.isConnected)renderExercise(run,q,point,linked[index],edit,ai);
    }catch(e){msg.textContent=e.message;}
    finally{settings.disabled=false;run.inert=false;root.removeAttribute('aria-busy');}
  }
  input('local').onclick=()=>generate(false);
  input('ai').onclick=()=>generate(true);
}

function renderExercise(run,{matrix,op},point,node,edit,ai){
  run.innerHTML=`<h3>${esc(point)} · ${esc(label(op))}</h3><pre>${esc(matrixText(matrix))}</pre>
    <div class="retry-grid"></div>
    <div class="retry-pad" aria-label="加练数字键盘">${['1','2','3','4','5','6','7','8','9','0','−','/','⌫','下一格'].map(k=>'<button type="button">'+k+'</button>').join('')}</div>
    <div class="cap-tools"><button class="retry-check primary">检查这一步</button><button class="retry-save" hidden>收录加练错题</button></div>
    <div role="status"></div>`;
  const grid=run.querySelector('.retry-grid'),status=run.querySelector('[role=status]'),save=run.querySelector('.retry-save');
  grid.style.gridTemplateColumns='repeat('+matrix[0].length+',minmax(0,1fr))';
  const cells=blank(matrix,op).map((row,i)=>row.map((v,j)=>{
    const cell=document.createElement('input');
    cell.value=v;cell.maxLength=98;cell.inputMode='none';
    cell.setAttribute('aria-label',`第 ${i+1} 行第 ${j+1} 列`);
    grid.append(cell);return cell;
  }));
  const pad=run.querySelector('.retry-pad'),inputs=cells.flat();
  let target=inputs.find(el=>!el.value);
  function select(cell){
    target.classList.remove('retry-selected');target=cell;target.classList.add('retry-selected');
  }
  select(target);
  grid.addEventListener('focusin',e=>select(e.target));
  pad.onmousedown=e=>e.preventDefault();
  pad.onclick=e=>{
    if(e.target.tagName!=='BUTTON')return;
    const key=e.target.textContent;
    if(key==='下一格'){
      const next=inputs[(inputs.indexOf(target)+1)%inputs.length];
      next.focus();next.select();return;
    }
    const {selectionStart:a,selectionEnd:b}=target;
    if(key==='⌫')target.setRangeText('',a===b?Math.max(0,a-1):a,b,'end');
    else if(target.value.length-(b-a)<target.maxLength)target.setRangeText(key==='−'?'-':key,a,b,'end');
    target.focus({preventScroll:true});target.dispatchEvent(new Event('input',{bubbles:true}));
  };
  const clear=()=>{
    status.textContent='';
    grid.querySelectorAll('[aria-invalid]').forEach(c=>c.removeAttribute('aria-invalid'));
  };
  grid.oninput=clear;
  run.querySelector('.retry-check').onclick=()=>{
    clear();
    try{
      const answer=cells.map(row=>row.map(c=>c.value));
      const r=check(matrix,op,answer);
      if(!r.misses.length){status.textContent='这一步正确。';return;}
      const [i,j]=r.misses[0],reason=`第 1 步，首次偏差在第 ${i+1} 行第 ${j+1} 列`;
      cells[i][j].setAttribute('aria-invalid','true');
      status.textContent=reason+'。再算一次 '+explain(matrix,op,i,j);
      cells[i][j].focus();
      if(save.hidden){
        save.hidden=false;
        save.onclick=()=>edit({lab:true,retry:true,recordType:'mistake',title:point.slice(0,120)+' · 加练',subject:'线性代数',
          statement:matrixText(matrix)+'\n依次进行 '+label(op),originalAnswer:matrixText(answer),errorReason:reason,
          source:ai?'复习加练 · 本机 AI':'复习加练 · 本地出题',analysis:label(op)+'\n'+matrixText(r.expected),
          knowledgePoints:[point.slice(0,120)],autoLinkNodeId:node?.id,autoLinkNodeName:node?.name});
      }
    }catch(e){status.textContent=e.message;}
  };
}
