// Phase 3 模块 A 纯逻辑单元测试：讲义例题拆卡预填、KaTeX 公式边界安全裁剪与只读推荐排序。
import test from 'node:test';
import assert from 'node:assert/strict';
import { validateCard, newCard } from '../public/src/core.js';
import { createBuiltinSubjects, emptyKnowledgeState, normalizeKnowledgeEntity } from '../public/src/knowledge/model.js';
import { effectiveKnowledgeState } from '../public/src/knowledge/relations.js';
import {
  cardSubjectForKnowledgeSubject,
  recommendNodesForCard,
  safeTruncateRichTitle,
  splitExampleForCard
} from '../public/src/knowledge/recommend.js';

const NOW = '2026-11-22T09:00:00.000Z';

function buildFixtureState() {
  const s = emptyKnowledgeState();
  s.subjects = createBuiltinSubjects(NOW);
  s.subjects.push(normalizeKnowledgeEntity('subjects', {
    id: 'subj-custom-ds',
    name: '数据结构',
    sortOrder: 4,
    builtinKey: null,
    createdAt: NOW,
    updatedAt: NOW
  }));
  s.knowledgeNodes = [
    normalizeKnowledgeEntity('knowledgeNodes', {
      id: 'kn-lhopital',
      subjectId: 'subject-calculus',
      name: '洛必达法则',
      description: '求解 0/0 与 ∞/∞ 型未定式极限的关键法则',
      formulas: ['\\lim_{x\\to a}\\frac{f(x)}{g(x)}=\\lim_{x\\to a}\\frac{f\'(x)}{g\'(x)}'],
      examples: [
        '【例题 1】计算未定式极限 $\\lim_{x\\to 0}\\frac{\\sin x - x}{x^3}$。\n【分步解析】\n1) 判定为 $0/0$ 型。\n2) 分子分母同时求导两次后利用等价无穷小代换。\n【结论】极限为 $-\\frac{1}{6}$。'
      ],
      sortOrder: 1,
      createdAt: NOW,
      updatedAt: NOW
    }),
    normalizeKnowledgeEntity('knowledgeNodes', {
      id: 'kn-rolle-mvt',
      subjectId: 'subject-calculus',
      name: '罗尔定理与拉格朗日中值定理',
      description: '微分中值定理证明等式与不等式的核心框架',
      sortOrder: 2,
      createdAt: NOW,
      updatedAt: NOW
    }),
    normalizeKnowledgeEntity('knowledgeNodes', {
      id: 'kn-c-pointer',
      subjectId: 'subject-c',
      name: '指针运算与动态内存 malloc',
      description: '指针偏移、野指针防护与 malloc/free 配对释放',
      sortOrder: 3,
      createdAt: NOW,
      updatedAt: NOW
    }),
    normalizeKnowledgeEntity('knowledgeNodes', {
      id: 'kn-matrix-rank',
      subjectId: 'subject-linear-algebra',
      name: '矩阵的秩与初等变换',
      description: '阶梯形矩阵与向量组极大线性无关组',
      sortOrder: 4,
      createdAt: NOW,
      updatedAt: NOW
    }),
    normalizeKnowledgeEntity('knowledgeNodes', {
      id: 'kn-custom-tree',
      subjectId: 'subj-custom-ds',
      name: '二叉树层序遍历',
      description: '使用队列实现的广度优先遍历',
      examples: ['给定二叉树根节点 root，写出广度优先遍历输出顺序。\n【解答】利用队列依次出队并入队左右孩子。'],
      sortOrder: 5,
      createdAt: NOW,
      updatedAt: NOW
    })
  ];
  return effectiveKnowledgeState(s, { cards: [] });
}

