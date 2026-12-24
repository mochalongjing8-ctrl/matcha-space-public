// Phase 2.3 五级掌握状态纯评估引擎、前置知识检查与薄弱诊断（零 DOM / IndexedDB 依赖）。
// 严守：仅基于透明规则分析；绝不改写第一阶段卡片，绝不将待整理/第18题/回收站记录算作有效掌握或薄弱告警。
import { canReview, normalizeCard, organizeRecord } from '../core.js';
import { MASTERY_LEVELS } from './model.js';

export { MASTERY_LEVELS };

export const DEFAULT_MASTERY_WINDOW_DAYS = 30;
export const MASTERY_DISCLAIMER = '基于透明本地规则评估（无 AI 黑盒评分）；掌握状态仅为学习辅助参考，不是数学或编程能力的客观证明。';

export const MASTERY_META = Object.freeze({
  unlearned: Object.freeze({ level: 'unlearned', symbol: '○', label: '未学习', shortLabel: '未学', rank: 0 }),
  learning: Object.freeze({ level: 'learning', symbol: '◔', label: '学习中', shortLabel: '学习中', rank: 1 }),
  needs_review: Object.freeze({ level: 'needs_review', symbol: '▲', label: '待巩固', shortLabel: '待巩固', rank: 2 }),
  basic: Object.freeze({ level: 'basic', symbol: '◑', label: '基本掌握', shortLabel: '基本掌握', rank: 3 }),
  proficient: Object.freeze({ level: 'proficient', symbol: '●', label: '熟练掌握', shortLabel: '熟练掌握', rank: 4 })
});

export const EVIDENCE_STATUS_META = Object.freeze({
  insufficient: Object.freeze({ status: 'insufficient', label: '证据不足' }),
  limited: Object.freeze({ status: 'limited', label: '样本有限' }),
  sufficient: Object.freeze({ status: 'sufficient', label: '证据充足' })
});

const DAY_MS = 86400000;
const CONFIRMED_Q18_KEY = 'matcha-phase1-real-2026-11-14:calculus-18';
const defaultToday = () => new Date().toLocaleDateString('sv-SE');

function normalizeRating(rawRating) {
  if (rawRating === 'again' || rawRating === 1) return 'again';
  if (rawRating === 'hard' || rawRating === 2) return 'hard';
  if (rawRating === 'good' || rawRating === 3) return 'good';
  if (rawRating === 'easy' || rawRating === 4) return 'easy';
  return null;
}

