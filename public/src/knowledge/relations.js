// Phase 2 知识关系规范化、完整图一致性检验、活动有效图派生及恢复前校验。
import {
  BUILTIN_SUBJECT_BY_ID,
  KNOWLEDGE_STORES,
  normalizeKnowledgeEntity,
  validateKnowledgeEntity
} from './model.js';

const own = (obj, key) => Object.hasOwn(obj, key);

/**
 * 规范化知识关系边：
 * 1) 拒绝保存派生类型 follows
 * 2) 拒绝自环
 * 3) 对无方向的 related 对称边规范化两端 ID 顺序（字典序较小为 fromId）
 */
export function normalizeRelation(input) {
  const rel = normalizeKnowledgeEntity('knowledgeRelations', input);
  validateKnowledgeEntity('knowledgeRelations', rel);
  if (rel.fromId === rel.toId) {
    throw Error('知识关系不允许自环（起点与终点不能相同）。');
  }
  if (rel.type === 'related' && rel.fromId > rel.toId) {
    const tmp = rel.fromId;
    rel.fromId = rel.toId;
    rel.toId = tmp;
  }
  return rel;
}

/** 规范化后的关系唯一业务键（同一活动集合内不可重复）。 */
export function relationBusinessKey(r) {
  let a = r.fromId;
  let b = r.toId;
  if (r.type === 'related' && a > b) {
    a = r.toId;
    b = r.fromId;
  }
  return `${r.type}|${a}|${b}`;
}

export const mappingBusinessKey = m => `${m.nodeId}|${m.sectionId}`;
export const recordLinkBusinessKey = l => `${l.recordId}|${l.nodeId}`;

function checkAcyclic(edges, labelOf, graphLabel) {
  const adj = new Map();
  const nodes = new Set();
  for (const [u, v] of edges) {
    nodes.add(u);
    nodes.add(v);
    if (!adj.has(u)) adj.set(u, []);
    adj.get(u).push(v);
  }
  // 0: 未访问, 1: 正在递归栈上, 2: 已完成
  const color = new Map();
  const stack = [];
  const stackIdx = new Map();

  function dfs(u) {
    color.set(u, 1);
    stackIdx.set(u, stack.length);
    stack.push(u);
    const nexts = adj.get(u) || [];
    for (const v of nexts) {
      const c = color.get(v) || 0;
      if (c === 1) {
        const start = stackIdx.get(v);
        const cycle = [...stack.slice(start), v].map(id => `${labelOf(id)}(${id})`).join(' → ');
        throw Error(`${graphLabel}存在循环依赖：${cycle}`);
      }
      if (c === 0) dfs(v);
    }
    stack.pop();
    stackIdx.delete(u);
    color.set(u, 2);
  }

  for (const n of nodes) {
    if ((color.get(n) || 0) === 0) dfs(n);
  }
}

/**
 * 全量校验八类知识实体集合：
 * - 单体字段契约与每表 ID 唯一性
 * - 内置学科身份唯一且匹配
 * - 所有外键（含已删除历史引用）存在性，拒绝悬空引用
 * - 章节树无环与同教材归属
 * - 跨学科规则：教材映射/prerequisite/contains 必须同学科；related/applies_to 允许跨学科
 * - 活动唯一键不重复 & 有效活动图的 prerequisite / contains 均无环
 */
