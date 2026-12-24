// Phase 2 知识网络事务仓储：所有持久化写入均在同一 IndexedDB 事务内做修订并发检查、全图检验与审计事件追加。
// 严守：绝不写入或修改第一阶段 `records` store（不触碰卡片原文、评分、来源、分类或迁移身份）。
import * as db from '../db.js';
import { canReview, normalizeCard, organizeRecord } from '../core.js';
import {
  BUILTIN_SUBJECT_BY_ID,
  KNOWLEDGE_STORES,
  MASTERY_LEVELS,
  builtinSubjectIdForCardSubject,
  normalizeKnowledgeEntity,
  validateKnowledgeEntity
} from './model.js';
import {
  effectiveKnowledgeState,
  mappingBusinessKey,
  normalizeRelation,
  recordLinkBusinessKey,
  relationBusinessKey,
  validateKnowledgeState,
  validateRestore
} from './relations.js';
import { normalizeLearningPath, validateLearningPath } from './paths.js';

export const LEARNING_PATHS_META_KEY = 'learningPathsV1';

const own = (obj, key) => Object.hasOwn(obj, key);
const req = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });

async function readStateInTx(stores) {
  const out = {};
  for (const name of KNOWLEDGE_STORES) {
    const rows = await req(stores[name].getAll());
    out[name] = rows.map(row => normalizeKnowledgeEntity(name, row));
  }
  return out;
}

async function readCardsInTx(stores) {
  if (!stores.records) return null;
  const rows = await req(stores.records.getAll());
  return rows.map(r => organizeRecord(normalizeCard(r.data)));
}

/**
 * 仅供同一业务事务内部调用：追加不可变审计事件并按 mutationId 去重防重。
 */
export async function appendLearningEvent(stores, event, mutationId = event?.mutationId || crypto.randomUUID()) {
  if (!stores?.learningEvents) throw Error('审计事件必须在包含 learningEvents 的事务内写入。');
  const now = new Date().toISOString();
  const ev = normalizeKnowledgeEntity('learningEvents', {
    id: event.id || crypto.randomUUID(),
    eventType: event.eventType,
    entityType: event.entityType,
    entityId: event.entityId,
    fromId: event.fromId ?? null,
    toId: event.toId ?? null,
    occurredAt: own(event, 'occurredAt') ? event.occurredAt : now,
    recordedAt: event.recordedAt || now,
    source: event.source || 'user',
    mutationId,
    details: event.details ?? null,
    revision: 1,
    deleted: false,
    deletedAt: null
  });
  validateKnowledgeEntity('learningEvents', ev);

  const dup = await req(stores.learningEvents.index('byMutation').getAll(mutationId));
  if (dup.length) return dup[0];
  stores.learningEvents.put(ev);
  return ev;
}

export async function ensureBuiltinSubjects() {
  return db.ensureBuiltinSubjects();
}

export function readKnowledgeState() {
  return db.withStores(KNOWLEDGE_STORES, 'readonly', s => readStateInTx(s));
}

/**
 * 保存/更新单个知识实体：事务内执行 expectedRevision 并发检查、约束检验并追加 1 条审计事件。
 */
export async function saveKnowledgeEntity(type, draft, expectedRevision) {
  if (!KNOWLEDGE_STORES.includes(type) || type === 'learningEvents') {
    throw Error(`不支持直接编辑或覆盖实体类型：${String(type)}`);
  }
  return db.withStores([...KNOWLEDGE_STORES, 'records'], 'readwrite', async s => {
    const state = await readStateInTx(s);
    const cards = await readCardsInTx(s);
    const now = new Date().toISOString();
    const list = state[type];
    const id = (draft.id && String(draft.id)) || crypto.randomUUID();
    const idx = list.findIndex(x => x.id === id);
    const existing = idx >= 0 ? list[idx] : null;

    if (existing) {
      if (expectedRevision === undefined || expectedRevision !== existing.revision) {
        throw Error('另一标签页或窗口已修改此条目，请重新加载后再保存（已保留当前未提交草稿）。');
      }
      if (type === 'subjects' && (existing.builtinKey !== null || own(BUILTIN_SUBJECT_BY_ID, existing.id))) {
        if ((draft.builtinKey !== undefined && draft.builtinKey !== existing.builtinKey) || !draft.name?.trim()) {
          throw Error('内置学科身份不可改写。');
        }
      }
    } else if (expectedRevision !== undefined && expectedRevision !== 0) {
      throw Error('修订版本不匹配：目标条目尚不存在或已被修改。');
    }

    const baseInput = {
      ...draft,
      id,
      revision: existing ? existing.revision + 1 : 1,
      createdAt: existing ? existing.createdAt : (draft.createdAt || now),
      updatedAt: now,
      deleted: existing ? existing.deleted : false,
      deletedAt: existing ? existing.deletedAt : null
    };
    const nextEntity = type === 'knowledgeRelations'
      ? normalizeRelation(baseInput)
      : normalizeKnowledgeEntity(type, baseInput);
    validateKnowledgeEntity(type, nextEntity);

    if (existing) list[idx] = nextEntity;
    else list.push(nextEntity);

    validateKnowledgeState(state, { cards });

    const ev = await appendLearningEvent(s, {
      eventType: existing ? `${type}_updated` : `${type}_created`,
      entityType: type,
      entityId: nextEntity.id,
      fromId: type === 'knowledgeRelations' ? nextEntity.fromId : type === 'recordKnowledgeLinks' ? nextEntity.recordId : null,
      toId: type === 'knowledgeRelations' ? nextEntity.toId : type === 'recordKnowledgeLinks' ? nextEntity.nodeId : null,
      occurredAt: now,
      source: 'user',
      details: { revision: nextEntity.revision }
    });

    s[type].put(nextEntity);
    return { entity: nextEntity, event: ev };
  });
}

