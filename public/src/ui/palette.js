// 命令面板（Ctrl+K / Cmd+K）：快速搜索学习记录、跳转视图、执行高频操作。
// 负责人：Gemini。
import {RECORD_TYPES} from '../records.js';
import {studyTitle} from '../lessons.js';
import {$,$$,esc,typing} from './dom.js';
import {icon} from './icons.js';
import {active} from './state.js';

let hooks={onNavigate:()=>{},onNavigateKnowledge:()=>{},onOpenCard:()=>{},onAction:()=>{},onToggleTheme:()=>{}};
let items=[],selected=0,wired=false;

function buildItems(q){
  const query=q.trim().toLowerCase();
  const commands=[
    {group:'快捷操作',label:'写题 / 记错题 · 学科键盘',hint:'收录',run:()=>hooks.onAction('write')},
    {group:'页面跳转',label:'解题工作台 · 拍照、公式与练习',hint:'工作台',run:()=>hooks.onNavigate('lab')},
    {group:'页面跳转',label:'回到今日看板 (Home)',hint:'视图',run:()=>hooks.onNavigate('home')},
    {group:'页面跳转',label:'打开我的学习记录 (Library)',hint:'视图',run:()=>hooks.onNavigate('library')},
    {group:'页面跳转',label:'进入今日复习队列 (Review)',hint:'视图',run:()=>hooks.onNavigate('review')},
    {group:'页面跳转',label:'查看知识索引图谱 (Atlas)',hint:'视图',run:()=>hooks.onNavigate('knowledge')},
    {group:'页面跳转',label:'打开知识网络 (Network)',hint:'视图',run:()=>hooks.onNavigate('network')},
    {group:'页面跳转',label:'打开可视化知识图谱 (Graph)',hint:'图谱',run:()=>hooks.onNavigateKnowledge({mode:'graph'})},
    {group:'页面跳转',label:'打开学习路径与轨迹导航 (Navigation)',hint:'导航',run:()=>hooks.onNavigateKnowledge({mode:'paths'})},
    {group:'页面跳转',label:'打开设置与数据中心',hint:'视图',run:()=>hooks.onNavigate('settings')},
    {group:'快捷操作',label:'收录一条新学习记录',hint:'新建',run:()=>hooks.onAction('new')},
    {group:'快捷操作',label:'开始今日到期复习',hint:'复习',run:()=>hooks.onAction('start-review')},
    {group:'快捷操作',label:'导出全部数据 V5（含知识网络）',hint:'备份',run:()=>hooks.onAction('export-v5')},
    {group:'快捷操作',label:'导出完整 JSON 备份 (V4 学习记录)',hint:'备份',run:()=>hooks.onAction('export')},
    {group:'快捷操作',label:'切换深色 / 浅色主题',hint:'外观',run:()=>hooks.onToggleTheme()}
  ];
  const matchedCmds=commands.filter(c=>!query||c.label.toLowerCase().includes(query)||c.hint.toLowerCase().includes(query));
  const cards=active().filter(c=>!query||[studyTitle(c),c.subject,c.statement,...c.knowledgePoints].join(' ').toLowerCase().includes(query)).slice(0,8)
    .map(c=>({
      group:'学习记录',
      label:studyTitle(c),
      hint:`${c.subject} · ${RECORD_TYPES[c.recordType]||c.status}`,
      run:()=>hooks.onOpenCard(c.id)
    }));
  return [...cards,...matchedCmds];
}

function renderList(q=''){
  items=buildItems(q);
  selected=Math.min(selected,Math.max(0,items.length-1));
  const list=$('#palette-list');
  if(!list)return;
  if(!items.length){
    list.innerHTML='<div class="palette-empty">没有匹配的学习记录或操作。</div>';
    return;
  }
  let lastGroup='';
  list.innerHTML=items.map((item,i)=>{
    const head=item.group!==lastGroup?`<div class="palette-group">${esc(item.group)}</div>`:'';
    lastGroup=item.group;
    return `${head}<button type="button" class="palette-item ${i===selected?'is-selected':''}" data-pidx="${i}"><span>${esc(item.label)}</span><small>${esc(item.hint)}</small></button>`;
  }).join('');
  $$('#palette-list [data-pidx]').forEach(b=>b.onclick=()=>execute(+b.dataset.pidx));
}

function execute(idx){
  const item=items[idx];
  if(!item)return;
  closePalette();
  item.run();
}

export function openPalette(){
  const dlg=$('#palette');
  if(!dlg)return;
  dlg.innerHTML=`<div class="palette-shell">
    <div class="palette-input-row">
      ${icon('search')}
      <input id="palette-input" type="search" placeholder="搜索记录标题、知识点，或输入操作…" autocomplete="off" aria-label="搜索学习记录或命令">
      <kbd>Esc</kbd>
    </div>
    <div id="palette-list" class="palette-list" role="listbox"></div>
  </div>`;
  selected=0;
  renderList('');
  const input=$('#palette-input');
  input.oninput=()=>{selected=0;renderList(input.value);};
  input.onkeydown=e=>{
    if(e.key==='Escape'){e.preventDefault();closePalette();}
    else if(e.key==='ArrowDown'){e.preventDefault();selected=items.length?(selected+1)%items.length:0;renderList(input.value);$('#palette-list .is-selected')?.scrollIntoView({block:'nearest'});}
    else if(e.key==='ArrowUp'){e.preventDefault();selected=items.length?(selected-1+items.length)%items.length:0;renderList(input.value);$('#palette-list .is-selected')?.scrollIntoView({block:'nearest'});}
    else if(e.key==='Enter'){e.preventDefault();execute(selected);}
  };
  if(!dlg.open)dlg.showModal();
  input.focus();
}

export function closePalette(){
  const dlg=$('#palette');
  if(dlg?.open)dlg.close();
}

export function initPalette(nextHooks){
  hooks={...hooks,...nextHooks};
  if(wired)return;
  wired=true;
  $('#palette-open')?.addEventListener('click',openPalette);
  $('#palette')?.addEventListener('click',e=>{if(e.target.id==='palette')closePalette();});
  window.addEventListener('keydown',e=>{
    if((e.ctrlKey||e.metaKey)&&(e.key==='k'||e.key==='K')){
      e.preventDefault();
      if($('#palette')?.open)closePalette();
      else openPalette();
    }else if(e.key==='/'&&!typing(e)&&!$('#detail')?.open&&!$('#editor')?.open&&!$('#palette')?.open){
      e.preventDefault();
      openPalette();
    }
  });
}
