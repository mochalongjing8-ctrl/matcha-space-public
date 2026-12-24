// 学习记录列表视图：多维度筛选（分类标签 / 学科 / 关键词 / 状态 / 排序）与单卡容错渲染。
// 负责人：Gemini（基于 Claude 的 DOM 契约维护）。
import {SUBJECTS,STATUSES,studyStats,today} from '../../core.js';
import {RECORD_TYPES} from '../../records.js';
import {lessonFor} from '../../lessons.js';
import {$,$$,esc} from '../dom.js';
import {S,active} from '../state.js';
import {cardHTML as defaultCardHTML,empty,title} from '../cards.js';

function filterCards(){
  const q=S.query.toLowerCase();
  const list=active().filter(c=>
    (!S.subject||c.subject===S.subject)&&
    (!S.status||c.status===S.status)&&
    (!S.typeFilter||c.recordType===S.typeFilter)&&
    (!q||[c.title,c.statement,c.originalAnswer,c.errorReason,c.analysis,...c.knowledgePoints,c.chapter,c.confirmedResult||'',...Object.values(lessonFor(c)||{}).filter(v=>typeof v==='string')].join(' ').toLowerCase().includes(q))
  );
  return list.sort((a,b)=>{
    if(S.sort==='due')return a.nextReview.localeCompare(b.nextReview);
    if(S.sort==='created')return a.createdAt.localeCompare(b.createdAt);
    return b.updatedAt.localeCompare(a.updatedAt);
  });
}

function renderSafeCard(c,cardRenderer){
  try{return cardRenderer(c);}
  catch(e){
    console.error(e);
    return `<article class="question-card record-error"><h3>${esc(c.title)}</h3><p>这条记录暂时无法展示，保存内容仍可查看和编辑。</p><button data-edit-record="${esc(c.id)}">查看并编辑保存内容</button></article>`;
  }
}

export function renderLibraryHTML(cardRenderer=defaultCardHTML){
  const list=filterCards();
  const pendingCount=studyStats(S.cards,today()).pending;
  const heading=S.subject?esc(S.subject):'我的学习记录';
  return `${title(heading,'把已学会的内容留下，把待补全的材料单独整理。','个人知识库')}
  <div class="organization-tabs" role="tablist" aria-label="记录分类筛选">
    <button data-library-type="" class="${!S.typeFilter?'selected':''}">全部记录</button>
    <button data-library-type="mistake" class="${S.typeFilter==='mistake'?'selected':''}">正式错题</button>
    <button data-library-type="knowledge_gap" class="${S.typeFilter==='knowledge_gap'?'selected':''}">知识盲区</button>
    <button data-library-type="pending" class="${S.typeFilter==='pending'?'selected':''}">待整理 ${pendingCount}</button>
  </div>
  <div class="filter-tabs" aria-label="学科筛选">
    ${['',...SUBJECTS].map(s=>`<button data-filter-subject="${s}" class="${S.subject===s?'selected':''}">${s||'全部学科'}</button>`).join('')}
  </div>
  <div class="filters">
    <input id="search" type="search" placeholder="搜索题干、错因、公式或知识点…" aria-label="搜索错题" value="${esc(S.query)}">
    <select id="type-filter" aria-label="按记录分类筛选">
      <option value="">全部记录分类</option>
      ${Object.entries(RECORD_TYPES).map(([v,t])=>`<option value="${v}" ${S.typeFilter===v?'selected':''}>${t}</option>`).join('')}
    </select>
    <select id="status-filter" aria-label="按掌握状态筛选">
      <option value="">全部掌握状态</option>
      ${STATUSES.map(s=>`<option ${S.status===s?'selected':''}>${s}</option>`).join('')}
    </select>
    <select id="sort-filter" aria-label="排序">
      <option value="updated" ${S.sort==='updated'?'selected':''}>最近更新</option>
      <option value="due" ${S.sort==='due'?'selected':''}>最早复习</option>
      <option value="created" ${S.sort==='created'?'selected':''}>最早收录</option>
    </select>
  </div>
  <div id="library-results">
    <div class="results-meta"><small>${list.length} 道题</small></div>
    <div class="card-grid">${list.map(c=>renderSafeCard(c,cardRenderer)).join('')}</div>
    ${!list.length?empty(
      active().length?'没有找到这道题':'错题本，留给下一次思考。',
      active().length?'试试其他关键词，或清空筛选。':'可以手动收录、导入旧记录，或先加载四道带详细讲解的示例。',
      active().length?'clear':'new'
    ):''}
  </div>`;
}

export function wireLibrary({onRender}){
  $$('[data-filter-subject]').forEach(b=>b.onclick=()=>{
    S.subject=b.dataset.filterSubject;
    onRender();
  });
  if(!$('#search'))return;
  $('#search').oninput=e=>{
    S.query=e.target.value;
    const start=e.target.selectionStart;
    onRender().then(()=>{
      const el=$('#search');
      if(el){el.focus();el.setSelectionRange(start,start);}
    });
  };
  $('#type-filter').onchange=e=>{S.typeFilter=e.target.value;onRender();};
  $('#status-filter').onchange=e=>{S.status=e.target.value;onRender();};
  $('#sort-filter').onchange=e=>{
    S.sort=e.target.value;
    const grid=$('.card-grid');
    const items=$$('.question-card');
    items.sort((a,b)=>{
      const aid=a.querySelector('[data-open]')?.dataset.open||a.querySelector('[data-edit-record]')?.dataset.editRecord;
      const bid=b.querySelector('[data-open]')?.dataset.open||b.querySelector('[data-edit-record]')?.dataset.editRecord;
      const x=S.cards.find(c=>c.id===aid),y=S.cards.find(c=>c.id===bid);
      if(!x||!y)return 0;
      return S.sort==='due'?x.nextReview.localeCompare(y.nextReview):S.sort==='created'?x.createdAt.localeCompare(y.createdAt):y.updatedAt.localeCompare(x.updatedAt);
    });
    items.forEach(el=>grid.append(el));
  };
}
