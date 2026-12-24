// Phase 2.4 可解释学习路径规划纯逻辑引擎（零 DOM / IndexedDB 依赖）。
// 严守：仅沿 prerequisite 关系推算前置学习顺序（contains / related / applies_to 不推断学习顺序）；
// 调序或跳过仅给出温和非强制提醒，绝不锁死学习；默认仅自动略过「熟练掌握 ●」前置，保留「基本掌握 ◑」可手动跳过。
import { today } from '../core.js';
import { safeClonePlain } from './model.js';
import { MASTERY_META, evaluateAllNodesMastery } from './mastery.js';

export const PATH_STATUSES = ['active', 'paused', 'completed'];
export const PATH_STEP_STATUSES = ['pending', 'in_progress', 'completed', 'skipped'];
export const PATH_GOALS = ['target_node', 'subject_weak', 'subject_all'];

export const PATH_STATUS_META = Object.freeze({
  active: Object.freeze({ status: 'active', symbol: '▶', label: '进行中' }),
  paused: Object.freeze({ status: 'paused', symbol: '⏸', label: '已暂停' }),
  completed: Object.freeze({ status: 'completed', symbol: '✓', label: '已完成' })
});

export const PATH_STEP_META = Object.freeze({
  pending: Object.freeze({ status: 'pending', symbol: '○', label: '待学习' }),
  in_progress: Object.freeze({ status: 'in_progress', symbol: '◔', label: '学习中' }),
  completed: Object.freeze({ status: 'completed', symbol: '✓', label: '已完成' }),
  skipped: Object.freeze({ status: 'skipped', symbol: '↷', label: '已跳过' })
});

export const PATH_GOAL_LABELS = Object.freeze({
  target_node: '攻克指定知识点（沿前置回溯）',
  subject_weak: '薄弱知识点专项突破',
  subject_all: '学科知识系统推进'
});

const MAX_ID_LEN = 180;
const MAX_TITLE_LEN = 200;
const MAX_TEXT_LEN = 500;
const MAX_STEPS = 200;

const own = (obj, key) => Object.hasOwn(obj, key);
const isStr = (v, max = MAX_TEXT_LEN) => typeof v === 'string' && v.length <= max;
const isNonEmptyId = v => typeof v === 'string' && v.trim().length > 0 && v.length <= MAX_ID_LEN;
const isValidIso = v => typeof v === 'string' && !Number.isNaN(Date.parse(v));

function setDefaultProp(obj, key, value) {
  if (!own(obj, key) || obj[key] === undefined) {
    Object.defineProperty(obj, key, {
      value: structuredClone(value),
      writable: true,
      enumerable: true,
      configurable: true
    });
  }
}

function normalizeStep(rawStep) {
  const s = safeClonePlain(rawStep);
  setDefaultProp(s, 'status', 'pending');
  setDefaultProp(s, 'reason', '');
  setDefaultProp(s, 'isTarget', false);
  setDefaultProp(s, 'prereqDepth', 0);
  setDefaultProp(s, 'completedAt', null);
  setDefaultProp(s, 'skippedAt', null);
  return {
    nodeId: s.nodeId,
    status: s.status,
    reason: typeof s.reason === 'string' ? s.reason.slice(0, MAX_TEXT_LEN) : '',
    isTarget: Boolean(s.isTarget),
    prereqDepth: Number.isSafeInteger(s.prereqDepth) && s.prereqDepth >= 0 ? s.prereqDepth : 0,
    completedAt: s.completedAt ?? null,
    skippedAt: s.skippedAt ?? null
  };
}

/** 规范化单条学习路径实体（仅填充中性默认值，绝不篡改原型链）。 */
export function normalizeLearningPath(input) {
  const out = safeClonePlain(input);
  setDefaultProp(out, 'goalType', 'target_node');
  setDefaultProp(out, 'subjectId', null);
  setDefaultProp(out, 'targetNodeId', null);
  setDefaultProp(out, 'status', 'active');
  setDefaultProp(out, 'note', '');
  setDefaultProp(out, 'includeMastered', false);
  setDefaultProp(out, 'steps', []);
  setDefaultProp(out, 'revision', 1);
  setDefaultProp(out, 'pausedAt', null);
  setDefaultProp(out, 'completedAt', null);
  setDefaultProp(out, 'deleted', false);
  setDefaultProp(out, 'deletedAt', null);

  if (Array.isArray(out.steps)) {
    out.steps = out.steps.map(step => normalizeStep(step));
  }
  return out;
}

