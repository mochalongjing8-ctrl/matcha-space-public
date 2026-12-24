import test from 'node:test';
import assert from 'node:assert/strict';
import {audit,canonical,check,demo,defaultOp,variant,apply} from '../public/src/lab/math.js';
import {promptFor} from '../scripts/lab-api.mjs';

const examples=[
 [demo,defaultOp(),[[1,2,3],[0,1,2]]],
 [demo,{kind:'swap',from:1,to:0},[[2,5,8],[1,2,3]]],
 [demo,{kind:'scale',to:0,k:'1/2'},[['2/4',1,'3/2'],[2,5,8]]],
 [demo,{kind:'add',to:0,from:1,k:'-1/2'},[[0,'-1/2',-1],[2,5,8]]],
 [[[2,0],[0,2]],{kind:'scale',to:1,k:-2},[[2,0],[0,-4]]],
 [[[1,2],[3,4],[5,6]],{kind:'swap',from:0,to:2},[[5,6],[3,4],[1,2]]],
 [[[1,0,0,0],[0,1,0,0],[0,0,1,0],[0,0,0,1]],{kind:'add',from:2,to:3,k:2},[[1,0,0,0],[0,1,0,0],[0,0,1,0],[0,0,2,1]]],
 [[['1/3',1],['1/2',0]],{kind:'add',from:1,to:0,k:'-2/3'},[[0,'1/1'],['1/2',0]]],
 [[['999999999999999999',1],[1,1]],{kind:'add',from:1,to:0,k:1},[['1000000000000000000',2],[1,1]]]
];
examples.forEach(([m,op,answer],i)=>{
  test('合法路线 '+i,()=>assert.equal(audit(m,[{op,answer}])[0].status,'ok'));
  const wrong=structuredClone(answer),j=i%wrong[0].length;
  wrong[op.to][j]='-999';
  test('首错定位 '+i,()=>assert.deepEqual(check(m,op,wrong).misses,[[op.to,j]]));
  test('连锁错误只记首次 '+i,()=>assert.deepEqual(audit(m,[{op,answer:wrong},{op,answer}]).map(x=>x.status),['error','stale']));
  test('信息不足 '+i,()=>{
    const missing=[{},null,{kind:'scale'}, {kind:'swap',to:1},{...op,k:''},{...op,from:undefined},{...op,to:null},{...op,kind:'?'},{...op,k:null}][i];
    assert.equal(audit(m,[{op:missing,answer}])[0].status,'ask');
  });
  test('变式可重算 '+i,()=>{for(let n=1;n<21;n++)assert.notDeepEqual(variant(m,op,n).matrix,m);});
});
test('非法输入与零倍乘',()=>{
 for(const v of ['1/0','1.1','',null,Infinity,'1e3','1/2/3'])assert.throws(()=>canonical(v));
 assert.throws(()=>apply(demo,{kind:'scale',k:0,to:0}));
 assert.throws(()=>apply(demo,{...defaultOp(),from:1}));
 assert.throws(()=>variant(demo,defaultOp(),-1));
});
test('本机 AI 只接收白名单字段',()=>{
 const r=promptFor({task:'coach',style:'hint',before:demo,op:defaultOp(),answer:[[1,2,3],[0,1,1]],secret:'private'});
 assert.ok(!r.content.includes('private'));assert.ok(r.content.includes('第2行第3列'));
 assert.throws(()=>promptFor({task:'scan',image:'file:///private'}));
});
