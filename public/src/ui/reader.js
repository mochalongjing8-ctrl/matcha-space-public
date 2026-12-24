// 阅读面板（右侧宽幅抽屉）、全屏沉浸复习交互、详情推荐关联及复习后非阻断建议。
// 负责人：Claude。完整保留 3.4.1 的复习资格门禁、localRevision 并发锁与删除前自动备份逻辑。
import {attachWritingPad} from './writing-pad.js';
import {mountFollowup} from './retry.js';
import * as db from '../db.js';
import * as repository from '../knowledge/repository.js';
import {builtinSubjectIdForCardSubject} from '../knowledge/model.js';
import {effectiveKnowledgeState} from '../knowledge/relations.js';
import {evaluateAllNodesMastery,evaluatePrerequisites} from '../knowledge/mastery.js';
import {recommendNodesForCard} from '../knowledge/recommend.js';
import {RECORD_TYPES} from '../records.js';
import {canReview,confirmedSolutionStatus,scheduleReview,today} from '../core.js';
import {studyTitle} from '../lessons.js';
import {$,$$,esc,fail,rich,renderRich,toast,typing} from './dom.js';
import {S,active,due,reload} from './state.js';
import {
  archiveHTML,badge,confirmedSolutionHTML,pendingHTMLBody,
  questionHTML,section,solutionHTML,toneOf
} from './cards.js';

let hooks={onEdit:()=>{},onRender:async()=>{},onSync:()=>{},onNavigateKnowledge:()=>{}};
let reviewId=null,revealed=false,recall='',keyboardWired=false,linkLoadSeq=0;
let lastWeakFeedback=null;
const boxAdviceSeq=new WeakMap();

const RATING_TEXT={again:'完全不会',hard:'有点困难'};

export function setReaderHooks(nextHooks){
  hooks={...hooks,...nextHooks};
}

export function clearWeakFeedback(){
  lastWeakFeedback=null;
}

function wireDetailKeyboard(){
  if(keyboardWired)return;
  keyboardWired=true;
  $('#detail')?.addEventListener('close',()=>$('#main')?.focus({preventScroll:true}));
  window.addEventListener('keydown',e=>{
    const dlg=$('#detail');
    if(!dlg?.open||$('#editor').open||typing(e)||e.target.closest('.wp-field,.recall-follow'))return;
    if(e.ctrlKey||e.metaKey||e.altKey)return;
    if(reviewId){
      if(e.code==='Space'&&$('#reveal')){
        e.preventDefault();
        $('#reveal').click();
        return;
      }
      const rateMap={'1':'again','2':'hard','3':'good','4':'easy'};
      if(revealed&&rateMap[e.key]){
        const btn=$(`[data-rate="${rateMap[e.key]}"]`);
        if(btn&&!btn.disabled){e.preventDefault();btn.click();}
        return;
      }
    }
    if((e.key==='e'||e.key==='E')&&$('#edit-card')){
      e.preventDefault();
      $('#edit-card').click();
    }else if((e.key==='r'||e.key==='R')&&$('#review-card')){
      e.preventDefault();
      $('#review-card').click();
    }
  });
}

