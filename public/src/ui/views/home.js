// 首页（今日）：构成主义页头 + 安静列表。
// 严守契约：保留 .welcome；四个统计读数与三门课按设计稿 A 挪到学习页（views/overview.js）。
import {today} from '../../core.js';
import {studyTitle} from '../../lessons.js';
import {active,due,streak} from '../state.js';
import {greetingFor,glyphSVG} from '../greeting.js';
import {getNickname,shouldAskNickname,visitInfo} from '../nickname.js';
import {revisitPick,graduatedToday,sproutState,weeklyRecap} from '../today-extras.js';
import {sproutSVG,recapHTML} from '../today-fx.js';
import {labResume,resumeHTML} from '../today-next.js';
import {empty} from '../cards.js';
import {esc} from '../dom.js';
import {icon} from '../icons.js';

function weekOfYear(d){
  const start=new Date(d.getFullYear(),0,1);
  return Math.floor(((d-start)/86400000+start.getDay())/7)+1;
}

/**
 * 今日页（Phase 4.1 · 构成主义页头）：强烈的斜向红带与粗黑大字只放在页头，往下全是安静的列表。
 * 设计稿 A：页头只留红带、大字“今日”和问候（小苗在问候句尾）；首屏主角是“N 道到期 + 开始复习”；
 * 写一题、拍照与矩阵是复习下面的两个安静链接；学习路径没启用时整块隐藏。四个统计与三门课在学习页。
 * 五入口（PRD 4.1）：复习下面最多两行“接着做”——继续上次的工作台草稿、一条可以跳过的薄弱建议（异步填进 #home-weak-slot）。
 * 契约：保留 .welcome、.write-entry / .lab-entry 与 #home-active-path-slot。
 */
export function homeHTML(){
  const list=active();
  const dueList=due();
  const now=new Date();
  const mmdd=`${String(now.getMonth()+1).padStart(2,'0')}.${String(now.getDate()).padStart(2,'0')}`;
  const weekday=now.toLocaleDateString('zh-CN',{weekday:'long'});
  const minutes=Math.max(1,Math.round(Math.min(dueList.length,30)*4));
  const doneToday=list.flatMap(c=>c.reviewHistory).filter(r=>today(r.at)===today()).length;
  const greet=greetingFor({dateKey:today(),hour:now.getHours(),weekday:now.getDay(),due:dueList.length,doneToday,streak:streak(),daysAway:visitInfo().daysAway,name:getNickname()});
  const ask=shouldAskNickname();
  const dueIds=new Set(dueList.map(c=>c.id));
  const revisit=revisitPick(list,today(),c=>dueIds.has(c.id));
  const grads=graduatedToday(list,today());
  const sprout=sproutState(list,today());
  const recap=now.getDay()===0?weeklyRecap(list,today()):null;

  return `<div class="home-page kh-home">
  <section class="welcome kh-mast" aria-labelledby="kh-title">
    <span class="kh-band" aria-hidden="true"></span>
    <span class="kh-stamp" aria-hidden="true">第 ${weekOfYear(now)} 周 · ${mmdd}</span>
    <h1 id="kh-title" class="kh-title">今日</h1>
    <p class="kh-greet" data-greet="${greet.kind}" data-n="${streak()}"><button type="button" class="kh-glyph-btn" data-greet-swap aria-label="换一句问候（长按）">${glyphSVG(greet.glyph)}</button><span class="kh-greet-text">${esc(greet.text)}</span><span class="kh-sprout ${sprout.droop?'is-droop':''}" role="img" aria-label="抹茶苗：已复习 ${sprout.total} 次${sprout.droop?'，好久没浇水有点蔫了':''}">${sproutSVG(sprout.stage)}</span></p>
    ${ask?`<form class="kh-ask" data-nickname-form aria-label="设置称呼"><label for="kh-nick">怎么称呼你？</label><input id="kh-nick" maxlength="12" autocomplete="nickname" placeholder="例如 小林"><button type="submit" class="secondary">好</button><button type="button" class="kh-skip" data-nickname-skip>跳过</button></form>`:''}
  </section>

  <section class="kh-section kh-due" aria-label="到期复习">
    ${dueList.length?`<div class="kh-label"><span>到期复习 · ${esc(weekday)}</span><span>约 ${minutes} 分钟</span></div>
    <div class="kh-due-body">
      <strong class="kh-count">${dueList.length}</strong>
      <ul class="kh-due-list">${dueList.slice(0,3).map(c=>`<li><span>${esc(studyTitle(c))}</span><small>${esc(c.subject)}</small></li>`).join('')}${dueList.length>3?`<li class="kh-more">还有 ${dueList.length-3} 道</li>`:''}</ul>
    </div>
    <button type="button" class="primary xl kh-cta" data-action="start-review"><span>开始复习</span><span aria-hidden="true">→</span></button>`
    :`${doneToday?'<div class="kh-done"><div class="kh-confetti" aria-hidden="true"><i class="c1"></i><i class="c2"></i><i class="c3"></i><i class="c4"></i><i class="c5"></i><i class="c6"></i></div></div>':''}${empty(list.length?'今天的复习已完成':'你的第一张学习卡片','原题、当时的作答、错误原因和完整推导，都可以好好留下。')}`}
  </section>

  ${resumeHTML(labResume())}
  <div id="home-weak-slot" class="kh-weak-slot" aria-live="polite"></div>

  <nav class="kh-quick" aria-label="快捷入口">
      <button type="button" class="write-entry" data-action="write">${icon('edit')}写一题</button>
      <button type="button" class="lab-entry" data-view="lab">拍照与矩阵 ${icon('arrow')}</button>
    </nav>

  ${revisit?`<section class="kh-section kh-revisit" aria-label="错题回访">
    <div class="kh-label"><span>错题回访</span><span>${revisit.daysAgo} 天前没想起来</span></div>
    <p class="kh-revisit-q">这道还记得吗？</p>
    <button type="button" class="kh-revisit-card" data-open="${esc(revisit.card.id)}"><span>${esc(studyTitle(revisit.card))}</span><small>${esc(revisit.card.subject)}</small><span aria-hidden="true">→</span></button>
  </section>`:''}
  ${grads.length?`<p class="kh-grad">${grads.slice(0,2).map(c=>`<span>「${esc(studyTitle(c))}」毕业了</span>`).join('')}</p>`:''}
  ${recap?recapHTML(recap):''}

  <div id="home-active-path-slot" class="home-path-slot kh-section" aria-live="polite"></div>

</div>`;
}
