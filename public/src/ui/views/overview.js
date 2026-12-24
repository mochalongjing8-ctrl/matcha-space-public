// 学习页顶部的学习概况：四个统计读数 + 三门课进度。
// 原先放在今日页；按设计稿 A 挪到“学习”页，让今日页只留一个主任务。
// 契约：四个 <strong data-stat>（纯数字）、[data-home-type]、三个 .course[data-subject]（含“N 道已理解”）。
import {SUBJECTS,studyStats,today} from '../../core.js';
import {S,active} from '../state.js';
import {toneOf} from '../cards.js';

export function studyOverviewHTML(){
  const list=active();
  const counts=studyStats(S.cards,today());
  return `<div class="kh-overview" aria-label="学习概况">
  <section class="stats kh-stats" aria-label="学习概况">
    <button type="button" class="stat" data-home-type="mistake"><span class="stat-head">正式错题</span><strong data-stat="mistakes">${counts.mistakes}</strong></button>
    <button type="button" class="stat" data-home-type="knowledge_gap"><span class="stat-head">知识盲区</span><strong data-stat="knowledge">${counts.knowledge}</strong></button>
    <button type="button" class="stat" data-home-type="pending"><span class="stat-head">待整理</span><strong data-stat="pending">${counts.pending}</strong></button>
    <button type="button" class="stat" data-action="start-review"><span class="stat-head">待复习</span><strong data-stat="due">${counts.due}</strong></button>
  </section>

  <section class="kh-section kh-courses" aria-label="三门课">
    <div class="kh-label"><span>三门课</span></div>
    ${SUBJECTS.slice(0,3).map(s=>{
      const cs=list.filter(c=>c.subject===s&&c.recordType!=='pending'&&c.contentStatus==='complete');
      const n=cs.filter(c=>['已理解','复习通过'].includes(c.status)).length;
      const pct=cs.length?Math.round(n/cs.length*100):0;
      return `<button type="button" class="course" data-subject="${s}" style="--tone:${toneOf(s)}">
        <h3>${s}</h3>
        <small>${cs.length} 条学习记录 · ${n} 道已理解</small>
        <span class="progress" aria-hidden="true"><i style="width:${pct}%"></i></span>
      </button>`;
    }).join('')}
  </section>
</div>`;
}
