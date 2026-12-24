// 今日复习视图：到期队列、随机温习入口、间隔调度规则说明。
// 负责人：Gemini（基于 Claude 的 DOM 契约维护）。
import {canReview} from '../../core.js';
import {active,due} from '../state.js';
import {dueRows,empty,title} from '../cards.js';
import {icon} from '../icons.js';

export function reviewHTML(){
  const dueList=due();
  const list=active();
  const reviewable=list.filter(canReview).length;

  return `<div class="review-page">
  ${title('今日复习','先试着回忆，再与完整解析对照。','沉浸式间隔回顾')}

  <div class="review-toolbar">
    <div class="button-row" style="margin-top:0">
      <button class="primary xl" data-action="start-review" ${dueList.length?'':'disabled'}>${icon('bolt')}开始到期复习 · ${dueList.length} 题</button>
      <button class="secondary xl" data-action="random-review" ${reviewable?'':'disabled'}>随机温习一道题</button>
      <button class="secondary" data-view="lab">矩阵分步练习</button>
    </div>
    <div class="review-shortcuts">
      <span>快捷键：</span><kbd>Space</kbd> 揭晓解析 · <kbd>1–4</kbd> 四档评分
    </div>
  </div>

  ${dueList.length
    ?`<div class="panel due-panel">${dueRows(dueList)}</div>`
    :empty('今天，没有到期的复习了。','你可以随机温习，或给新收录的错题设置下一次复习日期。',list.length?'clear':'new')}

  <div class="hint">复习安排采用透明的间隔规则：完全不会 → 1 天；有点困难 → 约上次间隔 × 1.2；基本掌握 → 至少 3 天；非常熟练 → 至少 7 天。可在卡片里手动调整日期。</div>
</div>`;
}