/**
 * 软删除或恢复单个知识实体：
 * - 软删除学科/教材/章节时检查活跃下级并阻断；软删除节点保留其历史边与关联。
 * - 恢复前严格执行有效图校验，阻止恢复重新激活形成环路的边，也不复活单独移除的边/关联。
 */
export async function setKnowledgeDeleted(type, id, deleted, expectedRevision) {
  if (!KNOWLEDGE_STORES.includes(type) || type === 'learningEvents') {
    throw Error(`不支持删除/恢复实体类型：${String(type)}`);
  }
  return db.withStores([...KNOWLEDGE_STORES, 'records'], 'readwrite', async s => {
    const state = await readStateInTx(s);
    const cards = await readCardsInTx(s);
    const list = state[type];
    const idx = list.findIndex(x => x.id === id);
    if (idx < 0) throw Error(`未找到条目 ${type}:${id}。`);
    const existing = list[idx];

    if (expectedRevision !== undefined && expectedRevision !== existing.revision) {
      throw Error('另一标签页或窗口已修改此条目，请刷新后重试。');
    }
    if (type === 'subjects' && deleted && (existing.builtinKey !== null || own(BUILTIN_SUBJECT_BY_ID, existing.id))) {
      throw Error('内置核心学科不可删除；如暂不需要可在学科设置中停用显示。');
    }
    if (existing.deleted === !!deleted) {
      return { entity: existing, event: null };
    }

    const now = new Date().toISOString();
    if (deleted) {
      if (type === 'subjects') {
        const hasBook = state.textbooks.some(t => !t.deleted && t.subjectId === id);
        const hasNode = state.knowledgeNodes.some(n => !n.deleted && n.subjectId === id);
        if (hasBook || hasNode) throw Error('该学科下仍存在未删除的教材或知识点，请先处理后再删除学科。');
      } else if (type === 'textbooks') {
        if (state.textbookSections.some(sec => !sec.deleted && sec.textbookId === id)) {
          throw Error('该教材下仍存在未删除的章节，请先处理章节。');
        }
      } else if (type === 'textbookSections') {
        if (state.textbookSections.some(sec => !sec.deleted && sec.parentId === id)) {
          throw Error('该章节下仍存在未删除的子章节，请先处理子章节。');
        }
      }
      const next = {
        ...existing,
        deleted: true,
        deletedAt: now,
        updatedAt: now,
        revision: existing.revision + 1
      };
      list[idx] = next;
      validateKnowledgeState(state, { cards });
      s[type].put(next);
      const ev = await appendLearningEvent(s, {
        eventType: `${type}_deleted`,
        entityType: type,
        entityId: next.id,
        occurredAt: now,
        source: 'user',
        details: { revision: next.revision }
      });
      return { entity: next, event: ev };
    }

    // 恢复操作：运行完整图检查（严防被删除期间隐藏的边重连成环）
    const restoredCore = validateRestore(state, { entityType: type, id }, { cards });
    const next = {
      ...restoredCore,
      updatedAt: now,
      revision: existing.revision + 1
    };
    list[idx] = next;
    validateKnowledgeState(state, { cards });
    s[type].put(next);
    const ev = await appendLearningEvent(s, {
      eventType: `${type}_restored`,
      entityType: type,
      entityId: next.id,
      occurredAt: now,
      source: 'user',
      details: { revision: next.revision }
    });
    return { entity: next, event: ev };
  });
}

/**
 * 幂等建立学习记录 ↔ 知识点关联（绝不写入或改写 records store，跨学科须显式确认）。
 */
