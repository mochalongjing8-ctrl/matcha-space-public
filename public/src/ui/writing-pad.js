import {esc,rich} from './dom.js';
import {layouts,suggest,matrixTemplate,context,unwrap,insertion} from './writing-keys.js';

const icon='<svg width="18" height="16" aria-hidden="true" viewBox="0 0 22 16" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="1" y="1.5" width="20" height="13" rx="2"/><path d="M4 5h2m2 0h2m2 0h2m2 0h2M4 8h2m2 0h2m2 0h2m2 0h2M7 11h8"/></svg>';
const button=(action,text,attrs='')=>`<button type="button" data-pad="${action}" ${attrs}>${esc(text)}</button>`;
const names={statement:'完整题干',originalAnswer:'我的原始作答',errorReason:'错因',analysis:'逐步解析',reviewAdvice:'复习建议',pitfalls:'易错提醒',variation:'举一反三',recall:'本次作答',stem:'题干',choices:'选项','lab-title':'题干或备注'};
let seq=0;

// Fields share a keyboard within one editing surface. No draft slots are bound to the card.
export function attachWritingPad(fields,subject=()=>'其他'){
  const pad=document.createElement('div');
  pad.className='write-pad';
  pad.id='write-pad-'+(++seq);
  pad.setAttribute('role','group');
  const find=q=>pad.querySelector(q);
  const triggers=new Map();
  let target,manual='',layout='',template=null,range=null;
  function hide(){
    triggers.get(target)?.setAttribute('aria-expanded','false');
    pad.remove();pad.replaceChildren();
    template=null;target=null;range=null;
  }
  function status(text){find('.wp-status').textContent=text;}
  function snap(){return {value:target.value,start:target.selectionStart,end:target.selectionEnd};}
  function inferred(){
    const before=target.value.slice(Math.max(0,target.selectionStart-120),target.selectionStart);
    if(context(target.value,target.selectionStart,target.selectionEnd)==='code')return '编程';
    return suggest(subject(),before);
  }
  function ensureVisible(){
    const box=target.closest('.wp-field');
    requestAnimationFrame(()=>{
      if(!box.isConnected||!box.contains(pad))return;
      const limit=box.closest('#edit-form')?.querySelector('.editor-bottom')?.getBoundingClientRect().top;
      const bottom=Math.min(innerHeight-12,limit||Infinity);
      if(pad.getBoundingClientRect().bottom>bottom){
        box.scrollIntoView({block:'center',behavior:'instant'});
      }
    });
  }
  function refreshPreview(){
    const preview=find('.wp-render');
    if(!preview||!target)return;
    const text=target.value;
    preview.hidden=!text.includes('$')&&!text.includes('```');
    if(!preview.hidden)rich(preview,text);
  }
  function draw(){
    template=null;
    layout=manual||inferred();
    const auto='自动';
    pad.innerHTML=`<div class="wp-row">${button('auto',auto,'aria-pressed="'+(!manual)+'"')}
      ${Object.keys(layouts).map(key=>button('tab-'+key,key,'aria-pressed="'+(key===layout)+'"')).join('')}</div>
      <div class="wp-keys ${layout==='编程'?'wp-code':''}">${layouts[layout].map(([name],i)=>button('key-'+i,name)).join('')}</div>
      <div class="wp-render" hidden></div>
      <div class="wp-actions">${button('undo','撤销')}${button('redo','重做')}<span class="wp-status" role="status"></span>${button('close','收起')}</div>`;
    refreshPreview();
  }
  function show(field){
    hide();
    target=field;
    const name=field.dataset.writeLabel||names[field.name||field.id];
    pad.setAttribute('aria-label',name+'学科键盘');
    triggers.get(field).setAttribute('aria-expanded','true');
    field.closest('.wp-field').append(pad);
    draw();ensureVisible();
  }
  function commit(content,math,caretBack=0){
    const {start,end,value}=range;
    if(value!==target.value){status('正文有变化，请重新选择位置');return;}
    const piece=insertion(value,start,end,content,math);
    if(!piece){status('请先把光标移出代码块');return;}
    if(target.maxLength>=0&&value.length-(piece.end-piece.start)+piece.text.length>target.maxLength){
      status('超过字数限制');return;
    }
    target.focus({preventScroll:true});
    target.setSelectionRange(piece.start,piece.end);
    // Use the browser's native undo history when supported.
    if(!document.execCommand?.('insertText',false,piece.text)&&target.value===value){
      target.setRangeText(piece.text,piece.start,piece.end,'end');
      target.dispatchEvent(new Event('input',{bubbles:true}));
    }
    const pos=piece.start+piece.text.length-caretBack;
    target.setSelectionRange(pos,pos);
    draw();
  }
  function startKey(index){
    range=snap();
    const [label,pattern,slots]=layouts[layout][index];
    const selected=range.value.slice(range.start,range.end);
    if((target.id==='choices'||target.tagName==='INPUT')&&label==='代码块'){status('此处仅支持单行代码');return;}
    const math=layout!=='编程';
    const matrix=['bmatrix','vmatrix'].includes(pattern);
    if(!slots&&!matrix){
      const pair=pattern.includes('□');
      commit(pattern.replace('□',()=>selected),math,pair&&!selected?pattern.length-pattern.indexOf('□')-1:0);
      return;
    }
    const inside=context(range.value,range.start,range.end);
    if(math&&inside==='code'||!math&&inside!=='text'){status('请先移出当前公式或代码块');return;}
    const initial=math?unwrap(selected):selected;
    if(math&&/[\n$]/.test(initial)){status('请选取单个公式或单行文字');return;}
    const values={};
    values[pattern.startsWith('\\int')?'2':'0']=initial;
    template={label,pattern,slots:slots?.split(' '),math,matrix,rows:2,cols:2,values};
    drawTemplate();
  }
  function drawTemplate(){
    const {label,matrix,rows,cols,slots,values,math}=template;
    const size=(axis,n,word)=>`<span>${button(axis+'-', '−','aria-label="减少'+word+'" '+(n===2?'disabled':''))}${n}${word}${button(axis+'+', '+','aria-label="增加'+word+'" '+(n===4?'disabled':''))}</span>`;
    const labels=matrix?Array.from({length:rows*cols},(_,i)=>'第'+(Math.floor(i/cols)+1)+'行第'+(i%cols+1)+'列'):slots;
    pad.innerHTML=`<div class="wp-template"><strong>${label}</strong>${matrix?size('rows',rows,'行')+size('cols',cols,'列'):''}${button('cancel','取消')}</div>
    <div class="wp-slots ${matrix?'wp-matrix':''}" style="--wp-cols:${matrix?cols:Math.min(2,labels.length)}">${labels.map((name,i)=>{
      const key=matrix?Math.floor(i/cols)*4+i%cols:i;
      const attrs=`inputmode="${matrix?'none':'text'}" data-slot="${key}" aria-label="${name}" autocomplete="off" form="wp-detached" spellcheck="false"`;
      return math?`<input ${attrs} placeholder="${matrix?'·':name}" value="${esc(values[key])}">`:`<textarea ${attrs} rows="4" placeholder="输入或粘贴代码">${esc(values[key])}</textarea>`;
    }).join('')}</div>
    ${math?`<div class="wp-numbers">${['1','2','3','4','5','6','7','8','9','0','−','/','x','+','⌫'].map((k,i)=>button('type-'+i,k)).join('')}</div>`:''}
    <div class="wp-render"></div>
    <div class="wp-actions">${button('next','下一格',labels.length===1?'hidden':'')}<span class="wp-status" role="status"></span>${button('insert','插入'+label)}</div>`;
    if(matrix)find('.wp-template').insertAdjacentHTML('afterbegin',button('native','字母'));
    updateTemplate();
    (find('[data-slot]:placeholder-shown')||find('[data-slot]')).focus({preventScroll:true});
    ensureVisible();
  }
  function updateTemplate(){
    const {matrix,pattern,rows,cols,values,math}=template;
    const inputs=[...pad.querySelectorAll('[data-slot]')];
    for(const slot of inputs)values[slot.dataset.slot]=slot.value;
    let i=0;
    const t=matrix?matrixTemplate(pattern,rows,cols):pattern;
    const text=t.replaceAll('□',()=>math?(inputs[i++].value.trim()||'□'):inputs[i++].value);
    const preview=find('.wp-render');
    preview.hidden=!math;
    if(math)rich(preview,'$'+text+'$');
    const incomplete=inputs.some(s=>!s.value.trim()||s.value.includes('□'));
    const error=math?inputs.some(s=>s.value.includes('$'))||!!preview.querySelector('.katex-error'):text.slice(5,-4).includes('```');
    find('[data-pad=insert]').disabled=incomplete||error;
    status(incomplete?'请填完空格':error?'请核对格式':'');
    return text;
  }
  function nextSlot(back=false){
    const inputs=[...pad.querySelectorAll('[data-slot]')];
    const i=inputs.indexOf(template.active),dest=inputs[i+(back?-1:1)]||inputs.find(s=>!s.value.trim());
    if(dest){dest.focus();dest.select();}
    else if(!back)find('[data-pad=insert]:not(:disabled)')?.focus();
  }
  pad.addEventListener('focusin',ev=>{
    if(template&&ev.target.hasAttribute('data-slot')){
      template.active=ev.target;
      for(const slot of pad.querySelectorAll('[data-slot]'))slot.classList.toggle('wp-current',slot===ev.target);
    }
  });
  pad.oninput=ev=>{ev.stopPropagation();if(ev.target.hasAttribute('data-slot'))updateTemplate();};
  pad.onchange=ev=>ev.stopPropagation();
  pad.onkeydown=ev=>{
    ev.stopPropagation();
    if(ev.isComposing)return;
    if(ev.key==='Escape'){ev.preventDefault();if(template)draw();else hide();return;}
    if(ev.key==='Enter'&&ev.target.matches('input[data-slot]')){
      ev.preventDefault();
      if(!find('[data-pad=insert]').disabled)commit(updateTemplate(),template.math);
      else nextSlot();
    }
  };
  pad.onmousedown=ev=>{if(ev.target.closest('button'))ev.preventDefault();};
  pad.onclick=ev=>{
    const key=ev.target.closest('button')?.dataset.pad;
    if(!key||target.matches(':disabled'))return;
    if(key==='close'){hide();return;}
    if(key==='auto'||key.startsWith('tab-')){manual=key.slice(4);draw();return;}
    if(key.startsWith('key-'))return startKey(Number(key.slice(4)));
    if(key==='undo'||key==='redo'){
      target.focus({preventScroll:true});document.execCommand?.(key);refreshPreview();return;
    }
    if(key==='cancel'){target.focus({preventScroll:true});draw();return;}
    if(key==='native'){
      for(const input of pad.querySelectorAll('[data-slot]'))input.inputMode='text';
      template.active?.blur();template.active?.focus();return;
    }
    if(key.startsWith('type-')){
      const slot=template.active||find('[data-slot]');
      const symbol=ev.target.textContent;
      const del=symbol==='⌫';
      const {selectionStart:a,selectionEnd:b}=slot;
      const from=del&&a===b?Math.max(0,a-1):a;
      slot.focus({preventScroll:true});
      slot.setRangeText(del?'':symbol==='−'?'-':symbol,from,b,'end');
      updateTemplate();return;
    }
    if(key==='next'){nextSlot();return;}
    if(key==='insert')return commit(updateTemplate(),template.math);
    if(/^(rows|cols)[+-]$/.test(key)){
      template[key.slice(0,4)]+=key.endsWith('+')?1:-1;drawTemplate();
    }
  };
  for(const field of fields){
    const name=field.dataset.writeLabel||names[field.name||field.id];
    const label=field.closest('label');
    const wrap=document.createElement('div');
    wrap.className='wp-field';
    (label||field).before(wrap);
    const head=document.createElement('div');
    head.className='wp-head';
    if(!field.id)field.id='write-'+field.name+'-'+seq+'-'+triggers.size;
    const title=label||document.createElement('label');
    title.htmlFor=field.id;
    if(!label)title.textContent=name;
    const trigger=document.createElement('button');
    trigger.type='button';trigger.className='wp-open';
    trigger.innerHTML=icon+'学科键盘';
    trigger.setAttribute('aria-label',name+' · 学科键盘');
    trigger.setAttribute('aria-controls',pad.id);
    trigger.setAttribute('aria-expanded','false');
    triggers.set(field,trigger);
    head.append(title,trigger);wrap.append(head,field);
    trigger.onmousedown=ev=>ev.preventDefault();
    trigger.onclick=()=>{if(target===field)hide();else show(field);};
    field.addEventListener('compositionend',()=>{if(target===field&&!manual&&!template)draw();});
    field.addEventListener('focus',()=>{if(target&&target!==field){if(trigger.hidden)hide();else show(field);}});
    field.addEventListener('click',()=>{
      if(target===field&&!manual&&!template&&inferred()!==layout)draw();
    });
    field.addEventListener('input',ev=>{
      if(target!==field||ev.isComposing)return;
      if(template||!manual&&inferred()!==layout)draw();else refreshPreview();
    });
    field.addEventListener('keydown',ev=>{
      if(ev.key==='Escape'&&field===target){ev.preventDefault();hide();}
    });
  }
  return {
    reset(){hide();manual='';},
    open:show,
    update(){if(target&&!manual&&!template)draw();}
  };
}