async function buildWeakAdviceModel(feedback){
  if(!feedback?.cardId)return null;
  const card=S.cards.find(c=>c.id===feedback.cardId&&!c.deleted);
  if(!card)return null;
  const [{activeLinks},rawState]=await Promise.all([
    repository.listKnowledgeForRecord(card.id),
    repository.readKnowledgeState()
  ]);
  const eff=effectiveKnowledgeState(rawState,{cards:S.cards});
  const ratingLabel=RATING_TEXT[feedback.rating]||'需巩固';

  if(activeLinks.length>0){
    const primaryNode=activeLinks[0].node;
    const masteryMap=evaluateAllNodesMastery(eff,S.cards,{todayStr:today()});
    const prereq=evaluatePrerequisites(primaryNode.id,eff,masteryMap);
    const weakPrereq=prereq.all.find(x=>x.recommendReview)||null;
    const targetNodeId=weakPrereq?weakPrereq.node.id:primaryNode.id;
    const firstMap=eff.nodeTextbookMappings.find(m=>m.nodeId===targetNodeId)||null;
    const sec=firstMap?eff.textbookSections.find(s=>s.id===firstMap.sectionId):null;
    return {
      kind:'linked',
      card,
      ratingLabel,
      primaryNode,
      weakPrereq,
      jumpRoute:sec?{mode:'textbook',textbookId:sec.textbookId,sectionId:sec.id}:{mode:'logic',nodeId:targetNodeId}
    };
  }

  const recs=recommendNodesForCard(card,eff,[],3);
  return {
    kind:'unlinked',
    card,
    ratingLabel,
    recs
  };
}

function wireWeakAdviceContainer(box,model,{inDialog=null,onRecompute=()=>{}}={}){
  if(!box)return;
  box.querySelector('[data-weak-dismiss]')?.addEventListener('click',()=>{
    clearWeakFeedback();
    box.remove();
  });

  box.querySelectorAll('[data-weak-link-node]').forEach(btn=>btn.addEventListener('click',async()=>{
    const nid=btn.dataset.weakLinkNode;
    const isCross=btn.dataset.weakCross==='1';
    if(isCross&&!confirm('该知识点与卡片所属学科不同，确认建立跨学科关联？'))return;
    btn.disabled=true;
    try{
      const res=await repository.linkRecordKnowledge({
        recordId:model.card.id,
        nodeId:nid,
        note:'复习薄弱后快捷关联',
        crossSubjectConfirmed:isCross
      });
      toast(res.duplicate?'该知识点已关联到本记录。':'已关联知识点，可随时查看对应讲义。');
      await onRecompute();
    }catch(err){
      btn.disabled=false;
      toast(err.message);
    }
  }));

  box.querySelectorAll('[data-weak-jump]').forEach(btn=>btn.addEventListener('click',()=>{
    if(inDialog?.open)inDialog.close();
    clearWeakFeedback();
    hooks.onNavigateKnowledge(model.jumpRoute);
  }));
}

async function renderWeakAdviceInto(box,feedback,{inDialog=null}={}){
  if(!box||!feedback)return;
  const seq=(boxAdviceSeq.get(box)||0)+1;
  boxAdviceSeq.set(box,seq);
  try{
    const model=await buildWeakAdviceModel(feedback);
    if(seq!==boxAdviceSeq.get(box)||!box.isConnected||(inDialog&&!inDialog.open))return;
    if(!model){box.hidden=true;return;}
    const titlePreview=esc(studyTitle(model.card));
    if(model.kind==='linked'){
      const hint=model.weakPrereq
        ?`已关联「<b>${esc(model.primaryNode.name)}</b>」，前置「<b>${esc(model.weakPrereq.node.name)}</b>」尚未稳固`
        :`已关联知识点「<b>${esc(model.primaryNode.name)}</b>」`;
      box.innerHTML=`
        <div class="nk-weak-advice-row">
          <div class="nk-weak-advice-text">
            <span class="nk-badge is-signal">上题${esc(model.ratingLabel)}</span>
            <span>「${titlePreview}」${hint}</span>
          </div>
          <div class="nk-action-group">
            <button type="button" class="nk-mini-btn primary-mini" data-weak-jump="1">${model.weakPrereq?'复习前置讲义 ↗':'查看对应讲义 ↗'}</button>
            <button type="button" class="nk-mini-btn" data-weak-dismiss="1" aria-label="忽略此条建议">×</button>
          </div>
        </div>`;
    }else if(model.recs.length>0){
      box.innerHTML=`
        <div class="nk-weak-advice-row">
          <div class="nk-weak-advice-text">
            <span class="nk-badge is-signal">上题${esc(model.ratingLabel)}</span>
            <span>「${titlePreview}」尚未关联知识网络，推荐一键归档：</span>
          </div>
          <div class="nk-action-group">
            ${model.recs.map(item=>`<button type="button" class="nk-mini-btn" data-weak-link-node="${esc(item.node.id)}" data-weak-cross="${item.crossSubject?'1':'0'}" title="${esc(item.reason)}">${esc(item.node.name)} ＋</button>`).join('')}
            <button type="button" class="nk-mini-btn" data-weak-dismiss="1" aria-label="忽略此条建议">×</button>
          </div>
        </div>`;
    }else{
      box.hidden=true;
      return;
    }
    box.hidden=false;
    wireWeakAdviceContainer(box,model,{
      inDialog,
      onRecompute:()=>renderWeakAdviceInto(box,feedback,{inDialog})
    });
  }catch{
    if(seq===boxAdviceSeq.get(box)&&box.isConnected)box.hidden=true;
  }
}