export async function linkRecordKnowledge({ recordId, nodeId, note = '', crossSubjectConfirmed = false }) {
  return db.withStores([...KNOWLEDGE_STORES, 'records'], 'readwrite', async s => {
    const state = await readStateInTx(s);
    const cardRow = await req(s.records.get(recordId));
    if (!cardRow || cardRow.data?.deleted) {
      throw Error('目标学习记录不存在或已移入回收站，无法关联。');
    }
    const node = state.knowledgeNodes.find(n => n.id === nodeId && !n.deleted);
    if (!node) throw Error('目标知识点不存在或已删除，无法关联。');

    const card = organizeRecord(normalizeCard(cardRow.data));
    const cardSubjId = builtinSubjectIdForCardSubject(card.subject);
    const isCrossSubject = node.subjectId !== cardSubjId;
    if (isCrossSubject && crossSubjectConfirmed !== true) {
      throw Error('知识点与学习记录属于不同学科，请先明确确认跨学科关联。');
    }

    const existingActive = state.recordKnowledgeLinks.find(
      l => !l.deleted && l.recordId === recordId && l.nodeId === nodeId
    );
    if (existingActive) {
      return { entity: existingActive, event: null, duplicate: true };
    }

    const now = new Date().toISOString();
    const link = normalizeKnowledgeEntity('recordKnowledgeLinks', {
      id: crypto.randomUUID(),
      recordId,
      nodeId,
      note: typeof note === 'string' ? note : '',
      revision: 1,
      createdAt: now,
      updatedAt: now,
      deleted: false,
      deletedAt: null
    });
    validateKnowledgeEntity('recordKnowledgeLinks', link);
    state.recordKnowledgeLinks.push(link);

    const cards = await readCardsInTx(s);
    validateKnowledgeState(state, { cards });

    s.recordKnowledgeLinks.put(link);
    const ev = await appendLearningEvent(s, {
      eventType: 'record_linked',
      entityType: 'recordKnowledgeLinks',
      entityId: link.id,
      fromId: recordId,
      toId: nodeId,
      occurredAt: now,
      source: 'user',
      details: { crossSubject: isCrossSubject }
    });
    return { entity: link, event: ev, duplicate: false };
  });
}

/** 软删除一条记录关联，不修改学习记录卡片。 */
export function unlinkRecordKnowledge(id, expectedRevision) {
  return setKnowledgeDeleted('recordKnowledgeLinks', id, true, expectedRevision);
}

/** 查询某条学习记录关联的活跃知识点及历史失效端点引用（供记录详情展示）。 */
export function listKnowledgeForRecord(recordId) {
  return db.withStores([...KNOWLEDGE_STORES, 'records'], 'readonly', async s => {
    const state = await readStateInTx(s);
    const cards = await readCardsInTx(s);
    const eff = effectiveKnowledgeState(state, { cards });
    const subjectMap = new Map(state.subjects.map(x => [x.id, x]));
    const nodeMap = new Map(state.knowledgeNodes.map(x => [x.id, x]));

    const activeLinks = eff.recordKnowledgeLinks
      .filter(l => l.recordId === recordId)
      .map(link => {
        const node = nodeMap.get(link.nodeId);
        const subject = node ? subjectMap.get(node.subjectId) : null;
        return { link, node, subject };
      });

    // 保留未单独移除但因节点被软删而暂时隐藏的关联作为只读历史追溯
    const historicalLinks = state.recordKnowledgeLinks
      .filter(l => !l.deleted && l.recordId === recordId && !activeLinks.some(a => a.link.id === l.id))
      .map(link => ({ link, node: nodeMap.get(link.nodeId) || null }));

    return { activeLinks, historicalLinks };
  });
}

/** 查询某个知识点关联的学习记录列表（严格保留原记录分类与 canReview 门禁状态）。 */
export function listRecordsForKnowledge(nodeId) {
  return db.withStores([...KNOWLEDGE_STORES, 'records'], 'readonly', async s => {
    const state = await readStateInTx(s);
    const cardRows = await req(s.records.getAll());
    const cardMap = new Map(cardRows.map(r => [r.id, organizeRecord(normalizeCard(r.data))]));
    const eff = effectiveKnowledgeState(state, { cards: [...cardMap.values()] });

    const activeRecords = eff.recordKnowledgeLinks
      .filter(l => l.nodeId === nodeId)
      .map(link => {
        const card = cardMap.get(link.recordId);
        return {
          link,
          card,
          canReview: !!card && canReview(card),
          recordType: card?.recordType || 'unclassified'
        };
      });

    // 若关联尚未移除但原卡片被移入回收站，在历史引用可见
    const trashedLinks = state.recordKnowledgeLinks
      .filter(l => !l.deleted && l.nodeId === nodeId && cardMap.get(l.recordId)?.deleted)
      .map(link => ({
        link,
        card: cardMap.get(link.recordId),
        canReview: false,
        inTrash: true
      }));

    return { activeRecords, trashedLinks };
  });
}

