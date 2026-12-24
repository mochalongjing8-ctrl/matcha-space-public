// Phase 3 纯逻辑模块：讲义例题转存拆卡与学习记录→知识点只读推荐（零 DOM / IndexedDB 依赖）。
import { builtinSubjectIdForCardSubject } from './model.js';

const SUBJECT_ID_TO_CARD = Object.assign(Object.create(null), {
  'subject-calculus': '高等数学',
  'subject-linear-algebra': '线性代数',
  'subject-c': 'C语言',
  'subject-other': '其他'
});

const STOP_WORDS = new Set([
  '计算', '已知', '下列', '证明', '问题', '正确', '答案', '结果', '思路', '方法',
  '例题', '典型', '解析', '分步', '讨论', '关于', '以及', '或者', '如果', '那么',
  '其中', '基本', '常用', '概念', '性质', '定义', '定理', '法则', '公式', '应用',
  '关系', '理解', '掌握', '第一', '第二', '一个', '一种', '进行', '通过', '使用',
  '利用', '如何', '为什么', '什么', '哪些', '情况', '条件', '结论', '步骤', '过程',
  '提醒', '注意', '易错', '对比', '其他', '记录', '题目', '完整', '阶段', '学习'
]);

const own = (obj, key) => Object.hasOwn(obj, key);

/**
 * 将知识网络学科 ID 映射为第一阶段卡片 SUBJECTS 允许值，兼容自定义学科兜底为「其他」。
 */
export function cardSubjectForKnowledgeSubject(subjectId) {
  if (typeof subjectId !== 'string') return '其他';
  return own(SUBJECT_ID_TO_CARD, subjectId) ? SUBJECT_ID_TO_CARD[subjectId] : '其他';
}

/**
 * 按完整 $...$ / $$...$$ 公式与 `...` 代码块边界安全裁剪标题，避免破坏 KaTeX 渲染。
 */
export function safeTruncateRichTitle(text, maxLen = 100) {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (clean.length <= maxLen) return clean;
  const chunks = clean.split(/(\$\$[\s\S]*?\$\$|\$[^\n$]+\$|`[^`\n]+`)/g);
  let acc = '';
  for (const ch of chunks) {
    if (!ch) continue;
    if (acc.length + ch.length <= maxLen) {
      acc += ch;
    } else if (!ch.startsWith('$') && !ch.startsWith('`') && acc.length < maxLen - 8) {
      acc += ch.slice(0, maxLen - 8 - acc.length);
      break;
    } else {
      break;
    }
  }
  const trimmed = acc.trim();
  if (!trimmed) {
    // 极端情况首段即超大公式：去掉外层定界保留纯文本头，防止半截 $ 报错
    return clean.replace(/\$/g, '').slice(0, maxLen - 1).trim() + '…';
  }
  return trimmed.length < clean.length ? `${trimmed}…` : trimmed;
}

/**
 * 将讲义典型例题拆分为 `#editor` 预填对象（默认 `knowledge_gap` / `complete`，保留公式与原文出处）。
 */