/** 队列全部完成后在主视图顶部挂载非阻断薄弱复习建议条（若有评过 again/hard）。 */
export function mountWeakReviewBanner(mainEl){
  if(!mainEl||!lastWeakFeedback)return;
  let host=mainEl.querySelector('#review-weak-banner');
  if(!host){
    host=document.createElement('section');
    host.id='review-weak-banner';
    host.className='panel review-weak-banner';
    host.hidden=true;
    mainEl.prepend(host);
  }
  renderWeakAdviceInto(host,lastWeakFeedback);
}

/** 读取并渲染记录详情的双向知识网络关联与只读智能推荐面板（不改动 cards 或评分）。 */
async function renderRecordKnowledgePanel(card,dlg,seq){
  const box=$('#record-knowledge-body');
  if(!box||seq!==linkLoadSeq||!dlg?.open)return;
  try{
    const [{activeLinks,historicalLinks},rawState]=await Promise.all([
      repository.listKnowledgeForRecord(card.id),
      repository.readKnowledgeState()
    ]);
    if(seq!==linkLoadSeq||!dlg?.open)return;

    const eff=effectiveKnowledgeState(rawState,{cards:S.cards});
    const subjMap=new Map(eff.subjects.map(s=>[s.id,s]));
    const secMap=new Map(eff.textbookSections.map(s=>[s.id,s]));
    const bookMap=new Map(eff.textbooks.map(t=>[t.id,t]));
    const nodeMap=new Map(eff.knowledgeNodes.map(n=>[n.id,n]));
    const parentNames=new Map();
    for(const r of eff.knowledgeRelations){
      if(r.type!=='contains')continue;
      const pn=nodeMap.get(r.fromId)?.name;
      if(!pn)continue;
      if(!parentNames.has(r.toId))parentNames.set(r.toId,[]);
      parentNames.get(r.toId).push(pn);
    }
    const mapNames=new Map();
    for(const m of eff.nodeTextbookMappings){
      const sec=secMap.get(m.sectionId),tb=sec?bookMap.get(sec.textbookId):null;
      if(!sec||!tb)continue;
      if(!mapNames.has(m.nodeId))mapNames.set(m.nodeId,[]);
      mapNames.get(m.nodeId).push(`${tb.name} ${sec.code?sec.code+' ':''}${sec.name}`);
    }
    const nodeLabel=n=>{
      const subj=subjMap.get(n.subjectId)?.name||n.subjectId;
      const ctx=parentNames.get(n.id)?.join('/')||mapNames.get(n.id)?.[0]||'顶层节点';
      return `${n.name}（${subj} · ${ctx} · ${n.id.slice(0,6)}）`;
    };

    const linkedIds=new Set(activeLinks.map(x=>x.node.id));
    const recommended=recommendNodesForCard(card,eff,linkedIds,3);
    const recommendHTML=recommended.length?`
      <div id="rk-recommend-box" class="rk-recommend-box">
        <div class="rk-recommend-head">
          <strong>推荐关联知识点（仅作匹配建议，点击手动关联）</strong>
        </div>
        <div class="rk-recommend-chips">
          ${recommended.map(item=>`
            <button type="button" class="nk-mini-btn rk-rec-chip" data-rk-quick-link="${esc(item.node.id)}" data-rk-cross="${item.crossSubject?'1':'0'}" title="${esc(item.reason)}">
              <span class="rk-rec-name">${esc(item.node.name)} ＋</span>
              <small class="rk-rec-reason">${esc(item.reason)}</small>
            </button>
          `).join('')}
        </div>
      </div>`:'';

    const cardSubjId=builtinSubjectIdForCardSubject(card.subject)||'';
    const subjects=eff.subjects.filter(s=>!s.disabled).sort((a,b)=>a.sortOrder-b.sortOrder);
    let selectedSubj=cardSubjId;
    let queryText='';

    box.classList.remove('muted');
    box.innerHTML=`
      <div class="rk-list" id="rk-links-list">
        ${activeLinks.map(({link,node,subject})=>`<div class="nk-row">
          <div class="nk-row-main">
            <strong>${esc(node.name)}</strong>
            <small>${esc(subject?.name||node.subjectId)}${link.note?' · 备注：'+esc(link.note):''}</small>
          </div>
          <div class="nk-action-group">
            <button type="button" class="nk-mini-btn primary-mini" data-rk-jump="${esc(node.id)}">打开节点详情 ↗</button>
            <button type="button" class="nk-mini-btn danger-mini" data-rk-unlink="${esc(link.id)}:${link.revision}">移除</button>
          </div>
        </div>`).join('')||'<p class="muted" style="font-size:13px">尚未关联知识点。下方可建立多对多关联，不会改动原卡片材料或评分门禁。</p>'}
        ${historicalLinks.map(({link,node})=>`<div class="nk-row">
          <div class="nk-row-main">
            <strong>[已删除节点] ${esc(node?.name||link.nodeId)}</strong>
            <small>原关联保留在历史中；如需重新显示，可前往知识网络恢复该节点。</small>
          </div>
        </div>`).join('')}
      </div>
      ${recommendHTML}
      <div class="rk-add-grid">
        <label>筛选学科<select id="rk-subject"><option value="">全部学科</option>${subjects.map(s=>`<option value="${esc(s.id)}" ${s.id===selectedSubj?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>
        <label>关键词搜索<input id="rk-query" type="search" placeholder="输入知识点名称…"></label>
        <label class="rk-full">选择知识点（含上下文区分重名）<select id="rk-node"></select></label>
        <label class="rk-full">关联备注（可选）<input id="rk-note" maxlength="500" placeholder="例如：此步考查核心定义"></label>
        <label id="rk-cross-wrap" class="check-label rk-full" style="margin:2px 0" hidden>
          <input id="rk-cross-confirm" type="checkbox">
          <span>该知识点与当前学习记录所属学科（${esc(card.subject)}）不同，我确认建立跨学科关联。</span>
        </label>
        <div id="rk-error" class="error rk-full" hidden></div>
        <div class="rk-full"><button id="rk-add-btn" type="button" class="secondary">关联此知识点</button></div>
      </div>`;

    const nodeSel=$('#rk-node');
    const crossWrap=$('#rk-cross-wrap');
    const crossCb=$('#rk-cross-confirm');
    const addBtn=$('#rk-add-btn');
    const errBox=$('#rk-error');

    const syncNodeOptions=()=>{
      const q=queryText.trim().toLowerCase();
      const filtered=eff.knowledgeNodes
        .filter(n=>(!selectedSubj||n.subjectId===selectedSubj)&&(!q||n.name.toLowerCase().includes(q)||n.description.toLowerCase().includes(q)))
        .sort((a,b)=>a.sortOrder-b.sortOrder||a.name.localeCompare(b.name,'zh-CN'));
      nodeSel.innerHTML=filtered.map(n=>`<option value="${esc(n.id)}" data-subj="${esc(n.subjectId)}">${esc(nodeLabel(n))}</option>`).join('')||'<option value="">当前筛选下暂无知识点（可前往「知识网络」创建）</option>';
      nodeSel.disabled=!filtered.length;
      addBtn.disabled=!filtered.length;
      syncCross();
    };
    const syncCross=()=>{
      const opt=nodeSel.selectedOptions[0];
      const nodeSubj=opt?.dataset?.subj||'';
      const isCross=!!nodeSubj&&nodeSubj!==cardSubjId;
      crossWrap.hidden=!isCross;
      if(!isCross)crossCb.checked=false;
    };

    $('#rk-subject').onchange=e=>{selectedSubj=e.target.value;syncNodeOptions();};
    $('#rk-query').oninput=e=>{queryText=e.target.value;syncNodeOptions();};
    nodeSel.onchange=syncCross;
    syncNodeOptions();

    box.querySelectorAll('[data-rk-quick-link]').forEach(b=>b.onclick=async()=>{
      const targetId=b.dataset.rkQuickLink;
      const isCross=b.dataset.rkCross==='1';
      if(isCross&&!confirm(`该推荐知识点与当前记录所属学科（${card.subject}）不同，确认建立跨学科关联？`))return;
      b.disabled=true;
      errBox.hidden=true;
      try{
        const res=await repository.linkRecordKnowledge({
          recordId:card.id,
          nodeId:targetId,
          note:'智能推荐快捷关联',
          crossSubjectConfirmed:isCross
        });
        toast(res.duplicate?'该知识点已关联到本记录。':'已快捷关联知识点（未修改原卡片内容）。');
        renderRecordKnowledgePanel(card,dlg,seq);
      }catch(err){
        b.disabled=false;
        errBox.hidden=false;
        errBox.textContent=err.message;
        toast(err.message);
      }
    });

    box.querySelectorAll('[data-rk-jump]').forEach(b=>b.onclick=()=>{
      dlg.close();
      hooks.onNavigateKnowledge({mode:'logic',nodeId:b.dataset.rkJump});
    });
    box.querySelectorAll('[data-rk-unlink]').forEach(b=>b.onclick=async()=>{
      const [linkId,rev]=b.dataset.rkUnlink.split(':');
      try{
        await repository.unlinkRecordKnowledge(linkId,Number(rev));
        toast('已解除该知识点关联（原学习记录不变）。');
        renderRecordKnowledgePanel(card,dlg,seq);
      }catch(err){
        errBox.hidden=false;errBox.textContent=err.message;
      }
    });
    addBtn.onclick=async()=>{
      if(!nodeSel.value)return;
      errBox.hidden=true;
      try{
        const res=await repository.linkRecordKnowledge({
          recordId:card.id,
          nodeId:nodeSel.value,
          note:$('#rk-note').value,
          crossSubjectConfirmed:!!crossCb.checked
        });
        toast(res.duplicate?'该知识点已关联到本记录，未重复建档。':'已关联知识点（未修改原卡片内容）。');
        renderRecordKnowledgePanel(card,dlg,seq);
      }catch(err){
        errBox.hidden=false;
        errBox.textContent=err.message;
        toast(err.message);
      }
    };
  }catch(e){
    if(seq===linkLoadSeq)box.innerHTML=`<p class="error">读取关联知识点失败：${esc(e.message)}</p>`;
  }
}

/** 打开阅读面板或沉浸复习；review=true 时进入先回忆再揭晓的复习流程。 */
export function openDetail(id,review=false,keepRecall=false){
  wireDetailKeyboard();
  const c=S.cards.find(x=>x.id===id);
  const displayedRevision=S.rows.find(r=>r.id===id)?.localRevision;
  if(!c||c.deleted)return;
  if(review&&!canReview(c)){
    toast('这条记录尚待整理，补全后再加入复习。');
    return;
  }
  reviewId=review?id:null;
  if(!keepRecall){revealed=false;recall='';}

  const pending=c.recordType==='pending';
  const dlg=$('#detail'),body=$('#detail-body');
  dlg.style.setProperty('--detail-tone',toneOf(c.subject));
  dlg.classList.toggle('is-review',!!review);
  body.classList.toggle('pending-detail',pending);

  const dueCount=due().length;
  const doneToday=active().flatMap(x=>x.reviewHistory).filter(r=>today(r.at)===today()).length;
  const totalToday=doneToday+dueCount;
  const pct=totalToday?Math.round(doneToday/totalToday*100):0;

  const ratings=`<div class="review-ratings">${[
    ['again','完全不会','1天后','1'],
    ['hard','有点困难','较短间隔','2'],
    ['good','基本掌握','至少3天','3'],
    ['easy','非常熟练','至少7天','4']
  ].map(([v,t,d,k])=>`<button data-rate="${v}" data-key="${k}"><kbd class="rate-key">${k}</kbd><span>${t}</span><small>${d}</small></button>`).join('')}</div>`;

  const recallHTML=`<section class="content-section recall-box"><label>先试着回忆<textarea id="recall" rows="4" placeholder="写下这次的思路">${esc(recall)}</textarea></label></section>`;
  const reviewBar=review?`<div class="review-hud"><span>沉浸复习 · 今日进度 ${doneToday} / ${totalToday}</span><span class="review-keys"><kbd>Space</kbd> 揭晓 · <kbd>1–4</kbd> 评分</span><div class="review-progress"><i style="width:${pct}%"></i></div></div>`:'';
  const weakSlotHTML=(review&&lastWeakFeedback)?'<div id="review-weak-advice" class="review-weak-advice" hidden></div>':'';

  const learning=c.confirmedResult
    ?confirmedSolutionHTML(c)
    :pending
      ?pendingHTMLBody(c)
      :`<div class="learning-body">${questionHTML(c)}${review?recallHTML+(revealed?solutionHTML(c)+ratings:'<button id="reveal" class="primary xl reveal-btn">回忆好了，查看完整解析</button>'):solutionHTML(c)}</div>`;

  body.innerHTML=`${reviewBar}${weakSlotHTML}<div class="dialog-top"><div><div class="card-meta">${badge(c)}<span class="${pending?'pending-label':''}">${esc(RECORD_TYPES[c.recordType])}</span><span>${esc(c.status)}</span></div><h2>${esc(studyTitle(c))}</h2></div><button id="close-detail" class="icon-button" aria-label="关闭学习卡片" type="button">×</button></div>${c.provenance.kind==='builtin'?'<p class="sample-note">内置示例</p>':''}${learning}${!review?archiveHTML(c):''}${!pending&&(!review||revealed)?`<div class="tags">${c.knowledgePoints.map(p=>`<span># ${esc(p)}</span>`).join('')}</div>${section('前置知识',c.prerequisites.join('、'))}`:''}${!review?'<section id="record-knowledge-section" class="content-section record-knowledge-panel"><h3>知识网络关联</h3><div id="record-knowledge-body" class="muted">正在读取关联知识点…</div></section>':''}${!review&&c.reviewHistory.length?`<section class="content-section"><h3>复习历程</h3><div class="review-timeline">${c.reviewHistory.slice(-20).map(r=>`<p>${esc(r.at.slice(0,10))} · <span data-rich="${esc(r.answer||'已记录一次复习')}"></span></p>`).join('')}</div></section>`:''}<div class="detail-actions"><small>${pending?'待整理记录不安排复习':c.confirmedResult?confirmedSolutionStatus(c).review:!canReview(c)?'原题材料待补 · 不安排复习':'下次复习：'+esc(c.nextReview)}</small><div class="detail-buttons"><button id="edit-card" class="secondary" type="button">${pending?'补充材料':'编辑卡片'}</button>${canReview(c)&&!review?'<button id="review-card" class="primary" type="button">开始复习</button>':''}<button id="delete-card" class="danger" type="button">移入回收站</button></div></div>`;

  renderRich(body);
  if(!review&&canReview(c)&&c.subject==='线性代数'){
    const solve=document.createElement('button');
    solve.className='secondary';solve.textContent='带入解题工作台';
    solve.onclick=()=>hooks.onLab(c);body.querySelector('.detail-buttons').prepend(solve);
  }
  const generating=()=>{
    if(!body.querySelector('.recall-follow[aria-busy=true]'))return false;
    toast('正在生成加练题，请稍候。');return true;
  };
  dlg.oncancel=e=>{if(generating())e.preventDefault();};
  $('#close-detail').onclick=()=>{if(!generating())dlg.close();};
  $('#edit-card').onclick=()=>{if(generating())return;dlg.close();hooks.onEdit(id);};
  $$('[data-supplement]').forEach(b=>b.onclick=()=>{
    dlg.close();
    hooks.onEdit(id);
    const target=b.dataset.supplement;
    if(target==='images')$('#image-input').click();
    else $('#edit-form').elements[target]?.focus();
  });
  if($('#review-card'))$('#review-card').onclick=()=>openDetail(id,true);
  $('#delete-card').onclick=async()=>{
    if(generating()||!confirm('将这条记录移入回收站？'))return;
    try{
      await db.backup('移入回收站前');
      await db.saveCard({...c,deleted:true,updatedAt:new Date().toISOString()},displayedRevision);
      dlg.close();
      await hooks.onRender();
      hooks.onSync();
    }catch(e){fail(e);}
  };

  if(review){
    attachWritingPad([$('#recall')],()=>c.subject);
    if(revealed&&recall){
      const shown=document.createElement('div');
      shown.className='wp-render';
      $('.recall-box').append(shown);
      const paint=()=>rich(shown,$('#recall').value);
      paint();$('#recall').addEventListener('input',paint);
    }
    if(revealed){
      const box=document.createElement('section');
      box.className='recall-follow';
      $('.review-ratings').before(box);
      mountFollowup(box,c,preset=>hooks.onEdit(null,preset));
    }
    $('#recall').oninput=e=>recall=e.target.value;
    if($('#reveal'))$('#reveal').onclick=()=>{revealed=true;openDetail(id,true,true);};
    $$('[data-rate]').forEach(b=>b.onclick=async()=>{
      if(generating())return;
      b.disabled=true;
      try{
        await reload();
        const current=S.cards.find(x=>x.id===id);
        const row=S.rows.find(r=>r.id===id);
        if(!current||!canReview(current))throw Error('这条记录已改变，请重新打开。');
        if(row.localRevision!==displayedRevision)throw Error('另一页面已修改此记录，请重新打开后复习。');
        const rated=b.dataset.rate;
        await db.saveCard(scheduleReview(current,rated,recall),displayedRevision);
        if(rated==='again'||rated==='hard'){
          lastWeakFeedback={cardId:current.id,cardTitle:studyTitle(current),rating:rated,at:Date.now()};
        }else{
          lastWeakFeedback=null;
        }
        dlg.close();
        await hooks.onRender();
        hooks.onSync();
        if(due().length)openDetail(due()[0].id,true);
      }catch(e){
        b.disabled=false;
        fail(e);
      }
    });
  }

  if(!dlg.open)dlg.showModal();
  $('#close-detail').focus();
  if(!review){
    linkLoadSeq++;
    renderRecordKnowledgePanel(c,dlg,linkLoadSeq);
  }else if(lastWeakFeedback){
    renderWeakAdviceInto($('#review-weak-advice'),lastWeakFeedback,{inDialog:dlg});
  }
}
