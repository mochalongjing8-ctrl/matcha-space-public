// Phase 4.1 五入口导航模型（今日、学习、收录、练习、我的）。
// 纯数据与纯函数，不访问 DOM 或 IndexedDB，便于单元测试。
// 每个入口仍以既有视图名（data-view）作为目标，原有路由、哈希与验收选择器保持不变。

/** 五个主入口，顺序即底栏与顶部控制台的显示顺序。view 为点击入口后打开的默认视图。 */
export const NAV_ENTRIES=[
  {id:'today',label:'今日',view:'home',icon:'home',views:['home']},
  {id:'study',label:'学习',view:'network',icon:'atlas',views:['network','knowledge','lab']},
  {id:'capture',label:'收录',view:'library',icon:'library',views:['library']},
  {id:'practice',label:'练习',view:'review',icon:'review',views:['review']},
  {id:'me',label:'我的',view:'settings',icon:'settings',views:['settings']}
];

/** 分区内的子页面名称。只有含多个视图的入口会显示分区切换条。 */
export const SECTION_LABELS={
  home:'今日',network:'知识网络',knowledge:'知识索引',lab:'解题工作台',
  library:'学习记录',review:'今日复习',settings:'设置与数据'
};

const byView=new Map(NAV_ENTRIES.flatMap(e=>e.views.map(v=>[v,e])));

/** 返回视图所属的主入口；未知视图归入「今日」，避免导航高亮缺失。 */
export function entryOf(view){
  return byView.get(view)||NAV_ENTRIES[0];
}

/** 面包屑：入口名 / 子页面名。学习记录按学科筛选时显示学科名。 */
export function breadcrumbOf(view,subject=''){
  const entry=entryOf(view);
  const page=view==='library'&&subject?subject:(SECTION_LABELS[view]||entry.label);
  return page===entry.label?`我的空间 / ${entry.label}`:`我的空间 / ${entry.label} / ${page}`;
}

/** 当前视图所在入口的分区切换项；单视图入口返回空数组。 */
export function sectionTabsOf(view){
  const entry=entryOf(view);
  if(entry.views.length<2)return [];
  return entry.views.map(v=>({view:v,label:SECTION_LABELS[v],active:v===view}));
}