/** 校验学习路径字段合法性及可选外键存在性。 */
export function validateLearningPath(plan, { nodeIdSet = null, subjectIdSet = null } = {}) {
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) {
    throw Error('学习路径必须为对象。');
  }
  if (!isNonEmptyId(plan.id)) throw Error('学习路径缺少有效 id。');
  if (!isStr(plan.title, MAX_TITLE_LEN) || !plan.title.trim()) throw Error('学习路径标题不能为空且不超过 200 字符。');
  if (!PATH_GOALS.includes(plan.goalType)) throw Error(`无效的学习路径目标类型：${String(plan.goalType)}`);
  if (!PATH_STATUSES.includes(plan.status)) throw Error(`无效的学习路径状态：${String(plan.status)}`);
  if (plan.subjectId !== null && !isNonEmptyId(plan.subjectId)) throw Error('学习路径 subjectId 格式不正确。');
  if (plan.targetNodeId !== null && !isNonEmptyId(plan.targetNodeId)) throw Error('学习路径 targetNodeId 格式不正确。');
  if (plan.subjectId !== null && subjectIdSet && !subjectIdSet.has(plan.subjectId)) {
    throw Error(`学习路径引用了不存在的学科：${plan.subjectId}`);
  }
  if (plan.targetNodeId !== null && nodeIdSet && !nodeIdSet.has(plan.targetNodeId)) {
    throw Error(`学习路径目标知识点不存在：${plan.targetNodeId}`);
  }
  if (typeof plan.includeMastered !== 'boolean') throw Error('includeMastered 必须为布尔值。');
  if (!isStr(plan.note, MAX_TEXT_LEN)) throw Error('学习路径备注长度不能超过 500 字符。');
  if (!Number.isSafeInteger(plan.revision) || plan.revision < 1) throw Error('学习路径 revision 必须为正整数。');
  if (!isValidIso(plan.createdAt) || !isValidIso(plan.updatedAt)) throw Error('学习路径 createdAt / updatedAt 格式不正确。');
  if (plan.pausedAt !== null && !isValidIso(plan.pausedAt)) throw Error('学习路径 pausedAt 格式不正确。');
  if (plan.completedAt !== null && !isValidIso(plan.completedAt)) throw Error('学习路径 completedAt 格式不正确。');
  if (typeof plan.deleted !== 'boolean') throw Error('学习路径 deleted 必须为布尔值。');
  if (plan.deleted) {
    if (!isValidIso(plan.deletedAt)) throw Error('已软删除学习路径必须具备有效 deletedAt。');
  } else if (plan.deletedAt !== null) {
    throw Error('未删除学习路径 deletedAt 必须为 null。');
  }

  if (!Array.isArray(plan.steps) || plan.steps.length > MAX_STEPS) {
    throw Error(`学习路径步骤必须为不超过 ${MAX_STEPS} 项的数组。`);
  }
  const seenNodes = new Set();
  for (const st of plan.steps) {
    if (!st || typeof st !== 'object' || Array.isArray(st)) throw Error('路径步骤必须为对象。');
    if (!isNonEmptyId(st.nodeId)) throw Error('路径步骤缺少有效 nodeId。');
    if (seenNodes.has(st.nodeId)) throw Error(`学习路径中存在重复知识点步骤：${st.nodeId}`);
    seenNodes.add(st.nodeId);
    if (nodeIdSet && !nodeIdSet.has(st.nodeId)) throw Error(`路径步骤引用了不存在的知识点：${st.nodeId}`);
    if (!PATH_STEP_STATUSES.includes(st.status)) throw Error(`路径步骤状态非法：${String(st.status)}`);
    if (!isStr(st.reason, MAX_TEXT_LEN)) throw Error('路径步骤推荐理由不能超过 500 字符。');
    if (typeof st.isTarget !== 'boolean') throw Error('路径步骤 isTarget 必须为布尔值。');
    if (!Number.isSafeInteger(st.prereqDepth) || st.prereqDepth < 0) throw Error('路径步骤 prereqDepth 必须为非负整数。');
    if (st.completedAt !== null && !isValidIso(st.completedAt)) throw Error('步骤 completedAt 时间格式不正确。');
    if (st.skippedAt !== null && !isValidIso(st.skippedAt)) throw Error('步骤 skippedAt 时间格式不正确。');
  }
  return plan;
}

