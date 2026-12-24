// 哈希路由与全局导航事件接线。
// 负责人：Claude。
// 关键约束：navigate(next) 无论 next 是否等于当前 S.view，都必须触发重新渲染，保证验收脚本等待旧节点卸除的逻辑成立。
import {S,resetFilters} from './state.js';
import {fail} from './dom.js';

let renderFn=async()=>{};

/** 注入主渲染函数（由 app.js 启动时调用，避免循环依赖）。 */
export function setRenderer(fn){
  renderFn=fn;
}

// 五入口：离开一个栏目时记下滚动位置，半小时内回来时回到原处（同栏目重复点击仍回到顶部）。
const SCROLL_TTL=30*60*1000;
const scrollMemory=new Map();
// 筛选条件一起记下：从统计或课程按新条件进入列表时，不回到旧列表的位置。
const filterKey=()=>[S.subject,S.query,S.status,S.typeFilter].join('\u0001');
/** 记下当前栏目的滚动位置。 */
export function rememberScroll(view){
  if(view)scrollMemory.set(view,{y:window.scrollY||0,at:Date.now(),key:filterKey()});
}
/** 取出某栏目上次的位置（过期、筛选变了或没有就是 0），取一次后作废。 */
export function takeScroll(view,now=Date.now()){
  const s=scrollMemory.get(view);
  scrollMemory.delete(view);
  return s&&now-s.at<SCROLL_TTL&&s.key===filterKey()?s.y:0;
}
/** 渲染完成后回到记下的位置；异步内容稍晚撑开页面时再补一次。 */
export function restoreScroll(y){
  if(!y)return;
  const go=()=>{if(Math.abs((window.scrollY||0)-y)>2)window.scrollTo(0,Math.min(y,document.documentElement.scrollHeight));};
  requestAnimationFrame(go);
  setTimeout(go,250);
}

/** 跳转到目标视图并始终触发重新渲染。 */
export function navigate(next){
  const back=next!==S.view;
  if(back)rememberScroll(S.view);
  const y=back?takeScroll(next):0;
  S.view=next;
  if(location.hash.slice(1)!==next)location.hash=next;
  renderFn().then(()=>{if(S.view===next)restoreScroll(y);}).catch(fail);
  window.scrollTo(0,0);
}

/** 为 root 内的 [data-view] 与 [data-subject] 按钮绑定全局导航。 */
export function wireGlobal(root=document){
  root.querySelectorAll('[data-view]').forEach(b=>{
    b.onclick=()=>navigate(b.dataset.view);
  });
  root.querySelectorAll('[data-subject]').forEach(b=>{
    b.onclick=()=>{
      resetFilters({subject:b.dataset.subject});
      navigate('library');
    };
  });
}