function daysBetweenDates(earlierDateStr, laterDateStr) {
  if (typeof earlierDateStr !== 'string' || typeof laterDateStr !== 'string') return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(earlierDateStr) || !/^\d{4}-\d{2}-\d{2}$/.test(laterDateStr)) return null;
  const a = Date.parse(`${earlierDateStr}T12:00:00Z`);
  const b = Date.parse(`${laterDateStr}T12:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.floor((b - a) / DAY_MS);
}

/** 将传入卡片数组或 Map 预处理为规范化后的卡片查找 Map（不修改输入对象）。 */
export function normalizeCardsForMastery(cards) {
  const map = new Map();
  if (!cards) return map;
  const iter = cards instanceof Map ? cards.values() : cards;
  for (const raw of iter) {
    if (!raw || !raw.id) continue;
    const card = organizeRecord(normalizeCard(raw));
    map.set(card.id, card);
  }
  return map;
}

/** 对单个知识点计算五级自动建议、阶段一门禁过滤、手动覆盖与冲突检测。 */
export function evaluateNodeMastery(nodeOrId, effectiveState, cards, options = {}) {
  const todayStr = typeof options.todayStr === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(options.todayStr)
    ? options.todayStr
    : defaultToday();
  const windowDays = Number.isSafeInteger(options.windowDays) && options.windowDays > 0
    ? options.windowDays
    : DEFAULT_MASTERY_WINDOW_DAYS;

  const node = typeof nodeOrId === 'string'
    ? (effectiveState?.knowledgeNodes || []).find(n => n.id === nodeOrId) || { id: nodeOrId, manualMastery: null }
    : (nodeOrId || { id: '', manualMastery: null });

  const cardMap = options.preNormalizedCardMap instanceof Map
    ? options.preNormalizedCardMap
    : normalizeCardsForMastery(cards);

  const links = (effectiveState?.recordKnowledgeLinks || []).filter(l => !l.deleted && l.nodeId === node.id);

  let totalActiveLinks = 0;
  let eligibleCount = 0;
  let excludedPendingCount = 0;
  let confirmedExperienceCount = 0;
  let excludedNonReviewableCount = 0;
  let trashedCount = 0;

  let formalMistakes = 0;
  let unsolvedCount = 0;
  let knowledgeGaps = 0;
  let correctSolutions = 0;
  let learningProcessCount = 0;

  let totalReviews = 0;
  let totalGoodOrEasy = 0;
  let recentReviews = 0;
  let recentAgainCount = 0;
  let recentHardCount = 0;
  let recentGoodCount = 0;
  let recentEasyCount = 0;

  let lastReviewedAt = null;
  let lastReviewedDay = null;
  let lastAgainCards = 0;
  let lastHardCards = 0;
  let passingCards = 0;
  let solidCards = 0;
  let repeatedErrorCards = 0;
  let dueCount = 0;
  let overdueOver14Count = 0;

  for (const link of links) {
    const card = cardMap.get(link.recordId);
    if (!card) continue;
    if (card.deleted) {
      trashedCount++;
      continue;
    }
    totalActiveLinks++;

    // 严格遵守阶段一门禁：待整理绝不计入有效掌握评估或薄弱统计
    if (card.recordType === 'pending') {
      excludedPendingCount++;
      continue;
    }

    const revOk = canReview(card);
    // 严格遵守第 18 题边界：保留已确认正确经历但不当作错题，也不计作可复习掌握证据
    if (!revOk) {
      if (card.migrationKey === CONFIRMED_Q18_KEY && card.recordType === 'correct_solution') {
        confirmedExperienceCount++;
      } else {
        excludedNonReviewableCount++;
      }
      continue;
    }

    eligibleCount++;
    if (card.recordType === 'mistake') formalMistakes++;
    else if (card.recordType === 'unsolved') unsolvedCount++;
    else if (card.recordType === 'knowledge_gap') knowledgeGaps++;
    else if (card.recordType === 'correct_solution') correctSolutions++;
    else if (card.recordType === 'learning_process') learningProcessCount++;

    const isDue = typeof card.nextReview === 'string' && card.nextReview <= todayStr;
    if (isDue) {
      dueCount++;
      const overdue = daysBetweenDates(card.nextReview, todayStr);
      if (overdue !== null && overdue > 14) overdueOver14Count++;
    }

    const hist = Array.isArray(card.reviewHistory) ? card.reviewHistory : [];
    let cardAgainCount = 0;
    const cardRatings = [];

    for (const item of hist) {
      const rating = normalizeRating(item?.rating);
      if (!rating) continue;
      totalReviews++;
      cardRatings.push(rating);
      if (rating === 'again') cardAgainCount++;
      if (rating === 'good' || rating === 'easy') totalGoodOrEasy++;

      if (typeof item?.at === 'string' && !Number.isNaN(Date.parse(item.at))) {
        if (lastReviewedAt === null || item.at > lastReviewedAt) {
          lastReviewedAt = item.at;
          lastReviewedDay = item.at.slice(0, 10);
        }
        const ageDays = daysBetweenDates(item.at.slice(0, 10), todayStr);
        if (ageDays !== null && ageDays <= windowDays) {
          recentReviews++;
          if (rating === 'again') recentAgainCount++;
          else if (rating === 'hard') recentHardCount++;
          else if (rating === 'good') recentGoodCount++;
          else if (rating === 'easy') recentEasyCount++;
        }
      }
    }

    const lastRating = cardRatings.length ? cardRatings[cardRatings.length - 1] : null;
    const prevRating = cardRatings.length >= 2 ? cardRatings[cardRatings.length - 2] : null;
    const cardPassing = (lastRating === 'good' || lastRating === 'easy') && !isDue;

    if (lastRating === 'again') lastAgainCards++;
    else if (lastRating === 'hard') lastHardCards++;

    if (cardPassing) {
      passingCards++;
      if ((card.interval || 0) >= 7) solidCards++;
    }

    // 反复出错信号仅在当前尚未稳定通过（非未到期 good/easy）时成立，避免历史上曾经出错但已多轮掌握的题被永久判弱
    const lastTwoWeak = (lastRating === 'again' || lastRating === 'hard') && (prevRating === 'again' || prevRating === 'hard');
    if (!cardPassing && (cardAgainCount >= 2 || lastTwoWeak)) {
      repeatedErrorCards++;
    }
  }

  let daysSinceLastReview = null;
  if (lastReviewedDay) {
    const rawDiff = daysBetweenDates(lastReviewedDay, todayStr);
    if (rawDiff !== null) daysSinceLastReview = Math.max(0, rawDiff);
  }

  const stats = {
    totalActiveLinks,
    eligibleCount,
    excludedPendingCount,
    confirmedExperienceCount,
    excludedNonReviewableCount,
    trashedCount,
    formalMistakes,
    unsolvedCount,
    knowledgeGaps,
    correctSolutions,
    learningProcessCount,
    totalReviews,
    totalGoodOrEasy,
    recentReviews,
    recentAgainCount,
    recentHardCount,
    recentGoodCount,
    recentEasyCount,
    lastReviewedAt,
    daysSinceLastReview,
    lastAgainCards,
    lastHardCards,
    passingCards,
    solidCards,
    repeatedErrorCards,
    dueCount,
    overdueOver14Count
  };

  let autoLevel = 'unlearned';
  let evidenceStatus = 'insufficient';
  let ruleId = 'no_valid_evidence';
  const reasons = [];

  if (eligibleCount === 0) {
    autoLevel = 'unlearned';
    evidenceStatus = 'insufficient';
    ruleId = 'no_valid_evidence';
    if (totalActiveLinks === 0) {
      reasons.push('尚未关联有效学习记录，证据不足，保持「未学习」；可通过右侧手动设置或前往「学习记录」关联题目/笔记。');
    } else {
      const skipped = [];
      if (excludedPendingCount > 0) skipped.push(`待整理 ${excludedPendingCount} 条`);
      if (confirmedExperienceCount > 0) skipped.push(`高数第18题已确认正确经历 ${confirmedExperienceCount} 条（缺原题与完整推导）`);
      if (excludedNonReviewableCount > 0) skipped.push(`其他材料待补全记录 ${excludedNonReviewableCount} 条`);
      reasons.push(`已关联记录仅含 ${skipped.join('、')}，依据阶段一材料门禁不纳入正式掌握评分（证据不足）。`);
    }
  } else if (
    lastAgainCards > 0 ||
    repeatedErrorCards > 0 ||
    (unsolvedCount > 0 && passingCards < eligibleCount) ||
    (dueCount > 0 && lastHardCards > 0) ||
    (overdueOver14Count > 0 && solidCards < eligibleCount) ||
    (recentReviews >= 2 && (recentAgainCount + recentHardCount) / recentReviews >= 0.5)
  ) {
    autoLevel = 'needs_review';
    evidenceStatus = 'sufficient';
    if (lastAgainCards > 0 || repeatedErrorCards > 0) {
      ruleId = 'recent_again_or_repeat_error';
      if (lastAgainCards > 0) reasons.push(`最近一次复习评为「忘记重来」${lastAgainCards} 条。`);
      if (repeatedErrorCards > 0) reasons.push(`存在反复失误且尚未稳定通过的记录 ${repeatedErrorCards} 条。`);
    } else if (unsolvedCount > 0 && passingCards < eligibleCount) {
      ruleId = 'unsolved_pending_mastery';
      reasons.push(`关联了未通过复习的「不会」记录 ${unsolvedCount} 条。`);
    } else if ((dueCount > 0 && lastHardCards > 0) || (overdueOver14Count > 0 && solidCards < eligibleCount)) {
      ruleId = 'due_hard_or_long_overdue';
      if (dueCount > 0 && lastHardCards > 0) reasons.push(`有 ${dueCount} 条记录到期且最近巩固吃力（评「较难」）。`);
      if (overdueOver14Count > 0) reasons.push(`有 ${overdueOver14Count} 条记录逾期超过 14 天尚未稳固复盘。`);
    } else {
      ruleId = 'high_recent_struggle_rate';
      const pct = Math.round(((recentAgainCount + recentHardCount) / recentReviews) * 100);
      reasons.push(`近 ${windowDays} 天复习 ${recentReviews} 次中吃力/重来占比达 ${pct}%（${recentAgainCount + recentHardCount}/${recentReviews}）。`);
    }
    if (dueCount > 0 && !reasons.some(r => r.includes('到期'))) {
      reasons.push(`当前有 ${dueCount} 条关联记录已到期可复习。`);
    }
  } else if (
    dueCount === 0 &&
    lastAgainCards === 0 &&
    lastHardCards === 0 &&
    unsolvedCount === 0 &&
    totalReviews >= 3 &&
    passingCards === eligibleCount &&
    totalGoodOrEasy >= 2 &&
    (recentEasyCount >= 1 || solidCards === eligibleCount) &&
    daysSinceLastReview !== null &&
    daysSinceLastReview <= windowDays
  ) {
    autoLevel = 'proficient';
    evidenceStatus = 'sufficient';
    ruleId = 'sustained_proficient';
    reasons.push(
      `全部 ${eligibleCount} 条可复习记录均处于未超期通过状态，近 ${windowDays} 天内有复习反馈（共 ${totalReviews} 次复习，良好/熟练 ${totalGoodOrEasy} 次），判定为「熟练掌握」。`
    );
  } else if (
    dueCount === 0 &&
    lastAgainCards === 0 &&
    lastHardCards === 0 &&
    unsolvedCount === 0 &&
    ((totalReviews >= 1 && passingCards === eligibleCount) || (correctSolutions === eligibleCount && eligibleCount > 0))
  ) {
    autoLevel = 'basic';
    evidenceStatus = totalReviews >= 2 ? 'sufficient' : 'limited';
    ruleId = 'passing_reviews';
    if (passingCards === eligibleCount && totalReviews >= 1) {
      reasons.push(`全部 ${eligibleCount} 条可复习记录最近一次均已通过（good/easy）且未到期；共 ${totalReviews} 次复习，达到「基本掌握」（若需升级为熟练，建议累计至少 3 次复习或巩固间隔 ≥7 天）。`);
    } else {
      reasons.push(`关联了 ${correctSolutions} 条材料完整的正确解题记录且无到期错题积压，但尚缺乏复习间隔验证（样本有限），建议为「基本掌握」。`);
    }
  } else {
    autoLevel = 'learning';
    evidenceStatus = totalReviews === 0 ? 'limited' : 'sufficient';
    ruleId = 'active_learning_in_progress';
    if (totalReviews === 0) {
      reasons.push(`已关联 ${eligibleCount} 条完整记录，但尚未提交过复习评价（0 次复习），当前处于「学习中」。`);
    } else {
      const cues = [];
      if (dueCount > 0) cues.push(`${dueCount} 条待到期巩固`);
      if (lastHardCards > 0) cues.push(`最近巩固较吃力 ${lastHardCards} 条`);
      if (passingCards < eligibleCount) cues.push(`${eligibleCount - passingCards} 条尚待达到未到期通过态`);
      reasons.push(`已关联 ${eligibleCount} 条可复习记录（${cues.join('、') || `累计复习 ${totalReviews} 次`}），持续推进中，当前建议为「学习中」。`);
    }
  }

  if (eligibleCount > 0 && (excludedPendingCount > 0 || confirmedExperienceCount > 0 || excludedNonReviewableCount > 0)) {
    const ignored = [];
    if (excludedPendingCount > 0) ignored.push(`待整理 ${excludedPendingCount} 条`);
    if (confirmedExperienceCount > 0) ignored.push(`第18题 ${confirmedExperienceCount} 条`);
    if (excludedNonReviewableCount > 0) ignored.push(`缺料记录 ${excludedNonReviewableCount} 条`);
    reasons.push(`已按门禁排除 ${ignored.join('、')}，不拉低也不虚增掌握状态。`);
  }

  const auto = {
    level: autoLevel,
    meta: MASTERY_META[autoLevel],
    evidenceStatus,
    evidenceMeta: EVIDENCE_STATUS_META[evidenceStatus],
    ruleId,
    windowDays,
    reasons,
    stats
  };

  const manualRaw = node?.manualMastery;
  const manual = manualRaw && MASTERY_LEVELS.includes(manualRaw.level)
    ? {
        level: manualRaw.level,
        note: typeof manualRaw.note === 'string' ? manualRaw.note : '',
        updatedAt: manualRaw.updatedAt || null,
        meta: MASTERY_META[manualRaw.level]
      }
    : null;

  const effective = manual
    ? { level: manual.level, meta: manual.meta, source: 'manual' }
    : { level: auto.level, meta: auto.meta, source: 'auto' };

  const hasConflict = Boolean(manual && manual.level !== auto.level && evidenceStatus !== 'insufficient');
  let conflictMessage = '';
  if (hasConflict) {
    conflictMessage = `你手动标记为「${manual.meta.label}」，但本地近 ${windowDays} 天记录自动建议「${auto.meta.label}」（${auto.reasons[0] || ''}）。当前保留你的手动判定，可随时调整或恢复自动评估。`;
  }

  return {
    nodeId: node.id,
    todayStr,
    auto,
    manual,
    effective,
    hasConflict,
    conflictMessage,
    disclaimer: MASTERY_DISCLAIMER
  };
}

/** 批量评估活动状态下的全部知识点（共享预规范化卡片查找表）。 */
export function evaluateAllNodesMastery(effectiveState, cards, options = {}) {
  const preNormalizedCardMap = options.preNormalizedCardMap instanceof Map
    ? options.preNormalizedCardMap
    : normalizeCardsForMastery(cards);
  const out = new Map();
  for (const node of (effectiveState?.knowledgeNodes || [])) {
    if (node.deleted) continue;
    out.set(node.id, evaluateNodeMastery(node, effectiveState, cards, {
      ...options,
      preNormalizedCardMap
    }));
  }
  return out;
}

/**
 * 计算单节点的前置知识检查（严格仅遍历 prerequisite 入边，绝不将 contains/related/applies_to 推断为学习顺序）。
 * 只提供温和建议，绝不锁定或阻止用户直接开始学习。
 */
export function evaluatePrerequisites(nodeId, effectiveState, masteryMap) {
  const nodeMap = new Map((effectiveState?.knowledgeNodes || []).filter(n => !n.deleted).map(n => [n.id, n]));
  const target = nodeMap.get(nodeId);
  if (!target) {
    return {
      direct: [],
      upstream: [],
      all: [],
      readyCount: 0,
      attentionCount: 0,
      unlearnedCount: 0,
      needsReviewCount: 0,
      summaryText: '知识点不存在或尚未加载。'
    };
  }

  // 构建反向 prerequisite 邻接表：toId -> [{ fromId, position, note }]
  const incomingPrereqs = new Map();
  for (const r of (effectiveState?.knowledgeRelations || [])) {
    if (r.deleted || r.type !== 'prerequisite') continue;
    if (!nodeMap.has(r.fromId) || !nodeMap.has(r.toId)) continue;
    if (!incomingPrereqs.has(r.toId)) incomingPrereqs.set(r.toId, []);
    incomingPrereqs.get(r.toId).push({ fromId: r.fromId, position: r.position ?? 0, note: r.note || '' });
  }
  for (const list of incomingPrereqs.values()) {
    list.sort((a, b) => a.position - b.position || (a.fromId < b.fromId ? -1 : 1));
  }

  // BFS 沿前置反边向上游展开（防环保护）
  const visited = new Set([nodeId]);
  const entries = [];
  const queue = [{ id: nodeId, depth: 0, chain: [] }];

  for (let i = 0; i < queue.length; i++) {
    const cur = queue[i];
    const edges = incomingPrereqs.get(cur.id) || [];
    for (const edge of edges) {
      if (visited.has(edge.fromId)) continue;
      visited.add(edge.fromId);
      const depNode = nodeMap.get(edge.fromId);
      const nextDepth = cur.depth + 1;
      const nextChain = [depNode.name, ...cur.chain];
      entries.push({
        node: depNode,
        depth: nextDepth,
        position: edge.position,
        relationNote: edge.note,
        pathNames: nextDepth >= 2 ? [...nextChain, target.name] : [depNode.name, target.name]
      });
      queue.push({ id: edge.fromId, depth: nextDepth, chain: nextChain });
    }
  }

  const enriched = entries.map(item => {
    const mastery = masteryMap?.get(item.node.id) || evaluateNodeMastery(item.node, effectiveState, []);
    const effLevel = mastery.effective.level;
    const st = mastery.auto.stats;
    const weakRecordCount = st.formalMistakes + st.knowledgeGaps + st.unsolvedCount;
    const hasStudied = effLevel !== 'unlearned';
    const recommendReview = effLevel === 'needs_review' || effLevel === 'unlearned' || effLevel === 'learning';

    let recommendReason = '';
    if (effLevel === 'needs_review') {
      recommendReason = `待巩固：${mastery.auto.reasons[0] || '近期复习有遗忘或逾期'}`;
    } else if (effLevel === 'unlearned') {
      recommendReason = '尚未学习（暂无有效复习记录），建议先了解基础概念';
    } else if (effLevel === 'learning') {
      recommendReason = '正在学习中，建议先简单巩固以支撑当前章节';
    } else {
      recommendReason = `已达到「${mastery.effective.meta.label}」，可直接用于当前学习`;
    }

    return {
      node: item.node,
      depth: item.depth,
      position: item.position,
      relationNote: item.relationNote,
      pathNames: item.pathNames,
      mastery,
      hasStudied,
      weakRecordCount,
      recommendReview,
      recommendReason
    };
  });

  const direct = enriched.filter(x => x.depth === 1);
  const upstream = enriched
    .filter(x => x.depth >= 2)
    .sort((a, b) => a.depth - b.depth || (a.node.sortOrder ?? 0) - (b.node.sortOrder ?? 0));
  const all = [...direct, ...upstream];

  const readyCount = all.filter(x => !x.recommendReview).length;
  const attentionCount = all.filter(x => x.recommendReview).length;
  const unlearnedCount = all.filter(x => x.mastery.effective.level === 'unlearned').length;
  const needsReviewCount = all.filter(x => x.mastery.effective.level === 'needs_review').length;

  let summaryText = '';
  if (all.length === 0) {
    summaryText = '该知识点暂未设置前置依赖（prerequisite），可直接开始学习。';
  } else if (attentionCount === 0) {
    summaryText = `共 ${all.length} 项前置知识（直接 ${direct.length} 项），全部已达到基本/熟练掌握，状态良好。`;
  } else {
    summaryText = `共 ${all.length} 项前置知识（直接 ${direct.length} 项）：建议先关注其中 ${attentionCount} 项（待巩固 ${needsReviewCount} / 未学习 ${unlearnedCount}），也可随时忽略提醒直接开始学习。`;
  }

  return {
    direct,
    upstream,
    all,
    readyCount,
    attentionCount,
    unlearnedCount,
    needsReviewCount,
    summaryText
  };
}

/** 汇总全量或按学科过滤的五级掌握分布、薄弱排序与前置卡点诊断。 */
export function buildWeaknessAnalysis(effectiveState, cards, options = {}) {
  const subjectId = options.subjectId || '';
  const todayStr = typeof options.todayStr === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(options.todayStr)
    ? options.todayStr
    : defaultToday();
  const windowDays = Number.isSafeInteger(options.windowDays) && options.windowDays > 0
    ? options.windowDays
    : DEFAULT_MASTERY_WINDOW_DAYS;

  const preNormalizedCardMap = options.preNormalizedCardMap instanceof Map
    ? options.preNormalizedCardMap
    : normalizeCardsForMastery(cards);

  // 全图（不按学科裁切）预先计算一次，保证跨模块或全局依赖计算完整
  const allMasteryMap = evaluateAllNodesMastery(effectiveState, cards, {
    todayStr,
    windowDays,
    preNormalizedCardMap
  });

  const nodes = (effectiveState?.knowledgeNodes || []).filter(n => !n.deleted && (!subjectId || n.subjectId === subjectId));
  const distribution = {
    unlearned: 0,
    learning: 0,
    needs_review: 0,
    basic: 0,
    proficient: 0
  };
  let insufficientCount = 0;
  let manualOverrideCount = 0;
  let conflictCount = 0;

  const weakCandidates = [];
  for (const node of nodes) {
    const m = allMasteryMap.get(node.id);
    if (!m) continue;
    distribution[m.effective.level]++;
    if (m.auto.evidenceStatus === 'insufficient') insufficientCount++;
    if (m.manual) manualOverrideCount++;
    if (m.hasConflict) conflictCount++;

    const prereqCheck = evaluatePrerequisites(node.id, effectiveState, allMasteryMap);
    const st = m.auto.stats;
    const isUrgent =
      m.effective.level === 'needs_review' ||
      m.hasConflict ||
      (m.effective.level === 'learning' && (st.dueCount > 0 || st.formalMistakes + st.knowledgeGaps + st.unsolvedCount > 0)) ||
      (prereqCheck.needsReviewCount > 0 && m.effective.level !== 'proficient');

    if (isUrgent) {
      let score = 0;
      if (m.effective.level === 'needs_review') score += 1000;
      if (m.auto.level === 'needs_review') score += 400;
      if (m.hasConflict) score += 250;
      score += st.lastAgainCards * 120 + st.repeatedErrorCards * 100 + st.dueCount * 60 + st.formalMistakes * 20 + prereqCheck.needsReviewCount * 40;

      let suggestedAction = '查看讲义与关联记录巩固练习';
      if (prereqCheck.needsReviewCount > 0) {
        suggestedAction = `优先补习前置：${prereqCheck.all.find(x => x.mastery.effective.level === 'needs_review')?.node.name || '薄弱前置'}`;
      } else if (st.dueCount > 0) {
        suggestedAction = `完成当前到期 ${st.dueCount} 条关联记录复习`;
      } else if (m.hasConflict) {
        suggestedAction = '核对手动掌握等级与自动评估差异';
      }

      weakCandidates.push({
        node,
        mastery: m,
        prereqSummary: prereqCheck,
        score,
        suggestedAction
      });
    }
  }

  weakCandidates.sort((a, b) => b.score - a.score || (a.node.sortOrder ?? 0) - (b.node.sortOrder ?? 0));

  // 统计前置知识缺口瓶颈：被本作用域节点直接或上游依赖、且自身处于 needs_review/unlearned/learning 的前置节点
  const nodeMap = new Map((effectiveState?.knowledgeNodes || []).filter(n => !n.deleted).map(n => [n.id, n]));
  const bottleneckMap = new Map();
  for (const node of nodes) {
    const check = evaluatePrerequisites(node.id, effectiveState, allMasteryMap);
    for (const dep of check.all) {
      if (!dep.recommendReview) continue;
      if (!bottleneckMap.has(dep.node.id)) {
        bottleneckMap.set(dep.node.id, {
          node: dep.node,
          mastery: dep.mastery,
          dependentIds: new Set(),
          dependentNames: []
        });
      }
      const b = bottleneckMap.get(dep.node.id);
      if (!b.dependentIds.has(node.id)) {
        b.dependentIds.add(node.id);
        b.dependentNames.push(node.name);
      }
    }
  }

  const prereqBottlenecks = [...bottleneckMap.values()]
    .filter(b => nodeMap.has(b.node.id))
    .map(b => ({
      node: b.node,
      mastery: b.mastery,
      affectedCount: b.dependentIds.size,
      dependentNames: b.dependentNames
    }))
    .sort((a, b) => {
      const rankUrgency = m => (m.effective.level === 'needs_review' ? 3 : m.effective.level === 'learning' ? 2 : 1);
      return (
        b.affectedCount - a.affectedCount ||
        rankUrgency(b.mastery) - rankUrgency(a.mastery) ||
        (a.node.sortOrder ?? 0) - (b.node.sortOrder ?? 0)
      );
    });

  return {
    todayStr,
    windowDays,
    totalNodes: nodes.length,
    distribution,
    insufficientCount,
    manualOverrideCount,
    conflictCount,
    weakNodes: weakCandidates,
    prereqBottlenecks,
    masteryMap: allMasteryMap,
    disclaimer: MASTERY_DISCLAIMER
  };
}