export function splitExampleForCard(exampleText, node = null, idx = 0, meta = {}) {
  const raw = String(exampleText ?? '').trim();
  const nodeName = String(node?.name ?? '').trim();
  const sectionName = String(meta?.sectionName ?? '').trim();
  const subject = meta?.subjectName && ['高等数学', '线性代数', 'C语言', '其他'].includes(meta.subjectName)
    ? meta.subjectName
    : cardSubjectForKnowledgeSubject(node?.subjectId);

  // 匹配分步解析边界，支持【分步解析】、【解析】、【解答】、**解析**、**解答**、解：、解析：等常见写法
  const splitMatch = raw.match(/(?:^|\n)\s*(?:【(?:分步)?解[析答]】|\*{2}(?:分步)?解[析答]?\*{2}\s*[:：]?|(?:分步)?解[析答]\s*[:：]|思路分析\s*[:：])/);
  let statementPart = raw;
  let analysisPart = '';
  if (splitMatch && typeof splitMatch.index === 'number') {
    statementPart = raw.slice(0, splitMatch.index).trim();
    analysisPart = raw.slice(splitMatch.index).trim();
  }

  // 若题干为空（极端情形整段都在解析标记后），回退使用原文以免违反完备性校验
  if (!statementPart) statementPart = raw;
  statementPart = statementPart.replace(/^【例题\s*\d*】\s*/i, '').trim();

  // 解析段落中若无显式分步内容，保留温和提示供用户补充而不编造推导
  if (!analysisPart) {
    analysisPart = nodeName
      ? `（来自知识点「${nodeName}」例题原文，可在下方补充个人分步推导思路）`
      : '（来自讲义例题原文，可在下方补充个人分步推导思路）';
  }

  const firstLine = statementPart.split(/\r?\n/).find(l => l.trim()) || statementPart;
  const fallbackTitle = nodeName
    ? `${nodeName} · 例题 ${idx + 1}`
    : `讲义例题 ${idx + 1}`;
  const rawTitle = safeTruncateRichTitle(firstLine, 96) || fallbackTitle;
  const title = (nodeName && !rawTitle.includes(nodeName) && rawTitle.length + nodeName.length + 3 <= 120)
    ? `${rawTitle}（${nodeName}）`
    : rawTitle;

  const sourceParts = [];
  if (nodeName) sourceParts.push(`自学讲义：${nodeName}`);
  else sourceParts.push('自学讲义例题');
  if (sectionName) sourceParts.push(sectionName);

  return {
    subject,
    title: title.slice(0, 200),
    chapter: sectionName.slice(0, 200),
    statement: statementPart,
    analysis: analysisPart,
    source: sourceParts.join(' · ').slice(0, 900),
    knowledgePoints: nodeName ? [nodeName.slice(0, 120)] : [],
    recordType: 'knowledge_gap',
    contentStatus: 'complete',
    autoLinkNodeId: node?.id || null,
    autoLinkNodeName: nodeName
  };
}

