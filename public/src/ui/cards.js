// 学习卡片相关的业务 HTML 片段。
// 负责人：Claude。🔒 锁定文件：这里的文案、类名、data-* 属性与 3.4.1 冻结行为及验收脚本绑定。
// Gemini 不得修改文案与判断逻辑；视觉调整请只改 CSS。
import {RECORD_TYPES} from '../records.js';
import {canReview,confirmedSolutionStatus,today} from '../core.js';
import {lessonFor,studyTitle,userExplanation,studyContentValue,userField} from '../lessons.js';
import {esc,richHTML} from './dom.js';
import {icon} from './icons.js';
import {active} from './state.js';

export const toneOf=subject=>subject==='线性代数'?'var(--c-algebra)':subject==='C语言'?'var(--c-code)':subject==='其他'?'var(--c-other)':'var(--c-math)';
export const symbolOf=subject=>subject==='线性代数'?'λ':subject==='C语言'?'{}':subject==='其他'?'∑':'ƒ';
export const badge=c=>`<span class="pill ${c.subject==='线性代数'?'purple':c.subject==='C语言'?'orange':''}">${esc(c.subject)}</span>`;

/** 页面标题。name/desc 为内部常量或已转义文本。 */
export function title(name,desc,eyebrow=''){
  return `<div class="page-title"><div>${eyebrow?`<p class="eyebrow">${eyebrow}</p>`:''}<h1>${name}</h1><p>${desc}</p></div><small>${active().length} 道题，慢慢积累。</small></div>`;
}
export const empty=(heading,desc,action='new')=>`<div class="empty"><div class="empty-icon">∫</div><h2>${heading}</h2><p>${desc}</p><button class="primary" data-action="${action}">${action==='new'?'＋ 收录第一条学习记录':'查看全部错题'}</button>${action==='new'?'<button class="secondary" data-action="real-migration">导入已有真实学习记录</button><button class="secondary" data-action="samples">先看看示例</button>':''}</div>`;

export function confirmationText(c){const state=confirmedSolutionStatus(c);return `${state.original}；${state.derivation}；${state.review}。`;}

export function cardHTML(c){
  const pending=c.recordType==='pending',l=lessonFor(c),excerpt=pending?'补全原题或题目图片后，再整理作答与解题过程。':c.confirmedResult?'已确认答案：'+c.confirmedResult+'。'+confirmationText(c):l?.explanation||c.statement;
  const footer=pending?'待整理 · 不安排复习':c.confirmedResult?confirmedSolutionStatus(c).review:!canReview(c)?'原题材料待补 · 不安排复习':(c.nextReview<=today()?'待复习':'下次复习')+' '+esc(c.nextReview);
  const isDue=!pending&&canReview(c)&&c.nextReview<=today();
  return `<article class="question-card ${pending?'pending-card':''} ${isDue?'is-due':''}" style="--tone:${toneOf(c.subject)}"><div class="card-meta">${badge(c)}<span class="${pending?'pending-label':''}">${esc(RECORD_TYPES[c.recordType])}</span><span style="margin-left:auto">${esc(c.status)}</span></div><h3>${esc(studyTitle(c))}</h3><div class="excerpt">${richHTML(excerpt)}</div>${!pending?`<div class="tags">${c.knowledgePoints.map(p=>`<span># ${esc(p)}</span>`).join('')}</div>`:''}<div class="card-footer"><span>${footer}</span><button data-open="${esc(c.id)}">${pending?'补全这条记录':'展开学习卡片'} ↗</button></div>${c.provenance.kind==='builtin'?'<small class="builtin-note">内置示例</small>':''}</article>`;
}
export function safeCardHTML(c){
  try{return cardHTML(c);}
  catch(e){console.error(e);return `<article class="question-card record-error"><h3>${esc(c.title)}</h3><p>这条记录暂时无法展示，保存内容仍可查看和编辑。</p><button data-edit-record="${esc(c.id)}">查看并编辑保存内容</button></article>`;}
}

export function dueRows(list){
  return list.map(c=>`<button class="due-row" data-review="${esc(c.id)}" style="--tone:${toneOf(c.subject)}"><span class="due-symbol">${symbolOf(c.subject)}</span><span class="due-text"><h3>${esc(c.title)}</h3><small>${esc(c.subject)} · ${esc(c.knowledgePoints[0]||c.status)} · ${esc(c.nextReview)}</small></span><span class="arrow">${icon('arrow')}</span></button>`).join('');
}

// ---------------- 详情内容片段 ----------------
export function section(heading,text,cls=''){return text?`<section class="content-section ${cls}"><h3>${heading}</h3>${richHTML(text)}</section>`:'';}
export function imagesHTML(c){return c.images.length?`<div class="images">${c.images.map(i=>`<figure><a href="${esc(i.data)}" download="${esc(i.name)}"><img src="${esc(i.data)}" alt="${esc(i.name)}"></a><figcaption>${esc(i.name)} · 点击下载原图</figcaption></figure>`).join('')}</div>`:'';}
export function exerciseHTML(question,answer=''){return question?`<section class="content-section practice"><h3>检验理解的小练习</h3>${richHTML(question)}${answer?`<details class="exercise-answer"><summary>查看参考解答</summary>${richHTML(answer)}</details>`:''}</section>`:'';}

