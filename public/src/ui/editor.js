// 全屏编辑工作台：自动保存队列、待整理转正门禁、图片读取、实时公式预览与讲义例题转存自动关联。
// 负责人：Claude。🔒 严格保持 3.4.1 自动保存、事务排空与 completeOrganization 门禁逻辑。
import {attachWritingPad} from './writing-pad.js';
import {openCapture} from './capture.js';
import {wireCardLinks} from './card-links.js';
import * as db from '../db.js';
import {SUBJECTS,STATUSES,newCard,validateCard,completeRecord} from '../core.js';
import {hasExplanation} from '../study.js';
import {RECORD_TYPES,CONTENT_STATUSES} from '../records.js';
import {$,$$,esc,fail,renderRich,toast} from './dom.js';
import {S} from './state.js';
import {section,solutionHTML} from './cards.js';

let hooks={onRender:async()=>{},onSync:()=>{},onAfterPresetCreate:async()=>{}};
let draft=null,draftRevision=0,dirtyEditor=false,saveTimer,previewTimer;
let saveQueue=Promise.resolve(),saveFailed=false,pendingSaves=0,finishingOrganization=false;
let wired=false,writing,cardLinks;
let hasPresetDraft=false,pendingAutoLink=null;

const FORM_KEYS=['title','subject','chapter','status','nextReview','statement','originalAnswer','errorReason','analysis','pitfalls','variation','recordType','contentStatus','source','reviewAdvice','sourceLimitations'];

export function hasUnsavedChanges(){
  return $('#editor').open&&($('#capture').open||cardLinks?.busy()||dirtyEditor||saveFailed||pendingSaves>0);
}

function captureDraft(){
  const f=$('#edit-form');
  for(const key of FORM_KEYS)draft[key]=f.elements[key].value;
  draft.title=draft.title.trim()||'未命名记录';
  draft.knowledgePoints=[...new Set(f.elements.points.value.split(/[,，\n]/).map(s=>s.trim()).filter(Boolean))];
  draft.prerequisites=[...new Set(f.elements.prerequisites.value.split(/[,，\n]/).map(s=>s.trim()).filter(Boolean))];
  draft.updatedAt=new Date().toISOString();
  return structuredClone(draft);
}

function syncPresetDiscardButton(){
  const bottom=$('.editor-bottom');
  if(!bottom)return;
  let btn=$('#discard-preset-editor');
  const show=Boolean(hasPresetDraft&&draftRevision===0);
  if(show&&!btn){
    btn=document.createElement('button');
    btn.type='button';
    btn.id='discard-preset-editor';
    btn.className='secondary';
    btn.textContent='放弃转存';
    btn.onclick=()=>{
      if(cardLinks.busy()||pendingSaves)return;
      clearTimeout(saveTimer);
      clearTimeout(previewTimer);
      dirtyEditor=false;
      saveFailed=false;
      hasPresetDraft=false;
      pendingAutoLink=null;
      syncPresetDiscardButton();
      $('#editor').close();
      draft=null;
      toast('已取消本次例题转存，未写入任何记录。');
    };
    const submitBtn=bottom.querySelector('button[type="submit"]');
    if(submitBtn)bottom.insertBefore(btn,submitBtn);
    else bottom.appendChild(btn);
  }else if(btn){
    btn.hidden=!show;
  }
}

async function runPresetAutoLinkIfNeeded(savedCard){
  const target=pendingAutoLink;
  if(!target||!savedCard?.id)return;
  pendingAutoLink=null;
  try{
    await hooks.onAfterPresetCreate(savedCard,target);
  }catch(e){
    toast('复习卡已保存，但自动关联知识点未完成：'+(e?.message||'请稍后手动关联'));
  }
}

function renderEditImages(){
  $('#edit-images').innerHTML=draft.images.map((i,n)=>`<figure><img src="${esc(i.data)}" alt="${esc(i.name)}"><figcaption>${esc(i.name)}</figcaption><button type="button" data-remove-image="${n}">移除图片</button></figure>`).join('');
  $$('[data-remove-image]').forEach(b=>b.onclick=()=>{
    draft.images.splice(+b.dataset.removeImage,1);
    renderEditImages();
    markEdit();
  });
}

