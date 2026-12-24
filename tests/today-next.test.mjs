import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.localStorage ??= (()=>{const m=new Map();return {getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)};})();
globalThis.sessionStorage ??= (()=>{const m=new Map();return {getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)};})();
const {labResume,pickWeak,readWeakSkip,addWeakSkip,resumeHTML,weakHTML}=await import('../public/src/ui/today-next.js');

const memStore=()=>{const m=new Map();return {getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v))};};

test('labResume ignores empty or unstarted drafts', ()=>{
  assert.equal(labResume(null),null);
  assert.equal(labResume('not json'),null);
  assert.equal(labResume(JSON.stringify({started:false,title:'x'})),null);
  assert.equal(labResume(JSON.stringify({started:true,title:'',steps:[],confirmed:false})),null);
});

test('labResume counts submitted steps and shortens long titles', ()=>{
  const r=labResume(JSON.stringify({started:true,title:'把矩阵 \\begin{bmatrix}1&2\\\\3&4\\end{bmatrix} 化成行最简形并说明每一步的行变换理由',steps:[{sent:true},{sent:true},{sent:false}],confirmed:true,mode:'练习'}));
  assert.equal(r.steps,2);
  assert.ok(r.title.startsWith('把矩阵 矩阵'));
  assert.ok(r.title.length<=29);
  assert.equal(r.exam,false);
  assert.match(resumeHTML(r),/data-view="lab"/);
  assert.equal(resumeHTML(null),'');
});

test('labResume flags an exam that has not been handed in', ()=>{
  const r=labResume(JSON.stringify({started:true,title:'t',steps:[],confirmed:true,mode:'考试',graded:false}));
  assert.equal(r.exam,true);
  assert.match(resumeHTML(r),/考试未交卷/);
});

test('weak skip only lasts for the same day', ()=>{
  const s=memStore();
  assert.deepEqual(readWeakSkip('2026-12-21',s),[]);
  addWeakSkip('2026-12-21','n1',s);addWeakSkip('2026-12-21','n1',s);addWeakSkip('2026-12-21','n2',s);
  assert.deepEqual(readWeakSkip('2026-12-21',s),['n1','n2']);
  assert.deepEqual(readWeakSkip('2026-12-22',s),[]);
});

test('pickWeak returns the first suggestion not skipped today and escapes names', ()=>{
  const list=[{node:{id:'a',name:'秩'},suggestedAction:'x'},{node:{id:'b',name:'<b>逆</b>',subjectId:'subject-linear-algebra'},suggestedAction:'完成当前到期 2 条关联记录复习'}];
  assert.equal(pickWeak(list,[]).node.id,'a');
  const w=pickWeak(list,['a']);
  assert.equal(w.node.id,'b');
  assert.equal(pickWeak(list,['a','b']),null);
  assert.equal(pickWeak(null),null);
  const html=weakHTML(w);
  assert.ok(!html.includes('<b>逆</b>'));
  assert.match(html,/data-weak-skip="b"/);
  assert.equal(weakHTML(null),'');
});
