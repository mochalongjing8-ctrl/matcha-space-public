// Phase 3 独立增量云同步模块：知识网络（8 类 stores）与学习路径（learningPathsV1）三路无损合并与 CAS 同步。
// 严格独立于第一阶段 sync.js 与 supabase.sql；默认 opt-in 关闭，绝不携带本地 PDF Blob 或凭据。
import {
  BUILTIN_SUBJECT_BY_ID,
  KNOWLEDGE_STORES,
  normalizeKnowledgeEntity
} from './model.js';
import { normalizeRelation, validateKnowledgeState } from './relations.js';
import { normalizeLearningPath, validateLearningPath } from './paths.js';
import {
  canonicalJson,
  planKnowledgeImport,
  sha256Hex
} from './backup.js';

export const KNOWLEDGE_CLOUD_ENABLED_KEY = 'knowledgeCloudSyncEnabled';
export const KNOWLEDGE_CLOUD_META_KEY = 'knowledgeCloudSyncMeta';
export const KNOWLEDGE_SCHEMA_SQL_HINT = '云端尚未执行 supabase-knowledge-sync.sql 增量扩展脚本，知识网络暂仅保存在本机。学习记录同步不受影响。';

const MUTABLE_STORES = KNOWLEDGE_STORES.filter(s => s !== 'learningEvents');
const own = (obj, key) => Object.hasOwn(obj, key);
const req = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });

/** 从业务比较中剥离纯修订与创建时间元字段，识别同内容未改动对齐项。 */
function stripSyncTimestampMeta(entity) {
  const copy = { ...entity };
  delete copy.createdAt;
  delete copy.updatedAt;
  delete copy.revision;
  return copy;
}

function isSemanticEqualAtSameRevision(local, remote) {
  if (!local || !remote) return false;
  if ((local.revision ?? 1) !== (remote.revision ?? 1)) return false;
  if (Boolean(local.deleted) !== Boolean(remote.deleted)) return false;
  return canonicalJson(stripSyncTimestampMeta(local)) === canonicalJson(stripSyncTimestampMeta(remote));
}

function isDefaultUnmodifiedBuiltinSubject(store, loc) {
  if (store !== 'subjects' || !loc) return false;
  if (loc.builtinKey === null && !own(BUILTIN_SUBJECT_BY_ID, loc.id)) return false;
  return (loc.revision ?? 1) === 1 && !loc.deleted && !loc.disabled;
}

/** 构造纯知识网络与学习路径云端载荷（严禁包含本地 PDF、账号凭据或第一阶段卡片）。 */
export function buildKnowledgeCloudPayload(knowledgeState = {}, learningPaths = []) {
  const out = { schemaVersion: 1 };
  for (const store of KNOWLEDGE_STORES) {
    const rows = Array.isArray(knowledgeState[store]) ? knowledgeState[store] : [];
    out[store] = rows.map(item => (
      store === 'knowledgeRelations'
        ? normalizeRelation(item)
        : normalizeKnowledgeEntity(store, item)
    ));
  }
  const rawPaths = Array.isArray(learningPaths)
    ? learningPaths
    : (Array.isArray(knowledgeState.learningPaths) ? knowledgeState.learningPaths : []);
  out.learningPaths = rawPaths.map(p => normalizeLearningPath(p));
  return out;
}