export function validateKnowledgeState(state, { cards = null } = {}) {
  if (!state || typeof state !== 'object' || Array.isArray(state)) {
    throw Error('知识状态必须为对象。');
  }
  const byType = new Map();
  for (const store of KNOWLEDGE_STORES) {
    const arr = state[store];
    if (!Array.isArray(arr)) throw Error(`知识状态缺少数组 ${store}。`);
    const map = new Map();
    for (const rawItem of arr) {
      const item = store === 'knowledgeRelations'
        ? validateKnowledgeEntity(store, rawItem)
        : validateKnowledgeEntity(store, rawItem);
      if (item.fromId !== undefined && store === 'knowledgeRelations' && item.fromId === item.toId) {
        throw Error(`知识关系 ${item.id} 不允许自环。`);
      }
      if (map.has(item.id)) throw Error(`实体 ${store} 存在重复 ID：${item.id}`);
      map.set(item.id, item);
    }
    byType.set(store, map);
  }

  const subjects = byType.get('subjects');
  const textbooks = byType.get('textbooks');
  const sections = byType.get('textbookSections');
  const nodes = byType.get('knowledgeNodes');
  const mappings = byType.get('nodeTextbookMappings');
  const relations = byType.get('knowledgeRelations');
  const links = byType.get('recordKnowledgeLinks');
  const events = byType.get('learningEvents');

  // 校验内置学科唯一身份不重不伪
  const seenBuiltinKeys = new Set();
  for (const s of subjects.values()) {
    if (s.builtinKey !== null) {
      if (seenBuiltinKeys.has(s.builtinKey)) throw Error(`存在重复的内置学科标识：${s.builtinKey}`);
      seenBuiltinKeys.add(s.builtinKey);
    }
    if (own(BUILTIN_SUBJECT_BY_ID, s.id) && s.builtinKey !== BUILTIN_SUBJECT_BY_ID[s.id].builtinKey) {
      throw Error(`学科 ${s.id} 的内置身份字段不正确。`);
    }
  }

  for (const t of textbooks.values()) {
    if (!subjects.has(t.subjectId)) throw Error(`教材 ${t.id} 引用了不存在的学科 ${t.subjectId}。`);
  }

  // 校验章节所属教材、父级、同教材约束及静态父子链无环
  for (const sec of sections.values()) {
    if (!textbooks.has(sec.textbookId)) throw Error(`章节 ${sec.id} 引用了不存在的教材 ${sec.textbookId}。`);
    if (sec.parentId !== null) {
      if (sec.parentId === sec.id) throw Error(`章节 ${sec.id} 不允许以自身作为父章节。`);
      const parent = sections.get(sec.parentId);
      if (!parent) throw Error(`章节 ${sec.id} 引用了不存在的父章节 ${sec.parentId}。`);
      if (parent.textbookId !== sec.textbookId) throw Error(`章节 ${sec.id} 与其父章节 ${sec.parentId} 必须属于同一教材。`);
    }
  }
  const sectionEdges = [];
  for (const sec of sections.values()) {
    if (sec.parentId !== null) sectionEdges.push([sec.parentId, sec.id]);
  }
  checkAcyclic(sectionEdges, id => sections.get(id)?.name || id, '教材章节层级');

  for (const n of nodes.values()) {
    if (!subjects.has(n.subjectId)) throw Error(`知识点 ${n.id} 引用了不存在的学科 ${n.subjectId}。`);
  }

  // 教材映射：存在性 + 同学科 + 活动唯一键
  const activeMappingKeys = new Set();
  for (const m of mappings.values()) {
    const n = nodes.get(m.nodeId);
    const sec = sections.get(m.sectionId);
    if (!n) throw Error(`教材映射 ${m.id} 引用了不存在的知识点 ${m.nodeId}。`);
    if (!sec) throw Error(`教材映射 ${m.id} 引用了不存在的章节 ${m.sectionId}。`);
    const tb = textbooks.get(sec.textbookId);
    if (n.subjectId !== tb.subjectId) {
      throw Error(`教材映射 ${m.id} 不允许跨学科关联（知识点与章节所属学科不同）。`);
    }
    if (!m.deleted) {
      const k = mappingBusinessKey(m);
      if (activeMappingKeys.has(k)) throw Error(`存在重复的活跃教材映射：${k}`);
      activeMappingKeys.add(k);
    }
  }

  // 知识关系：存在性 + 学科边界 + 活动规范化唯一键
  const activeRelationKeys = new Set();
  for (const r of relations.values()) {
    const from = nodes.get(r.fromId);
    const to = nodes.get(r.toId);
    if (!from || !to) throw Error(`知识关系 ${r.id} 引用了不存在的知识点端点（${r.fromId} → ${r.toId}）。`);
    if ((r.type === 'prerequisite' || r.type === 'contains') && from.subjectId !== to.subjectId) {
      throw Error(`关系 ${r.id}（${r.type}）仅允许在同一学科的知识点之间建立。`);
    }
    if (!r.deleted) {
      const k = relationBusinessKey(r);
      if (activeRelationKeys.has(k)) throw Error(`存在重复的活跃知识关系：${k}`);
      activeRelationKeys.add(k);
    }
  }

  // 学习记录关联：节点存在性 + 可选卡片集合存在性 + 活动唯一键
  let cardMap = null;
  if (cards !== null) {
    cardMap = cards instanceof Map ? cards : new Map(cards.map(c => [c.id, c]));
  }
  const activeLinkKeys = new Set();
  for (const l of links.values()) {
    if (!nodes.has(l.nodeId)) throw Error(`记录关联 ${l.id} 引用了不存在的知识点 ${l.nodeId}。`);
    if (cardMap && !cardMap.has(l.recordId)) throw Error(`记录关联 ${l.id} 引用了不存在的学习记录 ${l.recordId}。`);
    if (!l.deleted) {
      const k = recordLinkBusinessKey(l);
      if (activeLinkKeys.has(k)) throw Error(`存在重复的活跃记录关联：${k}`);
      activeLinkKeys.add(k);
    }
  }

  // 审计事件：mutationId 唯一 + 同包引用校验
  const seenMutations = new Set();
  for (const ev of events.values()) {
    if (seenMutations.has(ev.mutationId)) throw Error(`存在重复的审计事件 mutationId：${ev.mutationId}`);
    seenMutations.add(ev.mutationId);
    if (byType.has(ev.entityType)) {
      if (!byType.get(ev.entityType).has(ev.entityId)) {
        throw Error(`审计事件 ${ev.id} 指向不存在的目标 ${ev.entityType}:${ev.entityId}。`);
      }
    } else if ((ev.entityType === 'card' || ev.entityType === 'records') && cardMap) {
      if (!cardMap.has(ev.entityId)) throw Error(`审计事件 ${ev.id} 指向不存在的学习记录 ${ev.entityId}。`);
    }
    if (ev.fromId !== null && byType.has(ev.entityType) && ev.entityType === 'knowledgeRelations' && !nodes.has(ev.fromId)) {
      throw Error(`审计事件 ${ev.id} 引用了不存在的源节点 ${ev.fromId}。`);
    }
    if (ev.toId !== null && byType.has(ev.entityType) && ev.entityType === 'knowledgeRelations' && !nodes.has(ev.toId)) {
      throw Error(`审计事件 ${ev.id} 引用了不存在的目标节点 ${ev.toId}。`);
    }
  }

  // 有效活动图无环检测（prerequisite 与 contains 独立判环）
  const activeSubjectIds = new Set([...subjects.values()].filter(s => !s.deleted).map(s => s.id));
  const activeNodeIds = new Set([...nodes.values()].filter(n => !n.deleted && activeSubjectIds.has(n.subjectId)).map(n => n.id));
  const prereqEdges = [];
  const containsEdges = [];
  for (const r of relations.values()) {
    if (r.deleted || !activeNodeIds.has(r.fromId) || !activeNodeIds.has(r.toId)) continue;
    if (r.type === 'prerequisite') prereqEdges.push([r.fromId, r.toId]);
    else if (r.type === 'contains') containsEdges.push([r.fromId, r.toId]);
  }
  const nodeLabel = id => nodes.get(id)?.name || id;
  checkAcyclic(prereqEdges, nodeLabel, '前置知识关系（prerequisite）');
  checkAcyclic(containsEdges, nodeLabel, '逻辑包含关系（contains）');
}

