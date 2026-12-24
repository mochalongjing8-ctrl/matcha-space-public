// Fixed grammar. No eval, native compilation, WASI, imports, or host calls from user input.
export function trace(source){
  const vars=new Map(),trace=[];
  let output='',line=0;
  function fail(reason){throw Error('第 '+line+' 行 · '+reason);}
  function int(n){
    if(!Number.isInteger(n)||n>2147483647||n< -2147483648)fail('整数超出范围');
    return n;
  }
  function expression(s){
    if(s.length>512||/\+\+|--/.test(s))fail('请拆分表达式');
    const tokens=s.match(/\d+|[a-zA-Z_]\w*|[^\s]/g)||[];
    let i=0;
    function primary(){
      const t=tokens[i++];
      if(t==='('){const n=add();if(tokens[i++]!==')')fail('缺少右括号');return n;}
      if(t==='-')return int(-primary());
      if(/^(0|[1-9]\d*)$/.test(t))return int(Number(t));
      if(!vars.has(t))fail('请检查变量或表达式 '+(t??''));
      return vars.get(t);
    }
    function mul(){
      let n=primary();
      while(['*','/','%'].includes(tokens[i])){
        const op=tokens[i++],b=primary();if(!b&&op!=='*')fail('除数为零');
        n=int(op==='*'?n*b:op==='/'?Math.trunc(n/b):n%b);
      }
      return n;
    }
    function add(){
      let n=mul();
      while(['+','-'].includes(tokens[i]))n=int(n+(tokens[i++]==='+'?1:-1)*mul());
      return n;
    }
    const v=add();if(i!==tokens.length)fail('不支持的表达式');return v;
  }
  if(source.length>16000)fail('代码过长');
  for(const raw of source.split('\n')){
    line++;
    const s=raw.replace(/\/\/.*/,'').trim();
    if(!s||/^(#include\s*<stdio.h>|int main\s*\(\s*(void)?\s*\)\s*\{?|\{|\})$/.test(s))continue;
    if(/^return 0\s*;$/.test(s))break;
    const m=s.match(/^(int\s+)?([a-zA-Z_]\w*)\s*=\s*(.+);$/);
    const print=s.match(/^printf\s*\(\s*"%d(\\n)?"\s*,\s*(.+)\)\s*;$/);
    if(m){
      if(Boolean(m[1])===vars.has(m[2]))fail(m[1]?'重复声明':'请先声明 '+m[2]);
      const v=expression(m[3]);vars.set(m[2],v);trace.push('L'+line+'　'+m[2]+' = '+v);
    }else if(print)output+=expression(print[2])+(print[1]?'\n':'');
    else fail('暂不支持此语句，请检查分号或拆为单行');
  }
  return {output,trace};
}
if(typeof self!=='undefined')self.onmessage=ev=>{
  try{self.postMessage(trace(ev.data));}catch(err){self.postMessage({error:err.message});}
};