/** 规范化并校验远端知识云同步载荷（传入 cards: null 以解耦卡片同步到达顺序）。 */
export function validateKnowledgeCloudPayload(rawPayload) {
  if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
    throw Error('云端知识网络载荷格式无效。');
  }
  if (rawPayload.schemaVersion !== 1) {
    throw Error(`不支持的知识云同步版本：${String(rawPayload.schemaVersion)}。`);
  }
  const normalized = {};
  for (const store of KNOWLEDGE_STORES) {
    if (!Array.isArray(rawPayload[store])) {
      throw Error(`云端知识网络缺少有效数组：${store}`);
    }
    normalized[store] = rawPayload[store].map(item => (
      store === 'knowledgeRelations'
        ? normalizeRelation(item)
        : normalizeKnowledgeEntity(store, item)
    ));
  }
  validateKnowledgeState(normalized, { cards: null });

  const nodeIdSet = new Set(normalized.knowledgeNodes.map(n => n.id));
  const subjectIdSet = new Set(normalized.subjects.map(s => s.id));
  const rawPaths = rawPayload.learningPaths === undefined ? [] : rawPayload.learningPaths;
  if (!Array.isArray(rawPaths)) {
    throw Error('云端 learningPaths 必须为数组。');
  }
  const normalizedPaths = rawPaths.map(p => validateLearningPath(normalizeLearningPath(p), { nodeIdSet, subjectIdSet }));
  return {
    knowledge: normalized,
    learningPaths: normalizedPaths,
    payload: { schemaVersion: 1, ...normalized, learningPaths: normalizedPaths }
  };
}

/** 生成用于基线对齐的修订快照，仅保存轻量 id -> revision 映射。 */
export function buildRevisionSnapshot(knowledgeState = {}, learningPaths = []) {
  const syncedRevisions = {};
  for (const store of MUTABLE_STORES) {
    syncedRevisions[store] = {};
    for (const item of (knowledgeState[store] || [])) {
      syncedRevisions[store][item.id] = item.revision ?? 1;
    }
  }
  const syncedPathRevisions = {};
  for (const p of (learningPaths || [])) {
    syncedPathRevisions[p.id] = p.revision ?? 1;
  }
  return { syncedRevisions, syncedPathRevisions };
}