/**
 * 在知识节点上独立设置或清空用户手动掌握状态覆盖（与自动评估分离持久化，绝不修改第一阶段卡片）。
 */
export async function setNodeManualMastery(nodeId, manualInput, expectedRevision) {
  if (manualInput !== null) {
    if (!manualInput || typeof manualInput !== 'object' || Array.isArray(manualInput)) {
      throw Error('手动掌握参数格式不正确。');
    }
    if (!MASTERY_LEVELS.includes(manualInput.level)) {
      throw Error(`无效的掌握级别：${String(manualInput.level)}`);
    }
  }
  return db.withStores([...KNOWLEDGE_STORES, 'records'], 'readwrite', async s => {
    const state = await readStateInTx(s);
    const cards = await readCardsInTx(s);
    const idx = state.knowledgeNodes.findIndex(n => n.id === nodeId);
    if (idx < 0) throw Error(`未找到知识点 ${nodeId}。`);
    const existing = state.knowledgeNodes[idx];
    if (existing.deleted) throw Error('已删除的知识点不可修改掌握状态。');
    if (expectedRevision !== undefined && expectedRevision !== existing.revision) {
      throw Error('另一标签页或窗口已修改此知识点，请刷新后重试。');
    }

    const now = new Date().toISOString();
    const prevLevel = existing.manualMastery?.level ?? null;
    const nextManual = manualInput === null
      ? null
      : {
          level: manualInput.level,
          note: String(manualInput.note ?? '').trim().slice(0, 500),
          updatedAt: now
        };

    const nextNode = normalizeKnowledgeEntity('knowledgeNodes', {
      ...existing,
      manualMastery: nextManual,
      revision: existing.revision + 1,
      updatedAt: now
    });
    validateKnowledgeEntity('knowledgeNodes', nextNode);
    state.knowledgeNodes[idx] = nextNode;
    validateKnowledgeState(state, { cards });

    const ev = await appendLearningEvent(s, {
      eventType: nextManual ? 'mastery_manual_set' : 'mastery_manual_cleared',
      entityType: 'knowledgeNodes',
      entityId: nextNode.id,
      occurredAt: now,
      source: 'user',
      details: {
        prevLevel,
        nextLevel: nextManual?.level ?? null,
        note: nextManual?.note ?? ''
      }
    });

    s.knowledgeNodes.put(nextNode);
    return { entity: nextNode, event: ev };
  });
}

function lectureContentSignature(n) {
  return JSON.stringify({
    description: n.description || '',
    definition: n.definition || '',
    formulas: Array.isArray(n.formulas) ? n.formulas : [],
    methods: Array.isArray(n.methods) ? n.methods : [],
    examples: Array.isArray(n.examples) ? n.examples : [],
    pitfalls: n.pitfalls || ''
  });
}

function isUntouchedSkeletonNode(loc) {
  return (
    loc.revision === 1 &&
    (!Array.isArray(loc.methods) || loc.methods.length === 0) &&
    (!Array.isArray(loc.examples) || loc.examples.length === 0) &&
    !loc.pitfalls
  );
}

const isCquSubjectId = id => id === 'subject-cpp';
const isCquTextbookId = id => typeof id === 'string' && /^tb-cqu-(calc|la|cpp)-/.test(id);
const isCquSectionId = id => typeof id === 'string' && /^sec-(calc|la|cpp)-/.test(id);
const isCquNodeId = id => typeof id === 'string' && /^(kn-calc-|kn-la-|kn-cpp-)/.test(id);
const isCquMappingId = id => typeof id === 'string' && /^map-(kn-calc-|kn-la-|kn-cpp-)/.test(id);
const isCquRelationId = id => typeof id === 'string' && /^rel-cqu-/.test(id);

function bfsReachable(adj, startId, targetId) {
  if (startId === targetId) return true;
  const visited = new Set([startId]);
  const queue = [startId];
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    const nexts = adj.get(cur);
    if (!nexts) continue;
    for (const nxt of nexts) {
      if (nxt === targetId) return true;
      if (!visited.has(nxt)) {
        visited.add(nxt);
        queue.push(nxt);
      }
    }
  }
  return false;
}

/**
 * 纯函数规划三门实拍教材（87 节全量）对现有本地知识库的无副本平滑增量升级计划：
 * - 不复活任何本地已软删除（deleted: true）实体；
 * - 保留一切用户手工编辑过的知识点、页码、笔记、学习记录关联与手动掌握状态；
 * - 对缺失的学科/教材/章节/知识点/映射与无环关系安全增量补入；对未改动旧骨架原地补全讲义。
 */
