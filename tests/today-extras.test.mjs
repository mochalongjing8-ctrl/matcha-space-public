import test from 'node:test';
import assert from 'node:assert/strict';
import {revisitPick,graduatedToday,sproutState,weeklyRecap} from '../public/src/ui/today-extras.js';

const card=(id,history,extra={})=>({id,title:'题'+id,subject:'高等数学',recordType:'mistake',knowledgePoints:['换元'],reviewHistory:history.map(([at,rating],i)=>({id:id+i,at:at+'T10:00:00',rating,answer:''})),...extra});

test('错题回访：两到五天前没想起来、之后没答对的题会被挑出', ()=>{
  const cards=[card('a',[['2026-12-18','again']]),card('b',[['2026-12-18','again'],['2026-12-19','good']]),card('c',[['2026-12-20','again']])];
  const r=revisitPick(cards,'2026-12-21');
  assert.equal(r.card.id,'a');assert.equal(r.daysAgo,3);
  assert.equal(revisitPick(cards,'2026-12-21',c=>c.id==='a'),null,'今天已在到期队列里的不重复出现');
});

test('错题回访：今天答对就毕业', ()=>{
  const cards=[card('a',[['2026-12-18','again'],['2026-12-21','good']]),card('b',[['2026-12-21','good']])];
  assert.deepEqual(graduatedToday(cards,'2026-12-21').map(c=>c.id),['a']);
});

test('抹茶苗：复习越多越高，七天没复习会蔫', ()=>{
  assert.deepEqual(sproutState([],'2026-12-21'),{stage:0,droop:false,total:0});
  const many=card('a',Array.from({length:20},(_,i)=>['2026-12-'+String(1+i).padStart(2,'0'),'good']));
  assert.equal(sproutState([many],'2026-12-21').stage,5);
  assert.equal(sproutState([card('b',[['2026-12-10','good']])],'2026-12-21').droop,true);
});

test('一周回顾：只算周一到今天，列出攻下的知识点和最难的一题', ()=>{
  const cards=[
    card('a',[['2026-12-14','good'],['2026-12-20','again'],['2026-12-20','again']],{knowledgePoints:['分部积分']}),
    card('b',[['2026-12-15','easy']],{knowledgePoints:['换元']}),
    card('c',[['2026-12-10','good']],{knowledgePoints:['旧的']})
  ];
  const r=weeklyRecap(cards,'2026-12-20');
  assert.equal(r.startKey,'2026-12-14');
  assert.equal(r.reviews,4);
  assert.deepEqual(r.conquered.sort(),['分部积分','换元']);
  assert.equal(r.hardest.card.id,'a');
});

test('回顾也可以取最近 7 天', ()=>{
  const r=weeklyRecap([card('a',[['2026-12-16','good']])],'2026-12-21',{rolling:true});
  assert.equal(r.startKey,'2026-12-15');assert.equal(r.reviews,1);
});