function renderPreview(){
  if(!draft)return;
  const c=captureDraft();
  $('#edit-preview').innerHTML=c.recordType==='pending'
    ?'<p class="muted">待整理记录仅展示已保存的材料；补全后可选择正式分类。</p>'+section('题干预览',c.statement)
    :(section('题干预览',c.statement)+solutionHTML(c))||'<p class="muted">在左侧输入题干或解析，这里会实时渲染公式与代码。</p>';
  renderRich($('#edit-preview'));
}

function markEdit(){
  dirtyEditor=true;
  $('#save-state').textContent='正在保存…';
  clearTimeout(saveTimer);
  saveTimer=setTimeout(()=>flushEditor().catch(()=>{}),300);
  clearTimeout(previewTimer);
  previewTimer=setTimeout(()=>renderPreview(),400);
}

export async function flushEditor(){
  clearTimeout(saveTimer);
  if(!dirtyEditor)return saveQueue;
  let copy;
  try{
    copy=captureDraft();
    validateCard(copy);
  }catch(e){
    saveFailed=true;
    $('#save-state').textContent='未保存：'+e.message;
    throw e;
  }
  dirtyEditor=false;
  pendingSaves++;
  saveQueue=saveQueue.catch(()=>{}).then(async()=>{
    try{
      const saved=await db.saveCard(copy,draftRevision);
      draftRevision=saved.localRevision;
      hasPresetDraft=false;
      syncPresetDiscardButton();
      if(saved.data.recordType==='pending'){
        $('#finish-organization').hidden=false;
        if(draft)draft.organization=saved.data.organization;
      }
      await runPresetAutoLinkIfNeeded(saved.data);
      saveFailed=false;
      $('#save-state').textContent='已保存在此设备 · '+new Date().toLocaleTimeString('zh-CN');
      hooks.onSync();
    }catch(e){
      saveFailed=true;
      dirtyEditor=true;
      $('#save-state').textContent='未保存：'+e.message;
      throw e;
    }finally{
      pendingSaves--;
    }
  });
  return saveQueue;
}

export async function drainEditor(){
  do{await flushEditor();}while(dirtyEditor||pendingSaves);
  if(saveFailed)throw Error('尚有未保存的内容。');
}

export async function closeEditor(){
  if(cardLinks.busy()||$('#capture').open)return;
  if(finishingOrganization){
    toast('正在完成整理，请稍候。');
    return;
  }
  try{
    if(hasPresetDraft&&draftRevision===0&&!dirtyEditor){
      dirtyEditor=true;
    }
    await drainEditor();
    if(saveFailed)return;
    hasPresetDraft=false;
    pendingAutoLink=null;
    syncPresetDiscardButton();
    $('#editor').close();
    draft=null;
    await hooks.onRender();
  }catch(e){fail(e);}
}

