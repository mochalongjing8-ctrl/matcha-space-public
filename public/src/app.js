// 抹茶学习空间 4.0（Phase 2 受控启动入口）
// 保持原有全局函数签名（cardHTML / libraryHTML）、renderTimer 清理及第一阶段启动初始化链。
import {mountLab,bringRecord} from './lab/view.js';
import * as db from './db.js';
import * as repository from './knowledge/repository.js';
import {effectiveKnowledgeState} from './knowledge/relations.js';
import {PATH_GOAL_LABELS,PATH_STATUS_META,computePathProgress} from './knowledge/paths.js';
import {mountKnowledgeView} from './knowledge/view.js';
import {canReview,today} from './core.js';
import {$,$$,esc,fail,renderRich,toast} from './ui/dom.js';
import {hydrateIcons} from './ui/icons.js';
import {S,VIEWS,active,due,reload,resetFilters} from './ui/state.js';
import {cardHTML as baseCardHTML} from './ui/cards.js';
import {NAV_ENTRIES,breadcrumbOf,entryOf,sectionTabsOf} from './ui/nav-model.js';
import {initMotion} from './ui/fx/motion.js';
import {setRenderer,navigate,wireGlobal,rememberScroll,takeScroll,restoreScroll} from './ui/router.js';
import {mountWeakReviewBanner,openDetail,setReaderHooks} from './ui/reader.js';
import {drainEditor,flushEditor,hasUnsavedChanges,openEditor,openWritingEditor,wireEditor} from './ui/editor.js';
import {download,downloadBackup,downloadFullBackup,loadSamples,previewRealMigration,setDataHooks} from './ui/data-ops.js';
import {initCloudConfig,queueSync,setSyncHooks,updateConnection} from './ui/sync-ui.js';
import {setPwaHooks,setupPWA,showStorage,wireInstallButton} from './ui/pwa.js';
import {homeHTML} from './ui/views/home.js';
import {studyOverviewHTML} from './ui/views/overview.js';
import {renderLibraryHTML,wireLibrary} from './ui/views/library.js';
import {reviewHTML} from './ui/views/review.js';
import {knowledgeHTML} from './ui/views/knowledge.js';
import {settingsHTML,wireSettings} from './ui/views/settings.js';
import {initPalette} from './ui/palette.js';
import {initTheme,toggleTheme} from './ui/theme.js';
import {startAurora,stopAurora} from './ui/fx/aurora.js';
import {initSpotlight} from './ui/fx/spotlight.js';
import {wireNickname} from './ui/nickname.js';
import {wireTodayFx,initGraphGlow} from './ui/today-fx.js';
import {buildWeaknessAnalysis} from './knowledge/mastery.js';
import {pickWeak,readWeakSkip,addWeakSkip,weakHTML} from './ui/today-next.js';

let renderTimer,lastRenderedView=null,schemaReady=false,homePathSeq=0,renderSeq=0;
let knowledgeViewHandle=null;
let knowledgeSaveState={dirty:false,pending:false,failed:false,flush:async()=>{}};
let pendingNetworkRoute=null;

/** 今日页“一条可跳过的薄弱建议”：沿用学习页的薄弱排序，只取第一条今天没跳过的；只读，不改掌握等级。 */
async function mountHomeWeak(seq){
  const slot=$('#home-weak-slot');
  if(!slot)return;
  try{
    const raw=await repository.readKnowledgeState().catch(()=>null);
    if(!raw||seq!==homePathSeq||S.view!=='home'||!slot.isConnected)return;
    await new Promise(r=>setTimeout(r,0)); // 让首屏先画出来
    if(seq!==homePathSeq||!slot.isConnected)return;
    const eff=effectiveKnowledgeState(raw,{cards:S.cards});
    const day=today();
    const {weakNodes}=buildWeaknessAnalysis(eff,S.cards,{todayStr:day});
    const show=()=>{
      const w=pickWeak(weakNodes,readWeakSkip(day));
      slot.innerHTML=weakHTML(w);
      slot.querySelector('[data-weak-open]')?.addEventListener('click',e=>{
        const b=e.currentTarget;
        navigateKnowledge({mode:'logic',nodeId:b.dataset.weakOpen,subjectId:b.dataset.weakSubject||''});
      });
      slot.querySelector('[data-weak-skip]')?.addEventListener('click',e=>{
        addWeakSkip(day,e.currentTarget.dataset.weakSkip);
        slot.querySelector('.kh-weak')?.classList.add('is-leaving');
        setTimeout(show,matchMedia('(prefers-reduced-motion: reduce)').matches?0:180);
      });
    };
    show();
  }catch(e){console.warn(e);}
}

