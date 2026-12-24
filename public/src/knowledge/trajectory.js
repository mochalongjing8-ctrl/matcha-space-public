// Phase 2.4 学习轨迹与变化趋势纯逻辑引擎（零 DOM / IndexedDB 依赖）。
// 严守 PRD §10.4：
// - 严格分离事件实际发生时间 occurredAt 与采集/导入时间 recordedAt；
// - occurredAt 为 null 或来自 import/migration 的事件绝不伪造“首次学习时间”或混入学习趋势；
// - 旧卡片 reviewHistory 仅按稳定 ID 只读去重投影，严守阶段一待整理/第18题/回收站门禁，绝不改写原卡片。
import { canReview, normalizeCard, organizeRecord, today } from '../core.js';

export const TRAJECTORY_CATEGORIES = Object.freeze({
  all: '全部轨迹（含结构与导入审计）',
  learning_only: '仅真实学习与进度推进',
  review: '复习作答记录',
  mastery: '掌握状态变化',
  path: '学习路径推进',
  link: '学习记录关联',
  structure: '目录与结构变更审计'
});

const CONFIRMED_Q18_KEY = 'matcha-phase1-real-2026-11-14:calculus-18';
const DAY_MS = 86400000;

const RATING_LABEL = Object.freeze({
  again: '忘记重来',
  hard: '较难',
  good: '良好',
  easy: '熟练'
});

const MASTERY_LABEL = Object.freeze({
  unlearned: '未学习',
  learning: '学习中',
  needs_review: '待巩固',
  basic: '基本掌握',
  proficient: '熟练掌握'
});

function validIso(v) {
  return typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : null;
}

function addDaysLocal(dayStr, offset) {
  const t = Date.parse(`${dayStr}T12:00:00Z`);
  if (!Number.isFinite(t)) return dayStr;
  return new Date(t + offset * DAY_MS).toISOString().slice(0, 10);
}

function classifyLearningEvent(ev) {
  const et = String(ev.eventType || '');
  if (et.startsWith('mastery_manual_')) return 'mastery';
  if (et.startsWith('path_')) return 'path';
  if (et === 'record_linked' || et.startsWith('recordKnowledgeLinks_')) return 'link';
  return 'structure';
}

function summarizeLearningEvent(ev, nodeMap, category) {
  const details = ev.details && typeof ev.details === 'object' ? ev.details : {};
  const nodeName = nodeMap.get(ev.entityId)?.name || ev.entityId;
  const et = ev.eventType;

  if (et === 'mastery_manual_set') {
    const nextLv = MASTERY_LABEL[details.nextLevel] || details.nextLevel || '已设置';
    const prevLv = details.prevLevel ? (MASTERY_LABEL[details.prevLevel] || details.prevLevel) : '无手动设置';
    return `手动掌握调整：「${nodeName}」由 ${prevLv} → 「${nextLv}」${details.note ? `（备注：${details.note}）` : ''}`;
  }
  if (et === 'mastery_manual_cleared') {
    return `清除「${nodeName}」手动掌握覆盖，恢复按本地记录自动评估`;
  }
  if (et === 'path_created') {
    return `新建学习路径「${details.planTitle || '学习路径'}」${details.stepCount ? `（共 ${details.stepCount} 步）` : ''}`;
  }
  if (et === 'path_step_completed') {
    return `路径「${details.planTitle || ''}」完成学习步骤：「${nodeName}」（按约定保持掌握状态独立）`;
  }
  if (et === 'path_step_reopened') {
    return `路径「${details.planTitle || ''}」将步骤「${nodeName}」恢复为待学习`;
  }
  if (et === 'path_step_skipped') {
    return `路径「${details.planTitle || ''}」跳过步骤：「${nodeName}」`;
  }
  if (et === 'path_paused') {
    return `暂停学习路径「${details.planTitle || ''}」`;
  }
  if (et === 'path_resumed') {
    return `恢复学习路径「${details.planTitle || ''}」`;
  }
  if (et === 'path_reordered') {
    return `调整学习路径「${details.planTitle || ''}」步骤顺序${details.reset ? '（重置为前置推荐顺序）' : ''}`;
  }
  if (et === 'path_deleted') {
    return `软删除学习路径「${details.planTitle || ''}」`;
  }
  if (et === 'path_restored') {
    return `恢复学习路径「${details.planTitle || ''}」`;
  }
  if (et === 'record_linked') {
    return `关联学习记录到知识点「${nodeName}」${details.crossSubject ? '（跨学科确认）' : ''}`;
  }
  if (et === 'knowledgeNodes_lecture_upgraded') {
    return `导入补齐「${nodeName}」精讲讲义（结构审计，非真实学习记录）`;
  }
  if (category === 'structure') {
    return `${et} · ${ev.entityType}:${nodeName}`;
  }
  return `${et} · ${nodeName}`;
}