/** 打开全屏编辑工作台（无 id 时为新建记录；可传入 preset 预填讲义例题）。 */
export function openEditor(id,preset=null){
  const row=id?S.rows.find(r=>r.id===id):null;
  const presetFields=(!id&&preset&&typeof preset==='object')?{
    subject:preset.subject||S.subject||'高等数学',
    title:preset.title||'讲义例题复习卡',
    chapter:preset.chapter||'',
    statement:preset.statement||'',
    analysis:preset.analysis||'',
    ...(preset.lab?{originalAnswer:preset.originalAnswer||'',errorReason:preset.errorReason||'',images:preset.images||[]}:{}),
    source:preset.source||'自学讲义例题',
    knowledgePoints:Array.isArray(preset.knowledgePoints)?preset.knowledgePoints:[],
    recordType:preset.recordType||'knowledge_gap',
    contentStatus:preset.contentStatus||'complete'
  }:null;

  draft=structuredClone(row?.data??newCard(presetFields??(S.subject?{subject:S.subject}:{})));
  draftRevision=row?.localRevision??0;
  dirtyEditor=false;
  saveFailed=false;
  saveQueue=Promise.resolve();
  hasPresetDraft=Boolean(presetFields);
  pendingAutoLink=(presetFields&&preset.autoLinkNodeId)
    ?{nodeId:preset.autoLinkNodeId,nodeName:preset.autoLinkNodeName||'',note:preset.retry?'来自复习加练':preset.lab?'来自解题工作台':''}
    :null;

  $('#editor-heading').textContent=id?'把这道题，再想清楚一点':(presetFields?'将讲义例题转存为复习卡':'收录一条学习记录');
  const form=$('#edit-form');
  form.elements.subject.innerHTML=SUBJECTS.map(s=>`<option>${s}</option>`).join('');
  form.elements.recordType.innerHTML=Object.entries(RECORD_TYPES).map(([v,t])=>`<option value="${v}">${t}</option>`).join('');
  form.elements.contentStatus.innerHTML=Object.entries(CONTENT_STATUSES).map(([v,t])=>`<option value="${v}">${t}</option>`).join('');
  form.elements.status.innerHTML=STATUSES.map(s=>`<option>${s}</option>`).join('');
  for(const key of FORM_KEYS)form.elements[key].value=draft[key];
  form.elements.points.value=draft.knowledgePoints.join('，');
  form.elements.prerequisites.value=draft.prerequisites.join('，');

  $('#finish-organization').hidden=draft.recordType!=='pending';
  $('#save-state').textContent=id
    ?'已保存在此设备'
    :(presetFields?'已从讲义例题预填（默认知识盲区）· 点「完成并关闭」即保存并关联':'输入后自动保存');
  if(preset?.lab){
    $('#editor-heading').textContent=preset.retry?'收录加练错题':'收录工作台记录';
    $('#save-state').textContent='核对题目和解析，完成并关闭后保存';
  }
  syncPresetDiscardButton();
  renderEditImages();
  renderPreview();
  writing.reset();
  cardLinks.reset();
  $('#editor').showModal();
  form.elements.title.focus();
}

export function openWritingEditor(){
  if($('#editor').open||document.querySelector('dialog[open]'))return;
  openEditor();
  const field=$('#edit-form').elements.statement;
  writing.open(field);
  field.focus({preventScroll:true});
  $('#ed-problem').scrollIntoView({block:'start',behavior:'instant'});
}