export function lessonHistoryHTML(c){
  if(!lessonFor(c))return '';
  const facts=c.evidence.filter(e=>e.kind!=='assistant_message');
  return `<section class="content-section history-facts"><h3>历史对话事实与已确认状态</h3>${facts.map(e=>`<p><small>${e.kind==='user_message'?'历史用户原话':'此前整理时的用户确认'}</small><br>${esc(e.quote)}</p>`).join('')}<p class="muted">上面的原话只支持对应的学习经历与状态。下面的定义、例子、推导和练习均为新增教学补充，不是历史原题或原始作答。</p></section>`;
}
export function solutionHTML(c){
  const l=lessonFor(c),concept=c.recordType==='knowledge_gap'||!!l;
  if(concept){const extra=userExplanation(c);return lessonHistoryHTML(c)+(l?'<p class="teaching-label">新增教学补充 · 微型教材</p>':'')+section('直观解释',l?.explanation||c.analysis,'analysis')+section('定义与公式',l?.definition)+section(l?.definition?'分步例子':'直观例子',l?.example)+section('关键推导',l?.derivation)+section('易混点',l?.pitfalls)+exerciseHTML(l?.exercise||c.variation,l?.answer)+section('我的补充',l?extra:'')+section('我补充的作答',userField(c,'originalAnswer'))+section('我补充的困惑与理解',userField(c,'errorReason'))+section('我的易错提醒',c.pitfalls)+section('我的练习',c.variation);}
  return section(c.provenance.kind==='builtin'?'我的作答（示例）':'我的作答',studyContentValue(c,'originalAnswer')||'还没有保存当时的作答。','original')+section('错误原因',studyContentValue(c,'errorReason')||'还没有记录具体错因。')+section('正确解题过程',studyContentValue(c,'analysis')||'可以在编辑卡片中补充解题步骤。','analysis')+section('易错提醒',c.pitfalls)+section('巩固练习',c.variation);
}
export function confirmedSolutionHTML(c){
  const statement=studyContentValue(c,'statement'),hasMaterial=confirmedSolutionStatus(c).original==='原题已补充';
  return `<div class="learning-body">${section('已确认的正确解题记录','本轮确认：高数第18题属于正确解题经历。')}${section('本轮确认答案','已确认答案：'+c.confirmedResult)}${section('当前状态',confirmationText(c))}${section('原题材料范围',hasMaterial?'已补充部分原题材料，展示在下方。完整推导待核验；当前只确认所列答案，暂不参与正式复习。':'原题待补全：原题题干、题目图片和推导尚未取得。完整推导待核验。仅保存已确认答案，不补造函数、条件、计算或解题过程，暂不参与正式复习。')}${section('我保存的补充作答',c.originalAnswer)}${section('我补充的原题',statement)}${imagesHTML(c)}${section('我补充的推导',studyContentValue(c,'analysis'))}${section('我的补充说明',studyContentValue(c,'errorReason'))}${section('我的易错提醒',c.pitfalls)}${section('我的练习',c.variation)}<button class="secondary" data-supplement="statement">补全原题</button></div>`;
}
export function sourceName(c){
  const e=c.evidence.find(e=>e.kind==='user_message');


  if(c.migrationKey)return '你确认保留的历史学习清单';
  return c.source||'手动保存';
}
export function archiveHTML(c){
  return `<details class="record-archive"><summary>来源与原有笔记</summary>${c.confirmedResult?'<p class="muted">以下是保留的原有笔记，可能包含旧状态说明；当前确认答案与材料状态以上方为准。</p>':''}<p>${esc(sourceName(c))}</p>${section('来源说明',c.sourceLimitations)}${c.evidence.length?`<div class="saved-evidence">${c.evidence.map(e=>`<blockquote>${esc(e.quote)}</blockquote>`).join('')}</div>`:''}${section('已保存的题目文字',c.statement)+section('已保存的作答',c.originalAnswer)+section('已保存的解析或笔记',c.analysis)}</details>`;
}
export function pendingHTMLBody(c){
  return `<div class="learning-body pending-learning">${section('题目编号或知识线索',studyTitle(c))}<section class="content-section"><h3>已确认的来源</h3><p>${esc(sourceName(c))}</p></section><section class="content-section"><h3>还需要补充什么</h3><ul class="material-list"><li>${c.images.length?'确认图片是否包含完整题目，或补写原题':'原题文字或清晰的题目图片'}</li>${!c.originalAnswer?'<li>当时的作答或思路（如有）</li>':''}</ul></section>${imagesHTML(c)}<div class="pending-actions"><button class="primary" data-supplement="statement">补全原题</button><button class="secondary" data-supplement="images">上传图片</button><button class="secondary" data-supplement="originalAnswer">添加作答</button></div></div>`;
}
export function questionHTML(c){
  const l=lessonFor(c),concept=c.recordType==='knowledge_gap'||!!l,edited=l?userField(c,'statement'):'';
  return section(l?(edited?'我的问题与补充':'学习问题（教学补充）'):concept?'我的问题与补充':'原题',l?(edited||l.question):concept?(c.statement||c.originalAnswer):studyContentValue(c,'statement'),'question')+imagesHTML(c);
}
