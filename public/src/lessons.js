import {microLessons} from './micro-lessons.js';
const lessons={
  "matcha-phase1-real-2026-11-14:inverse-second": {
    "title": "反函数的二阶导数",
    "question": "为什么对反函数再求一次导数时，还要乘一个内层导数？",
    "explanation": "令 $g=f^{-1}$。在局部可逆、二阶连续可导且 $f^{\\prime}\\ne0$ 的区间内，用恒等式 $f(g(y))=y$ 来求导，能始终看清自变量。",
    "example": "用 $f(x)=x^3+x$ 检验：$f(1)=2$，$f^{\\prime}(1)=4$，$f^{\\prime\\prime}(1)=6$，所以 $g^{\\prime\\prime}(2)=-6/4^3=-3/32$。这是检验公式的例子。",
    "derivation": "第一次求导：$$f^{\\prime}(g(y))g^{\\prime}(y)=1.$$ 再对乘积式求导：$$f^{\\prime\\prime}(g(y))[g^{\\prime}(y)]^2+f^{\\prime}(g(y))g^{\\prime\\prime}(y)=0.$$ 代入 $g^{\\prime}(y)=1/f^{\\prime}(g(y))$，得到 $$g^{\\prime\\prime}(y)=-\\frac{f^{\\prime\\prime}(g(y))}{[f^{\\prime}(g(y))]^3}.$$ 分母的三次方来自两次链式法则。",
    "exercise": "令 $f(x)=e^x$，在 $y=1$ 处求其反函数的二阶导数。",
    "answer": "反函数为 $g(y)=\\ln y$，直接求导得 $g^{\\prime\\prime}(1)=-1$；代入反函数二阶公式也得到-1。",
    "original": {
      "title": "反函数二阶导数：已理解，待复习",
      "statement": "学习主题：曾经不会的反函数二阶导数，现按本轮确认标为已理解、待复习。本卡用通用恒等式说明为什么二阶求导还要乘内层导数；不声称恢复了历史具体原题。",
      "analysis": "一、条件与变量。设 $f$ 在对应区间内二阶连续可导且 $f'(x)\\ne0$，令 $g=f^{-1}$。对局部可逆区间，有 $f(g(y))=y$；导数必须在对应点计算。\n\n二、对 $y$ 求一次导数：$$f'(g(y))g'(y)=1,\\qquad g'(y)=\\frac{1}{f'(g(y))}.$$\n\n三、再对乘积式关于 $y$ 求导。第一因子本身是复合函数，所以 $$f''(g(y))[g'(y)]^2+f'(g(y))g''(y)=0.$$\n\n四、移项并代入一阶导数：$$g''(y)=-\\frac{f''(g(y))}{[f'(g(y))]^3}.$$ 分母的三次方来自链式法则，不能只对倒数外层求导。\n\n五、本轮检验用例（非历史原题）：$f(x)=x^3+x$，则 $f(1)=2$、$f'(1)=4$、$f''(1)=6$，所以 $$g''(2)=-\\frac{6}{4^3}=-\\frac{3}{32}.$$ 这个结果仅验证通用公式，不能替代第4、9、14或18题的答案。",
      "originalAnswer": "",
      "errorReason": "本轮确认其学习历程为“曾经不会，现已理解”。原始二阶导提问及作答没有取得，不能断言用户当时一定漏乘了某个因子；链式因子是本轮复习重点。"
    }
  },
  "matcha-phase1-real-2026-11-14:linear-combination": {
    "title": "线性表示与线性组合",
    "question": "“线性组合”和“能被线性表示”分别是什么意思？它们和内积有什么区别？",
    "explanation": "线性组合就是给同一空间中的几个向量分别乘一个数，再相加。线性表示则是在问：指定的目标向量，能不能用这种方式得到。",
    "example": "取 $\\alpha=(1,2)$、$\\beta=(3,4)$。则 $$2\\alpha+3\\beta=(2,4)+(9,12)=(11,16).$$ 所以 $(11,16)$ 能由这两个向量线性表示，即使它不是原来的某一个向量。",
    "derivation": "将向量按列排成 $M=(\\alpha_1,\\ldots,\\alpha_m)$，寻找系数就等价于求解 $$Mc=v.$$ 同一套系数必须让每个分量都相等。内积 $\\alpha\\cdot\\beta=11$ 是一个数；上面的线性组合 $(11,16)$ 是向量。表示是否唯一，还要看原向量组是否线性无关。",
    "exercise": "求 $3(1,2)-(3,4)$，并判断所得结果是向量还是内积。",
    "answer": "结果为 $(0,2)$，是向量。这是两个向量的线性组合，不是内积。",
    "original": {
      "title": "线性表示与线性组合（知识盲区）",
      "statement": "知识点归纳：线性组合是一种“数乘后相加”的运算；线性表示说明某个目标向量能由给定向量的这种组合得到。用户原始对话明确表达过看不懂线性组合，后续表示理解。",
      "analysis": "一、设 $\\alpha_1,\\ldots,\\alpha_m$ 属于同一个向量空间。对标量 $c_1,\\ldots,c_m$，$$c_1\\alpha_1+\\cdots+c_m\\alpha_m$$ 叫线性组合，结果仍是向量。\n\n二、若给定目标 $\\beta$，存在一组共同的系数使 $$\\beta=c_1\\alpha_1+\\cdots+c_m\\alpha_m,$$ 就说 $\\beta$ 能由这组向量线性表示。每个分量必须使用同一套系数，不能在不同分量临时换系数。\n\n三、取当时助手讲解中的算例：$\\alpha=(1,2)$、$\\gamma=(3,4)$，则 $$2\\alpha+3\\gamma=(2,4)+(9,12)=(11,16).$$ 因此 $(11,16)$ 能由这两个向量表示；不要求它本来就是其中某一个向量。\n\n四、与内积区分。实向量内积 $\\alpha\\cdot\\gamma=1\\cdot3+2\\cdot4=11$ 是一个数，而上面的线性组合是向量。线性组合中是标量乘向量，不是把两个向量按内积相乘。\n\n五、写成矩阵形式。把列向量排列成 $M=(\\alpha_1,\\ldots,\\alpha_m)$，线性表示等价于方程 $Mc=\\beta$ 有解。系数是否唯一还需检查原向量组是否线性无关，不能一概认为表示唯一。",
      "originalAnswer": "",
      "errorReason": "可确认的困惑原话见来源证据：“主要是什么线性组合，A是K的什么行线性组合什么的完全看不懂喵”。这是概念理解困难，不是已知的数值运算错误。"
    }
  },
  "matcha-phase1-real-2026-11-14:max-independent": {
    "title": "最大线性无关组",
    "question": "怎样判断一个向量该“加入”还是“跳过”？为什么选出一组无关向量还不够？",
    "explanation": "从原向量组中选出的向量要同时满足两点：彼此线性无关，并且能表示原组中的所有向量。满足这两点，才是原组的一个最大线性无关组。",
    "example": "设 $\\beta_1=(1,1,0)^T$、$\\beta_2=(1,0,1)^T$、$\\beta_3=(2,1,1)^T$。因为 $$\\beta_3=\\beta_1+\\beta_2,$$ 已选前两个后，可以跳过第三个。",
    "derivation": "再看 $\\beta_4=(0,1,1)^T$。若它能由前两个表示，必须有 $$c+d=0,\\quad c=1,\\quad d=1.$$ 后两式与第一式矛盾，因此需要加入 $\\beta_4$。三列 $[\\beta_1\\ \\beta_2\\ \\beta_4]$ 的行列式为 $-2\\ne0$，三者无关；又能表示 $\\beta_3$，所以它们构成最大线性无关组。",
    "exercise": "如果原组再增加 $\\beta_5=2\\beta_1-\\beta_2$，是否需要把它加入？原组的秩是否改变？",
    "answer": "不需要加入，它能由已选向量表示。最大无关组仍有3个向量，秩仍为3。",
    "original": {
      "title": "最大线性无关组（知识盲区与练习经历）",
      "statement": "知识点：从原向量组中选出线性无关的一组，使原组每个向量都能由它表示。可读对话保留了用户对“跳过”和“加入”的实际判断。",
      "analysis": "一、最大线性无关组必须从原向量组中选取，且选中的向量线性无关。还必须能表示原组所有向量，不能只找到任意一个无关子组就结束。\n\n二、依次检查原向量。若当前向量能由已选向量表示，跳过；若不能表示，加入后仍然线性无关。零向量应跳过。\n\n三、当时助手给出的教学向量为 $$\\beta_1=(1,1,0)^T,\\quad\\beta_2=(1,0,1)^T,\\quad\\beta_3=(2,1,1)^T.$$ 前两者线性无关，因为 $c\\beta_1+d\\beta_2=0$ 给出 $c=d=0$；而 $\\beta_3=\\beta_1+\\beta_2$，所以可跳过第三个。\n\n四、再加入教学向量 $\\beta_4=(0,1,1)^T$。若 $\\beta_4=c\\beta_1+d\\beta_2$，分量比较要求 $$c+d=0,\\qquad c=1,\\qquad d=1,$$ 矛盾，因此加入 $\\beta_4$。列矩阵 $[\\beta_1\\ \\beta_2\\ \\beta_4]$ 的行列式为 $-2\\ne0$，也独立验证了三者无关。\n\n五、所以这四个教学向量的一组最大线性无关组是 $\\{\\beta_1,\\beta_2,\\beta_4\\}$，秩为 3。无关组的具体选法可不同，但个数相同。原始作答中的 alpha 向量缺坐标，不能用这组 beta 向量替代原题。",
      "originalAnswer": "跳过，α6＝2α1+3α2+4α5",
      "errorReason": "已有证据显示用户能用“可由已选向量表示则跳过”的理由回答练习。未取得更早的原始困惑，不能编写具体做错过程；当前保留为正在巩固的知识盲区记录。"
    }
  },
  "matcha-phase1-real-2026-11-14:vector-rank": {
    "title": "向量组的秩",
    "question": "为什么6个向量的秩可能只有2？向量维数、向量个数和秩怎样区分？",
    "explanation": "秩是最大线性无关组所含向量的个数，不是直接数原组中有多少个向量。维数 n 是每个向量有几个分量，个数 m 是原组有几个向量，秩 r 是最多能选出几个无关向量。",
    "example": "某组有6个向量，一个最大线性无关组只有2个向量，秩就是2。4个三维向量的秩为3时，因为3小于4，原向量组线性相关。",
    "derivation": "选出的向量个数不能超过原组个数，也不能超过向量空间维数，因此 $$0\\le r\\le\\min(n,m).$$ 若 $r=m$，原组线性无关；若 $r<m$，原组线性相关。全零向量组的秩为0，维数只给出上界，不能断言秩一定等于维数。",
    "exercise": "3个五维向量有没有可能线性无关？5个三维向量是否一定相关？",
    "answer": "前者可能无关，具体要看向量本身；后者一定相关，因为秩最多为3，小于向量个数5。",
    "original": {
      "title": "向量组的秩（知识盲区与练习经历）",
      "statement": "知识点：秩是最大线性无关组所含的向量个数。对话中的实际练习包括“6个向量，最大无关组含2个，秩是多少”和“4个三维向量，秩为3，是否相关”。",
      "analysis": "一、把三个数分开：$n$ 是每个向量的分量数，$m$ 是原组向量个数，$r$ 是最大线性无关组的向量个数。因此 $$0\\le r\\le\\min(n,m).$$ 全零向量组的秩为 0。\n\n二、6个向量的一个最大线性无关组含2个向量，按定义秩就是2，不是6。用户原答“2”对应这道概念判断。\n\n三、对含 $m$ 个向量的非空组，$r=m$ 表示原组线性无关，$r<m$ 表示线性相关。4个三维向量且 $r=3$ 时，$3<4$，所以相关；用户后续回答“相关”与此吻合。\n\n四、维数只给上界。5个三维向量一定相关，秩最多3，但可能为0、1、2或3，不能说一定为3。3个五维向量则可能无关，是否无关仍取决于具体向量。\n\n五、计算具体秩时，可将向量按列组成矩阵并行化简，数主元；若要选择原组的最大无关组，应对应回原矩阵的主元列，不能把化简后的向量误当作原组向量。",
      "originalAnswer": "2",
      "errorReason": "用户对第一问回答“2”，后续对第二问回答“相关”，均与概念一致。可确认已完成基础判断；不能仅据两次回答宣称整个秩知识点完全掌握，保留“学习中”并安排巩固。"
    }
  },
  "matcha-phase1-real-2026-11-14:row-combination": {
    "title": "行向量的线性组合",
    "question": "在 A=BK 中，哪些数是系数，哪些行是参与线性组合的向量？",
    "explanation": "从行的角度看，B 的第 i 行提供系数，K 的各行提供参与组合的向量，得到 A 的第 i 行。这和普通“行乘列”的矩阵乘法是同一件事。",
    "example": "取 $$B=\\begin{pmatrix}2&3\\\\4&5\\end{pmatrix},\\quad K=\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}.$$ A 的第一行为 $2(1,2)+3(3,4)=(11,16)$；第二行为 $4(1,2)+5(3,4)=(19,28)$。",
    "derivation": "若 $B$ 是 $m\\times r$、$K$ 是 $r\\times n$ 矩阵，按乘法定义逐个分量合并，可得 $$A_{i,:}=\\sum_{j=1}^{r}b_{ij}K_{j,:}.$$ 因此 $$BK=\\begin{pmatrix}11&16\\\\19&28\\end{pmatrix}.$$ 从列看角色会互换：K 提供系数，B 提供列向量。",
    "exercise": "若 B 的某一行为 $(1,-1)$，K 不变，A 对应的行是什么？",
    "answer": "$1(1,2)-1(3,4)=(-2,-2)$。系数来自 B 的这一行，参与相减的两个向量来自 K 的两行。",
    "original": {
      "title": "行向量的线性组合（知识盲区）",
      "statement": "知识点归纳：在 A=BK 中，A 的第 i 行是 K 的各行按 B 的第 i 行系数形成的线性组合。用户曾直接总结 B 提供系数、K 提供参与线性组合的行。",
      "analysis": "一、先核对维度。若 $B$ 为 $m\\times r$ 矩阵，$K$ 为 $r\\times n$ 矩阵，则 $A=BK$ 为 $m\\times n$ 矩阵。\n\n二、固定第 $i$ 行，按每个分量的矩阵乘法定义，得到整行恒等式：$$A_{i,:}=\\sum_{j=1}^{r}b_{ij}K_{j,:}.$$ B 的第 i 行提供 r 个系数，K 的 r 行提供参与组合的向量。\n\n三、当时助手举例：$$B=\\begin{pmatrix}2&3\\\\4&5\\end{pmatrix},\\qquad K=\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}.$$ 第一行是 $$2(1,2)+3(3,4)=(11,16),$$ 第二行是 $$4(1,2)+5(3,4)=(19,28).$$ 因此 $$A=\\begin{pmatrix}11&16\\\\19&28\\end{pmatrix}.$$\n\n四、这种看法与普通行乘列完全一致：例如第一行第二列为 $2\\cdot2+3\\cdot4=16$。它没有定义新的矩阵乘法，只是把各分量的计算合并成整行的线性组合。\n\n五、从列看则是 $A_{:,k}=\\sum_{j=1}^{r}k_{jk}B_{:,j}$，此时 K 提供系数、B 提供列向量。行和列的角色不可交换。",
      "originalAnswer": "A吧，但是B的行只是提供线性系数对吧，有K的行来提供线性组合",
      "errorReason": "原始对话显示曾将行乘列算法、线性组合与内积混在一起理解；后续用户能够明确区分系数与向量。这里记录概念澄清经历，不编写数值错误作答。"
    }
  }
};
const administrative={
  "matcha-phase1-real-2026-11-14:calculus-2-3-4": {
    "statement": "学习经历：高数习题2-3第4题被列入待整理的错题。原始题干、题目图片和用户作答尚未取得；这里只登记学习经历，不还原题干。",
    "analysis": "核对步骤一：取得原题及教材版本、页码、章节、完整条件，确认题号所指的具体题目。仅凭“第4/9/14题”不能确定函数或数值。\n\n核对步骤二：分别登记已知量、待求量、定义域与可导条件；在原答恢复前，将 originalAnswer 保持为空。\n\n核对步骤三：重新独立求解，再与可取得的原答逐步对照。若题目使用导数定义，应核对函数增量与分母增量；若涉及复合函数，则逐层检查链式因子。这些是核对方法，不是已经查明的本题错因。\n\n核对步骤四：根据实际原式选用代回条件、等价变形或独立数值检验，记录正确结果及适用条件。当前缺原题，不能给出本题的完整解答或声称结果已验算。",
    "errorReason": "助手回顾将此项列为“做错”，但原始作答缺失，无法确定具体错因。不能据此断言漏乘系数、误用求导法则或算术出错。",
    "originalAnswer": ""
  },
  "matcha-phase1-real-2026-11-14:calculus-2-3-14": {
    "statement": "学习经历：高数习题2-3第14题被列入待整理的错题。原始题干、题目图片和用户作答尚未取得；这里只登记学习经历，不还原题干。",
    "analysis": "核对步骤一：取得原题及教材版本、页码、章节、完整条件，确认题号所指的具体题目。仅凭“第4/9/14题”不能确定函数或数值。\n\n核对步骤二：分别登记已知量、待求量、定义域与可导条件；在原答恢复前，将 originalAnswer 保持为空。\n\n核对步骤三：重新独立求解，再与可取得的原答逐步对照。若题目使用导数定义，应核对函数增量与分母增量；若涉及复合函数，则逐层检查链式因子。这些是核对方法，不是已经查明的本题错因。\n\n核对步骤四：根据实际原式选用代回条件、等价变形或独立数值检验，记录正确结果及适用条件。当前缺原题，不能给出本题的完整解答或声称结果已验算。",
    "errorReason": "助手回顾将此项列为“做错”，但原始作答缺失，无法确定具体错因。不能据此断言漏乘系数、误用求导法则或算术出错。",
    "originalAnswer": ""
  },
  "matcha-phase1-real-2026-11-14:calculus-2-4-9": {
    "statement": "学习经历：高数习题2-4第9题被列入待整理的错题。原始题干、题目图片和用户作答尚未取得；这里只登记学习经历，不还原题干。",
    "analysis": "核对步骤一：取得原题及教材版本、页码、章节、完整条件，确认题号所指的具体题目。仅凭“第4/9/14题”不能确定函数或数值。\n\n核对步骤二：分别登记已知量、待求量、定义域与可导条件；在原答恢复前，将 originalAnswer 保持为空。\n\n核对步骤三：重新独立求解，再与可取得的原答逐步对照。若题目使用导数定义，应核对函数增量与分母增量；若涉及复合函数，则逐层检查链式因子。这些是核对方法，不是已经查明的本题错因。\n\n核对步骤四：根据实际原式选用代回条件、等价变形或独立数值检验，记录正确结果及适用条件。当前缺原题，不能给出本题的完整解答或声称结果已验算。",
    "errorReason": "助手回顾将此项列为“做错”，但原始作答缺失，无法确定具体错因。不能据此断言漏乘系数、误用求导法则或算术出错。",
    "originalAnswer": ""
  },
  "matcha-phase1-real-2026-11-14:calculus-18": {
    "statement": "本轮用户确认要保存“高数第18题（正确解题记录）”。原题所在章节、具体题干、图片及解题过程尚未取得。",
    "analysis": "第一步：保留“正确解题经历”的记录类型；“已理解”依据本轮对正确解题经历的确认，并不表示原题计算已经重新核验。\n\n第二步：补齐教材、章节及原题。单独的“第18题”不能定位具体函数、条件或结果，也不能与其他练习的第18题合并。\n\n第三步：取得原解后独立复算，逐步检查条件、运算与结论；在此之前不填写原始作答、最终数值或具体推导。\n\n第四步：保存成功思路与可复用方法，再安排一次遮挡原解的独立重做。当前只是正确解题经历的正式记录，不是已经恢复的原题详解。",
    "errorReason": "本条记录一次正确解题经历，不应当作错题。没有已确认的错误原因；原始作答缺失，不能生成用户当时的正确解法。",
    "originalAnswer": ""
  },
  "matcha-phase1-real-2026-11-14:higher-derivative": {
    "statement": "学习主题：高阶导数递推证明。旧回顾提及第10题，但未取得原函数、要证明的递推式或原始作答。本卡先保存学习过程与通用证明框架。",
    "analysis": "一、先核对目标。取得原题后，写清 $y^{(n)}$ 的含义、$n$ 的起始范围、初值与可求导阶数。未取得原式前，不能写“原题递推式已经证明”。\n\n二、寻找低阶恒等式。若实际题目能够整理为 $P(x)y'(x)+Q(x)y(x)=R(x)$，可对这条恒等式继续求导。这里的 $P,Q,R$ 是通用占位符，不代表历史题目的函数。\n\n三、在函数具有所需阶导数时，用莱布尼茨公式：$$D^n(P y')=\\sum_{k=0}^{n}\\binom{n}{k}P^{(k)}y^{(n-k+1)},$$ $$D^n(Qy)=\\sum_{k=0}^{n}\\binom{n}{k}Q^{(k)}y^{(n-k)}.$$ 所以两式相加等于 $R^{(n)}$。本式是通用展开框架；须代入真实的 P、Q、R 才能得到具体递推。\n\n四、若使用数学归纳法，先验起始项，再明确假设对 n 成立。对假设式求导后，逐项检查乘积法则、二项系数和指标，再整理到 n+1 的目标式。\n\n五、用低阶值回代作交叉检验。当前只核查上述通用规则，没有确认历史第10题的递推关系或用户当时的证明。",
    "errorReason": "无法从可读历史确认当时具体卡在哪一步；不能给用户补写归纳假设、错误系数或失败证明。以下列出可核查的通用方法。",
    "originalAnswer": ""
  }
};
for(const [key,content] of Object.entries(microLessons)){
 if(lessons[key])Object.assign(lessons[key],content);
 else lessons[key]={...content,original:{title:'高阶导数递推证明（学习过程）',...administrative[key]}};
}
// Imported identities are data, never inherited object properties.
export function lessonFor(card){const l=Object.hasOwn(lessons,card.migrationKey)?lessons[card.migrationKey]:null;return l&&typeof l==='object'&&l.original&&typeof l.original.title==='string'?l:null;}
export function studyTitle(card){const l=lessonFor(card);return l&&card.title===l.original.title?l.title:card.title;}
export function userExplanation(card){const l=lessonFor(card);if(!l)return card.analysis;const current=card.analysis||'',original=l.original.analysis;if(current===original)return '';return current.startsWith(original)?current.slice(original.length).trim():current;}
export function studyContentValue(card,key){const old=Object.hasOwn(administrative,card.migrationKey)?administrative[card.migrationKey][key]:undefined,current=card[key]||'';if(old===undefined)return current;if(current===old)return '';return old&&current.startsWith(old)?current.slice(old.length).trim():current;}