function isEventRealLearning(ev, category) {
  if (ev.source !== 'user') return false;
  if (!validIso(ev.occurredAt)) return false;
  if (category === 'mastery' || category === 'path') {
    return !['path_deleted', 'path_restored'].includes(ev.eventType);
  }
  return category === 'link' && ev.eventType === 'record_linked';
}

function resolveEventNodeId(ev) {
  if (ev.entityType === 'knowledgeNodes') return ev.entityId;
  if (ev.entityType === 'recordKnowledgeLinks' && ev.toId) return ev.toId;
  return null;
}

/**
 * 合并旧卡片 reviewHistory（只读门禁投影）与不可变 learningEvents 为统一去重轨迹时间线。
 */
export function buildLearningTrajectory(rawKnowledgeState, cards, options = {}) {
  const subjectId = options.subjectId || '';
  const nodeIdFilter = options.nodeId || '';
  const categoryFilter = options.category || 'all';

  const subjects = rawKnowledgeState?.subjects || [];
  const nodes = rawKnowledgeState?.knowledgeNodes || [];
  const links = rawKnowledgeState?.recordKnowledgeLinks || [];
  const events = rawKnowledgeState?.learningEvents || [];

  const subjMap = new Map(subjects.map(s => [s.id, s]));
  const nodeMap = new Map(nodes.map(n => [n.id, n]));
  const activeNodeMap = new Map(nodes.filter(n => !n.deleted).map(n => [n.id, n]));

  const gateSummary = {
    excludedPending: 0,
    excludedQ18: 0,
    excludedOtherIncomplete: 0,
    excludedTrashed: 0
  };

  const cardMap = new Map();
  const cardIter = cards instanceof Map ? cards.values() : (cards || []);
  for (const rawCard of cardIter) {
    if (!rawCard || !rawCard.id) continue;
    const c = organizeRecord(normalizeCard(rawCard));
    cardMap.set(c.id, c);
  }

  const seenGlobalIds = new Set();
  const allItems = [];

  // 来源 A：只读投影旧卡片 reviewHistory（通过活跃 recordKnowledgeLinks 关联到节点，严守阶段一门禁）
  const activeLinksByCard = new Map();
  for (const l of links) {
    if (l.deleted || !activeNodeMap.has(l.nodeId)) continue;
    if (!activeLinksByCard.has(l.recordId)) activeLinksByCard.set(l.recordId, []);
    activeLinksByCard.get(l.recordId).push(l);
  }

  for (const [recordId, cardLinks] of activeLinksByCard.entries()) {
    const card = cardMap.get(recordId);
    if (!card) continue;
    if (card.deleted) {
      gateSummary.excludedTrashed++;
      continue;
    }
    if (card.recordType === 'pending') {
      gateSummary.excludedPending++;
      continue;
    }
    if (card.migrationKey === CONFIRMED_Q18_KEY && !canReview(card)) {
      gateSummary.excludedQ18++;
      continue;
    }
    if (!canReview(card)) {
      gateSummary.excludedOtherIncomplete++;
      continue;
    }

    const history = Array.isArray(card.reviewHistory) ? card.reviewHistory : [];
    for (let i = 0; i < history.length; i++) {
      const rh = history[i];
      if (!rh) continue;
      const rating = typeof rh.rating === 'number'
        ? ({ 1: 'again', 2: 'hard', 3: 'good', 4: 'easy' }[rh.rating] || String(rh.rating))
        : String(rh.rating || '');
      const occ = validIso(rh.at);
      const rhStableKey = rh.id ? `id:${rh.id}` : `idx:${i}:${rh.at || ''}:${rating}`;

      for (const lnk of cardLinks) {
        const node = nodeMap.get(lnk.nodeId);
        const globalId = `review:${card.id}:${rhStableKey}:${lnk.nodeId}`;
        if (seenGlobalIds.has(globalId)) continue;
        seenGlobalIds.add(globalId);

        allItems.push({
          globalId,
          category: 'review',
          source: 'review_history',
          sourceLabel: '复习作答',
          eventType: 'card_reviewed',
          nodeId: lnk.nodeId,
          nodeName: node?.name || lnk.nodeId,
          subjectId: node?.subjectId || null,
          subjectName: subjMap.get(node?.subjectId)?.name || '',
          recordId: card.id,
          recordTitle: card.title || '未命名学习记录',
          rating,
          isPass: rating === 'good' || rating === 'easy',
          occurredAt: occ,
          recordedAt: occ || validIso(card.updatedAt) || validIso(lnk.createdAt),
          timeUnknown: occ === null,
          isRealLearning: occ !== null,
          isFirstLearnCandidate: occ !== null,
          summary: `复习《${card.title || '未命名记录'}》→ 评「${RATING_LABEL[rating] || rating}」（关联：${node?.name || lnk.nodeId}）`
        });
      }
    }
  }

  // 来源 B：不可变 learningEvents（严格保持 occurredAt，不拿 recordedAt 假冒实际学习时间）
  for (const ev of events) {
    if (!ev || !ev.id) continue;
    const globalId = `event:${ev.id}`;
    if (seenGlobalIds.has(globalId)) continue;
    seenGlobalIds.add(globalId);

    const category = classifyLearningEvent(ev);
    const evNodeId = resolveEventNodeId(ev);
    const node = evNodeId ? nodeMap.get(evNodeId) : null;
    const evSubjectId = node?.subjectId || (ev.entityType === 'subjects' ? ev.entityId : null) || ev.details?.subjectId || null;
    const occurredAt = validIso(ev.occurredAt);
    const recordedAt = validIso(ev.recordedAt);
    const isRealLearning = isEventRealLearning(ev, category);
    const isFirstLearnCandidate =
      isRealLearning &&
      (
        (ev.eventType === 'mastery_manual_set' && ev.details?.nextLevel && ev.details.nextLevel !== 'unlearned') ||
        ev.eventType === 'path_step_completed'
      );

    allItems.push({
      globalId,
      category,
      source: ev.source,
      sourceLabel: ev.source === 'user' ? '用户操作' : (ev.source === 'import' ? '导入包' : '历史迁移'),
      eventType: ev.eventType,
      nodeId: evNodeId,
      nodeName: node?.name || null,
      subjectId: evSubjectId,
      subjectName: subjMap.get(evSubjectId)?.name || '',
      recordId: ev.entityType === 'recordKnowledgeLinks' ? ev.fromId : null,
      recordTitle: null,
      rating: null,
      isPass: null,
      occurredAt,
      recordedAt,
      timeUnknown: occurredAt === null,
      isRealLearning,
      isFirstLearnCandidate,
      details: ev.details ?? null,
      summary: summarizeLearningEvent(ev, nodeMap, category)
    });
  }

  allItems.sort((a, b) => {
    const tA = Date.parse(a.occurredAt || a.recordedAt || '') || 0;
    const tB = Date.parse(b.occurredAt || b.recordedAt || '') || 0;
    return tB - tA || a.globalId.localeCompare(b.globalId);
  });

  const filtered = allItems.filter(item => {
    if (subjectId && item.subjectId !== subjectId) return false;
    if (nodeIdFilter && item.nodeId !== nodeIdFilter) return false;
    if (categoryFilter === 'learning_only') return item.isRealLearning;
    if (categoryFilter && categoryFilter !== 'all') return item.category === categoryFilter;
    return true;
  });

  return {
    items: filtered,
    allItems,
    gateSummary,
    unknownTimeCount: filtered.filter(x => x.timeUnknown).length
  };
}