export function planCquCatalogUpgrade(rawState, incomingKnowledge = {}, now = new Date().toISOString()) {
  const simState = {
    subjects: [...(rawState.subjects || [])],
    textbooks: [...(rawState.textbooks || [])],
    textbookSections: [...(rawState.textbookSections || [])],
    knowledgeNodes: [...(rawState.knowledgeNodes || [])],
    nodeTextbookMappings: [...(rawState.nodeTextbookMappings || [])],
    knowledgeRelations: [...(rawState.knowledgeRelations || [])],
    recordKnowledgeLinks: [...(rawState.recordKnowledgeLinks || [])],
    learningEvents: [...(rawState.learningEvents || [])]
  };

  const subjById = new Map(simState.subjects.map(s => [s.id, s]));
  const tbById = new Map(simState.textbooks.map(t => [t.id, t]));
  const secById = new Map(simState.textbookSections.map(s => [s.id, s]));
  const nodeIdxById = new Map(simState.knowledgeNodes.map((n, i) => [n.id, i]));
  const mapById = new Map(simState.nodeTextbookMappings.map(m => [m.id, m]));
  const relById = new Map(simState.knowledgeRelations.map(r => [r.id, r]));

  const activeMapKeys = new Set(
    simState.nodeTextbookMappings.filter(m => !m.deleted).map(mappingBusinessKey)
  );
  const activeRelKeys = new Set(
    simState.knowledgeRelations.filter(r => !r.deleted).map(relationBusinessKey)
  );

  const writes = [];
  const summary = {
    addedSubjects: 0,
    addedTextbooks: 0,
    addedSections: 0,
    addedNodes: 0,
    upgradedNodes: 0,
    preservedUserEdited: 0,
    addedMappings: 0,
    addedRelations: 0,
    skippedCycleRelations: 0,
    unchanged: 0,
    upgradedIds: [],
    addedNodeIds: []
  };

  for (const rawSubj of incomingKnowledge.subjects || []) {
    if (!rawSubj || !isCquSubjectId(rawSubj.id) || subjById.has(rawSubj.id)) continue;
    const next = normalizeKnowledgeEntity('subjects', {
      ...rawSubj,
      revision: 1,
      createdAt: now,
      updatedAt: now,
      deleted: false,
      deletedAt: null
    });
    validateKnowledgeEntity('subjects', next);
    simState.subjects.push(next);
    subjById.set(next.id, next);
    writes.push({ store: 'subjects', entity: next, eventType: 'subjects_created', details: { revision: 1, source: 'cqu_upgrade' } });
    summary.addedSubjects++;
  }

  for (const rawTb of incomingKnowledge.textbooks || []) {
    if (!rawTb || !isCquTextbookId(rawTb.id) || tbById.has(rawTb.id)) continue;
    const subj = subjById.get(rawTb.subjectId);
    if (!subj || subj.deleted) continue;
    const next = normalizeKnowledgeEntity('textbooks', {
      ...rawTb,
      revision: 1,
      createdAt: now,
      updatedAt: now,
      deleted: false,
      deletedAt: null
    });
    validateKnowledgeEntity('textbooks', next);
    simState.textbooks.push(next);
    tbById.set(next.id, next);
    writes.push({ store: 'textbooks', entity: next, eventType: 'textbooks_created', details: { revision: 1, source: 'cqu_upgrade' } });
    summary.addedTextbooks++;
  }

  // 章节按先章（parentId === null）后小节两轮补入，防止输入顺序倒置导致父节未就绪
  const incomingSecs = incomingKnowledge.textbookSections || [];
  const orderedSecs = [
    ...incomingSecs.filter(s => s && s.parentId === null),
    ...incomingSecs.filter(s => s && s.parentId !== null)
  ];
  for (const rawSec of orderedSecs) {
    if (!isCquSectionId(rawSec.id) || secById.has(rawSec.id)) continue;
    const tb = tbById.get(rawSec.textbookId);
    if (!tb || tb.deleted) continue;
    if (rawSec.parentId !== null) {
      const parent = secById.get(rawSec.parentId);
      if (!parent || parent.deleted || parent.textbookId !== rawSec.textbookId) continue;
    }
    const next = normalizeKnowledgeEntity('textbookSections', {
      ...rawSec,
      revision: 1,
      createdAt: now,
      updatedAt: now,
      deleted: false,
      deletedAt: null
    });
    validateKnowledgeEntity('textbookSections', next);
    simState.textbookSections.push(next);
    secById.set(next.id, next);
    writes.push({ store: 'textbookSections', entity: next, eventType: 'textbookSections_created', details: { revision: 1, source: 'cqu_upgrade' } });
    summary.addedSections++;
  }

  for (const rawInc of incomingKnowledge.knowledgeNodes || []) {
    if (!rawInc || !isCquNodeId(rawInc.id)) continue;
    const inc = normalizeKnowledgeEntity('knowledgeNodes', rawInc);
    const hasLecture = Boolean(inc.methods.length || inc.examples.length || inc.pitfalls);
    const idx = nodeIdxById.get(inc.id);

    if (idx === undefined) {
      const subj = subjById.get(inc.subjectId);
      if (!subj || subj.deleted) continue;
      const nextNode = normalizeKnowledgeEntity('knowledgeNodes', {
        ...inc,
        revision: 1,
        createdAt: now,
        updatedAt: now,
        deleted: false,
        deletedAt: null
      });
      validateKnowledgeEntity('knowledgeNodes', nextNode);
      nodeIdxById.set(nextNode.id, simState.knowledgeNodes.length);
      simState.knowledgeNodes.push(nextNode);
      writes.push({
        store: 'knowledgeNodes',
        entity: nextNode,
        eventType: 'knowledgeNodes_created',
        details: { revision: 1, source: 'cqu_upgrade' }
      });
      summary.addedNodeIds.push(nextNode.id);
      summary.addedNodes++;
      continue;
    }

    const loc = simState.knowledgeNodes[idx];
    if (loc.deleted) continue;
    if (!hasLecture) continue;

    if (lectureContentSignature(loc) === lectureContentSignature(inc)) {
      summary.unchanged++;
      continue;
    }

    if (!isUntouchedSkeletonNode(loc)) {
      summary.preservedUserEdited++;
      continue;
    }

    const prevRevision = loc.revision;
    const nextNode = normalizeKnowledgeEntity('knowledgeNodes', {
      ...loc,
      description: inc.description,
      definition: inc.definition,
      formulas: inc.formulas,
      methods: inc.methods,
      examples: inc.examples,
      pitfalls: inc.pitfalls,
      sortOrder: inc.sortOrder,
      revision: prevRevision + 1,
      updatedAt: now
    });
    validateKnowledgeEntity('knowledgeNodes', nextNode);
    simState.knowledgeNodes[idx] = nextNode;
    writes.push({
      store: 'knowledgeNodes',
      entity: nextNode,
      eventType: 'knowledgeNodes_lecture_upgraded',
      details: { prevRevision, nextRevision: nextNode.revision }
    });
    summary.upgradedIds.push(nextNode.id);
    summary.upgradedNodes++;
  }

  for (const rawMap of incomingKnowledge.nodeTextbookMappings || []) {
    if (!rawMap || !isCquMappingId(rawMap.id) || mapById.has(rawMap.id)) continue;
    const inc = normalizeKnowledgeEntity('nodeTextbookMappings', {
      ...rawMap,
      revision: 1,
      createdAt: now,
      updatedAt: now,
      deleted: false,
      deletedAt: null
    });
    const nodeIdx = nodeIdxById.get(inc.nodeId);
    const node = nodeIdx !== undefined ? simState.knowledgeNodes[nodeIdx] : null;
    const sec = secById.get(inc.sectionId);
    const tb = sec ? tbById.get(sec.textbookId) : null;
    if (!node || node.deleted || !sec || sec.deleted || !tb || tb.deleted) continue;
    if (node.subjectId !== tb.subjectId) continue;
    const bKey = mappingBusinessKey(inc);
    if (activeMapKeys.has(bKey)) continue;

    validateKnowledgeEntity('nodeTextbookMappings', inc);
    simState.nodeTextbookMappings.push(inc);
    mapById.set(inc.id, inc);
    activeMapKeys.add(bKey);
    writes.push({
      store: 'nodeTextbookMappings',
      entity: inc,
      eventType: 'nodeTextbookMappings_created',
      details: { revision: 1, source: 'cqu_upgrade' }
    });
    summary.addedMappings++;
  }

  // 构建当前活跃同向邻接图，逐条防环检验后补入新增知识关系
  const activeSubjIds = new Set(simState.subjects.filter(s => !s.deleted).map(s => s.id));
  const activeNodeMap = new Map(
    simState.knowledgeNodes.filter(n => !n.deleted && activeSubjIds.has(n.subjectId)).map(n => [n.id, n])
  );
  const prereqAdj = new Map();
  const containsAdj = new Map();
  const addEdge = (adj, u, v) => {
    if (!adj.has(u)) adj.set(u, []);
    adj.get(u).push(v);
  };
  for (const r of simState.knowledgeRelations) {
    if (r.deleted || !activeNodeMap.has(r.fromId) || !activeNodeMap.has(r.toId)) continue;
    if (r.type === 'prerequisite') addEdge(prereqAdj, r.fromId, r.toId);
    else if (r.type === 'contains') addEdge(containsAdj, r.fromId, r.toId);
  }

  for (const rawRel of incomingKnowledge.knowledgeRelations || []) {
    if (!rawRel || !isCquRelationId(rawRel.id) || relById.has(rawRel.id)) continue;
    const inc = normalizeRelation({
      ...rawRel,
      revision: 1,
      createdAt: now,
      updatedAt: now,
      deleted: false,
      deletedAt: null
    });
    const fromNode = activeNodeMap.get(inc.fromId);
    const toNode = activeNodeMap.get(inc.toId);
    if (!fromNode || !toNode) continue;
    if ((inc.type === 'prerequisite' || inc.type === 'contains') && fromNode.subjectId !== toNode.subjectId) {
      continue;
    }
    const rKey = relationBusinessKey(inc);
    if (activeRelKeys.has(rKey)) continue;

    if (inc.type === 'prerequisite') {
      if (bfsReachable(prereqAdj, inc.toId, inc.fromId)) {
        summary.skippedCycleRelations++;
        continue;
      }
      addEdge(prereqAdj, inc.fromId, inc.toId);
    } else if (inc.type === 'contains') {
      if (bfsReachable(containsAdj, inc.toId, inc.fromId)) {
        summary.skippedCycleRelations++;
        continue;
      }
      addEdge(containsAdj, inc.fromId, inc.toId);
    }

    simState.knowledgeRelations.push(inc);
    relById.set(inc.id, inc);
    activeRelKeys.add(rKey);
    writes.push({
      store: 'knowledgeRelations',
      entity: inc,
      eventType: 'knowledgeRelations_created',
      fromId: inc.fromId,
      toId: inc.toId,
      details: { revision: 1, source: 'cqu_upgrade' }
    });
    summary.addedRelations++;
  }

  const hasChanges = writes.length > 0;
  return {
    simState,
    writes,
    hasChanges,
    summary: {
      ...summary,
      upgraded: summary.upgradedNodes
    }
  };
}