// Eligibility uses content provenance, not the position/length of saved notices.
// Raw user fields remain intact for editing, export and historical archives.
const materialKey=s=>String(s??'').normalize('NFKC').replace(/[\p{P}\p{Z}\p{C}\s]/gu,'');
const administrativeFragments=[...new Set(Object.values(administrative).flatMap(fields=>Object.values(fields).flatMap(s=>[s,...s.split(/\n+|(?<=[。；;])/u)] )).map(materialKey).filter(Boolean))].sort((a,b)=>b.length-a.length);
const administrativePatterns=administrativeFragments.map(fragment=>new RegExp([...fragment].map(c=>c.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('[\\p{P}\\p{Z}\\p{C}\\s]*'),'gu'));
const missingNotices=['原题待补全','完整推导待核验','请先补充原题和解题步骤','尚未取得原题','暂无解析','待补原题','待补解析','缺少原题','缺少解析','缺少原始材料','原题尚未取得','解析尚未取得'].map(materialKey);
// A whole clause made solely of material labels/retrieval instructions is not
// material. Longest-token scanning avoids ambiguous regex backtracking, and
// leaves any real suffix/formula intact instead of deleting a matched prefix.
const noticeWords=['原题','题目','题干','图片','解析','解答','解题过程','解题步骤','推导','作答','答案','材料','资料','说明','内容','教材','信息','补全','补充','补齐','补写','补','完善','录入','填写','输入','上传','提供','取得','获取','保存','整理','核对','核验','复算','完成','求解','验算','计算','待','暂缺','尚缺','缺少','缺失','暂无','尚无','没有','还没有','还没','尚未','暂未','仍未','未能','未','未知','不明','需','需要','仍需','尚需','有待','尚待','等待','后补','稍后','以后再','目前','当前','暂时','无法','不能','尚不能','原始','完整','清晰','详细','逐步','真实','相关','的','和','与','及','先','请','后再','后','这里','无','略','待定'].sort((a,b)=>b.length-a.length);
function noticeOnly(clause,words=noticeWords){if(!clause)return true;let offset=0;while(offset<clause.length){const word=words.find(w=>clause.startsWith(w,offset));if(!word)return false;offset+=word.length;}return true;}
export function materialRemainder(text){let remaining=String(text??'').split(/[。；;，,\n]/u).map(materialKey).filter(s=>!noticeOnly(s)).join('');for(const notice of [...administrativeFragments,...missingNotices])remaining=remaining.split(notice).join('');return remaining;}
const materialNoticeWords=[...noticeWords,'找回','找到','找','回来','恢复','遗失','丢失','占位','placeholder','仅作记录','仅有','只有','题号','编号','具体','要求','空着','补好','正在','寻找','查找','中','不可用','不完整','以后','日后','后续','为','作','了','再','还'].sort((a,b)=>b.length-a.length);
const materialLabels=['解题步骤','解题过程','原始题干','原始题目','原始解析','具体内容','原题','题干','题目','解析','解答','推导','材料','资料','内容','要求'];
const noticePrefixes=['目前','当前','现在','暂时','仍然','正在','内容','要求','材料','原始','完整','详细','的','还','暂','尚','仍','先'];

// Availability is a relation between a material label and a missing/retrieval
// state, in either word order. Check it before accepting any other clause so
// a formula or a short suffix cannot override an explicit missing assertion.
// Known administrative history is removed first, as before; raw fields are
// never rewritten. Ordinary mathematical negatives have no such relation.
const availabilitySubject='(?:原始题干|原始题目|原始解析|解题步骤|解题过程|原始材料|原题|题干|题目|解析|解答|推导|答案|材料|资料)';
const availabilityGap='(?:(?:早(?:就|已(?:经)?)|一直|先前|此前|之前|当时|到现在|已经|目前|当前|现在|暂时|仍然|至今|再也|我们|本题|该题|这题|原始|具体|内容|相关|所需|的|是|也|都|均|已|还|仍|尚|暂|被|我|你|他|她|人|并|就)){0,10}';
const unavailableState='(?:遗失|丢失|散失|遗落|弄丢|丢了|不见了|找不(?:到|着|回)|去向不明|缺少|缺失|暂缺|尚缺|暂无|尚无|没有了|没了|不在了|不可用|不完整|空着|待(?:恢复|找回)|正在寻找中|还没补好|(?:已(?:经)?|早就)(?:被(?:我|我们|人)?)?删除|(?:被(?:我|我们|人)?)?删除了|(?:尚未|暂未|仍未|还没有|还没|没有|未能|没能|没法|未|没|无法|不能|尚不能)(?:取得|获取|获得|拿到|找到|找着|找回|寻回|恢复|保存|保留(?=下来|(?:完整)?(?:原文|资料|材料|备份|记录)|$)|存下|存档|留存|提供|补全|补齐))';
const missingAvailability=new RegExp(`${availabilitySubject}${availabilityGap}${unavailableState}|${unavailableState}(?:(?:下来|的是|就是|恰好|正是|其实|的|是|了|为|本题|该题|这题|原始|所需|相关)){0,10}${availabilitySubject}`,'u');
const bareUnavailability=new RegExp(`^${availabilityGap}${unavailableState}(?:了|的|下来)?$`,'u');

// Validate a temporary copy clause by clause. Symbols cannot disguise missing
// material, and neither a question nor an image supplies the explanation.
// Explicit completion remains the user's confirmation, not automatic math QA.
export function hasStudyMaterial(text){
 let normalized=String(text??'').normalize('NFKC').replace(/[(【\[][^()【】\[\]\n]*(?:占位|仅作记录|placeholder)[^()【】\[\]\n]*[)】\]]/giu,'');
 // Remove complete known notices before splitting their punctuation; otherwise
 // a fragment such as a numbered administrative heading could look like input.
 for(const pattern of administrativePatterns)normalized=normalized.replace(pattern,'');
 // Availability labels and states may span punctuation or line breaks.
 const availabilityText=materialKey(normalized).replace(/[^\p{L}\p{N}]/gu,'');
 if(missingAvailability.test(availabilityText))return false;
 const clauses=normalized.split(/[。；;，,\n:：]/u);
 if(clauses.some(clause=>{const words=materialKey(clause).replace(/[^\p{L}\p{N}]/gu,'');return missingAvailability.test(words)||bareUnavailability.test(words);}))return false;
 return clauses.some(clause=>{
  const candidate=materialRemainder(clause),words=candidate.replace(/[^\p{L}\p{N}]/gu,'');
  if(!words||noticeOnly(words,materialNoticeWords))return false;
  if(/占位(?!符)|placeholder|仅作记录/iu.test(words))return false;
  const label=materialLabels.find(word=>words.startsWith(word));
  if(label){
   let tail=words.slice(label.length),prefix;
   while((prefix=noticePrefixes.find(word=>tail.startsWith(word))))tail=tail.slice(prefix.length);
   if(/^(?:未|没有|没|无法|不能|找不到|找不回|不明|未知|遗失|丢失|缺|无|空着|待|等待|寻找|查找|不可用|不完整|仅有题号|只有题号)/u.test(tail))return false;
  }
  return true;
 });
}

export function userField(card,key){const l=lessonFor(card);if(!l)return card[key]||'';const current=card[key]||'',original=l.original[key]||'';if(current===original)return '';return original&&current.startsWith(original)?current.slice(original.length).trim():current;}