function buildPrereqIncoming(effectiveState) {
  const activeNodeMap = new Map((effectiveState?.knowledgeNodes || []).filter(n => !n.deleted).map(n => [n.id, n]));
  const incoming = new Map();
  for (const r of effectiveState?.knowledgeRelations || []) {
    if (r.deleted || r.type !== 'prerequisite') continue;
    if (!activeNodeMap.has(r.fromId) || !activeNodeMap.has(r.toId)) continue;
    if (!incoming.has(r.toId)) incoming.set(r.toId, []);
    incoming.get(r.toId).push(r.fromId);
  }
  return { activeNodeMap, incoming };
}

function collectPrerequisiteSubgraph(seedIds, incoming, activeNodeMap) {
  // 从目标集出发沿 prerequisite 入边 BFS，记录每个节点距最近目标的跳数 depth
  const depthMap = new Map();
  const queue = [];
  for (const sid of seedIds) {
    if (!activeNodeMap.has(sid) || depthMap.has(sid)) continue;
    depthMap.set(sid, 0);
    queue.push(sid);
  }
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    const nextDepth = depthMap.get(cur) + 1;
    for (const prevId of incoming.get(cur) || []) {
      if (!depthMap.has(prevId) || nextDepth < depthMap.get(prevId)) {
        depthMap.set(prevId, nextDepth);
        queue.push(prevId);
      }
    }
  }
  return depthMap;
}

function stepUrgencyScore(mastery) {
  const lv = mastery?.effective?.level || 'unlearned';
  if (lv === 'needs_review') return 4;
  if (lv === 'learning') return 3;
  if (lv === 'unlearned') return 2;
  if (lv === 'basic') return 1;
  return 0; // proficient
}

function describeMasteryBrief(mastery) {
  if (!mastery) return '未学习';
  const eff = mastery.effective.meta.label;
  if (mastery.auto.evidenceStatus === 'insufficient' && mastery.effective.level === 'unlearned') {
    return `${eff}（证据不足）`;
  }
  if (mastery.hasConflict) {
    return `手动${eff} / 自动建议${mastery.auto.meta.label}`;
  }
  return `${eff}${mastery.effective.source === 'manual' ? '（手动）' : '（自动）'}`;
}

function buildStepReason({ node, depth, isTarget, mastery, goalType, targetNodeName, directDownstreamNames }) {
  const parts = [];
  if (isTarget) {
    parts.push(goalType === 'target_node' ? '本次设定目标' : '当前重点突破/弱项');
  } else if (depth === 1) {
    const toName = targetNodeName || directDownstreamNames[0] || '后续目标';
    parts.push(`直接前置 · 支撑「${toName}」`);
  } else {
    parts.push(`第 ${depth} 层基础前置`);
  }

  parts.push(`当前${describeMasteryBrief(mastery)}`);
  const lv = mastery?.effective?.level;
  if (lv === 'needs_review') {
    parts.push('建议优先巩固');
  } else if (lv === 'basic') {
    parts.push('已基本掌握，可按需一键跳过');
  } else if (lv === 'proficient') {
    parts.push('已熟练掌握（按设置保留在路径中）');
  }
  return parts.join(' · ').slice(0, MAX_TEXT_LEN);
}

/**
 * 基于目标与 prerequisite 有向边生成可解释学习路径草案（严格只读，不修改输入卡片或库）。
 * 规则：
 * - 仅沿 prerequisite 依赖确定前后顺序；
 * - 默认仅自动略过「熟练掌握 ●」非目标前置并列入 omittedMasteredNodes；保留「基本掌握 ◑」；
 * - 同层按前置深度降序 → 掌握急迫度 → 节点 sortOrder → id 确定性排列。
 */