test('cardSubjectForKnowledgeSubject 与 splitExampleForCard 准确拆分并默认 knowledge_gap 且通过 validateCard', () => {
  assert.equal(cardSubjectForKnowledgeSubject('subject-calculus'), '高等数学');
  assert.equal(cardSubjectForKnowledgeSubject('subject-linear-algebra'), '线性代数');
  assert.equal(cardSubjectForKnowledgeSubject('subject-c'), 'C语言');
  assert.equal(cardSubjectForKnowledgeSubject('subj-unknown'), '其他');

  const eff = buildFixtureState();
  const node = eff.knowledgeNodes.find(n => n.id === 'kn-lhopital');
  const preset = splitExampleForCard(node.examples[0], node, 0, {
    sectionName: '高等数学（第八版）· 3-2 洛必达法则'
  });

  assert.equal(preset.subject, '高等数学');
  assert.equal(preset.recordType, 'knowledge_gap');
  assert.equal(preset.contentStatus, 'complete');
  assert.equal(preset.autoLinkNodeId, 'kn-lhopital');
  assert.match(preset.statement, /\\sin x - x/);
  assert.doesNotMatch(preset.statement, /【分步解析】/);
  assert.match(preset.analysis, /【分步解析】/);
  assert.match(preset.source, /自学讲义：洛必达法则/);
  assert.deepEqual(preset.knowledgePoints, ['洛必达法则']);

  // 验证合并入 newCard 后 100% 满足第一阶段 validateCard
  const card = newCard({
    subject: preset.subject,
    title: preset.title,
    chapter: preset.chapter,
    statement: preset.statement,
    analysis: preset.analysis,
    source: preset.source,
    knowledgePoints: preset.knowledgePoints,
    recordType: preset.recordType,
    contentStatus: preset.contentStatus
  });
  assert.doesNotThrow(() => validateCard(card));

  // 自定义学科节点转存自动回退为 SUBJECTS 允许的「其他」，确保同样通过 validateCard
  const customNode = eff.knowledgeNodes.find(n => n.id === 'kn-custom-tree');
  const customPreset = splitExampleForCard(customNode.examples[0], customNode, 0, { subjectName: '数据结构' });
  assert.equal(customPreset.subject, '其他');
  const customCard = newCard({
    subject: customPreset.subject,
    title: customPreset.title,
    statement: customPreset.statement,
    analysis: customPreset.analysis,
    source: customPreset.source,
    recordType: customPreset.recordType,
    contentStatus: customPreset.contentStatus
  });
  assert.doesNotThrow(() => validateCard(customCard));
});

test('safeTruncateRichTitle 在超长含公式标题下不会从 $...$ 中间切开破坏成对定界符', () => {
  const richLine = '求下列未定式极限 $\\lim_{x\\to 0}\\frac{e^x-1-x-\\frac{1}{2}x^2}{\\sin^3 x}$ 与高阶无穷小阶数并在邻域讨论符号变化情况以及可微性判定';
  const truncated = safeTruncateRichTitle(richLine, 48);
  const singleDollars = (truncated.match(/\$/g) || []).length;
  assert.equal(singleDollars % 2, 0, `裁剪后成对 $ 定界符数量必须为偶数：${truncated}`);
});

test('recommendNodesForCard 同学科优先命中排序、过滤已关联节点且无匹配时不乱推荐', () => {
  const eff = buildFixtureState();

  // 1. 高等数学题干命中拉格朗日中值定理
  const calcCard = newCard({
    subject: '高等数学',
    title: '证明存在一点满足中值等式',
    statement: '利用拉格朗日中值定理构造辅助函数证明该不等式。',
    knowledgePoints: ['中值定理']
  });
  const rec1 = recommendNodesForCard(calcCard, eff, [], 3);
  assert.ok(rec1.length >= 1);
  assert.equal(rec1[0].node.id, 'kn-rolle-mvt');
  assert.equal(rec1[0].crossSubject, false);
  assert.match(rec1[0].reason, /同学科/);

  // 2. 排除已关联节点后不再重复出现
  const recExcluded = recommendNodesForCard(calcCard, eff, ['kn-rolle-mvt'], 3);
  assert.equal(recExcluded.some(x => x.node.id === 'kn-rolle-mvt'), false);

  // 3. C 语言动态内存卡片精准命中 malloc 节点
  const cCard = newCard({
    subject: 'C语言',
    title: '动态数组申请后内存泄漏排查',
    statement: '函数内部调用 malloc 分配结构体空间后忘记释放导致泄漏。'
  });
  const recC = recommendNodesForCard(cCard, eff, [], 3);
  assert.equal(recC[0].node.id, 'kn-c-pointer');

  // 4. 完全不相关文本（即便同属高等数学）返回空，绝不硬凑推荐
  const unrelatedCard = newCard({
    subject: '高等数学',
    title: '日常英语单词背诵备忘',
    statement: '今日复习了二十个托福词汇与听力笔记。'
  });
  const recNone = recommendNodesForCard(unrelatedCard, eff, [], 3);
  assert.equal(recNone.length, 0);
});
