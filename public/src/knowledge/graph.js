// Phase 2.2/2.3 纯逻辑可视化知识图谱引擎（零 DOM 依赖、原型安全、确定性无重叠布局）。
// 严守：绝不改写第一阶段学习记录，绝不将待整理或第 18 题判为薄弱错题，并集成 Phase 2.3 五级掌握状态。
import { canReview, normalizeCard, organizeRecord } from '../core.js';
import { MASTERY_LEVELS, evaluateAllNodesMastery } from './mastery.js';

export const GRAPH_LIMITS = Object.freeze({
  maxNodes: 50,
  maxEdges: 100,
  defaultHops: 1,
  maxHops: 2
});

export const RELATION_STYLE_META = Object.freeze({
  prerequisite: Object.freeze({
    type: 'prerequisite',
    label: '前置知识',
    shortLabel: '前置→',
    linePattern: 'solid',
    directed: true,
    markerEnd: 'arrow-solid',
    markerStart: '',
    description: '实线箭头：学习方向 A → B（A 为 B 的前置）'
  }),
  contains: Object.freeze({
    type: 'contains',
    label: '包含层级',
    shortLabel: '包含◇',
    linePattern: 'double-dash',
    directed: true,
    markerEnd: 'arrow-solid',
    markerStart: 'diamond',
    description: '双虚线菱形：逻辑父子包含 A ◇→ B（不代表学习顺序）'
  }),
  related: Object.freeze({
    type: 'related',
    label: '相关知识',
    shortLabel: '相关·',
    linePattern: 'dot',
    directed: false,
    markerEnd: '',
    markerStart: '',
    description: '点虚线无箭头：对称相关知识 A ··· B'
  }),
  applies_to: Object.freeze({
    type: 'applies_to',
    label: '应用关系',
    shortLabel: '应用▷',
    linePattern: 'dash-dot',
    directed: true,
    markerEnd: 'arrow-hollow',
    markerStart: '',
    description: '点划线空心箭头：A 可应用到 B'
  })
});

export const SIGNAL_LEVEL_META = Object.freeze({
  attention: Object.freeze({
    level: 'attention',
    symbol: '▲',
    label: '有薄弱线索'
  }),
  linked: Object.freeze({
    level: 'linked',
    symbol: '●',
    label: '有记录关联'
  }),
  unlinked: Object.freeze({
    level: 'unlinked',
    symbol: '○',
    label: '暂无记录'
  })
});

const DEFAULT_REL_TYPES = Object.freeze(['prerequisite', 'contains', 'related', 'applies_to']);
const DEFAULT_TODAY = () => new Date().toLocaleDateString('sv-SE');