async function mountHomeActivePathCard(seq){
  const slot=$('#home-active-path-slot');
  if(!slot||S.view!=='home'||seq!==homePathSeq)return;
  try{
    const [rawPaths,rawState]=await Promise.all([
      repository.readLearningPathsState().catch(()=>({revision:0,plans:[]})),
      repository.readKnowledgeState().catch(()=>null)
    ]);
    if(seq!==homePathSeq||S.view!=='home'||!slot.isConnected)return;
    const plans=(rawPaths?.plans||[]).filter(p=>!p.deleted);
    const activePlans=plans.filter(p=>p.status==='active').sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
    const pausedPlans=plans.filter(p=>p.status==='paused').sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
    const plan=activePlans[0]||pausedPlans[0]||null;

    if(!plan||!rawState){
      slot.innerHTML=`
        <section id="home-active-path-card" class="panel home-path-panel is-empty">
          <div class="panel-kicker">学习路径 · 导航</div>
          <h3>当前学习路径</h3>
          <p class="muted" style="font-size:12.5px">尚未启用学习路径。可在「知识网络 → 导航与诊断 → 学习路径」按前置链生成并跟踪进度。</p>
          <div class="button-row" style="margin-top:8px">
            <button id="home-path-open-btn" type="button" class="secondary">规划我的学习路径 ↗</button>
          </div>
        </section>`;
      $('#home-path-open-btn')?.addEventListener('click',()=>navigateKnowledge({mode:'paths'}));
      return;
    }

    const eff=effectiveKnowledgeState(rawState,{cards:S.cards});
    const nodeMap=new Map(eff.knowledgeNodes.map(n=>[n.id,n]));
    const secMap=new Map(eff.textbookSections.map(s=>[s.id,s]));
    const prog=computePathProgress(plan,eff);
    const stMeta=PATH_STATUS_META[plan.status]||PATH_STATUS_META.active;
    const nextNode=prog.nextStep?nodeMap.get(prog.nextStep.nodeId):null;
    const firstMap=nextNode?eff.nodeTextbookMappings.find(m=>m.nodeId===nextNode.id&&secMap.has(m.sectionId)):null;
    const targetSec=firstMap?secMap.get(firstMap.sectionId):null;

    slot.innerHTML=`
      <section id="home-active-path-card" class="panel home-path-panel">
        <div class="panel-kicker">学习路径 · 进行中</div>
        <div class="home-path-top">
          <h3>${esc(plan.title)}</h3>
          <span class="nk-badge ${plan.status==='paused'?'is-pending':'is-signal'}">${esc(stMeta.symbol)} ${esc(stMeta.label)} · ${prog.percent}%</span>
        </div>
        <div class="progress home-path-bar"><i style="width:${prog.percent}%"></i></div>
        <div class="home-path-meta">
          <span>${esc(PATH_GOAL_LABELS[plan.goalType]||plan.goalType)}</span>
          <span>已完成 ${prog.completed} / ${prog.total} 步${prog.skipped?`（已跳过 ${prog.skipped}）`:''}</span>
        </div>
        ${nextNode?`
          <div class="home-path-next">
            <small class="muted">下一步建议学习：</small>
            <strong>${esc(nextNode.name)}</strong>
            ${prog.nextStep?.reason?`<small class="muted">${esc(prog.nextStep.reason)}</small>`:''}
          </div>`:'<p class="muted" style="font-size:12.5px">当前路径步骤已全部处理完成。</p>'}
        <div class="button-row" style="margin-top:8px">
          ${nextNode?`<button id="home-path-continue-btn" type="button" class="primary">${targetSec?'直达本节讲义 ↗':'学习下一知识点 ↗'}</button>`:''}
          <button id="home-path-open-btn" type="button" class="secondary">查看学习路径</button>
        </div>
      </section>`;

    $('#home-path-open-btn')?.addEventListener('click',()=>navigateKnowledge({mode:'paths'}));
    $('#home-path-continue-btn')?.addEventListener('click',()=>{
      if(targetSec)navigateKnowledge({mode:'textbook',textbookId:targetSec.textbookId,sectionId:targetSec.id});
      else if(nextNode)navigateKnowledge({mode:'logic',nodeId:nextNode.id});
      else navigateKnowledge({mode:'paths'});
    });
  }catch{}
}

