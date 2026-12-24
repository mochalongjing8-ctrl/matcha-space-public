import {test} from 'node:test';
import assert from 'node:assert/strict';
import {NAV_ENTRIES,entryOf,breadcrumbOf,sectionTabsOf} from '../public/src/ui/nav-model.js';
import {readFileSync} from 'node:fs';

// state.js 依赖 IndexedDB，这里只读其源码里的 VIEWS 列表，保证导航模型覆盖全部视图。
const stateSrc=readFileSync(new URL('../public/src/ui/state.js',import.meta.url),'utf8');
const VIEWS_FOR_TEST=JSON.parse(stateSrc.match(/export const VIEWS=(\[[^\]]*\])/)[1].replaceAll("'",'"'));

test('五入口顺序与名称符合 PRD：今日、学习、收录、练习、我的',()=>{
  assert.deepEqual(NAV_ENTRIES.map(e=>e.label),['今日','学习','收录','练习','我的']);
});

test('每个原有视图恰好归入一个入口，且入口默认视图属于自身',()=>{
  for(const v of VIEWS_FOR_TEST){
    const owners=NAV_ENTRIES.filter(e=>e.views.includes(v));
    assert.equal(owners.length,1,v);
  }
  for(const e of NAV_ENTRIES)assert.ok(e.views.includes(e.view),e.id);
  assert.equal(entryOf('lab').id,'study');
  assert.equal(entryOf('knowledge').id,'study');
  assert.equal(entryOf('unknown').id,'today');
});

test('面包屑显示入口与子页面，学科筛选沿用学科名',()=>{
  assert.equal(breadcrumbOf('home'),'我的空间 / 今日');
  assert.equal(breadcrumbOf('network'),'我的空间 / 学习 / 知识网络');
  assert.equal(breadcrumbOf('library'),'我的空间 / 收录 / 学习记录');
  assert.equal(breadcrumbOf('library','线性代数'),'我的空间 / 收录 / 线性代数');
});

test('只有多视图入口显示分区切换条',()=>{
  assert.deepEqual(sectionTabsOf('home'),[]);
  assert.deepEqual(sectionTabsOf('review'),[]);
  const tabs=sectionTabsOf('knowledge');
  assert.deepEqual(tabs.map(t=>t.view),['network','knowledge','lab']);
  assert.deepEqual(tabs.filter(t=>t.active).map(t=>t.view),['knowledge']);
});
