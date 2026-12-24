// 知识索引 Atlas 视图：按学科汇总知识点，以待理解占比呈现热度色块。
// 负责人：Gemini（基于 Claude 的 DOM 契约维护）。
import {SUBJECTS} from '../../core.js';
import {esc} from '../dom.js';
import {active} from '../state.js';
import {symbolOf,title,toneOf} from '../cards.js';

export function knowledgeHTML(){
  const list=active();
  return `<div class="atlas-page"><button class="lab-entry" data-view="lab"><strong>解题工作台</strong><span>公式、手写与组卷</span></button>
  ${title('知识索引','从一条学习记录，找到同一个知识点的更多理解。','学科与知识点地图')}
  <div class="knowledge-list">
    ${SUBJECTS.map(s=>{
      const cs=list.filter(c=>c.subject===s&&c.recordType!=='pending'&&c.contentStatus==='complete');
      const points=[...new Set(cs.flatMap(c=>c.knowledgePoints))];
      const understood=cs.filter(c=>['已理解','复习通过'].includes(c.status)).length;
      const pct=cs.length?Math.round(understood/cs.length*100):0;
      return `<section class="panel atlas-card" style="--tone:${toneOf(s)}">
        <div class="atlas-head">
          <span class="atlas-symbol">${symbolOf(s)}</span>
          <div>
            <h3>${esc(s)}</h3>
            <small>${points.length} 个知识点 · ${cs.length} 道题 · 理解率 ${pct}%</small>
          </div>
        </div>
        <div class="progress atlas-progress"><i style="width:${pct}%"></i></div>
        <div class="atlas-points">
          ${points.map(p=>{
            const matches=cs.filter(c=>c.knowledgePoints.includes(p));
            const todo=matches.filter(c=>!['已理解','复习通过'].includes(c.status)).length;
            const heat=matches.length?Math.round(todo/matches.length*100):0;
            return `<button class="atlas-point ${todo?'has-todo':'all-clear'}" data-knowledge="${esc(p)}" data-knowledge-subject="${esc(s)}" style="--heat:${heat}%">
              <span class="point-name">${esc(p)}</span>
              <small>${todo} 道待理解 / ${matches.length} 题 ↗</small>
            </button>`;
          }).join('')||'<p class="muted">为卡片添加知识点后，会自动整理在这里。</p>'}
        </div>
      </section>`;
    }).join('')}
  </div>
</div>`;
}