function syncNavBadges(){
  const list=active(),dueList=due();
  $('#nav-count').textContent=list.length;
  const dueBadge=$('#nav-due');
  dueBadge.textContent=dueList.length;
  dueBadge.toggleAttribute('data-zero',dueList.length===0);
}

async function drainAllEditors(){
  if($('#capture')?.open)throw Error('请先完成或取消拍照录题。');
  if($('#editor')?.open)await drainEditor();
  if(knowledgeSaveState.dirty||knowledgeSaveState.pending||knowledgeSaveState.failed){
    await knowledgeSaveState.flush();
    if(knowledgeSaveState.dirty||knowledgeSaveState.failed){
      throw Error('知识网络尚有未保存的编辑草稿。');
    }
  }
}

export function navigateKnowledge(route={}){
  if(!schemaReady){toast('请先处理当前数据库版本预检提示。');return;}
  pendingNetworkRoute=route;
  navigate('network');
}

/** 多视图入口（学习）在主区顶部显示分区切换条；不使用 <nav> 标签，避免与主导航选择器混淆。 */
function sectionTabsHTML(view){
  const tabs=sectionTabsOf(view);
  if(!tabs.length)return '';
  const items=tabs.map(t=>'<button type="button" data-view="'+t.view+'" class="'+(t.active?'active':'')+'"'+(t.active?' aria-current="page"':'')+'>'+esc(t.label)+'</button>').join('');
  return '<div class="section-tabs" role="navigation" aria-label="'+esc(entryOf(view).label)+'分区">'+items+'</div>';
}

// 保留顶层具名函数，供单卡异常隔离及 repair-editor 回归测试注入验证使用
function cardHTML(c){return baseCardHTML(c);}
function libraryHTML(){return renderLibraryHTML(cardHTML);}

