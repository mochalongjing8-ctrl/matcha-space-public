// Phase 2 V5 全部备份契约、解析校验、冲突判定、闭包 ISOLATION 与引用重映射（不直接导入 core.js 或 db.js）。
import {
  BUILTIN_SUBJECT_BY_ID,
  KNOWLEDGE_STORES,
  normalizeKnowledgeEntity,
  safeClonePlain
} from './model.js';
import {
  mappingBusinessKey,
  normalizeRelation,
  recordLinkBusinessKey,
  relationBusinessKey,
  validateKnowledgeState
} from './relations.js';
import { normalizeLearningPath, validateLearningPath } from './paths.js';

const own = (obj, key) => Object.hasOwn(obj, key);

export function canonicalJson(v) {
  if (Array.isArray(v)) return '[' + v.map(canonicalJson).join(',') + ']';
  if (v && typeof v === 'object') {
    return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canonicalJson(v[k])).join(',') + '}';
  }
  return JSON.stringify(v);
}

export async function sha256Hex(str) {
  const bytes = new TextEncoder().encode(str);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function stripRecovery(archives = []) {
  return archives.map(a => {
    if (!a || typeof a !== 'object') return a;
    const copy = safeClonePlain(a);
    delete copy._recovery;
    return copy;
  });
}

/** 构造顶层 schemaVersion=5 完整备份（不含凭据、令牌或内部恢复元数据；含可选学习路径）。 */
export function buildFullBackup({ legacy, knowledge, learningPaths = null }, exportedAt = new Date().toISOString()) {
  const k = knowledge || {};
  const paths = Array.isArray(learningPaths) ? learningPaths : (Array.isArray(k.learningPaths) ? k.learningPaths : []);
  const knowledgePayload = {
    schemaVersion: 1,
    subjects: structuredClone(k.subjects ?? []),
    textbooks: structuredClone(k.textbooks ?? []),
    textbookSections: structuredClone(k.textbookSections ?? []),
    knowledgeNodes: structuredClone(k.knowledgeNodes ?? []),
    nodeTextbookMappings: structuredClone(k.nodeTextbookMappings ?? []),
    knowledgeRelations: structuredClone(k.knowledgeRelations ?? []),
    recordKnowledgeLinks: structuredClone(k.recordKnowledgeLinks ?? []),
    learningEvents: structuredClone(k.learningEvents ?? [])
  };
  if (paths.length > 0) {
    knowledgePayload.learningPaths = structuredClone(paths);
  }
  return {
    schemaVersion: 5,
    app: '抹茶学习空间',
    exportedAt,
    cards: structuredClone(legacy?.cards ?? []),
    pendingSources: structuredClone(legacy?.pendingSources ?? []),
    history: structuredClone(legacy?.history ?? { days: [], sessions: [] }),
    archives: stripRecovery(legacy?.archives ?? []),
    knowledge: knowledgePayload
  };
}

/** 解析并原子校验 V5 备份（含内层 knowledge schemaVersion=1、可选 learningPaths、旧卡片契约与完整图约束）。 */
export function parseV5Backup(raw, { parseLegacy }) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw Error('备份文件格式不正确。');
  }
  if (raw.schemaVersion !== 5) {
    throw Error(`不支持的 V5 备份版本：${String(raw.schemaVersion)}。`);
  }
  if (typeof parseLegacy !== 'function') {
    throw Error('缺少旧学习记录解析器 parseLegacy。');
  }
  const k = raw.knowledge;
  if (!k || typeof k !== 'object' || Array.isArray(k)) {
    throw Error('V5 备份缺少 knowledge 数据。');
  }
  if (k.schemaVersion !== 1) {
    throw Error(`不支持的知识网络架构版本：${String(k.schemaVersion)}。`);
  }
  for (const store of KNOWLEDGE_STORES) {
    if (!Array.isArray(k[store])) {
      throw Error(`V5 备份 knowledge 缺少有效数组：${store}`);
    }
  }
  if (k.learningPaths !== undefined && !Array.isArray(k.learningPaths)) {
    throw Error('V5 备份 knowledge.learningPaths 必须为数组。');
  }

  const legacyCompat = {
    schemaVersion: 4,
    cards: raw.cards ?? [],
    pendingSources: raw.pendingSources ?? [],
    history: raw.history ?? { days: [], sessions: [] },
    archives: raw.archives ?? []
  };
  if (own(raw, 'migration') && raw.migration !== undefined) legacyCompat.migration = raw.migration;
  const parsedLegacy = parseLegacy(legacyCompat);

  const normalized = {};
  for (const store of KNOWLEDGE_STORES) {
    normalized[store] = k[store].map(item => (
      store === 'knowledgeRelations' ? normalizeRelation(item) : normalizeKnowledgeEntity(store, item)
    ));
  }

  validateKnowledgeState(normalized, { cards: parsedLegacy.cards });

  const nodeIdSet = new Set(normalized.knowledgeNodes.map(n => n.id));
  const subjectIdSet = new Set(normalized.subjects.map(s => s.id));
  const normalizedPaths = (k.learningPaths || []).map(rawPath => {
    const p = normalizeLearningPath(rawPath);
    return validateLearningPath(p, { nodeIdSet, subjectIdSet });
  });

  return {
    legacy: parsedLegacy,
    knowledge: normalized,
    learningPaths: normalizedPaths,
    raw: structuredClone(raw)
  };
}