function normalizeCardsLookup(cards) {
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

function lastRatingIsWeak(card) {
  if (!Array.isArray(card.reviewHistory) || card.reviewHistory.length === 0) return false;
  const last = card.reviewHistory[card.reviewHistory.length - 1];
  return last?.rating === 'again' || last?.rating === 'hard' || last?.rating === 1 || last?.rating === 2;
}

/**
 * 计算单个知识点的透明薄弱线索（非 2.3 五级掌握度评估）：
 * - 只统计未进回收站的真实关联卡片
 * - 严格尊重阶段一门禁：待整理（pending）、第 18 题（confirmedExperience）等不完整记录绝不触发薄弱告警
 */
export function deriveNodeSignal(nodeId, effectiveState, cards, todayStr = DEFAULT_TODAY()) {
  const cardMap = cards instanceof Map && cards.size > 0 && cards.values().next().value?.organization !== undefined
    ? cards
    : normalizeCardsLookup(cards);
  const links = (effectiveState?.recordKnowledgeLinks || []).filter(l => !l.deleted && l.nodeId === nodeId);

  let totalActiveLinks = 0;
  let formalMistakes = 0;
  let knowledgeGaps = 0;
  let reviewableCount = 0;
  let dueReviewCount = 0;
  let hardOrForgotCount = 0;
  let pendingCount = 0;
  let nonFormalCount = 0;

  for (const link of links) {
    const card = cardMap.get(link.recordId);
    if (!card || card.deleted) continue;
    totalActiveLinks++;

    if (card.recordType === 'pending') {
      pendingCount++;
      continue;
    }

    const revOk = canReview(card);
    if (card.recordType === 'mistake') formalMistakes++;
    else if (card.recordType === 'knowledge_gap') knowledgeGaps++;
    else nonFormalCount++;

    if (revOk) {
      reviewableCount++;
      if (typeof card.nextReview === 'string' && card.nextReview <= todayStr) dueReviewCount++;
      if (lastRatingIsWeak(card)) hardOrForgotCount++;
    }
  }

  const weakRecords = formalMistakes + knowledgeGaps;
  const isAttention = weakRecords > 0 && (hardOrForgotCount > 0 || dueReviewCount > 0 || weakRecords >= 2);
  const meta = isAttention
    ? SIGNAL_LEVEL_META.attention
    : totalActiveLinks > 0
      ? SIGNAL_LEVEL_META.linked
      : SIGNAL_LEVEL_META.unlinked;

  let reason = '';
  if (meta.level === 'attention') {
    const cues = [];
    if (formalMistakes > 0) cues.push(`正式错题 ${formalMistakes} 条`);
    if (knowledgeGaps > 0) cues.push(`知识盲区 ${knowledgeGaps} 条`);
    if (hardOrForgotCount > 0) cues.push(`最近巩固吃力/遗忘 ${hardOrForgotCount} 条`);
    if (dueReviewCount > 0) cues.push(`当前到期需复习 ${dueReviewCount} 条`);
    if (pendingCount > 0) cues.push(`另有待整理 ${pendingCount} 条（未计入薄弱）`);
    reason = `${cues.join('，')}。依据：基于真实关联记录统计，不含待整理及未补全记录。`;
  } else if (meta.level === 'linked') {
    const cues = [`已关联有效学习记录 ${totalActiveLinks} 条`];
    if (pendingCount > 0) cues.push(`其中待整理 ${pendingCount} 条（不计入薄弱与正式复习）`);
    if (nonFormalCount > 0 && weakRecords === 0) cues.push(`含非错题记录 ${nonFormalCount} 条`);
    if (reviewableCount > 0 && dueReviewCount === 0 && hardOrForgotCount === 0) cues.push(`暂未出现遗忘或积压`);
    reason = `${cues.join('，')}。`;
  } else {
    reason = '尚未关联有效学习记录。';
  }

  return {
    level: meta.level,
    symbol: meta.symbol,
    label: meta.label,
    reason,
    stats: {
      totalActiveLinks,
      formalMistakes,
      knowledgeGaps,
      reviewableCount,
      dueReviewCount,
      hardOrForgotCount,
      pendingCount,
      nonFormalCount
    }
  };
}

function collectDescendantSectionIds(sections, rootSectionId) {
  const allowed = new Set([rootSectionId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const sec of sections) {
      if (sec.parentId && allowed.has(sec.parentId) && !allowed.has(sec.id)) {
        allowed.add(sec.id);
        changed = true;
      }
    }
  }
  return allowed;
}

function nodeMatchesQuery(node, qLower) {
  if (!qLower) return true;
  const parts = [
    node.id,
    node.name,
    node.description,
    node.definition,
    ...(Array.isArray(node.formulas) ? node.formulas : []),
    ...(Array.isArray(node.methods) ? node.methods : []),
    ...(Array.isArray(node.examples) ? node.examples : []),
    node.pitfalls
  ];
  return parts.some(p => typeof p === 'string' && p.toLowerCase().includes(qLower));
}

function compareNodesDeterministic(a, b, degreeMap) {
  const degDiff = (degreeMap.get(b.id) || 0) - (degreeMap.get(a.id) || 0);
  if (degDiff !== 0) return degDiff;
  const sortDiff = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
  if (sortDiff !== 0) return sortDiff;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * 从有效活动状态抽取子图（受 50 节点 / 100 边画布上限约束，同时完整保留全量筛选列表供替代视图使用）。
 */
export function buildGraphSubgraph(effectiveState, options = {}) {
  const state = effectiveState || {
    subjects: [],
    textbooks: [],
    textbookSections: [],
    knowledgeNodes: [],
    nodeTextbookMappings: [],
    knowledgeRelations: [],
    recordKnowledgeLinks: []
  };

  const subjectId = options.subjectId || '';
  const textbookId = options.textbookId || '';
  const sectionId = options.sectionId || '';
  const relTypes = new Set(
    Array.isArray(options.relationTypes) && options.relationTypes.length
      ? options.relationTypes.filter(t => Object.hasOwn(RELATION_STYLE_META, t))
      : DEFAULT_REL_TYPES
  );
  const query = typeof options.query === 'string' ? options.query.trim() : '';
  const qLower = query.toLowerCase();
  const hops = Math.max(1, Math.min(GRAPH_LIMITS.maxHops, Number(options.hops) || GRAPH_LIMITS.defaultHops));
  const scope = options.scope === 'overview' ? 'overview' : 'neighborhood';
  const attentionOnly = Boolean(options.attentionOnly);
  const masteryLevel = MASTERY_LEVELS.includes(options.masteryLevel) ? options.masteryLevel : '';
  const limitNodes = Math.max(1, Math.min(GRAPH_LIMITS.maxNodes, Number(options.maxNodes) || GRAPH_LIMITS.maxNodes));
  const limitEdges = Math.max(1, Math.min(GRAPH_LIMITS.maxEdges, Number(options.maxEdges) || GRAPH_LIMITS.maxEdges));
  const todayStr = options.today || DEFAULT_TODAY();
  const cardMap = normalizeCardsLookup(options.cards);
  const masteryMap = evaluateAllNodesMastery(state, cardMap, { todayStr, preNormalizedCardMap: cardMap });

  const subjectMap = new Map(state.subjects.map(s => [s.id, s]));
  const sectionMap = new Map(state.textbookSections.map(s => [s.id, s]));

  // 计算教材/章节筛选允许的章节集合
  let allowedSectionIds = null;
  if (sectionId) {
    allowedSectionIds = collectDescendantSectionIds(state.textbookSections, sectionId);
  } else if (textbookId) {
    allowedSectionIds = new Set(state.textbookSections.filter(s => s.textbookId === textbookId).map(s => s.id));
  }

  const mappedNodeIds = allowedSectionIds
    ? new Set(state.nodeTextbookMappings.filter(m => allowedSectionIds.has(m.sectionId)).map(m => m.nodeId))
    : null;

  const mappingCountByNode = new Map();
  for (const m of state.nodeTextbookMappings) {
    if (!sectionMap.has(m.sectionId)) continue;
    mappingCountByNode.set(m.nodeId, (mappingCountByNode.get(m.nodeId) || 0) + 1);
  }

  // 基础作用域候选节点（按学科、教材/章节与可选五级掌握过滤）
  const scopedNodes = [];
  const scopedNodeMap = new Map();
  const signalMap = new Map();
  for (const node of state.knowledgeNodes) {
    if (node.deleted) continue;
    if (subjectId && node.subjectId !== subjectId) continue;
    if (mappedNodeIds && !mappedNodeIds.has(node.id)) continue;
    const nodeMastery = masteryMap.get(node.id);
    if (masteryLevel && nodeMastery?.effective.level !== masteryLevel) continue;
    scopedNodes.push(node);
    scopedNodeMap.set(node.id, node);
    signalMap.set(node.id, deriveNodeSignal(node.id, state, cardMap, todayStr));
  }

  // 作用域内符合关系类型的全部有效边
  const scopedEdges = state.knowledgeRelations.filter(
    r => !r.deleted && relTypes.has(r.type) && scopedNodeMap.has(r.fromId) && scopedNodeMap.has(r.toId)
  );

  // 计算度与无向邻接表
  const inDegree = new Map();
  const outDegree = new Map();
  const degreeMap = new Map();
  const adj = new Map();
  for (const n of scopedNodes) {
    inDegree.set(n.id, 0);
    outDegree.set(n.id, 0);
    degreeMap.set(n.id, 0);
    adj.set(n.id, new Set());
  }
  for (const r of scopedEdges) {
    outDegree.set(r.fromId, (outDegree.get(r.fromId) || 0) + 1);
    inDegree.set(r.toId, (inDegree.get(r.toId) || 0) + 1);
    degreeMap.set(r.fromId, (degreeMap.get(r.fromId) || 0) + 1);
    degreeMap.set(r.toId, (degreeMap.get(r.toId) || 0) + 1);
    adj.get(r.fromId)?.add(r.toId);
    adj.get(r.toId)?.add(r.fromId);
  }

  // 若启用 attentionOnly：保留所有薄弱线索或待巩固节点及其 1 跳直连邻域
  let workingIds;
  if (attentionOnly) {
    workingIds = new Set();
    for (const n of scopedNodes) {
      if (signalMap.get(n.id)?.level === 'attention' || masteryMap.get(n.id)?.effective.level === 'needs_review') {
        workingIds.add(n.id);
        for (const nb of (adj.get(n.id) || [])) workingIds.add(nb);
      }
    }
  } else {
    workingIds = new Set(scopedNodes.map(n => n.id));
  }

  const workingNodes = scopedNodes.filter(n => workingIds.has(n.id));
  const matchedSet = new Set(
    workingNodes.filter(n => qLower && nodeMatchesQuery(n, qLower)).map(n => n.id)
  );

  // 供「列表替代视图」使用的完整筛选集合（不受画布 50/100 截断限制）
  const filteredListNodes = qLower
    ? workingNodes.filter(n => matchedSet.has(n.id))
    : [...workingNodes];
  filteredListNodes.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || (a.id < b.id ? -1 : 1));
  const filteredListIdSet = new Set(filteredListNodes.map(n => n.id));

  // 确定画布中心焦点节点
  let focusNodeId = null;
  if (options.focusNodeId && workingIds.has(options.focusNodeId)) {
    focusNodeId = options.focusNodeId;
  } else if (matchedSet.size > 0) {
    const sortedMatched = workingNodes
      .filter(n => matchedSet.has(n.id))
      .sort((a, b) => compareNodesDeterministic(a, b, degreeMap));
    focusNodeId = sortedMatched[0].id;
  } else if (workingNodes.length > 0) {
    const sortedWorking = [...workingNodes].sort((a, b) => compareNodesDeterministic(a, b, degreeMap));
    focusNodeId = sortedWorking[0].id;
  }

  // 计算以 focusNodeId 为根的距离跳数
  const hopMap = new Map();
  if (focusNodeId) {
    const queue = [focusNodeId];
    hopMap.set(focusNodeId, 0);
    for (let i = 0; i < queue.length; i++) {
      const cur = queue[i];
      const d = hopMap.get(cur);
      if (d >= hops) continue;
      for (const nb of (adj.get(cur) || [])) {
        if (!workingIds.has(nb) || hopMap.has(nb)) continue;
        hopMap.set(nb, d + 1);
        queue.push(nb);
      }
    }
  }

  // 根据模式决定画布候选节点池
  let canvasCandidates;
  if (scope === 'neighborhood' && focusNodeId) {
    canvasCandidates = workingNodes.filter(n => hopMap.has(n.id));
  } else if (qLower && scope === 'overview') {
    // 总览模式下带关键词：纳入命中节点及其直连邻域以便观察上下游
    const aroundMatch = new Set(matchedSet);
    for (const mid of matchedSet) {
      for (const nb of (adj.get(mid) || [])) {
        if (workingIds.has(nb)) aroundMatch.add(nb);
      }
    }
    canvasCandidates = workingNodes.filter(n => aroundMatch.has(n.id));
  } else {
    canvasCandidates = [...workingNodes];
  }

  const nodePriorityScore = n => {
    let score = 0;
    if (n.id === focusNodeId) score += 100000;
    const h = hopMap.get(n.id);
    if (h === 0) score += 50000;
    else if (h === 1) score += 12000;
    else if (h === 2) score += 4000;
    if (matchedSet.has(n.id)) score += 3000;
    if (signalMap.get(n.id)?.level === 'attention' || masteryMap.get(n.id)?.effective.level === 'needs_review') score += 800;
    score += Math.min(500, (degreeMap.get(n.id) || 0) * 10);
    return score;
  };

  canvasCandidates.sort((a, b) => {
    const sDiff = nodePriorityScore(b) - nodePriorityScore(a);
    if (sDiff !== 0) return sDiff;
    return (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || (a.id < b.id ? -1 : 1);
  });

  const selectedRawNodes = canvasCandidates.slice(0, limitNodes);
  const selectedIdSet = new Set(selectedRawNodes.map(n => n.id));

  // 对画布边先限定两端都在选定节点池内，并按与焦点接近度确定性截断至 <= limitEdges
  const candidateEdges = scopedEdges.filter(r => selectedIdSet.has(r.fromId) && selectedIdSet.has(r.toId));
  const edgePriority = r => {
    let score = 0;
    if (r.fromId === focusNodeId || r.toId === focusNodeId) score += 1000;
    if (r.type === 'prerequisite') score += 300;
    else if (r.type === 'contains') score += 200;
    else if (r.type === 'applies_to') score += 100;
    return score;
  };
  candidateEdges.sort((a, b) => {
    const pDiff = edgePriority(b) - edgePriority(a);
    if (pDiff !== 0) return pDiff;
    return (a.position ?? 0) - (b.position ?? 0) || (a.id < b.id ? -1 : 1);
  });

  const selectedRawEdges = candidateEdges.slice(0, limitEdges);

  // 为同对端点之间的多条并行边分配下标（用于对称贝塞尔弯曲线分离）
  const pairGroups = new Map();
  for (const r of selectedRawEdges) {
    const pk = r.fromId < r.toId ? `${r.fromId}\0${r.toId}` : `${r.toId}\0${r.fromId}`;
    if (!pairGroups.has(pk)) pairGroups.set(pk, []);
    pairGroups.get(pk).push(r);
  }
  const parallelMeta = new Map();
  for (const group of pairGroups.values()) {
    group.forEach((r, idx) => {
      parallelMeta.set(r.id, { parallelIndex: idx, parallelCount: group.length });
    });
  }

  const nodes = selectedRawNodes.map(n => ({
    id: n.id,
    node: n,
    subject: subjectMap.get(n.subjectId) || null,
    hop: hopMap.has(n.id) ? hopMap.get(n.id) : null,
    isFocus: n.id === focusNodeId,
    isMatched: matchedSet.has(n.id),
    signal: signalMap.get(n.id),
    mastery: masteryMap.get(n.id),
    inDegree: inDegree.get(n.id) || 0,
    outDegree: outDegree.get(n.id) || 0,
    mappingCount: mappingCountByNode.get(n.id) || 0
  }));

  const edges = selectedRawEdges.map(r => {
    const pm = parallelMeta.get(r.id) || { parallelIndex: 0, parallelCount: 1 };
    const meta = RELATION_STYLE_META[r.type] || RELATION_STYLE_META.related;
    return {
      id: r.id,
      type: r.type,
      fromId: r.fromId,
      toId: r.toId,
      note: r.note || '',
      position: r.position ?? 0,
      relation: r,
      meta,
      parallelIndex: pm.parallelIndex,
      parallelCount: pm.parallelCount
    };
  });

  const allFilteredNodes = filteredListNodes.map(n => ({
    id: n.id,
    node: n,
    subject: subjectMap.get(n.subjectId) || null,
    hop: hopMap.has(n.id) ? hopMap.get(n.id) : null,
    isFocus: n.id === focusNodeId,
    isMatched: matchedSet.has(n.id),
    signal: signalMap.get(n.id),
    mastery: masteryMap.get(n.id),
    inDegree: inDegree.get(n.id) || 0,
    outDegree: outDegree.get(n.id) || 0,
    mappingCount: mappingCountByNode.get(n.id) || 0
  }));

  const allFilteredEdges = scopedEdges
    .filter(r => !qLower || (filteredListIdSet.has(r.fromId) || filteredListIdSet.has(r.toId)))
    .map(r => ({
      id: r.id,
      type: r.type,
      fromId: r.fromId,
      toId: r.toId,
      note: r.note || '',
      position: r.position ?? 0,
      relation: r,
      meta: RELATION_STYLE_META[r.type] || RELATION_STYLE_META.related
    }));

  const totalEdgesInPool = candidateEdges.length > scopedEdges.length ? candidateEdges.length : scopedEdges.length;

  return {
    focusNodeId,
    scope,
    hops,
    nodes,
    edges,
    allFilteredNodes,
    allFilteredEdges,
    truncated: {
      nodes: canvasCandidates.length > nodes.length || workingNodes.length > nodes.length,
      edges: candidateEdges.length > edges.length || (scope === 'overview' && scopedEdges.length > edges.length),
      shownNodes: nodes.length,
      totalNodes: workingNodes.length,
      shownEdges: edges.length,
      totalEdges: scope === 'overview' ? totalEdgesInPool : Math.max(candidateEdges.length, edges.length),
      limitNodes,
      limitEdges
    }
  };
}

/**
 * 裁剪连线起点/终点到节点矩形外边缘（并沿指向退让 pad 像素以免箭头被节点边框遮盖）。
 */
export function clipRectBorderPoint(cx, cy, w, h, tx, ty, pad = 4) {
  const dx = tx - cx;
  const dy = ty - cy;
  const dist = Math.hypot(dx, dy);
  if (dist < 1e-6) return { x: cx, y: cy };
  const hw = w / 2 + pad;
  const hh = h / 2 + pad;
  const scaleX = Math.abs(dx) > 1e-6 ? hw / Math.abs(dx) : Number.POSITIVE_INFINITY;
  const scaleY = Math.abs(dy) > 1e-6 ? hh / Math.abs(dy) : Number.POSITIVE_INFINITY;
  const t = Math.min(scaleX, scaleY);
  return {
    x: cx + dx * t,
    y: cy + dy * t
  };
}

/**
 * 根据起止节点中心坐标矩形计算 SVG 路径与标签坐标（支持单边平滑曲线及多边法向并行分离）。
 */
export function buildEdgePath(fromRect, toRect, parallelIndex = 0, parallelCount = 1) {
  const w1 = fromRect.width ?? 216;
  const h1 = fromRect.height ?? 72;
  const w2 = toRect.width ?? 216;
  const h2 = toRect.height ?? 72;
  const x1 = fromRect.x;
  const y1 = fromRect.y;
  const x2 = toRect.x;
  const y2 = toRect.y;

  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;

  // 并行多边按对称间距分散；单条边在水平接近反向或有轻微交错时保持直连
  const spread = 36;
  const offset = parallelCount > 1 ? (parallelIndex - (parallelCount - 1) / 2) * spread : 0;

  // 用控制点方向去裁矩形边，确保曲线与框角衔接自然
  const midX = (x1 + x2) / 2 + nx * offset * 1.35;
  const midY = (y1 + y2) / 2 + ny * offset * 1.35;

  const start = offset !== 0
    ? clipRectBorderPoint(x1, y1, w1, h1, midX, midY, 3)
    : clipRectBorderPoint(x1, y1, w1, h1, x2, y2, 3);
  const end = offset !== 0
    ? clipRectBorderPoint(x2, y2, w2, h2, midX, midY, 5)
    : clipRectBorderPoint(x2, y2, w2, h2, x1, y1, 5);

  const labelX = 0.25 * start.x + 0.5 * midX + 0.25 * end.x;
  const labelY = 0.25 * start.y + 0.5 * midY + 0.25 * end.y;
  const d = offset === 0
    ? `M ${start.x.toFixed(1)} ${start.y.toFixed(1)} L ${end.x.toFixed(1)} ${end.y.toFixed(1)}`
    : `M ${start.x.toFixed(1)} ${start.y.toFixed(1)} Q ${midX.toFixed(1)} ${midY.toFixed(1)} ${end.x.toFixed(1)} ${end.y.toFixed(1)}`;

  return {
    d,
    startX: start.x,
    startY: start.y,
    endX: end.x,
    endY: end.y,
    labelX,
    labelY
  };
}

/**
 * 确定性矩形防重叠推离器：确保任意两个节点间距严格满足最小水平或垂直安全缝隙。
 */
function resolveBoxOverlaps(positions, w, h, minGapX = 24, minGapY = 20) {
  const keys = [...positions.keys()];
  const reqX = w + minGapX;
  const reqY = h + minGapY;

  for (let iter = 0; iter < 140; iter++) {
    let moved = false;
    for (let i = 0; i < keys.length; i++) {
      const a = positions.get(keys[i]);
      for (let j = i + 1; j < keys.length; j++) {
        const b = positions.get(keys[j]);
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const penX = reqX - Math.abs(dx);
        const penY = reqY - Math.abs(dy);
        if (penX > 0.2 && penY > 0.2) {
          moved = true;
          // 优先沿重叠较少、且倾向保持左右列结构（推 Y 为主，同轴则推开）
          if (penY <= penX * 1.15) {
            const dir = dy >= 0 ? 1 : -1;
            const shift = penY / 2 + 1;
            if (!a.pinned && !b.pinned) {
              a.y -= dir * shift;
              b.y += dir * shift;
            } else if (a.pinned) {
              b.y += dir * (penY + 2);
            } else {
              a.y -= dir * (penY + 2);
            }
          } else {
            const dir = dx >= 0 ? 1 : -1;
            const shift = penX / 2 + 1;
            if (!a.pinned && !b.pinned) {
              a.x -= dir * shift;
              b.x += dir * shift;
            } else if (a.pinned) {
              b.x += dir * (penX + 2);
            } else {
              a.x -= dir * (penX + 2);
            }
          }
        }
      }
    }
    if (!moved) break;
  }
}

/**
 * 计算严格无重叠图谱坐标布局（支持 layered 分层流向 & radial 焦点放射）。
 */
export function computeGraphLayout(subgraph, { mode = 'layered', nodeWidth = 216, nodeHeight = 72 } = {}) {
  const nodes = subgraph?.nodes || [];
  const edges = subgraph?.edges || [];
  const focusId = subgraph?.focusNodeId || null;

  const positions = new Map();
  if (nodes.length === 0) {
    return {
      mode,
      nodeWidth,
      nodeHeight,
      positions,
      edgeGeometries: new Map(),
      bounds: { minX: -320, minY: -220, maxX: 320, maxY: 220, width: 640, height: 440 }
    };
  }

  const nodeIds = new Set(nodes.map(n => n.id));

  if (mode === 'radial') {
    const focusNode = focusId && nodeIds.has(focusId) ? nodes.find(n => n.id === focusId) : nodes[0];
    positions.set(focusNode.id, { x: 0, y: 0, width: nodeWidth, height: nodeHeight, pinned: true });

    const ring1 = [];
    const ringOther = [];
    for (const n of nodes) {
      if (n.id === focusNode.id) continue;
      if (n.hop === 1) ring1.push(n);
      else ringOther.push(n);
    }

    // 区分 1 跳语义方位：入边前置放左侧（pi），出边后续/应用放右侧（0），其他分布上下
    const sideAngleOf = nid => {
      for (const e of edges) {
        if (e.type === 'prerequisite' && e.fromId === nid && e.toId === focusNode.id) return Math.PI;
        if (e.type === 'prerequisite' && e.fromId === focusNode.id && e.toId === nid) return 0;
        if (e.type === 'contains' && e.fromId === nid && e.toId === focusNode.id) return -Math.PI / 2;
        if (e.type === 'contains' && e.fromId === focusNode.id && e.toId === nid) return Math.PI / 2;
      }
      return 0.6;
    };

    ring1.sort((a, b) => sideAngleOf(a.id) - sideAngleOf(b.id) || (a.id < b.id ? -1 : 1));
    const chord = Math.max(nodeWidth, nodeHeight) + 52;
    const r1 = ring1.length ? Math.max(255, (ring1.length * chord) / (2 * Math.PI)) : 0;
    ring1.forEach((n, idx) => {
      const theta = -Math.PI + (idx * 2 * Math.PI) / ring1.length;
      positions.set(n.id, {
        x: Math.cos(theta) * r1,
        y: Math.sin(theta) * r1,
        width: nodeWidth,
        height: nodeHeight,
        pinned: false
      });
    });

    if (ringOther.length > 0) {
      const r2 = Math.max(r1 + 235, (ringOther.length * (chord + 10)) / (2 * Math.PI));
      ringOther.forEach((n, idx) => {
        const theta = -Math.PI + 0.17 + (idx * 2 * Math.PI) / ringOther.length;
        positions.set(n.id, {
          x: Math.cos(theta) * r2,
          y: Math.sin(theta) * r2,
          width: nodeWidth,
          height: nodeHeight,
          pinned: false
        });
      });
    }
  } else {
    // layered：按前置链水平分层（前置左、焦点中、后续右），包含/应用辅助分层
    const layer = new Map();
    const anchorId = focusId && nodeIds.has(focusId) ? focusId : nodes[0].id;
    layer.set(anchorId, 0);

    // 1) 从 anchor 出发沿着前后方向 BFS 定层（限制 [-3, +3]）
    const queue = [anchorId];
    for (let i = 0; i < queue.length; i++) {
      const u = queue[i];
      const lu = layer.get(u);
      for (const e of edges) {
        if (e.fromId !== u && e.toId !== u) continue;
        const v = e.fromId === u ? e.toId : e.fromId;
        if (layer.has(v)) continue;
        let lv = lu;
        if (e.type === 'prerequisite' || e.type === 'applies_to') {
          lv = e.toId === u ? lu - 1 : lu + 1;
        } else if (e.type === 'contains') {
          lv = e.toId === u ? lu - 1 : lu + 1;
        } else {
          // related 对称边左右平衡分布
          lv = lu >= 0 ? lu + 1 : lu - 1;
        }
        layer.set(v, Math.max(-3, Math.min(3, lv)));
        queue.push(v);
      }
    }

    // 2) 其余孤立/非连通节点（例如总览模式下多簇）均分至合适列
    let fallbackIdx = 0;
    for (const n of nodes) {
      if (!layer.has(n.id)) {
        layer.set(n.id, (fallbackIdx % 3) - 1);
        fallbackIdx++;
      }
    }

    // 按列分桶，若单列超过 14 个则自动横向拆成相邻子列以防单列过高
    const cols = new Map();
    for (const n of nodes) {
      const c = layer.get(n.id) ?? 0;
      if (!cols.has(c)) cols.set(c, []);
      cols.get(c).push(n);
    }

    const colKeys = [...cols.keys()].sort((a, b) => a - b);
    const expandedCols = [];
    for (const c of colKeys) {
      const list = cols.get(c);
      list.sort((a, b) => {
        if (a.id === anchorId) return -1;
        if (b.id === anchorId) return 1;
        return (a.node.sortOrder ?? 0) - (b.node.sortOrder ?? 0) || (a.id < b.id ? -1 : 1);
      });
      const maxPerCol = 11;
      if (list.length <= maxPerCol) {
        expandedCols.push(list);
      } else {
        for (let off = 0; off < list.length; off += maxPerCol) {
          expandedCols.push(list.slice(off, off + maxPerCol));
        }
      }
    }

    const colStep = nodeWidth + 108;
    const rowStep = nodeHeight + 36;
    const centerColIdx = expandedCols.findIndex(col => col.some(x => x.id === anchorId));
    const zeroOffset = centerColIdx >= 0 ? centerColIdx : (expandedCols.length - 1) / 2;

    expandedCols.forEach((col, cIdx) => {
      const x = (cIdx - zeroOffset) * colStep;
      const midRow = (col.length - 1) / 2;
      col.forEach((n, rIdx) => {
        positions.set(n.id, {
          x,
          y: (rIdx - midRow) * rowStep,
          width: nodeWidth,
          height: nodeHeight,
          pinned: n.id === anchorId
        });
      });
    });
  }

  resolveBoxOverlaps(positions, nodeWidth, nodeHeight, 26, 22);

  // 计算最终边界和每条边几何路径
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const pos of positions.values()) {
    minX = Math.min(minX, pos.x - nodeWidth / 2);
    maxX = Math.max(maxX, pos.x + nodeWidth / 2);
    minY = Math.min(minY, pos.y - nodeHeight / 2);
    maxY = Math.max(maxY, pos.y + nodeHeight / 2);
  }

  const edgeGeometries = new Map();
  for (const e of edges) {
    const fPos = positions.get(e.fromId);
    const tPos = positions.get(e.toId);
    if (!fPos || !tPos) continue;
    edgeGeometries.set(e.id, buildEdgePath(fPos, tPos, e.parallelIndex, e.parallelCount));
  }

  return {
    mode,
    nodeWidth,
    nodeHeight,
    positions,
    edgeGeometries,
    bounds: {
      minX: minX - 64,
      minY: minY - 64,
      maxX: maxX + 64,
      maxY: maxY + 64,
      width: (maxX - minX) + 128,
      height: (maxY - minY) + 128
    }
  };
}