/**
 * 为已导入过旧版三门教材（42 节点或骨架包）的用户无副本平滑增量升级至全部 87 小节全覆盖：
 * - 新增本地尚缺失的 45 个知识点、教材映射及无环关系（不复活任何用户软删项）；
 * - 原地补全仍未修改过的旧骨架讲义；
 * - 完整保留用户手工编辑过的节点、页码、记录关联与手动掌握状态。
 */
export async function upgradeCquCatalogPack(incomingKnowledge = {}) {
  return db.withStores([...KNOWLEDGE_STORES, 'records'], 'readwrite', async s => {
    const state = await readStateInTx(s);
    const cards = await readCardsInTx(s);
    const now = new Date().toISOString();
    const plan = planCquCatalogUpgrade(state, incomingKnowledge, now);

    if (plan.hasChanges) {
      validateKnowledgeState(plan.simState, { cards });
      for (const w of plan.writes) {
        s[w.store].put(w.entity);
        await appendLearningEvent(s, {
          eventType: w.eventType,
          entityType: w.store,
          entityId: w.entity.id,
          fromId: w.fromId ?? null,
          toId: w.toId ?? null,
          occurredAt: null,
          recordedAt: now,
          source: 'import',
          details: w.details
        });
      }
    }

    return plan.summary;
  });
}