export function generateRecommendedPath(effectiveState, cards, options = {}) {
  const goalType = PATH_GOALS.includes(options.goalType) ? options.goalType : 'target_node';
  const subjectId = options.subjectId || '';
  const targetNodeId = options.targetNodeId || null;
  const includeMastered = Boolean(options.includeMastered);
  const todayStr = typeof options.todayStr === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(options.todayStr)
    ? options.todayStr
    : today();
  const nowIso = options.nowIso || new Date().toISOString();

  const masteryMap = options.masteryMap instanceof Map
    ? options.masteryMap
    : evaluateAllNodesMastery(effectiveState, cards, { todayStr });

  const { activeNodeMap, incoming } = buildPrereqIncoming(effectiveState);
  const subjMap = new Map((effectiveState?.subjects || []).filter(s => !s.deleted).map(s => [s.id, s]));
  const warnings = [];

  let seedIds = [];
  let inferredSubjectId = subjectId || null;
  let defaultTitle = '';

  if (goalType === 'target_node') {
    const targetNode = targetNodeId ? activeNodeMap.get(targetNodeId) : null;
    if (!targetNode) {
      throw Error('请选择一个有效的目标知识点以生成学习路径。');
    }
    seedIds = [targetNode.id];
    inferredSubjectId = targetNode.subjectId;
    defaultTitle = `攻克「${targetNode.name}」前置路径`;
  } else if (goalType === 'subject_weak') {
    const candidates = [...activeNodeMap.values()].filter(n => !subjectId || n.subjectId === subjectId);
    const weakNodes = candidates.filter(n => {
      const m = masteryMap.get(n.id);
      if (!m) return false;
      const lv = m.effective.level;
      return lv === 'needs_review' || lv === 'learning' || m.hasConflict;
    });
    seedIds = weakNodes.map(n => n.id);
    const subjName = subjectId ? (subjMap.get(subjectId)?.name || '本学科') : '全学科';
    defaultTitle = `${subjName} · 薄弱项突破路径`;
    if (seedIds.length === 0) {
      warnings.push('当前范围内暂无标记为「待巩固」「学习中」或冲突的薄弱节点。');
      return {
        planDraft: null,
        omittedMasteredNodes: [],
        warnings,
        summary: '当前范围内暂无需要专项突破的薄弱知识点。'
      };
    }
  } else {
    const scoped = [...activeNodeMap.values()]
      .filter(n => !subjectId || n.subjectId === subjectId)
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name, 'zh-CN'));
    seedIds = scoped.map(n => n.id);
    const subjName = subjectId ? (subjMap.get(subjectId)?.name || '本学科') : '全学科';
    defaultTitle = `${subjName} · 系统学习路径`;
    if (seedIds.length === 0) {
      warnings.push('当前学科下暂无可用知识点。');
      return { planDraft: null, omittedMasteredNodes: [], warnings, summary: '暂无可用知识点。' };
    }
  }

  const depthMap = goalType === 'subject_all'
    ? new Map(seedIds.map(id => [id, 0]))
    : collectPrerequisiteSubgraph(seedIds, incoming, activeNodeMap);

  const seedSet = new Set(seedIds);
  const includedIds = new Set();
  const omittedMasteredNodes = [];

  for (const [nid, depth] of depthMap.entries()) {
    const node = activeNodeMap.get(nid);
    if (!node) continue;
    const isTarget = goalType === 'target_node'
      ? nid === targetNodeId
      : (goalType === 'subject_weak' ? seedSet.has(nid) : false);
    const m = masteryMap.get(nid);
    const isProficient = m?.effective?.level === 'proficient';

    if (!includeMastered && !isTarget && isProficient) {
      omittedMasteredNodes.push({
        nodeId: nid,
        name: node.name,
        depth,
        level: 'proficient',
        reason: `已自动略过：当前为「熟练掌握 ●」（${describeMasteryBrief(m)}）`
      });
      continue;
    }
    includedIds.add(nid);
  }

  if (includedIds.size === 0) {
    warnings.push('当前范围内全部前置与目标均已达「熟练掌握 ●」，已按规则自动略过；如欲温故可勾选「包含熟练掌握前置」。');
    return {
      planDraft: null,
      omittedMasteredNodes,
      warnings,
      summary: `当前范围内 ${omittedMasteredNodes.length} 个知识点均已达「熟练掌握 ●」。`
    };
  }

  // 在纳入子图内运行 Kahn 拓扑排序（仅用两端均在 includedIds 内的 prerequisite 边）
  const outAdj = new Map([...includedIds].map(id => [id, []]));
  const inDeg = new Map([...includedIds].map(id => [id, 0]));
  const directToNames = new Map([...includedIds].map(id => [id, []]));

  for (const r of effectiveState?.knowledgeRelations || []) {
    if (r.deleted || r.type !== 'prerequisite') continue;
    if (!includedIds.has(r.fromId) || !includedIds.has(r.toId)) continue;
    outAdj.get(r.fromId).push(r.toId);
    inDeg.set(r.toId, (inDeg.get(r.toId) || 0) + 1);
    const targetName = activeNodeMap.get(r.toId)?.name;
    if (targetName) directToNames.get(r.fromId).push(targetName);
  }

  const cmpNodes = (aId, bId) => {
    const dA = depthMap.get(aId) ?? 0;
    const dB = depthMap.get(bId) ?? 0;
    if (goalType !== 'subject_all' && dA !== dB) return dB - dA;
    const uA = stepUrgencyScore(masteryMap.get(aId));
    const uB = stepUrgencyScore(masteryMap.get(bId));
    if (goalType === 'subject_weak' && uA !== uB) return uB - uA;
    const nA = activeNodeMap.get(aId);
    const nB = activeNodeMap.get(bId);
    const sA = nA?.sortOrder ?? 0;
    const sB = nB?.sortOrder ?? 0;
    if (sA !== sB) return sA - sB;
    if (uA !== uB) return uB - uA;
    return aId.localeCompare(bId);
  };

  const ready = [...includedIds].filter(id => (inDeg.get(id) || 0) === 0).sort(cmpNodes);
  const orderedIds = [];
  const placed = new Set();

  while (ready.length > 0) {
    const cur = ready.shift();
    orderedIds.push(cur);
    placed.add(cur);
    for (const nxt of outAdj.get(cur) || []) {
      const nextDeg = (inDeg.get(nxt) || 0) - 1;
      inDeg.set(nxt, nextDeg);
      if (nextDeg === 0) {
        ready.push(nxt);
        ready.sort(cmpNodes);
      }
    }
  }

  if (orderedIds.length < includedIds.size) {
    warnings.push('检测到局部前置边存在环路，已按学科章节顺序安全收尾剩余节点。');
    const rest = [...includedIds].filter(id => !placed.has(id)).sort(cmpNodes);
    orderedIds.push(...rest);
  }

  const targetNodeName = targetNodeId ? (activeNodeMap.get(targetNodeId)?.name || '') : '';
  const steps = orderedIds.map(nid => {
    const node = activeNodeMap.get(nid);
    const depth = depthMap.get(nid) ?? 0;
    const isTarget = goalType === 'target_node' ? nid === targetNodeId : (goalType === 'subject_weak' && seedSet.has(nid));
    const m = masteryMap.get(nid);
    return {
      nodeId: nid,
      status: 'pending',
      reason: buildStepReason({
        node,
        depth,
        isTarget,
        mastery: m,
        goalType,
        targetNodeName: depth === 1 && directToNames.get(nid)?.includes(targetNodeName) ? targetNodeName : '',
        directDownstreamNames: directToNames.get(nid) || []
      }),
      isTarget,
      prereqDepth: depth,
      completedAt: null,
      skippedAt: null
    };
  });

  const planDraft = normalizeLearningPath({
    id: `path-${crypto.randomUUID()}`,
    title: (typeof options.title === 'string' && options.title.trim()) ? options.title.trim().slice(0, MAX_TITLE_LEN) : defaultTitle.slice(0, MAX_TITLE_LEN),
    goalType,
    subjectId: inferredSubjectId,
    targetNodeId: goalType === 'target_node' ? targetNodeId : null,
    status: 'active',
    note: '',
    includeMastered,
    steps,
    revision: 1,
    createdAt: nowIso,
    updatedAt: nowIso,
    pausedAt: null,
    completedAt: null,
    deleted: false,
    deletedAt: null
  });

  const summary = `共规划 ${steps.length} 个步骤${omittedMasteredNodes.length ? `（已自动略过 ${omittedMasteredNodes.length} 个「熟练掌握 ●」前置）` : ''}。`;
  return { planDraft, omittedMasteredNodes, warnings, summary };
}

