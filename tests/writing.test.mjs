import {test} from 'node:test';
import assert from 'node:assert/strict';
import {matrixTemplate,suggest,insertion,unwrap,context,layouts} from '../public/src/ui/writing-keys.js';
import {readMatrix} from '../public/src/lab/math.js';
import {grade} from '../public/src/lab/quiz.js';

test('按学科及题目词语匹配键盘',()=>{
  for(const [subject,text,want] of [['高等数学','','高数'],['线性代数','','线代'],['C语言','','编程'],['其他','','常用'],['高等数学','已知矩阵','线代'],['其他','求数学期望','概率'],['其他','集合','离散'],['其他','printf(','编程']]){
    assert.equal(suggest(subject,text),want);
  }
});
test('光标替换、已有公式内嵌和相邻公式',()=>{
  const edit=(s,a,b,t)=>{const p=insertion(s,a,b,t,true);return s.slice(0,p.start)+p.text+s.slice(p.end);};
  assert.equal(edit('题 x。',2,3,'\\sqrt{x}'),'题 $\\sqrt{x}$。');
  assert.equal(edit('$x+1$',1,2,'\\sqrt{x}'),'$\\sqrt{x}+1$');
  assert.equal(edit('$$a$$',2,3,'b'),'$$b$$');
  assert.equal(edit('系数 $x$',6,6,'\\pi '),'系数 $x \\pi $');
  assert.equal(edit('系数 $x$',3,3,'a'),'系数 $a x$');
  assert.equal(unwrap('$x^2$'),'x^2');
});
test('代码块不自动插入数学标记',()=>{
  const code='```c\nprintf("$x$");\n```';
  assert.equal(context(code,14,14),'code');
  assert.equal(insertion(code,14,14,'\\pi ',true),null);
  assert.equal(insertion(code,14,14,'!=',false).text,'!=');
});
test('键盘矩阵可带回矩阵练习，拒绝歧义和非数值',()=>{
  for(let i=2;i<=4;i++)for(let j=2;j<=4;j++){
    const matrix=matrixTemplate('bmatrix',i,j).replaceAll('□','-3/2');
    const s='矩阵 $'+matrix+'$';
    assert.deepEqual(readMatrix(s),Array.from({length:i},()=>Array(j).fill('-3/2')));
    assert.throws(()=>readMatrix(s+s));
    assert.throws(()=>readMatrix(s.replace('-3/2','x')));
  }
});
test('分数模板可与数值填空等价，非数值交给用户核对',()=>{
  const q={type:'填空',keys:['0.5']};
  assert.equal(grade(q,['$\\frac{1}{2}$']),'正确');
  assert.equal(grade(q,['$\\frac{3}{2}$']),'错误');
  assert.equal(grade(q,['$\\sqrt{x}$']),'待人工核对');
});
test('模板填入项和提示一一对应',()=>{
  for(const keys of Object.values(layouts))for(const [,pattern,slots] of keys){
    if(slots)assert.equal(slots.split(' ').length,pattern.split('□').length-1);
  }
});
