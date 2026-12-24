// Only integer and rational cells. Keep JSON at the boundary, BigInt inside.
function rational(n,d=1n){
  if(!d) throw Error('分母不能为 0');
  if(d<0n){ n=-n; d=-d; }
  let a=n<0n?-n:n,b=d;
  while(b) [a,b]=[b,a%b];
  return [n/a,d/a];
}
export function parse(raw){
  const s=String(raw??'').trim().replaceAll('−','-');
  if(!/^[+-]?\d{1,48}(\/[+-]?\d{1,48})?$/.test(s))throw Error('请输入整数或分数（如 -2/3，每项最多 48 位）');
  return rational(...s.split('/').map(BigInt));
}
const fmt=([n,d])=>d===1n?String(n):n+'/'+d;
export const canonical=x=>fmt(parse(x));
export function normalize(m){
  if(!Array.isArray(m)||m.length<2||m.length>4||!Array.isArray(m[0])||m[0].length<2||m[0].length>4)throw Error('矩阵范围为 2×2 到 4×4');
  return m.map((row,i)=>{
    if(!Array.isArray(row)||row.length!==m[0].length)throw Error('请核对每行列数');
    return row.map((x,j)=>{
      try{return canonical(x);}catch(e){throw Error(`第 ${i+1} 行第 ${j+1} 列，${e.message}`);}
    });
  });
}
export function apply(before,op={}){
  const m=normalize(before);
  const {kind,to,from,k}=op;
  if(!['add','swap','scale'].includes(kind))throw Error('想做哪种行变换？请选择操作。');
  if(!m[to]||!Number.isInteger(to))throw Error('请指定目标行');
  if(kind!=='scale'&&(!Number.isInteger(from)||!m[from]||from===to))throw Error('请选择两个不同的行');
  if(kind==='swap') [m[from],m[to]]=[m[to],m[from]];
  else {
    const [a,b]=parse(k);
    if(!a)throw Error('变换系数不能为 0');
    m[to]=m[to].map((v,j)=>{
      const [x,y]=parse(v);
      if(kind==='scale')return fmt(rational(x*a,y*b));
      const [u,w]=parse(m[from][j]);
      return fmt(rational(x*b*w+y*a*u,y*b*w));
    });
  }
  return normalize(m);
}
export function check(before,op,answer){
  const expected=apply(before,op);
  const actual=normalize(answer);
  if(actual.length!==expected.length||actual[0].length!==expected[0].length)throw Error('作答与原矩阵尺寸不同');
  const misses=[];
  expected.forEach((row,i)=>row.forEach((x,j)=>{
    if(actual[i][j]!==x)misses.push([i,j]);
  }));
  return {actual,expected,misses};
}
export function audit(start,steps){
  let m=normalize(start),blocked=false;
  return steps.map(step=>{
    if(blocked)return {status:'stale'};
    try{
      const r=check(m,step.op,step.answer);
      m=r.actual;
      blocked=!!r.misses.length;
      return {...r,status:blocked?'error':'ok'};
    }catch(e){blocked=true;return {status:'ask',message:e.message};}
  });
}
export function label({kind,to,from,k}){
  const a='R'+(to+1),b='R'+(from+1);
  if(kind==='swap')return a+' ↔ '+b;
  if(kind==='scale')return a+' ← ('+k+') × '+a;
  return kind==='add'?a+' ← '+a+' + ('+k+') × '+b:'选择操作';
}
export function explain(m,op,i,j,full=false){
  const {kind,from,to,k}=op;
  const suffix=full?' = '+apply(m,op)[i][j]:'';
  if(kind==='swap'&&i!==to&&i!==from)return '该行未交换，请保留原值'+suffix;
  if(kind==='swap')return '交换后，这一格取自第 '+(i===to?from+1:to+1)+' 行的同一列'+suffix;
  if(i!==to)return '这行没有参与改写，请保留原值'+suffix;
  return (kind==='scale'?`(${m[i][j]}) × (${k})`:`${m[i][j]} + (${k}) × (${m[from][j]})`)+suffix;
}
// Change values, retain the student's declared operation. Verify by undoing it.
export function variant(base,op,seed){
  const m=normalize(base);
  const n=Number(seed);
  if(!Number.isSafeInteger(n)||n<1||n>999999)throw Error('变式参数无效');
  let state=n;
  const matrix=m.map(r=>r.map(()=>{
    state=(Math.imul(state,1664525)+1013904223)>>>0;
    const v=state%17-8;
    return String(v||1);
  }));
  if(op.kind==='swap'&&JSON.stringify(matrix[op.from])===JSON.stringify(matrix[op.to]))matrix[op.to][0]='10';
  if(JSON.stringify(matrix)===JSON.stringify(m))matrix[op.to][0]='11';
  return {...verifyCandidate(m,op,matrix),seed:n};
}
export function verifyCandidate(base,op,candidate){
  const m=normalize(base),matrix=normalize(candidate);
  if(matrix.length!==m.length||matrix[0].length!==m[0].length||JSON.stringify(matrix)===JSON.stringify(m))throw Error('变式重复或尺寸不符');
  const next=apply(matrix,op);
  if(JSON.stringify(next)===JSON.stringify(matrix))throw Error('这次行变换没有改变矩阵');
  const [a,b]=op.kind==='swap'?[1n,1n]:parse(op.k);
  const inverse={...op,k:fmt(op.kind==='scale'?rational(b,a):rational(-a,b))};
  if(JSON.stringify(apply(next,inverse))!==JSON.stringify(matrix))throw Error('逆变换核验失败，不进入练习');
  return {matrix,op:{...op},version:2};
}
export const demo=[['1','2','3'],['2','5','8']];
export const defaultOp=()=>({kind:'add',from:0,to:1,k:'-2'});
export function blank(m,op){
  return m.map((r,i)=>i===op.to||op.kind==='swap'&&i===op.from?r.map(()=>''):[...r]);
}
export function matrixText(m){return m.map(r=>'['+r.join(', ')+']').join('\n');}
export function readMatrix(s){
  const blocks=[...s.matchAll(/\\begin\{bmatrix\}([\s\S]*?)\\end\{bmatrix\}/g)];
  if(blocks.length>1)throw Error('请手动选择一组矩阵');
  if(blocks.length===1){
    return normalize(blocks[0][1].split('\\\\').map(row=>row.split('&').map(cell=>cell.trim())));
  }
  const rows=[...s.matchAll(/\[([-+\d−/,\s]+)\]/g)].map(x=>x[1].trim().split(/[,\s]+/));
  return normalize(rows);
}