/** 从原始含软删除状态派生活动有效视图（只读计算，不修改 tombstone）。 */
export function effectiveKnowledgeState(state, { cards = null } = {}) {
  const subjects = state.subjects.filter(s => !s.deleted);
  const activeSubjectIds = new Set(subjects.map(s => s.id));

  const textbooks = state.textbooks.filter(t => !t.deleted && activeSubjectIds.has(t.subjectId));
  const activeTextbookIds = new Set(textbooks.map(t => t.id));

  // 父章节也必须处于活动状态才视为有效章节
  const rawSecMap = new Map(state.textbookSections.filter(s => !s.deleted && activeTextbookIds.has(s.textbookId)).map(s => [s.id, s]));
  const isSecActive = sec => {
    const visited = new Set();
    let cur = sec;
    while (cur) {
      if (visited.has(cur.id)) return false;
      visited.add(cur.id);
      if (cur.parentId === null) return true;
      cur = rawSecMap.get(cur.parentId);
    }
    return false;
  };
  const textbookSections = [...rawSecMap.values()].filter(isSecActive);
  const activeSectionIds = new Set(textbookSections.map(s => s.id));

  const knowledgeNodes = state.knowledgeNodes.filter(n => !n.deleted && activeSubjectIds.has(n.subjectId));
  const activeNodeIds = new Set(knowledgeNodes.map(n => n.id));

  const nodeTextbookMappings = state.nodeTextbookMappings.filter(
    m => !m.deleted && activeNodeIds.has(m.nodeId) && activeSectionIds.has(m.sectionId)
  );
  const knowledgeRelations = state.knowledgeRelations.filter(
    r => !r.deleted && activeNodeIds.has(r.fromId) && activeNodeIds.has(r.toId)
  );

  let activeCardIds = null;
  if (cards !== null) {
    const list = cards instanceof Map ? [...cards.values()] : cards;
    activeCardIds = new Set(list.filter(c => !c.deleted).map(c => c.id));
  }
  const recordKnowledgeLinks = state.recordKnowledgeLinks.filter(
    l => !l.deleted && activeNodeIds.has(l.nodeId) && (!activeCardIds || activeCardIds.has(l.recordId))
  );

  return {
    subjects,
    textbooks,
    textbookSections,
    knowledgeNodes,
    nodeTextbookMappings,
    knowledgeRelations,
    recordKnowledgeLinks,
    learningEvents: state.learningEvents
  };
}