/** 提取中英文有意义检索词片，兼顾数学名词、算法概念与 C 关键字/标识符。 */
function extractTerms(text) {
  const src = String(text ?? '')
    .replace(/\$\$[\s\S]*?\$\$|\$[^\n$]+\$/g, ' ')
    .replace(/[`#*【】()（）[\]{}<>.,;:!?，。；：！？、/\\+=~^|&"'\r\n\t]/g, ' ');
  const out = new Set();

  // 英文/C语言标识符（长度 >= 2）
  const enTokens = src.match(/[a-zA-Z_][a-zA-Z0-9_]{1,30}/g) || [];
  for (const t of enTokens) {
    const low = t.toLowerCase();
    if (low.length >= 2 && !STOP_WORDS.has(low)) out.add(low);
  }

  // 中文连续片段 + 2~4 字核心词窗
  const zhRuns = src.match(/[\u4e00-\u9fa5]{2,}/g) || [];
  for (const run of zhRuns) {
    const clean = run.replace(/的|与|和|及|在|对|由|用|求|是|为/g, ' ').trim();
    for (const seg of clean.split(/\s+/)) {
      if (seg.length < 2) continue;
      if (seg.length <= 8 && !STOP_WORDS.has(seg)) out.add(seg);
      for (let len = 2; len <= Math.min(4, seg.length); len++) {
        for (let i = 0; i <= seg.length - len; i++) {
          const sub = seg.slice(i, i + len);
          if (!STOP_WORDS.has(sub)) out.add(sub);
        }
      }
    }
  }
  return out;
}

/** 拆分知识点标题中的子短语（按“与/和/、/及”等分拆）。 */
function splitConceptPhrases(name) {
  return String(name ?? '')
    .split(/[与和及、，,：:；;/（）()]+/)
    .map(s => s.trim())
    .filter(s => s.length >= 2 && !STOP_WORDS.has(s));
}

/**
 * 基于学习记录文本与所属学科，只读推荐 Top-N 候选未关联知识点（不改写原卡片）。
 */
export function recommendNodesForCard(card, effectiveState, alreadyLinkedIds = [], limit = 3) {
  if (!card || !effectiveState || !Array.isArray(effectiveState.knowledgeNodes)) return [];
  const linkedSet = alreadyLinkedIds instanceof Set ? alreadyLinkedIds : new Set(alreadyLinkedIds || []);
  const cardSubjId = builtinSubjectIdForCardSubject(card.subject) || null;
  const subjMap = new Map((effectiveState.subjects || []).map(s => [s.id, s]));

  const strongTextRaw = [
    card.title || '',
    card.chapter || '',
    ...(Array.isArray(card.knowledgePoints) ? card.knowledgePoints : []),
    ...(Array.isArray(card.prerequisites) ? card.prerequisites : [])
  ].join(' ');
  const weakTextRaw = [card.statement || '', card.analysis || ''].join(' ');
  const combinedRawLower = `${strongTextRaw} ${weakTextRaw}`.toLowerCase();

  const strongTerms = extractTerms(strongTextRaw);
  const weakTerms = extractTerms(weakTextRaw);

  const scored = [];
  for (const node of effectiveState.knowledgeNodes) {
    if (!node || node.deleted || linkedSet.has(node.id)) continue;
    const isSameSubject = Boolean(cardSubjId && node.subjectId === cardSubjId);

    const nameLower = String(node.name || '').toLowerCase();
    const descLower = String(node.description || '').toLowerCase();
    const formulaLower = Array.isArray(node.formulas) ? node.formulas.join(' ').toLowerCase() : '';
    const methodLower = Array.isArray(node.methods) ? node.methods.join(' ').toLowerCase() : '';

    let textScore = 0;
    const matchedLabels = [];

    // 1. 强短语整块命中（如标题出现“拉格朗日中值定理”或“malloc”）
    const phrases = splitConceptPhrases(node.name);
    for (const ph of phrases) {
      const phLow = ph.toLowerCase();
      if (strongTextRaw.toLowerCase().includes(phLow)) {
        textScore += Math.min(48, 22 + ph.length * 4);
        if (!matchedLabels.includes(ph)) matchedLabels.push(ph);
      } else if (weakTextRaw.toLowerCase().includes(phLow)) {
        textScore += Math.min(30, 14 + ph.length * 2.5);
        if (!matchedLabels.includes(ph)) matchedLabels.push(ph);
      }
    }

    // 2. 强词片命中节点名称/简介/公式
    let strongNameHits = 0;
    let strongDetailHits = 0;
    for (const term of strongTerms) {
      if (term.length < 2) continue;
      const inName = nameLower.includes(term);
      const inDesc = !inName && (descLower.includes(term) || methodLower.includes(term));
      const inFormula = !inName && formulaLower.includes(term);
      if (inName && strongNameHits < 5) {
        strongNameHits++;
        textScore += term.length >= 3 ? 12 : 8;
        if (!matchedLabels.includes(term) && term.length >= 2) matchedLabels.push(term);
      } else if ((inDesc || inFormula) && strongDetailHits < 4) {
        strongDetailHits++;
        textScore += 5;
        if (!matchedLabels.includes(term) && term.length >= 2) matchedLabels.push(term);
      }
    }

    // 3. 题干/解析词片微弱补充
    let weakHits = 0;
    for (const term of weakTerms) {
      if (strongTerms.has(term)) continue;
      if ((nameLower.includes(term) || descLower.includes(term)) && weakHits < 4) {
        weakHits++;
        textScore += nameLower.includes(term) ? 6 : 2.5;
        if (!matchedLabels.includes(term) && matchedLabels.length < 3 && term.length >= 2) {
          matchedLabels.push(term);
        }
      }
    }

    // 必须有实质内容命中，绝不单纯因为同学科就推荐
    const minTextThreshold = isSameSubject ? 14 : 28;
    if (textScore < minTextThreshold) continue;

    // 防跨学科误撞（如名字太短且不在当前学科）：若节点整个完整名字被提到可豁免
    if (!isSameSubject && !combinedRawLower.includes(nameLower) && textScore < 32) continue;

    const totalScore = textScore + (isSameSubject ? 16 : 0);
    const hitPreview = matchedLabels
      .sort((a, b) => b.length - a.length)
      .slice(0, 3)
      .join('、');
    const subjName = subjMap.get(node.subjectId)?.name || '';
    const reason = isSameSubject
      ? `同学科 · 命中「${hitPreview}」`
      : `跨学科（${subjName}）· 命中「${hitPreview}」`;

    scored.push({
      node,
      score: Math.round(totalScore * 10) / 10,
      crossSubject: !isSameSubject,
      reason,
      matchedTerms: matchedLabels.slice(0, 4)
    });
  }

  scored.sort((a, b) =>
    b.score - a.score
    || Number(a.crossSubject) - Number(b.crossSubject)
    || (a.node.sortOrder ?? 0) - (b.node.sortOrder ?? 0)
    || a.node.name.localeCompare(b.node.name, 'zh-CN')
  );

  return scored.slice(0, Math.max(0, limit));
}