async function render(){
  // 每次渲染编号；较早开始、较晚结束的渲染不得覆盖较新的视图（快速连点导航或导入后立即切页时会并发）
  const seq=++renderSeq;
  clearTimeout(renderTimer);
  if(!schemaReady)return;
  if(knowledgeViewHandle){
    knowledgeViewHandle.dispose();
    knowledgeViewHandle=null;
  }
  await reload();
  if(seq!==renderSeq)return;
  clearTimeout(renderTimer);
  stopAurora();
  try{
    syncNavBadges();
    const entry=entryOf(S.view);
    $$('.sidebar [data-view]').forEach(b=>{
      const on=b.dataset.navEntry?b.dataset.navEntry===entry.id:b.dataset.view===S.view;
      b.classList.toggle('active',on);
      if(on)b.setAttribute('aria-current','page');
      else b.removeAttribute('aria-current');
    });
    $('#breadcrumb').textContent=breadcrumbOf(S.view,S.subject);

    const main=$('#main');
    const views={
      home:homeHTML,
      lab:()=>'<div id="matcha-lab"></div>',
      library:libraryHTML,
      review:reviewHTML,
      knowledge:knowledgeHTML,
      network:()=>studyOverviewHTML()+'<div id="network-root" class="network-page"><div class="empty boot">正在加载知识网络…</div></div>',
      settings:settingsHTML
    };
    const viewHTML=sectionTabsHTML(S.view)+await views[S.view]();
    if(seq!==renderSeq)return;
    main.innerHTML=viewHTML;
    const viewChanged=lastRenderedView!==S.view;
    // 按五个入口的顺序决定转场方向：往右边的栏目从右边进来，往左从左边进来
    const order=id=>NAV_ENTRIES.findIndex(e=>e.id===id);
    const fromIdx=lastRenderedView?order(entryOf(lastRenderedView).id):-1,toIdx=order(entry.id);
    main.dataset.dir=fromIdx>toIdx?'back':'fwd';
    $('.sidebar nav')?.style.setProperty('--tab-i',String(Math.max(0,toIdx)));
    lastRenderedView=S.view;
    main.classList.remove('page-enter');
    if(viewChanged){void main.offsetWidth;main.classList.add('page-enter');}

    renderRich(main);
    hydrateIcons(main);
    wireMain();
    updateConnection();
    if(S.view==='lab'){
      const raw=await repository.readKnowledgeState().catch(()=>null);
      if(seq!==renderSeq)return;
      const nodes=raw?effectiveKnowledgeState(raw).knowledgeNodes.filter(n=>n.subjectId==='subject-linear-algebra'):[];
      const root=$('#matcha-lab');
      if(root)mountLab(root,{nodes,navigateKnowledge,openEditor,openDetail,navigate,
        createPoint:async name=>{
          const {entity}=await repository.saveKnowledgeEntity('knowledgeNodes',{name,subjectId:'subject-linear-algebra',sortOrder:nodes.length});
          return entity;
        }});
    }
    if(S.view==='home'||S.view==='settings'){wireNickname(main,()=>render());wireTodayFx(main);}
    if(S.view==='home'){
      startAurora();
      mountHomeActivePathCard(++homePathSeq);
      mountHomeWeak(homePathSeq);
    }
    if(['home','library','review'].includes(S.view)){
      mountWeakReviewBanner(main);
    }
    if(S.view==='settings')showStorage();
    if(S.view==='network'){
      const initRoute=pendingNetworkRoute;
      pendingNetworkRoute=null;
      knowledgeViewHandle=mountKnowledgeView($('#network-root'),{
        repository,
        initialRoute:initRoute,
        navigateToRecord:(recordId,review=false)=>openDetail(recordId,review),
        onCreateCardFromExample:preset=>openEditor(null,preset),
        onSaveStateChange:st=>{knowledgeSaveState=st;}
      });
    }
  }catch(e){
    console.error(e);
    lastRenderedView=null;
    $('#main').innerHTML='<div class="error"><p>此页面暂时无法显示。你可以前往设置与数据导出备份，或返回首页。</p><button data-view="settings">打开设置与数据</button><button data-view="home">返回首页</button></div>';
    wireGlobal($('#main'));
  }finally{
    clearTimeout(renderTimer);
  }
}

function wireMain(){
  wireGlobal($('#main'));
  $$('[data-home-type],[data-library-type]').forEach(b=>b.onclick=()=>{
    resetFilters({typeFilter:b.dataset.homeType??b.dataset.libraryType});
    navigate('library');
  });
  $$('[data-open]').forEach(b=>b.onclick=()=>openDetail(b.dataset.open));
  $$('[data-edit-record]').forEach(b=>b.onclick=()=>openEditor(b.dataset.editRecord));
  $$('[data-review]').forEach(b=>b.onclick=()=>openDetail(b.dataset.review,true));
  $$('[data-action]').forEach(b=>b.onclick=()=>action(b.dataset.action));
  $$('[data-knowledge]').forEach(b=>b.onclick=()=>{
    resetFilters({subject:b.dataset.knowledgeSubject,query:b.dataset.knowledge});
    navigate('library');
  });
  if(S.view==='library')wireLibrary({onRender:render});
  if(S.view==='settings')wireSettings({onRender:render});
}

async function action(name){
  if(!schemaReady){toast('请先处理当前数据库版本预检提示。');return;}
  try{
    if(name==='new')openEditor();
    else if(name==='write')openWritingEditor();
    else if(name==='pending'){resetFilters({typeFilter:'pending'});navigate('library');}
    else if(name==='real-migration'){S.view='settings';location.hash='settings';await render();await previewRealMigration();}
    else if(name==='samples')await loadSamples();
    else if(name==='clear'){resetFilters();navigate('library');}
    else if(name==='export')await downloadBackup();
    else if(name==='export-v5')await downloadFullBackup();
    else if(name==='start-review'){
      if(due().length)openDetail(due()[0].id,true);
      else toast('当前没有到期复习。');
    }else if(name==='random-review'){
      const list=active().filter(canReview);
      if(list.length)openDetail(list[Math.floor(Math.random()*list.length)].id,true);
      else toast('当前没有内容齐全的记录。');
    }
  }catch(e){fail(e);}
}

