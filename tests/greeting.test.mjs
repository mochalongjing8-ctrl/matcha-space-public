import test from 'node:test';
import assert from 'node:assert/strict';
import {greetingFor,dayPart,fillLine,glyphSVG} from '../public/src/ui/greeting.js';
import {GREETING_LINES} from '../public/src/ui/greeting-lines.js';

const g=o=>greetingFor({dateKey:'2026-12-21',weekday:1,due:3,...o});

test('时段划分覆盖 0–23 点', ()=>{
  assert.deepEqual([0,4,5,10,11,12,13,16,17,18,19,22,23].map(dayPart),
    ['lateNight','lateNight','morning','morning','noon','noon','afternoon','afternoon','evening','evening','night','night','lateNight']);
});

test('同一天同一时段结果固定，换日期会换句', ()=>{
  assert.deepEqual(g({hour:8}),g({hour:9}));
  const week=new Set(['15','16','17','18','19','20','21'].map(d=>greetingFor({dateKey:'2026-12-'+d,weekday:1,hour:8,due:3}).text));
  assert.ok(week.size>=3,'一周内早上至少有 3 种不同问候');
});

test('称呼：有就带上，没有就干净去掉，不写死任何名字', ()=>{
  assert.equal(fillLine('早安·{name}',{name:'小林'}),'早安，小林');
  assert.equal(fillLine('早安·{name}',{}),'早安');
  assert.equal(fillLine('今天过得怎么样·{name}？',{name:'  '}),'今天过得怎么样？');
  for(const group of Object.values(GREETING_LINES))for(const line of group.lines){
    const t=fillLine(line,{n:5});
    assert.ok(!/[{}·]/.test(t),'没有残留占位符：'+t);
    assert.ok(!t.includes('抹茶'),'句子库不含具体用户名');
    assert.ok([...t].length<=16,'句子要短：'+t);
  }
});

test('深夜优先提醒休息，复习清空给完成语，久别给欢迎回来', ()=>{
  assert.equal(g({hour:1}).kind,'lateNight');
  assert.equal(g({hour:1}).glyph,'moon');
  assert.equal(g({hour:15,due:0,doneToday:2}).kind,'allClear');
  assert.equal(g({hour:15,daysAway:9}).kind,'longAbsence');
});

test('连续天数会填进句子；周末会出现周末问候', ()=>{
  let streakHit=false,weekendHit=false;
  for(let d=1;d<=28;d++){
    const key=`2026-11-${String(d).padStart(2,'0')}`;
    const s=greetingFor({dateKey:key,weekday:3,hour:16,due:1,streak:7});
    if(s.kind==='streak'){streakHit=true;assert.match(s.text,/7 天/);}
    if(greetingFor({dateKey:key,weekday:6,hour:10,due:1}).kind==='weekend')weekendHit=true;
  }
  assert.ok(streakHit&&weekendHit);
});

test('每类问候都有对应的细线图标', ()=>{
  for(const group of Object.values(GREETING_LINES)){
    const svg=glyphSVG(group.glyph);
    assert.match(svg,/^<svg class="kh-glyph"/);
    assert.ok(!svg.includes('undefined'));
  }
});
