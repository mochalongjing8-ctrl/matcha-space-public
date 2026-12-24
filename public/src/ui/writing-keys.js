// Share one input vocabulary across the card editor, recall and question bank.
export const layouts={
  高数:[
    ['分数','\\frac{□}{□}','分子 分母'],['根号','\\sqrt{□}','被开方数'],['积分','\\int_{□}^{□} □\\,d□','下限 上限 函数 变量'],
    ['极限','\\lim_{□\\to □} □','变量 趋向 表达式'],['求和','\\sum_{□}^{□} □','下标 上标 通项'],
    ['指数','{□}^{□}','底数 指数'],['下标','{□}_{□}','底数 下标'],['导数','\\frac{d □}{d □}','函数 变量'],
    ['∂','\\partial '],['∞','\\infty '],['π','\\pi '],['→','\\to ']
  ],
  线代:[
    ['矩阵','bmatrix'],['行列式','vmatrix'],['转置','{□}^{T}','矩阵'],['逆矩阵','{□}^{-1}','矩阵'],
    ['向量','\\vec{□}','向量'],['秩','\\operatorname{rank}(□)','矩阵'],['分数','\\frac{□}{□}','分子 分母'],['下标','{□}_{□}','元素 下标'],
    ['λ','\\lambda '],['α','\\alpha '],['β','\\beta '],['←','\\leftarrow ']
  ],
  概率:[
    ['概率','P(□)','事件'],['条件','P(□\\mid □)','事件 条件'],['期望','E(□)','变量'],['方差','D(□)','变量'],
    ['分数','\\frac{□}{□}','分子 分母'],['组合','\\binom{□}{□}','总数 选取数'],['正态','N(□,□)','均值 方差'],['求和','\\sum_{□}^{□} □','下标 上标 通项'],
    ['μ','\\mu '],['σ','\\sigma '],['∩','\\cap '],['∪','\\cup ']
  ],
  离散:[
    ['∈','\\in '],['∉','\\notin '],['∩','\\cap '],['∪','\\cup '],['⊆','\\subseteq '],['∅','\\emptyset '],
    ['∀','\\forall '],['∃','\\exists '],['∧','\\land '],['∨','\\lor '],['⇒','\\Rightarrow '],['⇔','\\Leftrightarrow ']
  ],
  编程:[
    ['代码块','```c\n□\n```','C代码'],['( )','(□)'],['[ ]','[□]'],['{ }','{□}'],['缩进','    '],[';',';'],['++','++'],['->','->'],
    ['==','=='],['!=','!='],['&&','&&'],['||','||'],['<=','<='],['>=','>='],['%','%'],['printf','printf("□");']
  ],
  常用:[
    ['分数','\\frac{□}{□}','分子 分母'],['根号','\\sqrt{□}','被开方数'],['平方','{□}^2','底数'],['绝对值','\\lvert □\\rvert','表达式'],
    ['×','\\times '],['÷','\\div '],['±','\\pm '],['≠','\\ne '],['≤','\\le '],['≥','\\ge '],['≈','\\approx '],['°','^{\\circ}']
  ]
};
export function suggest(subject,text){
  if(/```(?:c|cpp)?\s*$|printf\s*\(|#include|\bint\s+\w+|指针|数组|循环语句/i.test(text))return '编程';
  if(/矩阵|向量|行列式|线性代数|特征值|\\begin\{[bpv]matrix\}/.test(text))return '线代';
  if(/极限|导数|积分|微分|\\int\b/.test(text))return '高数';
  if(/概率|期望|方差|正态分布/.test(text))return '概率';
  if(/集合|命题|蕴含|离散数学/.test(text))return '离散';
  return subject==='高等数学'?'高数':subject==='线性代数'?'线代':subject==='C语言'?'编程':'常用';
}

export function matrixTemplate(env,rows,cols){
  const row=Array(cols).fill('□').join(' & ');
  return '\\begin{'+env+'}'+Array(rows).fill(row).join(' \\\\ ')+'\\end{'+env+'}';
}

// Only put delimiters around math outside an existing formula. Keep code literal.
export function context(value,start,end){
  for(const match of value.matchAll(/```[\s\S]*?```|\$\$[\s\S]*?\$\$|\$[^\n$]*\$/g)){
    const part=match[0],n=part.startsWith('`')?3:part.startsWith('$$')?2:1;
    const left=match.index+n,right=match.index+part.length-n;
    if(start>=left&&end<=right)return n===3?'code':'math';
  }
  return 'text';
}
export function unwrap(text){
  const match=text.match(/^(\${1,2})([^$]+)\1$/);
  return match?match[2]:text;
}
export function insertion(value,start,end,content,math){
  const where=context(value,start,end);
  if(math&&where==='code')return null;
  if(!math||where==='math')return {start,end,text:content};
  // Merge with an adjacent inline formula to avoid accidental $$ delimiters.
  const left=value.slice(0,start).match(/(?:^|[^$])\$[^$\n]+\$$/);
  const right=/^\$[^$\n]+\$(?!\$)/.test(value.slice(end));
  return {start:start-(left?1:0),end:end+(right?1:0),
    text:(left?' ':'$')+content+(right?' ':'$')};
}