// 接线各模块钩子
setRenderer(render);
setReaderHooks({onEdit:openEditor,onRender:render,onSync:queueSync,onNavigateKnowledge:navigateKnowledge,onLab:c=>{if(bringRecord(c)){ $('#detail').close();navigate('lab'); }}});
setDataHooks({onRender:render,onSync:queueSync,onFlushEditor:drainAllEditors});
setSyncHooks({onRender:render});
setPwaHooks({onDrainEditor:drainAllEditors});

hydrateIcons(document);
initTheme();
initSpotlight();
initMotion();
initGraphGlow();
initPalette({
  onNavigate:v=>{if(!schemaReady){toast('请先完成升级预检。');return;}navigate(v);},
  onNavigateKnowledge:navigateKnowledge,
  onOpenCard:id=>{if(!schemaReady)return;openDetail(id);},
  onAction:action,
  onToggleTheme:toggleTheme
});
wireInstallButton();
wireEditor({
  onRender:render,
  onSync:queueSync,
  onAfterPresetCreate:async(savedCard,target)=>{
    const res=await repository.linkRecordKnowledge({
      recordId:savedCard.id,
      nodeId:target.nodeId,
      note:target.note||'来自自学讲义例题转存',
      crossSubjectConfirmed:true
    });
    toast(res.duplicate
      ?'复习卡已保存（该知识点此前已关联）。'
      :`已保存复习卡并自动关联至知识点「${target.nodeName||target.nodeId}」`);
    if(S.view==='network'&&knowledgeViewHandle){
      await knowledgeViewHandle.refreshFromExternal();
    }
  }
});
$('#add').onclick=()=>{if(!schemaReady){toast('请先完成当前数据库升级预检。');return;}openEditor();};

window.addEventListener('beforeunload',e=>{
  if(hasUnsavedChanges()||knowledgeSaveState.dirty||knowledgeSaveState.pending||knowledgeSaveState.failed){
    e.preventDefault();
    e.returnValue='';
  }
});
window.addEventListener('hashchange',()=>{
  if(!schemaReady)return;
  const v=location.hash.slice(1);
  if(v==='write')return enterWriting();
  if(VIEWS.includes(v)&&v!==S.view){rememberScroll(S.view);const y=takeScroll(v);S.view=v;render().then(()=>{if(S.view===v)restoreScroll(y);});}
});
db.events.addEventListener('change',()=>{
  if(!schemaReady)return;
  clearTimeout(renderTimer);
  renderTimer=setTimeout(async()=>{
    if($('#editor').open||$('#detail').open||S.syncing)return;
    if(S.view==='lab'){await reload();syncNavBadges();return;}
    if(S.view==='network'&&knowledgeViewHandle){
      if(knowledgeSaveState.dirty||knowledgeSaveState.pending||knowledgeSaveState.failed)return;
      try{
        await reload();
        syncNavBadges();
        await knowledgeViewHandle.refreshFromExternal();
      }catch(e){fail(e);}
      return;
    }
    render().catch(fail);
  },250);
});

async function bootAfterSchemaReady(){
  await db.openDB();
  await db.ensureBuiltinSubjects();
  schemaReady=true;
  wireGlobal(document);

  const finalized=await db.finalizePhaseOneRecords();
  await db.organizeExistingRecords();
  await db.repairPhaseOneRecords();
  if(finalized.changed)toast(`已更新 ${finalized.changed} 条记录的分类与学习内容，升级前完整备份已保留。`);
  try{
    const migrated=await db.migrateLegacy();
    if(migrated)toast(`已自动迁移 ${migrated.added} 道旧错题，原始学习历史已保留。`);
  }catch(e){toast('旧记录尚未迁移：'+e.message+'。原记录未删除。');}

  await initCloudConfig();
  const next=location.hash.slice(1);
  if(VIEWS.includes(next))S.view=next;
  await render();
  if(next==='write')enterWriting();
  setupPWA();
}

function enterWriting(){
  history.replaceState(null,'','#'+S.view);
  openWritingEditor();
}