/**
 * 评估当前路径排序或跳过是否违背未掌握前置依赖（严格仅产温和提示，绝不禁止调序或学习）。
 */
export function evaluatePathOrderWarnings(plan, effectiveState, masteryMap) {
  const byStepIndex = new Map();
  const allWarnings = [];
  if (!plan || !Array.isArray(plan.steps) || plan.steps.length === 0) {
    return { byStepIndex, allWarnings };
  }

  const { activeNodeMap, incoming } = buildPrereqIncoming(effectiveState);
  const indexOfNode = new Map();
  const stepByNode = new Map();
  plan.steps.forEach((st, idx) => {
    indexOfNode.set(st.nodeId, idx);
    stepByNode.set(st.nodeId, st);
  });

  plan.steps.forEach((st, idx) => {
    if (st.status === 'skipped') return;
    const node = activeNodeMap.get(st.nodeId);
    if (!node) return;
    const stepMsgs = [];

    for (const prevId of incoming.get(st.nodeId) || []) {
      const prevNode = activeNodeMap.get(prevId);
      if (!prevNode) continue;
      const prevMastery = masteryMap?.get(prevId);
      const prevLevel = prevMastery?.effective?.level || 'unlearned';
      const prevMastered = prevLevel === 'basic' || prevLevel === 'proficient';
      const prevStep = stepByNode.get(prevId);
      const prevIdx = indexOfNode.get(prevId);

      if (prevStep && prevStep.status === 'completed') continue;
      if (prevStep && prevStep.status === 'skipped' && !prevMastered) {
        stepMsgs.push(`直接前置「${prevNode.name}」当前仅「${MASTERY_META[prevLevel].label}」且在本路径中被跳过（可随时恢复，不影响直接学习）。`);
        continue;
      }
      if (prevIdx !== undefined && prevIdx > idx && !prevMastered) {
        stepMsgs.push(`直接前置「${prevNode.name}」目前排在当前步骤之后且尚未完成/掌握（非强制，建议可先学前置）。`);
      }
    }

    if (stepMsgs.length > 0) {
      byStepIndex.set(idx, stepMsgs);
      for (const msg of stepMsgs) {
        allWarnings.push({ stepIndex: idx, nodeId: st.nodeId, nodeName: node.name, message: msg });
      }
    }
  });

  return { byStepIndex, allWarnings };
}

