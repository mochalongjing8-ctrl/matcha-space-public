import {rich} from './dom.js';
import {thumb,cropPhoto,requestAI} from '../lab/input.js';
import {attachWritingPad} from './writing-pad.js';

export function scrutiny(text){
  const issues=[];
  for(const match of text.matchAll(/\[\s*[?？]\s*\]|�|[−–—-]|[\/÷]|[<>≤≥≠]|\^/gu)){
    const offset=match.index;
    issues.push({offset,token:match[0],unclear:/[?？�]/.test(match[0])});
  }
  return issues;
}
export function openCapture({subject,accept}){
  const dlg=document.querySelector('#capture');
  dlg.innerHTML=`<header><h2 id="capture-heading">拍照录题</h2><button type="button" class="icon-button" id="cap-close" aria-label="取消拍照录题">×</button></header>
    <div class="cap-body">
      <div class="cap-source">
        <div class="cap-tools">
          <label class="cap-file">拍一张<input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" hidden></label>
          <label class="cap-file">从相册选取<input type="file" accept="image/jpeg,image/png,image/webp" hidden></label>
        </div>
        <div class="cap-canvas"><p>拍清题干、选项和公式<br>可框选单题，裁掉姓名和其他题目</p>
          <div class="cap-frame" hidden><img alt="题图校对"><span hidden></span></div>
        </div>
        <div class="cap-tools" id="cap-adjust" hidden>
          <button data-cap="rotate">旋转</button><button data-cap="crop">框选单题</button><button data-cap="reset">还原</button>
          <button class="primary" data-cap="scan">本机 AI 识别</button>
        </div>
        <small>只在你确认后把当前画面交给本机模型。支持 JPG、PNG、WebP，最大 15 MB。</small>
      </div>
      <div>
        <label>校对题干<textarea id="cap-copy" data-write-label="校对题干" rows="5" placeholder="识别后逐行核对，也可以直接手输"></textarea></label>
        <div id="cap-warnings"></div>
        <div class="cap-preview" hidden></div>
        <label class="cap-check"><input type="checkbox" id="cap-attach" checked>保留当前画面的压缩副本</label>
        <small>确认后追加到这条记录，沿用原有备份及同步设置。只存图时请稍后补全解析。</small>
      </div>
    </div>
    <footer><span role="status" id="cap-message"></span><button class="primary" id="cap-accept">核对并追加到题干</button></footer>`;
  const $=s=>dlg.querySelector(s),body=$('.cap-body'),field=$('#cap-copy'),img=$('img'),frame=$('.cap-frame');
  const hint=$('#cap-message'),attach=$('#cap-attach'),save=$('#cap-accept'),warnings=$('#cap-warnings');
  attachWritingPad([field],subject);
  for(const label of dlg.querySelectorAll('.cap-file')){
    label.tabIndex=0;label.setAttribute('role','button');
    label.onkeydown=e=>{
      if(e.key==='Enter'||e.key===' '){e.preventDefault();label.querySelector('input').click();}
    };
  }
  let original='',photo='',busy=false,cropping=false,anchor=null;
  const live=()=>dlg.open&&body.isConnected;
  const say=text=>{hint.textContent=text;};
  function refresh(){
    attach.parentElement.hidden=!photo;
    const issues=scrutiny(field.value);
    warnings.replaceChildren();
    if(issues.length){
      const text=document.createElement('small');text.textContent='点击核对符号，其他部分也请对照题图。';
      warnings.append(text);
      // Always include the first blocking placeholder, even in long formulas.
      for(const issue of issues.slice().sort((a,b)=>Number(b.unclear)-Number(a.unclear)).slice(0,20)){
        const b=document.createElement('button');
        b.textContent=field.value.slice(Math.max(0,issue.offset-3),issue.offset+issue.token.length+3);
        b.className=issue.unclear?'cap-uncertain':'';
        b.onclick=()=>{field.focus();field.setSelectionRange(issue.offset,issue.offset+issue.token.length);};
        warnings.append(b);
      }
    }
    const preview=$('.cap-preview');
    preview.hidden=!/[$`]/.test(field.value);
    if(!preview.hidden)rich(preview,field.value);
    save.disabled=busy||cropping||(!field.value.trim()&&!(attach.checked&&photo))||issues.some(x=>x.unclear);
    save.textContent=field.value.trim()||!photo?'核对并追加到题干':'只保留题图';
    if(issues.some(x=>x.unclear))say('请修正红色识别占位符，或清空文字只存图。');
    else if(hint.textContent.startsWith('请修正'))say('');
  }
  function lock(on){
    busy=on;
    body.inert=on;
    refresh();
  }
  function cropMode(on){
    cropping=on;anchor=null;
    frame.classList.toggle('cap-cropping',on);
    $('div.cap-frame span').hidden=true;
    $('[data-cap=crop]').textContent=on?'取消框选':'框选单题';
    $('[data-cap=scan]').disabled=on;
    refresh();
  }
  function setPhoto(url){
    photo=url;img.src=photo;frame.hidden=false;$('.cap-canvas p').hidden=true;
    $('#cap-adjust').hidden=false;
    cropMode(false);
    say(field.value?'画面已变化，保留了原有文字，请重新核对。':'请核对题图，可直接手输或选择本机识别。');
  }
  for(const input of dlg.querySelectorAll('[type=file]'))input.onchange=async()=>{
    const file=input.files[0];input.value='';
    if(!file||busy)return;
    lock(true);
    try{
      const url=await thumb(file);
      if(!live())return;
      original=url;setPhoto(url);
    }catch{if(live())say('无法读取图片，请选择 15 MB 以内的 JPG、PNG 或 WebP。');}
    finally{if(live())lock(false);}
  };
  const point=e=>{
    const r=img.getBoundingClientRect(),clamp=x=>Math.max(0,Math.min(x,1));
    return [clamp((e.clientX-r.left)/r.width),clamp((e.clientY-r.top)/r.height)];
  };
  img.draggable=false;
  img.onpointerdown=e=>{
    if(!cropping||!e.isPrimary)return;
    img.setPointerCapture(e.pointerId);anchor=point(e);
  };
  function box(e){
    const [a,b]=anchor,[x,y]=point(e);
    return {x:Math.min(a,x),y:Math.min(b,y),w:Math.abs(a-x),h:Math.abs(b-y)};
  }
  img.onpointermove=e=>{
    if(!anchor||!e.isPrimary)return;
    const r=box(e),mark=$('.cap-frame span');
    mark.hidden=false;mark.style.cssText=`left:${100*r.x}%;top:${100*r.y}%;width:${100*r.w}%;height:${100*r.h}%`;
  };
  img.onpointercancel=()=>cropMode(false);
  img.onpointerup=e=>{
    if(!anchor||!e.isPrimary)return;
    try{setPhoto(cropPhoto(img,0,box(e)));}
    catch{cropMode(false);say('框选区域太小，请重新框选。');}
  };
  $('#cap-adjust').onclick=async e=>{
    const k=e.target.dataset.cap;
    if(!k||busy)return;
    if(k==='reset')return setPhoto(original);
    if(k==='crop'){cropMode(!cropping);say(cropping?'在图片上拖出需要识别的部分。':'');return;}
    if(k==='rotate'){if(img.naturalWidth)setPhoto(cropPhoto(img,1));return;}
    if(!confirm('只把当前题图交给本机模型转写。'+(field.value?'成功后将替换校对区文字。':'')+'继续？'))return;
    lock(true);say('正在识别，关闭后会忽略结果。');
    try{
      const result=await requestAI({task:'transcribe',image:photo});
      if(!live())return;
      if(!result.text?.trim())throw Error('没有识别到文字，请重新框选或手输。');
      field.value=result.text;
      field.dispatchEvent(new Event('input',{bubbles:true}));
      say('请对照题图逐项核对，留意负号、分数及末尾是否完整。');
    }catch{if(live())say('本机识别不可用。可继续手输，或只保留题图。');}
    finally{if(live())lock(false);}
  };
  field.addEventListener('input',refresh);
  attach.onchange=refresh;
  function close(){
    if(!live())return;
    dlg.close();dlg.replaceChildren();
  }
  function cancel(){
    if((photo||field.value)&&!confirm('放弃本次未加入题干的图片和文字？'))return;
    close();
  }
  $('#cap-close').onclick=cancel;
  dlg.oncancel=e=>{e.preventDefault();cancel();};
  dlg.onkeydown=e=>{if(e.key==='Enter'&&e.target===field)e.stopPropagation();};
  save.onclick=()=>{
    refresh();
    if(save.disabled||!live())return;
    try{
      accept(field.value.trim(),attach.checked&&photo?{name:'校对题图.jpg',data:photo}:null);
      close();
    }catch(e){say(e.message);}
  };
  refresh();dlg.showModal();
}