/** 向后兼容包装：仅针对知识点数组的原地讲义升级调用。 */
export function upgradeCquLectureNodes(incomingNodes = []) {
  return upgradeCquCatalogPack({ knowledgeNodes: incomingNodes });
}

function normalizePathsBucket(rawBucket) {
  const rev = Number.isSafeInteger(rawBucket?.revision) && rawBucket.revision >= 0 ? rawBucket.revision : 0;
  const rawPlans = Array.isArray(rawBucket?.plans) ? rawBucket.plans : [];
  return {
    revision: rev,
    plans: rawPlans.map(p => normalizeLearningPath(p))
  };
}

/** 只读获取保存在 meta['learningPathsV1'] 中的全部学习路径（含软删除历史）。 */
export function readLearningPathsState() {
  return db.withStores(['meta'], 'readonly', async s => {
    const row = await req(s.meta.get(LEARNING_PATHS_META_KEY));
    return normalizePathsBucket(row?.value);
  });
}

/**
 * 在知识事务内创建或更新一条学习路径（乐观并发检查 + 外键验证 + 可选伴生轨迹审计事件）。
 * 严守：绝不写入或改写 records store。
 */
export async function saveLearningPath(planDraft, expectedRevision, eventSpec = null) {
  return db.withStores([...KNOWLEDGE_STORES, 'meta', 'records'], 'readwrite', async s => {
    const state = await readStateInTx(s);
    const metaRow = await req(s.meta.get(LEARNING_PATHS_META_KEY));
    const bucket = normalizePathsBucket(metaRow?.value);
    const now = new Date().toISOString();

    const id = (planDraft?.id && String(planDraft.id)) || `path-${crypto.randomUUID()}`;
    const idx = bucket.plans.findIndex(p => p.id === id);
    const existing = idx >= 0 ? bucket.plans[idx] : null;

    if (existing) {
      if (expectedRevision === undefined || expectedRevision !== existing.revision) {
        throw Error('另一标签页或窗口已修改此学习路径，请刷新后重试。');
      }
    } else if (expectedRevision !== undefined && expectedRevision !== 0) {
      throw Error('修订版本不匹配：学习路径尚不存在或已被修改。');
    }

    const nodeIdSet = new Set(state.knowledgeNodes.map(n => n.id));
    const subjectIdSet = new Set(state.subjects.map(sb => sb.id));
    const nextPlan = normalizeLearningPath({
      ...planDraft,
      id,
      revision: existing ? existing.revision + 1 : 1,
      createdAt: existing ? existing.createdAt : (planDraft.createdAt || now),
      updatedAt: now,
      deleted: existing ? existing.deleted : false,
      deletedAt: existing ? existing.deletedAt : null
    });
    validateLearningPath(nextPlan, { nodeIdSet, subjectIdSet });

    const nextPlans = [...bucket.plans];
    if (idx >= 0) nextPlans[idx] = nextPlan;
    else nextPlans.push(nextPlan);

    const nextBucketRev = bucket.revision + 1;
    s.meta.put({ id: LEARNING_PATHS_META_KEY, value: { revision: nextBucketRev, plans: nextPlans } });

    let ev = null;
    if (eventSpec && eventSpec.eventType) {
      const targetNodeId = eventSpec.nodeId && nodeIdSet.has(eventSpec.nodeId) ? eventSpec.nodeId : null;
      ev = await appendLearningEvent(s, {
        eventType: eventSpec.eventType,
        entityType: targetNodeId ? 'knowledgeNodes' : 'learningPaths',
        entityId: targetNodeId || nextPlan.id,
        occurredAt: eventSpec.occurredAt !== undefined ? eventSpec.occurredAt : now,
        recordedAt: now,
        source: 'user',
        details: {
          planId: nextPlan.id,
          planTitle: nextPlan.title,
          revision: nextPlan.revision,
          ...(eventSpec.details || {})
        }
      });
    }

    return { plan: nextPlan, bucketRevision: nextBucketRev, event: ev };
  });
}