export function wireEditor(nextHooks){
  hooks={...hooks,...nextHooks};
  if(wired)return;
  wired=true;

  const form=$('#edit-form'),dlg=$('#editor');
  cardLinks=wireCardLinks(form,()=>draft?captureDraft():null,async()=>{
    if(finishingOrganization)throw Error('请等本次整理完成。');
    if(!draftRevision&&!dirtyEditor&&!pendingSaves)markEdit();
    await drainEditor();
  });
  $('#capture-open').onclick=()=>{
    if(finishingOrganization||cardLinks.busy())return;
    const id=draft.id;
    openCapture({subject:()=>form.elements.subject.value,accept:(text,image)=>{
      if(!dlg.open||draft?.id!==id||finishingOrganization)throw Error('当前记录已改变，请重新打开。');
      const next=captureDraft();
      if(text)next.statement+=(next.statement?'\n':'')+text;
      if(image)next.images.push(image);
      if(!draftRevision&&!hasPresetDraft&&next.title==='未命名错题'&&text)next.title=text.split('\n')[0].slice(0,60);
      // Mark a newly photographed question incomplete even when it has an image.
      if(!draftRevision&&!hasPresetDraft&&!hasExplanation(next))next.contentStatus='needs_source';
      validateCard(next);
      form.elements.contentStatus.value=next.contentStatus;
      form.elements.title.value=next.title;
      draft.images=next.images;
      renderEditImages();
      form.elements.statement.value=next.statement;
      form.elements.statement.dispatchEvent(new Event('input',{bubbles:true}));
      cardLinks.open();
      requestAnimationFrame(()=>$('#capture-links').scrollIntoView({block:'nearest'}));
    }});
  };
  writing=attachWritingPad(form.querySelectorAll('textarea:not([name=sourceLimitations])'),()=>form.elements.subject.value);
  form.elements.subject.addEventListener('change',writing.update);
  dlg.addEventListener('close',writing.reset);
  form.addEventListener('input',e=>{if(e.target.type!=='file')markEdit();});
  form.addEventListener('change',e=>{if(e.target.type!=='file')markEdit();});
  form.onsubmit=e=>{e.preventDefault();closeEditor();};
  $('#close-editor').onclick=closeEditor;

  $('#finish-organization').onclick=async()=>{
    if(finishingOrganization||cardLinks.busy()||$('#capture').open)return;
    finishingOrganization=true;
    let controls=[];
    try{
      await drainEditor();
      const c=completeRecord(captureDraft(),form.elements.recordType.value);
      controls=[...form.elements,$('#close-editor')].map(element=>({element,disabled:element.disabled}));
      controls.forEach(({element})=>element.disabled=true);
      dlg.setAttribute('aria-busy','true');
      $('#save-state').textContent='正在完成整理…';
      pendingSaves++;
      let saved;
      try{saved=await db.saveCard(c,draftRevision,{completeOrganization:true});}
      finally{pendingSaves--;}
      draftRevision=saved.localRevision;
      hasPresetDraft=false;
      syncPresetDiscardButton();
      await runPresetAutoLinkIfNeeded(saved.data);
      dirtyEditor=false;
      saveFailed=false;
      dlg.close();
      draft=null;
      await hooks.onRender();
      hooks.onSync();
    }catch(e){fail(e);}
    finally{
      controls.forEach(({element,disabled})=>element.disabled=disabled);
      dlg.removeAttribute('aria-busy');
      finishingOrganization=false;
    }
  };

  dlg.addEventListener('cancel',e=>{e.preventDefault();closeEditor();});
  dlg.addEventListener('focusout',()=>{if(dirtyEditor)flushEditor().catch(()=>{});});

  $('#image-input').onchange=async e=>{
    try{
      const files=[...e.target.files],images=[];
      for(const f of files){
        if(!['image/png','image/jpeg','image/webp','image/gif'].includes(f.type)||f.size>2*1024*1024)
          throw Error('请选择 2 MB 以内的 PNG、JPEG、WebP 或 GIF。');
        const data=await new Promise((ok,no)=>{
          const r=new FileReader();
          r.onload=()=>ok(r.result);
          r.onerror=()=>no(Error('无法读取图片。'));
          r.readAsDataURL(f);
        });
        images.push({name:f.name.slice(0,200),data});
      }
      validateCard({...captureDraft(),images:[...draft.images,...images]});
      draft.images.push(...images);
      renderEditImages();
      markEdit();
      await flushEditor();
    }catch(e){fail(e);}
    finally{e.target.value='';}
  };

  $('#preview-edit').onclick=()=>renderPreview();

  // 分组导航跳转、滚动位置追踪与快捷键（Ctrl+S 立即保存，Ctrl+Enter 完成并关闭）
  const navButtons=$$('.editor-nav [data-jump]');
  if(navButtons.length)navButtons[0].classList.add('active');
  navButtons.forEach(b=>b.onclick=()=>{
    navButtons.forEach(x=>x.classList.toggle('active',x===b));
    document.getElementById(b.dataset.jump)?.scrollIntoView({behavior:'smooth',block:'start'});
  });
  if('IntersectionObserver'in window){
    const spy=new IntersectionObserver(entries=>{
      for(const en of entries)if(en.isIntersecting)
        navButtons.forEach(b=>b.classList.toggle('active',b.dataset.jump===en.target.id));
    },{root:form,rootMargin:'0px 0px -65% 0px'});
    $$('#edit-form .ed-group').forEach(g=>spy.observe(g));
  }
  dlg.addEventListener('keydown',e=>{
    if(!(e.ctrlKey||e.metaKey))return;
    if(e.key==='s'||e.key==='S'){
      e.preventDefault();
      if(hasPresetDraft&&draftRevision===0&&!dirtyEditor)dirtyEditor=true;
      flushEditor().catch(fail);
    }
    else if(e.key==='Enter'){e.preventDefault();closeEditor();}
  });
}
