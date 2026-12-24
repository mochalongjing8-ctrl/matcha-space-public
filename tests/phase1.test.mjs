import test from 'node:test';
import assert from 'node:assert/strict';
import {newCard,parseImport,mergeImport,mergePendingSources,validateCard,scheduleReview} from '../public/src/core.js';
import {samples} from '../public/src/samples.js';

test('record categories are independent of mastery and invalid categories are rejected',()=>{
 for(const recordType of ['mistake','unsolved','knowledge_gap']){
  const c=newCard({recordType,status:'已理解'});
  assert.equal(parseImport({schemaVersion:4,cards:[c]}).cards[0].recordType,recordType);
 }
 assert.throws(()=>validateCard(newCard({recordType:'guessed'})));
});
test('old V3 records receive neutral defaults without inventing learning evidence',()=>{
 const c=newCard({originalAnswer:'旧作答',analysis:'旧解析'});
 for(const k of ['recordType','contentStatus','provenance','prerequisites'])delete c[k];
 const p=parseImport({schemaVersion:3,cards:[c]}).cards[0];
 assert.equal(p.recordType,'unclassified');assert.equal(p.provenance.verification,'unverified');
 assert.equal(p.originalAnswer,'旧作答');assert.equal(p.analysis,'旧解析');assert.deepEqual(p.prerequisites,[]);
});
const pending={id:'source-1',title:'习题2-3第14题',subject:'高等数学',source:{kind:'assistant_recap',conversationId:'thread-1',messageId:'message-1',quote:'高数习题2-3第14题'},missingFields:['statement','originalAnswer','recordType','occurredAt']};
test('V4 keeps indirect source leads separate from real study records',()=>{
 const p=parseImport({schemaVersion:4,cards:[],pendingSources:[pending]});
 assert.deepEqual(p.pendingSources,[pending]);assert.equal(p.cards.length,0);
 assert.throws(()=>parseImport({schemaVersion:4,cards:[],pendingSources:[{...pending,source:{kind:'confirmed'}}]}));
 assert.throws(()=>parseImport({schemaVersion:4,cards:[],pendingSources:[pending,pending]}));
});
test('unknown metadata and unsupported versions fail before import',()=>{
 assert.throws(()=>validateCard(newCard({provenance:{kind:'conversation',verification:'confirmed',quote:''}})));
 assert.throws(()=>validateCard(newCard({contentStatus:'imaginary'})));
 assert.throws(()=>validateCard(newCard({prerequisites:['x',123]})));
 assert.throws(()=>parseImport({schemaVersion:5,cards:[]}));
});
test('editing an imported classified record and repeating import preserves both versions once',()=>{
 const c=newCard({id:'real',recordType:'knowledge_gap',statement:'原始疑问'});
 const m=mergeImport([c],[{...c,analysis:'迁入讲解'}]);
 m.cards[1].analysis='用户补充';
 assert.equal(mergeImport(m.cards,[{...c,analysis:'迁入讲解'}]).cards.length,2);
});
test('inverse example separates a simulated chain-rule mistake from correct solution',()=>{
 const c=samples().find(c=>c.id==='example-inverse');
 assert.match(c.originalAnswer,/-3\/8/);assert.match(c.originalAnswer,/-6\/16/);
 assert.match(c.analysis,/-\\frac\{3\}\{32\}/);
 assert.equal(c.provenance.kind,'builtin');
 // Independent finite difference of inverse, found via Newton iteration.
 const g=y=>{let x=1;for(let i=0;i<15;i++)x-=(x*x*x+x-y)/(3*x*x+1);return x;};
 const h=0.001;assert.ok(Math.abs((g(2+h)-2*g(2)+g(2-h))/(h*h)+3/32)<1e-7);
 const f=x=>x*x;assert.equal((f(1+9*0.0001)-f(1))/0.0001>18,true);
 for(const c of samples()){validateCard(c);assert.ok(c.prerequisites.length);}
});
test('sample updates have stable identities so reloading them does not manufacture duplicates',async()=>{
 const first=samples();await new Promise(r=>setTimeout(r,10));
 assert.equal(mergeImport(first,samples()).added,0);
});
test('pending-source conflicts retain corrected subjects and extra metadata exactly once',()=>{
 const changed={...pending,subject:'其他',note:'保留补充信息'};
 const first=mergePendingSources([pending],[changed]);
 assert.equal(first.pendingSources.length,2);
 assert.equal(first.pendingSources.find(p=>p.subject==='其他').note,'保留补充信息');
 assert.equal(mergePendingSources(first.pendingSources,[changed]).added,0);
});
test('review scheduling rejects records that are incomplete or deleted',()=>{
 assert.throws(()=>scheduleReview(newCard({contentStatus:'needs_source'}),'good'));
 assert.throws(()=>scheduleReview(newCard({deleted:true}),'good'));
});