/** 软删除或恢复学习路径（保留在历史回收站中并追加审计事件）。 */
export async function setLearningPathDeleted(planId, deleted, expectedRevision) {
  return db.withStores([...KNOWLEDGE_STORES, 'meta'], 'readwrite', async s => {
    const state = await readStateInTx(s);
    const metaRow = await req(s.meta.get(LEARNING_PATHS_META_KEY));
    const bucket = normalizePathsBucket(metaRow?.value);
    const idx = bucket.plans.findIndex(p => p.id === planId);
    if (idx < 0) throw Error(`未找到学习路径：${planId}`);
    const existing = bucket.plans[idx];

    if (expectedRevision !== undefined && expectedRevision !== existing.revision) {
      throw Error('另一标签页或窗口已修改此学习路径，请刷新后重试。');
    }
    if (existing.deleted === !!deleted) {
      return { plan: existing, event: null };
    }

    const now = new Date().toISOString();
    const nextPlan = normalizeLearningPath({
      ...existing,
      deleted: !!deleted,
      deletedAt: deleted ? now : null,
      updatedAt: now,
      revision: existing.revision + 1
    });
    const nodeIdSet = new Set(state.knowledgeNodes.map(n => n.id));
    const subjectIdSet = new Set(state.subjects.map(sb => sb.id));
    validateLearningPath(nextPlan, { nodeIdSet, subjectIdSet });

    const nextPlans = [...bucket.plans];
    nextPlans[idx] = nextPlan;
    s.meta.put({ id: LEARNING_PATHS_META_KEY, value: { revision: bucket.revision + 1, plans: nextPlans } });

    const ev = await appendLearningEvent(s, {
      eventType: deleted ? 'path_deleted' : 'path_restored',
      entityType: 'learningPaths',
      entityId: nextPlan.id,
      occurredAt: now,
      recordedAt: now,
      source: 'user',
      details: { planId: nextPlan.id, planTitle: nextPlan.title, revision: nextPlan.revision }
    });
    return { plan: nextPlan, event: ev };
  });
}