/** 从活动视图派生单个知识点的全部正向/反向关系和教材映射（follows 仅由此派生）。 */
export function deriveNodeConnections(effectiveState, nodeId) {
  const prerequisites = [];
  const follows = [];
  const related = [];
  const parents = [];
  const children = [];
  const appliesTo = [];
  const appliedFrom = [];

  for (const r of effectiveState.knowledgeRelations) {
    if (r.type === 'prerequisite') {
      if (r.toId === nodeId) prerequisites.push({ relationId: r.id, nodeId: r.fromId, position: r.position, note: r.note });
      if (r.fromId === nodeId) follows.push({ relationId: r.id, nodeId: r.toId, position: r.position, note: r.note });
    } else if (r.type === 'contains') {
      if (r.toId === nodeId) parents.push({ relationId: r.id, nodeId: r.fromId, position: r.position, note: r.note });
      if (r.fromId === nodeId) children.push({ relationId: r.id, nodeId: r.toId, position: r.position, note: r.note });
    } else if (r.type === 'related') {
      if (r.fromId === nodeId) related.push({ relationId: r.id, nodeId: r.toId, position: r.position, note: r.note });
      else if (r.toId === nodeId) related.push({ relationId: r.id, nodeId: r.fromId, position: r.position, note: r.note });
    } else if (r.type === 'applies_to') {
      if (r.fromId === nodeId) appliesTo.push({ relationId: r.id, nodeId: r.toId, position: r.position, note: r.note });
      if (r.toId === nodeId) appliedFrom.push({ relationId: r.id, nodeId: r.fromId, position: r.position, note: r.note });
    }
  }

  const byPos = (a, b) => a.position - b.position;
  for (const arr of [prerequisites, follows, related, parents, children, appliesTo, appliedFrom]) arr.sort(byPos);
  const mappings = effectiveState.nodeTextbookMappings.filter(m => m.nodeId === nodeId).sort(byPos);

  return { prerequisites, follows, related, parents, children, appliesTo, appliedFrom, mappings };
}

/**
 * 恢复前全图预检（绝不隐式恢复其他对象，也绝不就地修改输入 state）。
 * 若恢复会重新激活形成环路的边或破坏活动唯一键、或依赖父对象仍处于软删除态，则抛出含详细路径的错误。
 */
export function validateRestore(state, { entityType, id }, { cards = null } = {}) {
  if (!KNOWLEDGE_STORES.includes(entityType) || entityType === 'learningEvents') {
    throw Error(`不支持恢复实体类型：${String(entityType)}`);
  }
  const clone = structuredClone(state);
  const list = clone[entityType];
  const target = list.find(x => x.id === id);
  if (!target) throw Error(`未找到待恢复对象 ${entityType}:${id}。`);
  if (!target.deleted) throw Error(`对象 ${entityType}:${id} 当前未处于删除状态。`);

  // 只恢复目标对象自身
  target.deleted = false;
  target.deletedAt = null;

  // 检查直接依赖端点与归属是否均处于活动状态
  const activeMap = t => new Map(clone[t].filter(x => !x.deleted).map(x => [x.id, x]));
  const subjects = activeMap('subjects');
  const textbooks = activeMap('textbooks');
  const sections = activeMap('textbookSections');
  const nodes = activeMap('knowledgeNodes');

  if (entityType === 'textbooks' && !subjects.has(target.subjectId)) {
    throw Error('无法恢复教材：所属学科尚未恢复或已删除。');
  }
  if (entityType === 'textbookSections') {
    if (!textbooks.has(target.textbookId)) throw Error('无法恢复章节：所属教材尚未恢复或已删除。');
    if (target.parentId !== null && !sections.has(target.parentId)) throw Error('无法恢复章节：上级章节尚未恢复。');
  }
  if (entityType === 'knowledgeNodes' && !subjects.has(target.subjectId)) {
    throw Error('无法恢复知识点：所属学科尚未恢复或已删除。');
  }
  if (entityType === 'nodeTextbookMappings' && (!nodes.has(target.nodeId) || !sections.has(target.sectionId))) {
    throw Error('无法恢复教材映射：关联知识点或教材章节尚未恢复。');
  }
  if (entityType === 'knowledgeRelations' && (!nodes.has(target.fromId) || !nodes.has(target.toId))) {
    throw Error('无法恢复知识关系：两端知识点必须处于未删除状态。');
  }
  if (entityType === 'recordKnowledgeLinks') {
    if (!nodes.has(target.nodeId)) throw Error('无法恢复记录关联：关联知识点尚未恢复。');
    if (cards !== null) {
      const card = (cards instanceof Map ? cards : new Map(cards.map(c => [c.id, c]))).get(target.recordId);
      if (!card || card.deleted) throw Error('无法恢复记录关联：对应学习记录尚在回收站或已不存在。');
    }
  }

  validateKnowledgeState(clone, { cards });
  return target;
}