/**
 * 计算单个知识点的诚实“首次真实学习时间”：
 * 仅查看具备有效 occurredAt 的有效复习作答、用户主动标定掌握（非 unlearned）或用户路径步骤完成；
 * 找不到时严格返回 null（绝不用导入时间、记录创建时间或 recordedAt 代替）。
 */
export function deriveNodeFirstLearnedAt(nodeId, allItems = []) {
  let earliest = null;
  let earliestMs = Infinity;
  for (const item of allItems) {
    if (!item || item.nodeId !== nodeId) continue;
    if (!item.isFirstLearnCandidate || !item.occurredAt) continue;
    const ms = Date.parse(item.occurredAt);
    if (Number.isFinite(ms) && ms < earliestMs) {
      earliestMs = ms;
      earliest = item.occurredAt;
    }
  }
  return earliest;
}

/**
 * 汇总最近 N 天（14 / 30 / 90）基于真实发生时间的学习推进与掌握趋势。
 */
export function buildLearningTrend(trajectory, effectiveState, _cards, options = {}) {
  const windowDays = Number.isSafeInteger(options.windowDays) && options.windowDays > 0 ? options.windowDays : 30;
  const subjectId = options.subjectId || '';
  const todayStr = typeof options.todayStr === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(options.todayStr)
    ? options.todayStr
    : today();

  const startDay = addDaysLocal(todayStr, -(windowDays - 1));
  const dailyMap = new Map();
  for (let i = 0; i < windowDays; i++) {
    const d = addDaysLocal(startDay, i);
    dailyMap.set(d, {
      date: d,
      label: d.slice(5),
      reviewPassCount: 0,
      reviewStruggleCount: 0,
      reviewTotal: 0,
      pathCompleteCount: 0,
      masteryUpdateCount: 0,
      progressCount: 0,
      totalActivity: 0,
      cumulativeNodesLearned: 0
    });
  }

  const allItems = trajectory?.allItems || [];
  const activeNodes = (effectiveState?.knowledgeNodes || []).filter(n => !n.deleted && (!subjectId || n.subjectId === subjectId));
  const nodeFirstDayMap = new Map();
  for (const n of activeNodes) {
    const firstIso = deriveNodeFirstLearnedAt(n.id, allItems);
    if (firstIso) {
      nodeFirstDayMap.set(n.id, today(firstIso));
    }
  }

  let unknownTimeCount = 0;
  let importedAuditExcludedCount = 0;

  for (const item of allItems) {
    if (subjectId && item.subjectId !== subjectId) continue;
    if (item.source === 'import' || item.source === 'migration') {
      importedAuditExcludedCount++;
      continue;
    }
    if (!item.occurredAt) {
      unknownTimeCount++;
      continue;
    }
    if (!item.isRealLearning) continue;
    const dayStr = today(item.occurredAt);
    const bucket = dailyMap.get(dayStr);
    if (!bucket) continue;

    if (item.category === 'review') {
      bucket.reviewTotal++;
      if (item.isPass) bucket.reviewPassCount++;
      else bucket.reviewStruggleCount++;
      bucket.totalActivity++;
    } else if (item.eventType === 'path_step_completed') {
      bucket.pathCompleteCount++;
      bucket.progressCount++;
      bucket.totalActivity++;
    } else if (item.eventType === 'mastery_manual_set') {
      bucket.masteryUpdateCount++;
      bucket.progressCount++;
      bucket.totalActivity++;
    }
  }

  const daily = [...dailyMap.values()];
  let totals = {
    reviewTotal: 0,
    reviewPass: 0,
    reviewStruggle: 0,
    progressTotal: 0,
    activeLearnedNodes: nodeFirstDayMap.size,
    unknownTimeCount,
    importedAuditExcludedCount
  };

  for (const row of daily) {
    totals.reviewTotal += row.reviewTotal;
    totals.reviewPass += row.reviewPassCount;
    totals.reviewStruggle += row.reviewStruggleCount;
    totals.progressTotal += row.progressCount;
    let learnedByDate = 0;
    for (const firstDay of nodeFirstDayMap.values()) {
      if (firstDay <= row.date) learnedByDate++;
    }
    row.cumulativeNodesLearned = learnedByDate;
  }

  return {
    windowDays,
    startDay,
    todayStr,
    daily,
    totals,
    hasRealData: totals.reviewTotal > 0 || totals.progressTotal > 0 || totals.activeLearnedNodes > 0,
    disclaimer: '趋势仅统计具备真实发生时间（occurredAt）的有效复习作答与用户学习推进；已自动排除导入/迁移时间、历史未知时间事件及阶段一待整理/第18题，不作为客观能力证明。'
  };
}