function makeSyncConflictArchive(label, conflicts, resolutions) {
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
 * 纯函数三路无损合并本地知识状态与云端远端载荷：
 * - 单方修改自动无损快进（fast-forward）；
 * - 双方并发修改交由 planKnowledgeImport 生成确定性无损副本与冲突归档（0 丢数）；
 * - 若新增/快进边引发环路或业务键冲突，安全退回隔离归档而不阻断同步。
 */
export async function mergeCloudKnowledgeState({
  localState,
  localPaths = [],
  remotePayload,
  syncMeta = null,
  existingArchives = []
}) {
  const curState = {};
  for (const store of KNOWLEDGE_STORES) {
    curState[store] = (localState?.[store] || []).map(item => (
      store === 'knowledgeRelations' ? normalizeRelation(item) : normalizeKnowledgeEntity(store, item)
    ));
  }
  const curPaths = (localPaths || []).map(p => normalizeLearningPath(p));

  if (!remotePayload) {
    return {
      changedLocal: false,
      mergedState: curState,
      mergedPaths: curPaths,
      writes: Object.fromEntries(KNOWLEDGE_STORES.map(s => [s, []])),
      learningPathsUpdated: false,
      conflictsArchive: [],
      stats: { fastForwarded: 0, added: 0, copies: 0, conflicts: 0 }
    };
  }

  const parsedRemote = validateKnowledgeCloudPayload(remotePayload);
  const remoteState = parsedRemote.knowledge;
  const remotePaths = parsedRemote.learningPaths;
  const prevRevs = syncMeta?.syncedRevisions || {};
  const prevPathRevs = syncMeta?.syncedPathRevisions || {};

  // 1. 预分流：识别可安全快进、仅本地修改保留、以及需要走无损导入/副本并发处理的远端项
  const workingState = Object.fromEntries(KNOWLEDGE_STORES.map(s => [s, curState[s].map(x => structuredClone(x))]));
  const workingById = Object.fromEntries(KNOWLEDGE_STORES.map(s => [s, new Map(workingState[s].map(x => [x.id, x]))]));

  const workingPathById = new Map(curPaths.map(p => [p.id, structuredClone(p)]));

  const fastForwardWrites = Object.fromEntries(KNOWLEDGE_STORES.map(s => [s, []]));
  const incomingForImport = Object.fromEntries(KNOWLEDGE_STORES.map(s => [s, []]));
  const incomingPathsForImport = [];
  let fastForwardedCount = 0;
  let pathsFastForwarded = false;
  const extraConflicts = [];
  const extraResolutions = [];

  for (const store of MUTABLE_STORES) {
    const localMap = workingById[store];
    const baseStoreRevs = prevRevs[store] || {};
    for (const rItem of remoteState[store]) {
      const lItem = localMap.get(rItem.id);
      if (!lItem) {
        incomingForImport[store].push(structuredClone(rItem));
        continue;
      }
      if (canonicalJson(lItem) === canonicalJson(rItem)) {
        continue;
      }

      const baseRev = baseStoreRevs[rItem.id] ?? 0;
      const lRev = lItem.revision ?? 1;
      const rRev = rItem.revision ?? 1;

      // 首次对齐同内容内置学科或同版内置目录条目时，采纳先入云端的时间戳以消除无效往返 PUSH
      if (isSemanticEqualAtSameRevision(lItem, rItem)) {
        if (baseRev === 0 && (isDefaultUnmodifiedBuiltinSubject(store, lItem) || String(rItem.updatedAt || '') <= String(lItem.updatedAt || ''))) {
          localMap.set(rItem.id, structuredClone(rItem));
          workingState[store] = [...localMap.values()];
          fastForwardWrites[store].push(structuredClone(rItem));
        }
        continue;
      }

      const canFastForward =
        (lRev <= baseRev && rRev > lRev)
        || (baseRev === 0 && isDefaultUnmodifiedBuiltinSubject(store, lItem) && rRev > 1);

      if (canFastForward) {
        // 试应用快进，确保不破坏全图约束与唯一键；若破坏则退回并发导入或冲突留档
        const snapshot = structuredClone(lItem);
        Object.assign(lItem, structuredClone(rItem));
        const trialList = [...localMap.values()];
        const trialState = { ...workingState, [store]: trialList };
        try {
          validateKnowledgeState(trialState, { cards: null });
          localMap.set(rItem.id, structuredClone(rItem));
          workingState[store] = [...localMap.values()];
          fastForwardWrites[store].push(structuredClone(rItem));
          fastForwardedCount++;
        } catch {
          // 回退内存条目，由导入规划器决定去重或归档
          localMap.set(rItem.id, snapshot);
          workingState[store] = [...localMap.values()];
          incomingForImport[store].push(structuredClone(rItem));
        }
        continue;
      }

      // 远端停留在旧基线、仅本机超前修改 -> 保留本地新版等待上推，不反向覆盖或造旧副本
      if (rRev <= baseRev && lRev > rRev) {
        continue;
      }

      // 真并发冲突（双端均在基线后独立修改）-> 交由 planKnowledgeImport 做无损副本与留档
      incomingForImport[store].push(structuredClone(rItem));
    }
  }

  // 不可变审计事件按 id / mutationId 去重纳入
  const localEvIds = new Set(workingState.learningEvents.map(e => e.id));
  const localEvMuts = new Set(workingState.learningEvents.map(e => e.mutationId));
  for (const rEv of remoteState.learningEvents) {
    if (!localEvIds.has(rEv.id) && !localEvMuts.has(rEv.mutationId)) {
      incomingForImport.learningEvents.push(structuredClone(rEv));
    } else {
      const sameId = workingById.learningEvents.get(rEv.id);
      if (sameId && canonicalJson(sameId) !== canonicalJson(rEv)) {
        incomingForImport.learningEvents.push(structuredClone(rEv));
      }
    }
  }

  // 学习路径三路分流
  const baseNodeIds = new Set(workingState.knowledgeNodes.map(n => n.id));
  const baseSubjIds = new Set(workingState.subjects.map(s => s.id));
  for (const rPath of remotePaths) {
    const lPath = workingPathById.get(rPath.id);
    if (!lPath) {
      incomingPathsForImport.push(structuredClone(rPath));
      continue;
    }
    if (canonicalJson(lPath) === canonicalJson(rPath)) {
      continue;
    }
    const baseRev = prevPathRevs[rPath.id] ?? 0;
    if (isSemanticEqualAtSameRevision(lPath, rPath)) {
      if (baseRev === 0 && String(rPath.updatedAt || '') <= String(lPath.updatedAt || '')) {
        workingPathById.set(rPath.id, structuredClone(rPath));
        pathsFastForwarded = true;
      }
      continue;
    }
    const lRev = lPath.revision ?? 1;
    const rRev = rPath.revision ?? 1;

    if (lRev <= baseRev && rRev > lRev) {
      try {
        validateLearningPath(rPath, { nodeIdSet: baseNodeIds, subjectIdSet: baseSubjIds });
        workingPathById.set(rPath.id, structuredClone(rPath));
        fastForwardedCount++;
        pathsFastForwarded = true;
      } catch {
        incomingPathsForImport.push(structuredClone(rPath));
      }
      continue;
    }
    if (rRev <= baseRev && lRev > rRev) {
      continue;
    }
    incomingPathsForImport.push(structuredClone(rPath));
  }

  // 2. 防止并发反向新增边导致全图成环或章节成环：预先过滤会破坏无环性的远端新增/修改边与父章节
  const resolvedByFp = new Set();
  for (const arch of existingArchives) {
    if (arch?.kind === 'knowledge-conflict-record' && Array.isArray(arch.resolutions)) {
      for (const r of arch.resolutions) if (r?.fingerprint) resolvedByFp.add(r.fingerprint);
    }
  }

  const safeCheckState = Object.fromEntries(KNOWLEDGE_STORES.map(s => [s, workingState[s].map(x => structuredClone(x))]));
  const safeNodesIds = new Set([...safeCheckState.knowledgeNodes, ...incomingForImport.knowledgeNodes].map(n => n.id));
  const safeBookIds = new Set([...safeCheckState.textbooks, ...incomingForImport.textbooks].map(b => b.id));

  // 检查章节父链是否成环
  if (incomingForImport.textbookSections.length) {
    const keptSecs = [];
    for (const sec of incomingForImport.textbookSections) {
      if (!safeBookIds.has(sec.textbookId)) {
        keptSecs.push(sec);
        continue;
      }
      const trialSecs = [...safeCheckState.textbookSections.filter(x => x.id !== sec.id), sec];
      try {
        validateKnowledgeState({ ...safeCheckState, textbookSections: trialSecs }, { cards: null });
        safeCheckState.textbookSections = trialSecs;
        keptSecs.push(sec);
      } catch {
        const fp = `textbookSections|${sec.id}|${await sha256Hex(canonicalJson(sec))}`;
        if (!resolvedByFp.has(fp)) {
          extraConflicts.push({ entityType: 'textbookSections', reason: 'cloud_concurrent_hierarchy_cycle', incoming: structuredClone(sec), fingerprint: fp });
          extraResolutions.push({ fingerprint: fp, entityType: 'textbookSections', incomingId: sec.id, targetId: null, action: 'isolated' });
        }
      }
    }
    incomingForImport.textbookSections = keptSecs;
  }

  // 检查知识点新增边是否成环（包括在同 ID 不同方向边或双端互加反向边）
  if (incomingForImport.knowledgeRelations.length) {
    const keptRels = [];
    const trialBaseState = {
      ...safeCheckState,
      knowledgeNodes: [...safeCheckState.knowledgeNodes, ...incomingForImport.knowledgeNodes.filter(n => !workingById.knowledgeNodes.has(n.id))]
    };
    for (const rel of incomingForImport.knowledgeRelations) {
      if (!safeNodesIds.has(rel.fromId) || !safeNodesIds.has(rel.toId)) {
        keptRels.push(rel);
        continue;
      }
      const trialRels = [...trialBaseState.knowledgeRelations, rel];
      try {
        validateKnowledgeState({ ...trialBaseState, knowledgeRelations: trialRels }, { cards: null });
        trialBaseState.knowledgeRelations = trialRels;
        keptRels.push(rel);
      } catch {
        const fp = `knowledgeRelations|${rel.id}|${await sha256Hex(canonicalJson(rel))}`;
        if (!resolvedByFp.has(fp)) {
          extraConflicts.push({ entityType: 'knowledgeRelations', reason: 'cloud_concurrent_cycle_or_duplicate', incoming: structuredClone(rel), fingerprint: fp });
          extraResolutions.push({ fingerprint: fp, entityType: 'knowledgeRelations', incomingId: rel.id, targetId: null, action: 'isolated' });
        }
      }
    }
    incomingForImport.knowledgeRelations = keptRels;
  }

  // 3. 将剩余真并发与远端新增交给经过全套回归验证的 planKnowledgeImport 无损合并器
  const hasAnyIncoming = KNOWLEDGE_STORES.some(s => incomingForImport[s].length > 0) || incomingPathsForImport.length > 0;
  let importPlan = null;
  if (hasAnyIncoming) {
    importPlan = await planKnowledgeImport({
      current: workingState,
      incoming: incomingForImport,
      cardMerge: null,
      existingArchives,
      currentLearningPaths: [...workingPathById.values()],
      incomingLearningPaths: incomingPathsForImport
    });
  }

  const finalState = {};
  const combinedWrites = {};
  for (const store of KNOWLEDGE_STORES) {
    const map = new Map(workingState[store].map(x => [x.id, x]));
    const writeMap = new Map(fastForwardWrites[store].map(x => [x.id, x]));
    if (importPlan) {
      for (const item of importPlan.writes[store]) {
        map.set(item.id, item);
        writeMap.set(item.id, item);
      }
    }
    finalState[store] = [...map.values()];
    combinedWrites[store] = [...writeMap.values()];
  }

  const finalPathMap = new Map(workingPathById);
  if (importPlan) {
    for (const lp of importPlan.learningPathsWrites) {
      finalPathMap.set(lp.id, lp);
    }
  }
  const finalPaths = [...finalPathMap.values()];

  validateKnowledgeState(finalState, { cards: null });
  const finalNodeIds = new Set(finalState.knowledgeNodes.map(n => n.id));
  const finalSubjIds = new Set(finalState.subjects.map(s => s.id));
  for (const p of finalPaths) {
    validateLearningPath(p, { nodeIdSet: finalNodeIds, subjectIdSet: finalSubjIds });
  }

  const conflictsArchive = [...(importPlan?.conflictsArchive || [])];
  if (extraConflicts.length || extraResolutions.length) {
    conflictsArchive.push(makeSyncConflictArchive('云同步环路/结构冲突隔离档案', extraConflicts, extraResolutions));
  }

  const stats = {
    fastForwarded: fastForwardedCount,
    added: importPlan?.counts?.added || 0,
    copies: importPlan?.counts?.copies || 0,
    conflicts: (importPlan?.counts?.archivedConflicts || 0) + extraConflicts.length
  };

  const hasWrites = KNOWLEDGE_STORES.some(s => combinedWrites[s].length > 0);
  const learningPathsUpdated = Boolean(pathsFastForwarded || (importPlan && importPlan.learningPathsWrites.length > 0));
  const changedLocal = Boolean(hasWrites || learningPathsUpdated || conflictsArchive.length > 0);

  return {
    changedLocal,
    mergedState: finalState,
    mergedPaths: finalPaths,
    writes: combinedWrites,
    learningPathsUpdated,
    conflictsArchive,
    stats
  };
}

/** 识别远端尚未执行 supabase-knowledge-sync.sql 的缺表/缺 RPC 错误。 */
export function isMissingKnowledgeSchemaError(err) {
  const msg = String(err?.message || err || '');
  return /404|PGRST205|PGRST202|matcha_knowledge_sync|apply_matcha_knowledge|schema cache|does not exist|Could not find the/i.test(msg);
}

/** 基于已登录的 SupabaseRemote 封装只访问增量知识同步端点的适配器（绝不改动原 sync.js）。 */
export function createKnowledgeRemoteAdapter(supabaseRemote) {
  const wrapError = err => {
    if (isMissingKnowledgeSchemaError(err)) {
      const wrapped = Error(KNOWLEDGE_SCHEMA_SQL_HINT);
      wrapped.code = 'KNOWLEDGE_SCHEMA_MISSING';
      return wrapped;
    }
    return err instanceof Error ? err : Error(String(err));
  };

  return {
    async pull() {
      try {
        const rows = await supabaseRemote.request('/rest/v1/matcha_knowledge_sync?select=version,payload,updated_at&limit=1');
        if (!Array.isArray(rows)) throw Error('云端知识网络响应格式不正确。');
        return rows[0] || null;
      } catch (e) {
        throw wrapError(e);
      }
    },
    async push(expectedVersion, payload) {
      try {
        const res = await supabaseRemote.request('/rest/v1/rpc/apply_matcha_knowledge', {
          method: 'POST',
          body: JSON.stringify({ p_expected: expectedVersion, p_payload: payload })
        });
        if (!res || typeof res !== 'object') throw Error('云端知识网络 CAS 响应缺失。');
        return res;
      } catch (e) {
        throw wrapError(e);
      }
    }
  };
}

/**
 * 执行一次完整的知识网络与学习路径增量云同步（Opt-in 保护、快照保护、三路合并且 CAS 重试）。
 */
export async function runKnowledgeCloudSync({
  db,
  remote,
  guard = async () => {},
  maxRetries = 2
}) {
  const enabled = Boolean(await db.meta(KNOWLEDGE_CLOUD_ENABLED_KEY, false));
  if (!enabled) {
    return { skipped: true, reason: 'disabled' };
  }

  await guard();
  if (typeof db.backup === 'function') {
    await db.backup('知识网络云同步前');
  }

  let remoteRow = await remote.pull();
  let lastMergeStats = { fastForwarded: 0, added: 0, copies: 0, conflicts: 0 };
  let didPullLocal = false;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    // 1. 只读采样本地知识状态、路径、上次基线与冲突档案
    const snapshot = await db.withStores([...KNOWLEDGE_STORES, 'meta', 'archives'], 'readonly', async s => {
      const state = {};
      const baseRevs = {};
      for (const store of KNOWLEDGE_STORES) {
        const rows = await req(s[store].getAll());
        state[store] = rows.map(r => (store === 'knowledgeRelations' ? normalizeRelation(r) : normalizeKnowledgeEntity(store, r)));
        baseRevs[store] = new Map(state[store].map(x => [x.id, x.revision ?? 1]));
      }
      const pathsBucket = (await req(s.meta.get('learningPathsV1')))?.value ?? { revision: 0, plans: [] };
      const syncMeta = (await req(s.meta.get(KNOWLEDGE_CLOUD_META_KEY)))?.value ?? null;
      const archives = await req(s.archives.getAll());
      return {
        localState: state,
        baseRevs,
        basePathsRev: Number.isSafeInteger(pathsBucket?.revision) ? pathsBucket.revision : 0,
        localPaths: (pathsBucket?.plans || []).map(p => normalizeLearningPath(p)),
        syncMeta,
        existingArchives: archives
      };
    });

    // 2. 在内存中完成三路无损合并与安全检验
    const merged = await mergeCloudKnowledgeState({
      localState: snapshot.localState,
      localPaths: snapshot.localPaths,
      remotePayload: remoteRow?.payload || null,
      syncMeta: snapshot.syncMeta,
      existingArchives: snapshot.existingArchives
    });

    lastMergeStats = {
      fastForwarded: lastMergeStats.fastForwarded + merged.stats.fastForwarded,
      added: lastMergeStats.added + merged.stats.added,
      copies: lastMergeStats.copies + merged.stats.copies,
      conflicts: lastMergeStats.conflicts + merged.stats.conflicts
    };

    // 3. 若有远端新变化，同一事务写回本地（先做修订并发守卫）
    if (merged.changedLocal) {
      didPullLocal = true;
      await db.withStores([...KNOWLEDGE_STORES, 'meta', 'archives'], 'readwrite', async s => {
        for (const store of MUTABLE_STORES) {
          for (const item of merged.writes[store]) {
            const cur = await req(s[store].get(item.id));
            const expectedBase = snapshot.baseRevs[store].get(item.id);
            if (expectedBase === undefined && cur) {
              throw Error('同步合入期间本地新建了同名条目，请重试同步。');
            }
            if (expectedBase !== undefined && cur && (cur.revision ?? 1) !== expectedBase) {
              throw Error('同步期间本机正在修改知识网络条目，已取消写入以免覆盖本地修改。');
            }
          }
        }
        const curPathsBucket = (await req(s.meta.get('learningPathsV1')))?.value ?? { revision: 0, plans: [] };
        const curPathsRev = Number.isSafeInteger(curPathsBucket?.revision) ? curPathsBucket.revision : 0;
        if (merged.learningPathsUpdated && curPathsRev !== snapshot.basePathsRev) {
          throw Error('同步期间学习路径发生了本地修改，已保留本地新版本，请稍后重试。');
        }

        for (const store of KNOWLEDGE_STORES) {
          for (const item of merged.writes[store]) s[store].put(item);
        }
        if (merged.learningPathsUpdated) {
          s.meta.put({
            id: 'learningPathsV1',
            value: { revision: curPathsRev + 1, plans: merged.mergedPaths }
          });
        }
        if (merged.conflictsArchive.length > 0) {
          const curArchs = await req(s.archives.getAll());
          const usedIds = new Set(curArchs.map(a => a.id));
          const sigs = new Set(
            curArchs
              .filter(a => a?.kind === 'knowledge-conflict-record')
              .map(a => JSON.stringify({ kind: a.kind, resolutions: a.resolutions, conflicts: a.conflicts }))
          );
          for (const a of merged.conflictsArchive) {
            const sig = JSON.stringify({ kind: a.kind, resolutions: a.resolutions, conflicts: a.conflicts });
            if (sigs.has(sig)) continue;
            sigs.add(sig);
            let aid = a.id;
            while (usedIds.has(aid)) aid = crypto.randomUUID();
            usedIds.add(aid);
            s.archives.put({ ...a, id: aid });
          }
        }
      });
    }

    // 4. 构造待比较/上推的规范载荷，比较是否与云端完全一致
    const nextPayload = buildKnowledgeCloudPayload(merged.mergedState, merged.mergedPaths);
    const normalizedRemoteCanonical = remoteRow?.payload
      ? canonicalJson(validateKnowledgeCloudPayload(remoteRow.payload).payload)
      : null;

    if (remoteRow && canonicalJson(nextPayload) === normalizedRemoteCanonical) {
      const nextRevSnap = buildRevisionSnapshot(merged.mergedState, merged.mergedPaths);
      await db.setMeta(KNOWLEDGE_CLOUD_META_KEY, {
        remoteVersion: remoteRow.version,
        lastSyncedAt: new Date().toISOString(),
        lastSummary: lastMergeStats,
        ...nextRevSnap
      });
      return {
        skipped: false,
        ok: true,
        action: didPullLocal ? 'pulled' : 'noop',
        version: remoteRow.version,
        stats: lastMergeStats
      };
    }

    // 5. 需推送最新状态到云端（CAS 预期版本号）
    await guard();
    const expectedVersion = remoteRow?.version ?? 0;
    const pushRes = await remote.push(expectedVersion, nextPayload);
    if (pushRes.applied === true && pushRes.record) {
      const nextRevSnap = buildRevisionSnapshot(merged.mergedState, merged.mergedPaths);
      await db.setMeta(KNOWLEDGE_CLOUD_META_KEY, {
        remoteVersion: pushRes.record.version,
        lastSyncedAt: new Date().toISOString(),
        lastSummary: lastMergeStats,
        ...nextRevSnap
      });
      return {
        skipped: false,
        ok: true,
        action: didPullLocal ? 'merged_and_pushed' : 'pushed',
        version: pushRes.record.version,
        stats: lastMergeStats
      };
    }

    if (pushRes.conflict === true) {
      remoteRow = pushRes.record || (await remote.pull());
      continue;
    }

    throw Error('云端知识网络返回了未预期的 CAS 响应，本地数据均已完整保留。');
  }

  throw Error('另一台设备同时更新了知识网络，已重试合并但版本仍变化中，请稍后再次点击同步。');
}