function renderUpgradePreflight(version){
  $('#main').innerHTML=`<section id="phase2-upgrade-preflight" class="panel" style="max-width:760px;margin:24px auto">
    <p class="eyebrow" style="color:var(--signal);font-family:var(--font-mono);font-size:11.5px;font-weight:700">升级前检查 · V3 → V4</p>
    <h2>检测到第一阶段本地数据库（版本 ${version}）</h2>
    <p>Phase 2 将在同库新增知识网络与V5全量备份结构，并完整保留您原有的全部错题、图片、来源线索、复习评分历史及三个固定备份。</p>
    <div class="hint warning">安全建议：升级前请先点击下方按钮只读导出一次 V4 学习记录备份，并关闭浏览器内其他正在打开抹茶的标签页。升级后不支持降级回版本 3，如需回退可在独立浏览器资料中使用旧版恢复此 V4 备份。</div>
    <div class="button-row">
      <button id="preflight-export-v4" class="secondary" type="button">导出升级前 V4 学习记录备份</button>
    </div>
    <label class="check-label" style="margin-top:18px">
      <input id="preflight-confirm-check" type="checkbox">
      <span>我已导出并妥善保存升级前 V4 学习记录备份，且确认其他旧版标签页已关闭。</span>
    </label>
    <div class="button-row">
      <button id="preflight-upgrade-btn" class="primary" type="button">确认建立固定备份并升级至版本 4</button>
      <button id="preflight-cancel-btn" class="secondary" type="button">暂不升级</button>
    </div>
    <div id="preflight-status" class="muted" role="status" style="margin-top:14px;font-size:13px"></div>
  </section>`;

  const status=$('#preflight-status');
  $('#preflight-export-v4').onclick=async()=>{
    try{
      const v4=await db.exportLegacyBeforeUpgrade();
      download(v4,`抹茶学习空间-升级前V4备份-${new Date().toISOString().slice(0,10)}.json`);
      status.innerHTML='<p class="hint">已只读导出升级前 V4 学习记录备份（版本 3 数据库未改动）。</p>';
    }catch(e){fail(e);}
  };

  $('#preflight-cancel-btn').onclick=()=>{
    status.innerHTML='<p class="hint">已取消升级：原有版本 3 数据库与所有学习记录保持原样，未写入任何修改。</p>';
  };

  $('#preflight-upgrade-btn').onclick=async()=>{
    const confirmed=$('#preflight-confirm-check').checked;
    if(!confirmed){
      status.innerHTML='<p class="error">请先导出 V4 备份并勾选上方确认框后再继续升级。</p>';
      toast('请先勾选备份确认。');
      return;
    }
    const btn=$('#preflight-upgrade-btn');
    btn.disabled=true;
    status.textContent='正在创建升级前固定备份 before-phase2-upgrade-v1 并升级结构…';
    try{
      await db.preparePhase2Upgrade({legacyExportConfirmed:true});
      await bootAfterSchemaReady();
      toast('已安全升级至数据库版本 4，升级前固定备份已保留。');
    }catch(e){
      btn.disabled=false;
      status.innerHTML=`<p class="error">${esc(e.message)}</p>`;
      fail(e);
    }
  };
}

// 启动顺序：先只读探测结构 → (新库/v4 直接进入 | v3 进入升级预检 | >v4 安全停机)
(async()=>{
  try{
    const schema=await db.inspectLocalSchema();
    if(schema.exists&&schema.version>db.SUPPORTED_DB_VERSION){
      $('#main').innerHTML=`<div id="future-version-stop" class="error">本地数据库版本（${schema.version}）高于当前应用支持的版本（${db.SUPPORTED_DB_VERSION}）。为防止损坏数据，已安全停止读写且未删除或重置数据库，请使用对应新版打开。</div>`;
      return;
    }
    if(schema.exists&&schema.version<db.SUPPORTED_DB_VERSION){
      renderUpgradePreflight(schema.version);
      return;
    }
    await bootAfterSchemaReady();
  }catch(e){
    $('#main').innerHTML=`<div class="error">无法打开本地数据库：${esc(e.message)}。请允许浏览器保存网站数据，再刷新。当前不会假装保存成功。</div>`;
  }
})();