/** 纯函数调换路径步骤顺序，返回新的 steps 副本；越界时返回原顺序拷贝。 */
export function reorderPathStep(steps = [], fromIndex, toIndex) {
  const next = steps.map(s => ({ ...s }));
  if (
    !Number.isSafeInteger(fromIndex) ||
    !Number.isSafeInteger(toIndex) ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= next.length ||
    toIndex >= next.length ||
    fromIndex === toIndex
  ) {
    return next;
  }
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

/** 计算当前路径执行进度及下一个建议推进步骤（忽略软删除知识点）。 */
export function computePathProgress(plan, effectiveState) {
  const activeNodeMap = new Map((effectiveState?.knowledgeNodes || []).filter(n => !n.deleted).map(n => [n.id, n]));
  const activeSteps = (plan?.steps || []).filter(st => activeNodeMap.has(st.nodeId));
  let completed = 0;
  let skipped = 0;
  let pending = 0;
  let nextStepIndex = -1;
  let nextStep = null;

  (plan?.steps || []).forEach((st, idx) => {
    if (!activeNodeMap.has(st.nodeId)) return;
    if (st.status === 'completed') {
      completed++;
    } else if (st.status === 'skipped') {
      skipped++;
    } else {
      pending++;
      if (nextStepIndex < 0) {
        nextStepIndex = idx;
        nextStep = st;
      }
    }
  });

  const total = activeSteps.length;
  const doneOrSkipped = completed + skipped;
  const percent = total > 0 ? Math.round((doneOrSkipped / total) * 100) : 0;

  return {
    total,
    completed,
    skipped,
    pending,
    doneOrSkipped,
    percent,
    nextStepIndex,
    nextStep,
    isAllResolved: total > 0 && pending === 0
  };
}