function topoSortSections(sections) {
  const byId = new Map(sections.map(s => [s.id, s]));
  const depth = new Map();
  const calc = s => {
    if (depth.has(s.id)) return depth.get(s.id);
    if (!s.parentId || !byId.has(s.parentId)) { depth.set(s.id, 0); return 0; }
    const d = calc(byId.get(s.parentId)) + 1;
    depth.set(s.id, d);
    return d;
  };
  for (const s of sections) calc(s);
  return [...sections].sort((a, b) => depth.get(a.id) - depth.get(b.id));
}

function makeArchiveEntry(label, conflicts, resolutions) {
  return {
    id: crypto.randomUUID(),
    kind: 'knowledge-conflict-record',
    label,
    at: new Date().toISOString(),
    resolutions,
    conflicts
  };
}

/**
 * 在写入前计算完整的知识网络合并计划（无副作用，遵循 PRD §9.2 七类确定性冲突语义）。
 */
export async function planKnowledgeImport({
  current,
  incoming,
  cardMerge,
  existingArchives = [],
  currentLearningPaths = [],
  incomingLearningPaths = null
}) {
  const localById = {};
  const activeByBiz = {};
  const deletedByBiz = {};
  const baseRevisions = {};

  for (const store of KNOWLEDGE_STORES) {
    const arr = current[store] || [];
    localById[store] = new Map(arr.map(x => [x.id, structuredClone(x)]));
    baseRevisions[store] = new Map(arr.map(x => [x.id, x.revision ?? 1]));
  }

  const localPathById = new Map(
    (currentLearningPaths || []).map(p => [p.id, normalizeLearningPath(p)])
  );
  const allocatedPathIds = new Set(localPathById.keys());
  const learningPathsWrites = [];
  const pathIdMap = new Map();
  const isolatedPaths = new Set();

  const bizFn = {
    nodeTextbookMappings: mappingBusinessKey,
    knowledgeRelations: relationBusinessKey,
    recordKnowledgeLinks: recordLinkBusinessKey
  };
  for (const store of Object.keys(bizFn)) {
    activeByBiz[store] = new Map();
    deletedByBiz[store] = new Map();
    for (const row of localById[store].values()) {
      const k = bizFn[store](row);
      if (row.deleted) deletedByBiz[store].set(k, row);
      else activeByBiz[store].set(k, row);
    }
  }

  const localEventsByMutation = new Map(
    [...localById.learningEvents.values()].map(e => [e.mutationId, e])
  );

  // 从历史 archives 恢复已解决的来件内容指纹，保证修改副本或留档后的重复导入幂等
  const resolvedByFp = new Map();
  for (const arch of existingArchives) {
    if (arch?.kind !== 'knowledge-conflict-record' || !Array.isArray(arch.resolutions)) continue;
    for (const r of arch.resolutions) {
      if (r?.fingerprint && !resolvedByFp.has(r.fingerprint)) {
        resolvedByFp.set(r.fingerprint, r);
      }
    }
  }

  const writes = Object.fromEntries(KNOWLEDGE_STORES.map(s => [s, []]));
  const idMaps = Object.fromEntries(KNOWLEDGE_STORES.map(s => [s, new Map()]));
  const isolated = Object.fromEntries(KNOWLEDGE_STORES.map(s => [s, new Set()]));
  const allocatedIds = Object.fromEntries(
    KNOWLEDGE_STORES.map(s => [s, new Set(localById[s].keys())])
  );
  const conflictItems = [];
  const resolutions = [];
  const counts = { added: 0, copies: 0, mergedUnique: 0, archivedConflicts: 0 };

  const fingerprintOf = async (type, item) => {
    const hash = await sha256Hex(canonicalJson(item));
    return `${type}|${item.id}|${hash}`;
  };

  const allocCopyId = (type, origId, fpHex) => {
    const base = `${origId.slice(0, 110)}-import-${fpHex.slice(0, 12)}`.slice(0, 165);
    let candidate = base;
    let i = 0;
    while (allocatedIds[type].has(candidate)) {
      candidate = `${base}-${++i}`.slice(0, 180);
    }
    allocatedIds[type].add(candidate);
    return candidate;
  };

  const recordResolution = (fp, entityType, incomingId, targetId, action) => {
    resolutions.push({ fingerprint: fp, entityType, incomingId, targetId, action });
    resolvedByFp.set(fp, { fingerprint: fp, entityType, incomingId, targetId, action });
  };

  const archiveConflict = (entityType, reason, item, fp, extra = {}) => {
    counts.archivedConflicts++;
    conflictItems.push({ entityType, reason, incoming: structuredClone(item), fingerprint: fp, ...extra });
  };

  const mapRef = (type, id) => (id !== null && idMaps[type].has(id) ? idMaps[type].get(id) : id);

  // 1. 学科 subjects（内置身份保护 + 普通学科合并/隔离）
  for (const s of incoming.subjects) {
    const fp = await fingerprintOf('subjects', s);
    const prev = resolvedByFp.get(fp);
    if (prev) {
      if (prev.action === 'isolated') isolated.subjects.add(s.id);
      else if (prev.targetId && localById.subjects.has(prev.targetId)) idMaps.subjects.set(s.id, prev.targetId);
      else if (s.builtinKey !== null) idMaps.subjects.set(s.id, s.id);
      continue;
    }
    if (s.builtinKey !== null || own(BUILTIN_SUBJECT_BY_ID, s.id)) {
      const loc = localById.subjects.get(s.id);
      if (!loc) {
        const clean = normalizeKnowledgeEntity('subjects', s);
        writes.subjects.push(clean);
        localById.subjects.set(clean.id, clean);
        allocatedIds.subjects.add(clean.id);
        idMaps.subjects.set(s.id, clean.id);
        counts.added++;
      } else {
        idMaps.subjects.set(s.id, loc.id);
        if (canonicalJson(loc) !== canonicalJson(s)) {
          archiveConflict('subjects', 'builtin_subject_conflict', s, fp, { keptId: loc.id });
          recordResolution(fp, 'subjects', s.id, loc.id, 'mapped_builtin');
        }
      }
      continue;
    }

    const loc = localById.subjects.get(s.id);
    if (!loc) {
      const clean = normalizeKnowledgeEntity('subjects', s);
      writes.subjects.push(clean);
      localById.subjects.set(clean.id, clean);
      allocatedIds.subjects.add(clean.id);
      idMaps.subjects.set(s.id, clean.id);
      counts.added++;
    } else if (canonicalJson(loc) === canonicalJson(s)) {
      idMaps.subjects.set(s.id, loc.id);
    } else if (loc.deleted !== s.deleted || (loc.deleted && s.deleted)) {
      isolated.subjects.add(s.id);
      archiveConflict('subjects', 'tombstone_conflict', s, fp, { keptLocalDeleted: loc.deleted });
      recordResolution(fp, 'subjects', s.id, loc.id, 'isolated');
    } else {
      const fpHash = fp.split('|').pop();
      const copyId = allocCopyId('subjects', s.id, fpHash);
      const copy = { ...normalizeKnowledgeEntity('subjects', s), id: copyId };
      writes.subjects.push(copy);
      localById.subjects.set(copy.id, copy);
      idMaps.subjects.set(s.id, copy.id);
      counts.copies++;
      counts.added++;
      recordResolution(fp, 'subjects', s.id, copy.id, 'copied');
    }
  }

  // 2. 教材 textbooks & 3. 知识点 knowledgeNodes & 4. 章节 textbookSections
  const entitySpecs = [
    { store: 'textbooks', items: incoming.textbooks, deps: item => [['subjects', item.subjectId]], remap: item => ({ ...item, subjectId: mapRef('subjects', item.subjectId) }) },
    { store: 'textbookSections', items: topoSortSections(incoming.textbookSections), deps: item => [['textbooks', item.textbookId], ...(item.parentId ? [['textbookSections', item.parentId]] : [])], remap: item => ({ ...item, textbookId: mapRef('textbooks', item.textbookId), parentId: item.parentId ? mapRef('textbookSections', item.parentId) : null }) },
    { store: 'knowledgeNodes', items: incoming.knowledgeNodes, deps: item => [['subjects', item.subjectId]], remap: item => ({ ...item, subjectId: mapRef('subjects', item.subjectId) }) }
  ];

  for (const spec of entitySpecs) {
    const store = spec.store;
    for (const rawItem of spec.items) {
      const fp = await fingerprintOf(store, rawItem);
      const prev = resolvedByFp.get(fp);
      if (spec.deps(rawItem).some(([depStore, depId]) => isolated[depStore].has(depId))) {
        isolated[store].add(rawItem.id);
        if (!prev) {
          archiveConflict(store, 'isolated_dependency_closure', rawItem, fp);
          recordResolution(fp, store, rawItem.id, null, 'isolated');
        }
        continue;
      }
      if (prev) {
        if (prev.action === 'isolated') isolated[store].add(rawItem.id);
        else if (prev.targetId && localById[store].has(prev.targetId)) idMaps[store].set(rawItem.id, prev.targetId);
        continue;
      }

      const candidate = normalizeKnowledgeEntity(store, spec.remap(rawItem));
      const loc = localById[store].get(candidate.id);
      if (!loc) {
        writes[store].push(candidate);
        localById[store].set(candidate.id, candidate);
        allocatedIds[store].add(candidate.id);
        idMaps[store].set(rawItem.id, candidate.id);
        counts.added++;
      } else if (canonicalJson(loc) === canonicalJson(candidate)) {
        idMaps[store].set(rawItem.id, loc.id);
      } else if (loc.deleted !== candidate.deleted || (loc.deleted && candidate.deleted)) {
        isolated[store].add(rawItem.id);
        archiveConflict(store, 'tombstone_conflict', rawItem, fp, { keptLocalDeleted: loc.deleted });
        recordResolution(fp, store, rawItem.id, loc.id, 'isolated');
      } else {
        const fpHash = fp.split('|').pop();
        const copyId = allocCopyId(store, rawItem.id, fpHash);
        const copy = { ...candidate, id: copyId };
        writes[store].push(copy);
        localById[store].set(copy.id, copy);
        idMaps[store].set(rawItem.id, copy.id);
        counts.copies++;
        counts.added++;
        recordResolution(fp, store, rawItem.id, copy.id, 'copied');
      }
    }
  }

  // 5. 派生关联实体：nodeTextbookMappings, knowledgeRelations, recordKnowledgeLinks
  const linkSpecs = [
    {
      store: 'nodeTextbookMappings',
      items: incoming.nodeTextbookMappings,
      deps: item => [['knowledgeNodes', item.nodeId], ['textbookSections', item.sectionId]],
      remap: item => ({ ...item, nodeId: mapRef('knowledgeNodes', item.nodeId), sectionId: mapRef('textbookSections', item.sectionId) })
    },
    {
      store: 'knowledgeRelations',
      items: incoming.knowledgeRelations,
      deps: item => [['knowledgeNodes', item.fromId], ['knowledgeNodes', item.toId]],
      remap: item => normalizeRelation({ ...item, fromId: mapRef('knowledgeNodes', item.fromId), toId: mapRef('knowledgeNodes', item.toId) })
    },
    {
      store: 'recordKnowledgeLinks',
      items: incoming.recordKnowledgeLinks,
      deps: item => [['knowledgeNodes', item.nodeId]],
      remap: item => ({
        ...item,
        recordId: (cardMerge?.idMap && own(cardMerge.idMap, item.recordId)) ? cardMerge.idMap[item.recordId] : item.recordId,
        nodeId: mapRef('knowledgeNodes', item.nodeId)
      })
    }
  ];

  for (const spec of linkSpecs) {
    const store = spec.store;
    const keyFn = bizFn[store];
    for (const rawItem of spec.items) {
      const fp = await fingerprintOf(store, rawItem);
      const prev = resolvedByFp.get(fp);
      if (spec.deps(rawItem).some(([depStore, depId]) => isolated[depStore].has(depId))) {
        isolated[store].add(rawItem.id);
        if (!prev) {
          archiveConflict(store, 'isolated_dependency_closure', rawItem, fp);
          recordResolution(fp, store, rawItem.id, null, 'isolated');
        }
        continue;
      }
      if (prev) {
        if (prev.action === 'isolated') isolated[store].add(rawItem.id);
        else if (prev.targetId && localById[store].has(prev.targetId)) idMaps[store].set(rawItem.id, prev.targetId);
        continue;
      }

      const candidate = store === 'knowledgeRelations'
        ? spec.remap(rawItem)
        : normalizeKnowledgeEntity(store, spec.remap(rawItem));
      const loc = localById[store].get(candidate.id);
      const cKey = keyFn(candidate);

      const handleActiveUniquePlacement = (entityToWrite, origId) => {
        const key = keyFn(entityToWrite);
        const existingActive = activeByBiz[store].get(key);
        if (existingActive) {
          idMaps[store].set(origId, existingActive.id);
          counts.mergedUnique++;
          if (canonicalJson({ ...existingActive, id: entityToWrite.id }) !== canonicalJson(entityToWrite)) {
            archiveConflict(store, 'unique_business_key_conflict', rawItem, fp, { keptId: existingActive.id, businessKey: key });
          }
          recordResolution(fp, store, origId, existingActive.id, 'mapped_existing_unique');
          return;
        }
        const existingDeleted = deletedByBiz[store].get(key);
        if (existingDeleted) {
          isolated[store].add(origId);
          archiveConflict(store, 'deleted_business_key_conflict', rawItem, fp, { localDeletedId: existingDeleted.id, businessKey: key });
          recordResolution(fp, store, origId, existingDeleted.id, 'isolated');
          return;
        }
        writes[store].push(entityToWrite);
        localById[store].set(entityToWrite.id, entityToWrite);
        allocatedIds[store].add(entityToWrite.id);
        activeByBiz[store].set(key, entityToWrite);
        idMaps[store].set(origId, entityToWrite.id);
        counts.added++;
        if (entityToWrite.id !== origId) {
          counts.copies++;
          recordResolution(fp, store, origId, entityToWrite.id, 'copied');
        }
      };

      if (loc) {
        if (canonicalJson(loc) === canonicalJson(candidate)) {
          idMaps[store].set(rawItem.id, loc.id);
        } else if (loc.deleted !== candidate.deleted || (loc.deleted && candidate.deleted)) {
          isolated[store].add(rawItem.id);
          archiveConflict(store, 'tombstone_conflict', rawItem, fp, { keptLocalDeleted: loc.deleted });
          recordResolution(fp, store, rawItem.id, loc.id, 'isolated');
        } else {
          // 同 ID 且双方均活动但内容不同
          const locKey = keyFn(loc);
          if (cKey !== locKey) {
            // 因端点重映射导致业务键发生变化 -> 为来件生成副本再走业务键去重
            const fpHash = fp.split('|').pop();
            const copyId = allocCopyId(store, rawItem.id, fpHash);
            handleActiveUniquePlacement({ ...candidate, id: copyId }, rawItem.id);
          } else {
            // 同 ID 且业务键相同，仅备注/位置不同 -> 保留本地唯一活动行，差异留档
            idMaps[store].set(rawItem.id, loc.id);
            counts.mergedUnique++;
            archiveConflict(store, 'unique_business_key_conflict', rawItem, fp, { keptId: loc.id, businessKey: locKey });
            recordResolution(fp, store, rawItem.id, loc.id, 'mapped_existing_unique');
          }
        }
      } else {
        if (candidate.deleted) {
          writes[store].push(candidate);
          localById[store].set(candidate.id, candidate);
          allocatedIds[store].add(candidate.id);
          deletedByBiz[store].set(cKey, candidate);
          idMaps[store].set(rawItem.id, candidate.id);
          counts.added++;
        } else {
          handleActiveUniquePlacement(candidate, rawItem.id);
        }
      }
    }
  }

  // 5.5 学习路径 learningPaths（保持在 meta['learningPathsV1']，同样遵守依赖隔离、重映射与副本幂等）
  const rawPathsList = Array.isArray(incomingLearningPaths)
    ? incomingLearningPaths
    : (Array.isArray(incoming.learningPaths) ? incoming.learningPaths : []);

  for (const rawPath of rawPathsList) {
    const fp = await fingerprintOf('learningPaths', rawPath);
    const prev = resolvedByFp.get(fp);

    let depIso = false;
    if (rawPath.subjectId && isolated.subjects.has(rawPath.subjectId)) depIso = true;
    if (rawPath.targetNodeId && isolated.knowledgeNodes.has(rawPath.targetNodeId)) depIso = true;
    if (Array.isArray(rawPath.steps) && rawPath.steps.some(st => isolated.knowledgeNodes.has(st.nodeId))) depIso = true;

    if (depIso) {
      isolatedPaths.add(rawPath.id);
      if (!prev) {
        archiveConflict('learningPaths', 'isolated_dependency_closure', rawPath, fp);
        recordResolution(fp, 'learningPaths', rawPath.id, null, 'isolated');
      }
      continue;
    }
    if (prev) {
      if (prev.action === 'isolated') isolatedPaths.add(rawPath.id);
      else if (prev.targetId && localPathById.has(prev.targetId)) pathIdMap.set(rawPath.id, prev.targetId);
      continue;
    }

    const candidate = normalizeLearningPath({
      ...rawPath,
      subjectId: rawPath.subjectId ? mapRef('subjects', rawPath.subjectId) : null,
      targetNodeId: rawPath.targetNodeId ? mapRef('knowledgeNodes', rawPath.targetNodeId) : null,
      steps: (rawPath.steps || []).map(st => ({
        ...st,
        nodeId: mapRef('knowledgeNodes', st.nodeId)
      }))
    });

    const loc = localPathById.get(candidate.id);
    if (!loc) {
      learningPathsWrites.push(candidate);
      localPathById.set(candidate.id, candidate);
      allocatedPathIds.add(candidate.id);
      pathIdMap.set(rawPath.id, candidate.id);
      counts.added++;
    } else if (canonicalJson(loc) === canonicalJson(candidate)) {
      pathIdMap.set(rawPath.id, loc.id);
    } else if (loc.deleted !== candidate.deleted || (loc.deleted && candidate.deleted)) {
      isolatedPaths.add(rawPath.id);
      archiveConflict('learningPaths', 'tombstone_conflict', rawPath, fp, { keptLocalDeleted: loc.deleted });
      recordResolution(fp, 'learningPaths', rawPath.id, loc.id, 'isolated');
    } else {
      const fpHash = fp.split('|').pop();
      const base = `${rawPath.id.slice(0, 110)}-import-${fpHash.slice(0, 12)}`.slice(0, 165);
      let copyId = base;
      let i = 0;
      while (allocatedPathIds.has(copyId)) {
        copyId = `${base}-${++i}`.slice(0, 180);
      }
      allocatedPathIds.add(copyId);
      const copy = normalizeLearningPath({ ...candidate, id: copyId });
      learningPathsWrites.push(copy);
      localPathById.set(copy.id, copy);
      pathIdMap.set(rawPath.id, copy.id);
      counts.copies++;
      counts.added++;
      recordResolution(fp, 'learningPaths', rawPath.id, copy.id, 'copied');
    }
  }

  // 6. 不可变审计事件 learningEvents
  for (const rawEv of incoming.learningEvents) {
    const fp = await fingerprintOf('learningEvents', rawEv);
    const prev = resolvedByFp.get(fp);

    let depIsolated = false;
    if (own(isolated, rawEv.entityType) && isolated[rawEv.entityType].has(rawEv.entityId)) depIsolated = true;
    if (rawEv.entityType === 'learningPaths' && isolatedPaths.has(rawEv.entityId)) depIsolated = true;
    if (rawEv.entityType === 'knowledgeRelations') {
      if (rawEv.fromId && isolated.knowledgeNodes.has(rawEv.fromId)) depIsolated = true;
      if (rawEv.toId && isolated.knowledgeNodes.has(rawEv.toId)) depIsolated = true;
    }
    if (depIsolated) {
      isolated.learningEvents.add(rawEv.id);
      if (!prev) {
        archiveConflict('learningEvents', 'isolated_dependency_closure', rawEv, fp);
        recordResolution(fp, 'learningEvents', rawEv.id, null, 'isolated');
      }
      continue;
    }
    if (prev) continue;

    let remappedEntityId = rawEv.entityId;
    if (own(idMaps, rawEv.entityType)) {
      remappedEntityId = mapRef(rawEv.entityType, rawEv.entityId);
    } else if (rawEv.entityType === 'learningPaths' && pathIdMap.has(rawEv.entityId)) {
      remappedEntityId = pathIdMap.get(rawEv.entityId);
    } else if ((rawEv.entityType === 'card' || rawEv.entityType === 'records') && cardMerge?.idMap && own(cardMerge.idMap, rawEv.entityId)) {
      remappedEntityId = cardMerge.idMap[rawEv.entityId];
    }
    const candidate = normalizeKnowledgeEntity('learningEvents', {
      ...rawEv,
      entityId: remappedEntityId,
      fromId: rawEv.fromId && rawEv.entityType === 'knowledgeRelations' ? mapRef('knowledgeNodes', rawEv.fromId) : rawEv.fromId,
      toId: rawEv.toId && rawEv.entityType === 'knowledgeRelations' ? mapRef('knowledgeNodes', rawEv.toId) : rawEv.toId
    });

    const locId = localById.learningEvents.get(candidate.id);
    const locMut = localEventsByMutation.get(candidate.mutationId);
    const locMatch = locId || locMut;
    if (locMatch) {
      if (canonicalJson(locMatch) !== canonicalJson(candidate)) {
        archiveConflict('learningEvents', 'immutable_event_conflict', rawEv, fp, { keptId: locMatch.id, keptMutationId: locMatch.mutationId });
        recordResolution(fp, 'learningEvents', rawEv.id, locMatch.id, 'archived_event_conflict');
      }
      continue;
    }

    writes.learningEvents.push(candidate);
    localById.learningEvents.set(candidate.id, candidate);
    localEventsByMutation.set(candidate.mutationId, candidate);
    idMaps.learningEvents.set(rawEv.id, candidate.id);
    counts.added++;
  }

  // 7. 合成最终状态做全图无环与参照完整性最后一道关口检验
  const resultingState = Object.fromEntries(
    KNOWLEDGE_STORES.map(s => [s, [...localById[s].values()]])
  );
  validateKnowledgeState(resultingState, { cards: cardMerge?.cards ?? null });
  const finalNodeIds = new Set(resultingState.knowledgeNodes.map(n => n.id));
  const finalSubjectIds = new Set(resultingState.subjects.map(s => s.id));
  for (const p of localPathById.values()) {
    validateLearningPath(p, { nodeIdSet: finalNodeIds, subjectIdSet: finalSubjectIds });
  }

  const conflictsArchive = (conflictItems.length || resolutions.length)
    ? [makeArchiveEntry('V5 知识网络导入解决档案', conflictItems, resolutions)]
    : [];

  return {
    writes,
    learningPathsWrites,
    idMaps,
    pathIdMap,
    conflictsArchive,
    conflictItems,
    counts,
    baseRevisions
  };
}
