import {
  validateCard, parseImport, mergeImportWithIdMap, reconcile, uid, same,
  normalizeCard, mergePendingSources, remapSourceLeads, organizeRecord, completeRecord
} from './core.js';
import {
  KNOWLEDGE_STORES,
  BUILTIN_SUBJECT_BY_ID,
  createBuiltinSubjects,
  emptyKnowledgeState,
  normalizeKnowledgeEntity
} from './knowledge/model.js';
import {
  buildFullBackup,
  parseV5Backup,
  planKnowledgeImport
} from './knowledge/backup.js';

export const SUPPORTED_DB_VERSION = 4;
export const LEGACY_STORES = ['records', 'meta', 'archives', 'backups', 'conflicts'];
export { KNOWLEDGE_STORES };

let connection;
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('matcha-v3') : null;
export const events = new EventTarget();
channel?.addEventListener('message', () => events.dispatchEvent(new Event('change')));
const request = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });

function sanitizeBackup(b) {
  if (!b || typeof b !== 'object') return b;
  const copy = { ...b };
  delete copy._recovery;
  return copy;
}

function sanitizeArchives(list = []) {
  return list.map(a => {
    if (!a || typeof a !== 'object') return a;
    const copy = { ...a };
    delete copy._recovery;
    return copy;
  });
}

function createSchemaStores(db) {
  for (const name of LEGACY_STORES) {
    if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'id' });
  }
  const indexSpecs = {
    subjects: [['byBuiltinKey', 'builtinKey']],
    textbooks: [['bySubject', 'subjectId']],
    textbookSections: [['byTextbook', 'textbookId'], ['byParent', 'parentId']],
    knowledgeNodes: [['bySubject', 'subjectId']],
    nodeTextbookMappings: [['byNode', 'nodeId'], ['bySection', 'sectionId']],
    knowledgeRelations: [['byFrom', 'fromId'], ['byTo', 'toId'], ['byType', 'type']],
    recordKnowledgeLinks: [['byRecord', 'recordId'], ['byNode', 'nodeId']],
    learningEvents: [['byEntity', 'entityId'], ['byMutation', 'mutationId']]
  };
  for (const name of KNOWLEDGE_STORES) {
    const store = db.objectStoreNames.contains(name)
      ? null
      : db.createObjectStore(name, { keyPath: 'id' });
    if (store && indexSpecs[name]) {
      for (const [idxName, keyPath] of indexSpecs[name]) {
        store.createIndex(idxName, keyPath, { unique: false });
      }
    }
  }
}

/**
 * 探测当前浏览器的本地库状态，绝不触发建库、版本升级或数据写入。
 */
export async function inspectLocalSchema() {
  if (typeof indexedDB.databases === 'function') {
    const list = await indexedDB.databases();
    const hit = list.find(d => d.name === 'matcha-space');
    if (!hit) return { exists: false, version: 0 };
    return { exists: true, version: hit.version || 0 };
  }
  return new Promise((ok, no) => {
    let createdZero = false;
    const r = indexedDB.open('matcha-space');
    r.onupgradeneeded = e => {
      if (e.oldVersion === 0) {
        createdZero = true;
        try { e.target.transaction.abort(); } catch {}
      }
    };
    r.onsuccess = () => {
      const db = r.result;
      const version = db.version;
      db.close();
      ok({ exists: true, version });
    };
    r.onerror = () => {
      if (createdZero) ok({ exists: false, version: 0 });
      else no(r.error);
    };
  });
}

async function openExistingLegacyReadonly(requireMaxVersion = SUPPORTED_DB_VERSION) {
  const schema = await inspectLocalSchema();
  if (!schema.exists) throw Error('尚未建立本地学习数据库。');
  if (schema.version > requireMaxVersion) {
    throw Error(`本地数据库版本（${schema.version}）高于本应用支持的版本（${requireMaxVersion}），已安全停止操作。`);
  }
  return new Promise((ok, no) => {
    const r = indexedDB.open('matcha-space');
    r.onupgradeneeded = e => {
      try { e.target.transaction.abort(); } catch {}
      no(Error('未找到现有本地数据库，已中止升级检测。'));
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
}

/** 在申请版本 4 之前只读打开既有数据库，导出标准 V4 学习记录备份。 */
export async function exportLegacyBeforeUpgrade() {
  const legacyDb = await openExistingLegacyReadonly(SUPPORTED_DB_VERSION);
  try {
    return await new Promise((ok, no) => {
      const t = legacyDb.transaction(['records', 'meta', 'archives'], 'readonly');
      t.onabort = () => no(t.error || Error('读取旧版学习资料失败。'));
      (async () => {
        const records = await request(t.objectStore('records').getAll());
        const pendingSources = (await request(t.objectStore('meta').get('pendingSources')))?.value ?? [];
        const history = (await request(t.objectStore('meta').get('history')))?.value ?? { days: [], sessions: [] };
        const archives = sanitizeArchives(await request(t.objectStore('archives').getAll()));
        ok({
          schemaVersion: 4,
          app: '抹茶学习空间',
          exportedAt: new Date().toISOString(),
          cards: records.map(r => organizeRecord(normalizeCard(r.data))),
          pendingSources,
          history,
          archives
        });
      })().catch(e => { try { t.abort(); } catch {} no(e); });
    });
  } finally {
    legacyDb.close();
  }
}

/**
 * 在旧版 v3 数据库内执行升级前准备：校验用户备份确认，并建立固定备份 before-phase2-upgrade-v1。
 * 绝不覆盖原三个固定备份，也不修改任何旧卡片或历史。
 */
export async function preparePhase2Upgrade({ legacyExportConfirmed = false } = {}) {
  if (legacyExportConfirmed !== true) {
    throw Error('升级至 Phase 2 前，请先导出并确认已妥善保存 V4 学习记录备份。');
  }
  const schema = await inspectLocalSchema();
  if (!schema.exists) return { alreadyUpgraded: false, freshInstall: true };
  if (schema.version > SUPPORTED_DB_VERSION) {
    throw Error(`本地数据库版本（${schema.version}）高于本应用支持的版本（${SUPPORTED_DB_VERSION}），已安全停止升级。`);
  }
  if (schema.version >= SUPPORTED_DB_VERSION) {
    return { alreadyUpgraded: true, version: schema.version };
  }

  const legacyDb = await openExistingLegacyReadonly(SUPPORTED_DB_VERSION);
  try {
    return await new Promise((ok, no) => {
      const t = legacyDb.transaction(LEGACY_STORES, 'readwrite');
      let summary = null;
      t.oncomplete = () => ok(summary);
      t.onabort = () => no(t.error || Error('创建升级前固定备份失败，旧数据库保持原样。'));
      t.onerror = () => {};
      (async () => {
        const records = await request(t.objectStore('records').getAll());
        const archives = sanitizeArchives(await request(t.objectStore('archives').getAll()));
        const conflicts = await request(t.objectStore('conflicts').getAll());
        const pendingSources = (await request(t.objectStore('meta').get('pendingSources')))?.value ?? [];
        const history = (await request(t.objectStore('meta').get('history')))?.value ?? { days: [], sessions: [] };

        const existingFixed = await request(t.objectStore('backups').get('before-phase2-upgrade-v1'));
        if (!existingFixed) {
          t.objectStore('backups').put({
            id: 'before-phase2-upgrade-v1',
            pinned: true,
            label: '升级到 Phase 2（数据库版本 4）前的完整固定备份',
            createdAt: new Date().toISOString(),
            schemaVersion: 4,
            cards: records.map(r => normalizeCard(r.data)),
            pendingSources,
            archives,
            history,
            _recovery: {
              fromVersion: legacyDb.version,
              recordRows: structuredClone(records),
              conflicts: structuredClone(conflicts)
            }
          });
        }
        summary = {
          alreadyUpgraded: false,
          backupId: 'before-phase2-upgrade-v1',
          recordCount: records.length,
          conflictCount: conflicts.length,
          archiveCount: archives.length
        };
      })().catch(e => { try { t.abort(); } catch {} no(e); });
    });
  } finally {
    legacyDb.close();
  }
}

export async function openDB() {
  if (connection) return connection;
  const schema = await inspectLocalSchema();
  if (schema.exists && schema.version > SUPPORTED_DB_VERSION) {
    throw Error(`本地数据库版本（${schema.version}）高于本应用支持的版本（${SUPPORTED_DB_VERSION}），已安全停止打开，现有数据未改动。`);
  }
  connection = await new Promise((ok, no) => {
    const r = indexedDB.open('matcha-space', SUPPORTED_DB_VERSION);
    r.onupgradeneeded = () => {
      createSchemaStores(r.result);
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => {
      const err = r.error;
      if (err?.name === 'VersionError') {
        no(Error(`本地数据库版本高于本应用支持的版本（${SUPPORTED_DB_VERSION}），已安全停止打开。`));
      } else {
        no(err);
      }
    };
    r.onblocked = () => no(Error('请关闭其他旧版抹茶页面后重试。'));
  });
  connection.onversionchange = () => {
    try { connection?.close(); } catch {}
    connection = null;
  };
  return connection;
}

async function tx(names, mode, fn) {
  const db = await openDB();
  return new Promise((ok, no) => {
    const t = db.transaction(names, mode);
    let value;
    const stores = Object.fromEntries(names.map(n => [n, t.objectStore(n)]));
    t.oncomplete = () => {
      if (mode === 'readwrite') {
        channel?.postMessage('changed');
        events.dispatchEvent(new Event('change'));
      }
      ok(value);
    };
    t.onabort = () => no(t.error || Error('保存未完成，数据保持原样。'));
    t.onerror = () => {};
    Promise.resolve(fn(stores)).then(v => value = v).catch(e => {
      try { t.abort(); } catch {}
      no(e);
    });
  });
}

/** 向 Phase 2 知识仓储暴露的受控同库事务入口。 */
export function withStores(names, mode, callback) {
  return tx(names, mode, callback);
}

/** 幂等预置四个固定身份的内置学科。 */
export async function ensureBuiltinSubjects() {
  return tx(['subjects'], 'readwrite', async s => {
    const existing = await request(s.subjects.getAll());
    const byId = new Map(existing.map(x => [x.id, x]));
    const now = new Date().toISOString();
    let created = 0;
    for (const def of createBuiltinSubjects(now)) {
      if (!byId.has(def.id)) {
        s.subjects.put(def);
        created++;
      }
    }
    return { created };
  });
}

async function readKnowledgeInStores(s) {
  const out = emptyKnowledgeState();
  for (const name of KNOWLEDGE_STORES) {
    if (!s[name]) continue;
    const rows = await request(s[name].getAll());
    out[name] = rows.map(row => normalizeKnowledgeEntity(name, row));
  }
  return out;
}

export const allRecords = () => tx(['records'], 'readonly', async s => (await request(s.records.getAll())).map(row => ({ ...row, data: organizeRecord(normalizeCard(row.data)) })));
export const allConflicts = () => tx(['conflicts'], 'readonly', s => request(s.conflicts.getAll()));
export async function meta(id, fallback = null) { return tx(['meta'], 'readonly', async s => (await request(s.meta.get(id)))?.value ?? fallback); }
export const setMeta = (id, value) => tx(['meta'], 'readwrite', s => s.meta.put({ id, value }));

export async function bindCloud(owner, project) {
  return tx(['meta'], 'readwrite', async s => {
    const current = (await request(s.meta.get('cloudOwner')))?.value;
    const currentProject = (await request(s.meta.get('cloudProject')))?.value;
    const config = (await request(s.meta.get('cloudConfig')))?.value;
    if ((current && current !== owner) || (currentProject && currentProject !== project) || (config && config.url !== project)) {
      throw Error('此设备已绑定其他账号或云项目，请使用独立浏览器个人资料。');
    }
    s.meta.put({ id: 'cloudOwner', value: owner });
    s.meta.put({ id: 'cloudProject', value: project });
  });
}

export async function assertCloudBinding(owner, project) {
  return tx(['meta'], 'readonly', async s => {
    const current = (await request(s.meta.get('cloudOwner')))?.value;
    const currentProject = (await request(s.meta.get('cloudProject')))?.value;
    if (current !== owner || currentProject !== project) throw Error('账户绑定已改变，同步已停止。请重新登录。');
  });
}

export async function saveCard(card, expectedRevision, { completeOrganization = false } = {}) {
  validateCard(card);
  return tx(['records'], 'readwrite', async s => {
    const prev = await request(s.records.get(card.id));
    const wasPending = prev && organizeRecord(prev.data).recordType === 'pending';
    if (completeOrganization) card = completeRecord(card, card.recordType);
    else if (wasPending) card = { ...card, recordType: 'pending', contentStatus: 'needs_source', organization: prev.data.organization ?? { version: 1, previousType: card.recordType, reason: 'missing_material' } };
    else card = organizeRecord(card);
    validateCard(card);
    if (expectedRevision !== undefined && (prev?.localRevision ?? 0) !== expectedRevision) {
      throw Error('另一页面已修改此题。请关闭编辑器后重新打开，当前文字可先复制保存。');
    }
    const row = { data: structuredClone(card), id: card.id, dirty: true, baseVersion: prev?.baseVersion ?? 0, localRevision: (prev?.localRevision ?? 0) + 1 };
    s.records.put(row);
    return row;
  });
}

async function snapshotIn(s, label, options = {}) {
  const records = await request(s.records.getAll());
  const archives = sanitizeArchives(await request(s.archives.getAll()));
  const history = (await request(s.meta.get('history')))?.value ?? { days: [], sessions: [] };
  const pendingSources = (await request(s.meta.get('pendingSources')))?.value ?? [];
  const hasKnowledge = KNOWLEDGE_STORES.every(k => !!s[k]);
  const knowledge = hasKnowledge ? await readKnowledgeInStores(s) : null;
  const learningPaths = hasKnowledge ? ((await request(s.meta.get('learningPathsV1')))?.value?.plans ?? []) : [];

  const entry = {
    id: options.id ?? new Date().toISOString() + '-' + uid(),
    pinned: !!options.pinned,
    label,
    createdAt: new Date().toISOString(),
    schemaVersion: hasKnowledge ? 5 : 4,
    cards: records.map(r => normalizeCard(r.data)),
    pendingSources,
    archives,
    history
  };
  if (hasKnowledge) {
    entry.knowledge = { schemaVersion: 1, ...knowledge };
    if (Array.isArray(learningPaths) && learningPaths.length > 0) {
      entry.knowledge.learningPaths = structuredClone(learningPaths);
    }
  }
  s.backups.put(entry);

  const backups = await request(s.backups.getAll());
  backups.sort((a, b) => b.id.localeCompare(a.id));
  for (const b of backups.filter(b => !b.pinned).slice(7)) s.backups.delete(b.id);
}

export const backup = label => tx(['records', 'meta', 'archives', 'backups', ...KNOWLEDGE_STORES], 'readwrite', s => snapshotIn(s, label));
export const listBackups = () => tx(['backups'], 'readonly', async s => (await request(s.backups.getAll())).map(sanitizeBackup));
export const getBackup = id => tx(['backups'], 'readonly', async s => sanitizeBackup(await request(s.backups.get(id))));

/** 原 V4 学习记录导出（只包含学习记录、来源、学习历史与档案，不含知识网络）。 */
export async function exportData() {
  return tx(['records', 'meta', 'archives'], 'readonly', async s => ({
    schemaVersion: 4,
    app: '抹茶学习空间',
    exportedAt: new Date().toISOString(),
    cards: (await request(s.records.getAll())).map(r => organizeRecord(normalizeCard(r.data))),
    pendingSources: (await request(s.meta.get('pendingSources')))?.value ?? [],
    history: (await request(s.meta.get('history')))?.value ?? { days: [], sessions: [] },
    archives: sanitizeArchives(await request(s.archives.getAll()))
  }));
}

/** V5 全部数据导出（在涵盖学习记录、全部 8 类知识实体与可选学习路径的单一 readonly 事务中获取一致快照）。 */
export async function exportFullData() {
  return tx(['records', 'meta', 'archives', ...KNOWLEDGE_STORES], 'readonly', async s => {
    const legacy = {
      cards: (await request(s.records.getAll())).map(r => organizeRecord(normalizeCard(r.data))),
      pendingSources: (await request(s.meta.get('pendingSources')))?.value ?? [],
      history: (await request(s.meta.get('history')))?.value ?? { days: [], sessions: [] },
      archives: sanitizeArchives(await request(s.archives.getAll()))
    };
    const knowledge = await readKnowledgeInStores(s);
    const learningPaths = (await request(s.meta.get('learningPathsV1')))?.value?.plans ?? [];
    return buildFullBackup({ legacy, knowledge, learningPaths });
  });
}

function mergeArchivesInTx(s, existingArchives, incomingArchives, label) {
  const usedArchiveIds = new Set(existingArchives.map(a => a.id));
  const comparable = value => {
    if (![3, 4, 5].includes(value?.schemaVersion)) return value;
    const flat = { ...value };
    delete flat.archives;
    delete flat.exportedAt;
    return flat;
  };
  const signatures = new Set(existingArchives.map(a => JSON.stringify(comparable(a.raw ?? a))));
  const queue = [...incomingArchives];
  while (queue.length) {
    const a = queue.pop();
    if (!a || typeof a !== 'object') continue;
    if (a.kind === 'knowledge-conflict-record') {
      const sig = JSON.stringify({ kind: a.kind, resolutions: a.resolutions, conflicts: a.conflicts });
      if (signatures.has(sig)) continue;
      signatures.add(sig);
      let id = typeof a.id === 'string' && a.id.length > 0 && a.id.length <= 180 ? a.id : uid();
      while (usedArchiveIds.has(id)) id = uid();
      usedArchiveIds.add(id);
      s.archives.put({ ...a, id });
      continue;
    }
    if (!a.raw) continue;
    let source = a.raw;
    if ([3, 4].includes(source.schemaVersion) && Array.isArray(source.archives)) {
      queue.push(...source.archives);
      source = { ...source };
      delete source.archives;
    }
    const sig = JSON.stringify(comparable(source));
    if (signatures.has(sig)) continue;
    signatures.add(sig);
    let archiveId = typeof a.id === 'string' && a.id.length > 0 && a.id.length <= 180 ? a.id : uid();
    while (usedArchiveIds.has(archiveId)) archiveId = uid();
    usedArchiveIds.add(archiveId);
    s.archives.put({ ...a, id: archiveId, raw: source });
  }
}

export async function importData(raw, label = 'JSON 导入', extraMeta = null) {
  if (raw?.schemaVersion === 5) {
    const parsed = parseV5Backup(raw, { parseLegacy: parseImport });

    // 事务外只读采样当前状态、规划冲突重映射与修订基准
    const preRead = await tx(
      ['records', 'meta', 'archives', ...KNOWLEDGE_STORES],
      'readonly',
      async s => ({
        rows: await request(s.records.getAll()),
        pendingSources: (await request(s.meta.get('pendingSources')))?.value ?? [],
        history: (await request(s.meta.get('history')))?.value ?? { days: [], sessions: [] },
        archives: await request(s.archives.getAll()),
        knowledge: await readKnowledgeInStores(s),
        pathsBucket: (await request(s.meta.get('learningPathsV1')))?.value ?? { revision: 0, plans: [] }
      })
    );

    const pending = mergePendingSources(preRead.pendingSources, parsed.legacy.pendingSources);
    const cardMerge = mergeImportWithIdMap(
      preRead.rows.map(r => organizeRecord(normalizeCard(r.data))),
      remapSourceLeads(parsed.legacy.cards.map(organizeRecord), pending.idMap),
      { migrationId: parsed.legacy.migrationId }
    );
    const baseCardRevisions = new Map(preRead.rows.map(r => [r.id, r.localRevision]));
    const basePathsRev = Number.isSafeInteger(preRead.pathsBucket?.revision) ? preRead.pathsBucket.revision : 0;
    const plan = await planKnowledgeImport({
      current: preRead.knowledge,
      incoming: parsed.knowledge,
      cardMerge,
      existingArchives: preRead.archives,
      currentLearningPaths: preRead.pathsBucket?.plans ?? [],
      incomingLearningPaths: parsed.learningPaths ?? []
    });

    return tx(['records', 'meta', 'archives', 'backups', ...KNOWLEDGE_STORES], 'readwrite', async s => {
      // 并发基准一致性复核，避免基于陈旧预览误提交
      const curRows = await request(s.records.getAll());
      if (curRows.length !== baseCardRevisions.size) {
        throw Error('导入期间学习记录发生并发改动，请重新预览后再导入。');
      }
      for (const r of curRows) {
        if (baseCardRevisions.get(r.id) !== r.localRevision) {
          throw Error('另一标签页已修改学习记录，请重新预览后再导入。');
        }
      }
      for (const store of KNOWLEDGE_STORES) {
        const curItems = await request(s[store].getAll());
        const baseMap = plan.baseRevisions[store];
        if (curItems.length !== baseMap.size) {
          throw Error(`导入期间知识实体 ${store} 发生并发改动，请重新预览后再导入。`);
        }
        for (const item of curItems) {
          if (baseMap.get(item.id) !== (item.revision ?? 1)) {
            throw Error('另一标签页已修改知识网络，请重新预览后再导入。');
          }
        }
      }
      const curPathsBucket = (await request(s.meta.get('learningPathsV1')))?.value ?? { revision: 0, plans: [] };
      const curPathsRev = Number.isSafeInteger(curPathsBucket?.revision) ? curPathsBucket.revision : 0;
      if (curPathsRev !== basePathsRev) {
        throw Error('导入期间学习路径发生并发改动，请重新预览后再导入。');
      }

      await snapshotIn(s, '导入前：' + label);
      const existingIds = new Set(curRows.map(r => r.id));
      for (const c of cardMerge.cards) {
        if (!existingIds.has(c.id)) s.records.put({ id: c.id, data: c, dirty: true, baseVersion: 0, localRevision: 1 });
      }
      for (const store of KNOWLEDGE_STORES) {
        for (const item of plan.writes[store]) s[store].put(item);
      }
      if (plan.learningPathsWrites.length > 0) {
        const mergedPlansMap = new Map((curPathsBucket.plans || []).map(p => [p.id, p]));
        for (const lp of plan.learningPathsWrites) mergedPlansMap.set(lp.id, lp);
        s.meta.put({
          id: 'learningPathsV1',
          value: { revision: curPathsRev + 1, plans: [...mergedPlansMap.values()] }
        });
      }

      const existingArchives = await request(s.archives.getAll());
      mergeArchivesInTx(
        s,
        existingArchives,
        [{ id: uid(), label, at: new Date().toISOString(), raw: parsed.raw }, ...plan.conflictsArchive],
        label
      );

      const old = (await request(s.meta.get('history')))?.value ?? { days: [], sessions: [] };
      const sessions = [...old.sessions];
      for (const item of parsed.legacy.history.sessions) if (!sessions.some(x => same(x, item))) sessions.push(item);
      s.meta.put({ id: 'history', value: { days: [...new Set([...old.days, ...parsed.legacy.history.days])].sort(), sessions } });
      s.meta.put({ id: 'pendingSources', value: pending.pendingSources });
      if (extraMeta) s.meta.put(extraMeta);

      return {
        added: cardMerge.added,
        copies: cardMerge.copies,
        pendingAdded: pending.added,
        knowledgeAdded: plan.counts.added,
        knowledgeCopies: plan.counts.copies,
        knowledgeMergedUnique: plan.counts.mergedUnique,
        knowledgeConflicts: plan.counts.archivedConflicts
      };
    });
  }

  // V4 及更早格式：严守第一阶段既有语义，绝不改动 8 类知识 stores
  const parsed = parseImport(raw);
  return tx(['records', 'meta', 'archives', 'backups'], 'readwrite', async s => {
    await snapshotIn(s, '导入前：' + label);
    const rows = await request(s.records.getAll());
    const pending = mergePendingSources((await request(s.meta.get('pendingSources')))?.value ?? [], parsed.pendingSources);
    const merged = mergeImportWithIdMap(
      rows.map(r => organizeRecord(normalizeCard(r.data))),
      remapSourceLeads(parsed.cards.map(organizeRecord), pending.idMap),
      { migrationId: parsed.migrationId }
    );
    const ids = new Set(rows.map(r => r.id));
    for (const c of merged.cards) if (!ids.has(c.id)) s.records.put({ id: c.id, data: c, dirty: true, baseVersion: 0, localRevision: 1 });

    const existingArchives = await request(s.archives.getAll());
    mergeArchivesInTx(s, existingArchives, [{ id: uid(), label, at: new Date().toISOString(), raw: parsed.raw }], label);

    const old = (await request(s.meta.get('history')))?.value ?? { days: [], sessions: [] };
    const sessions = [...old.sessions];
    for (const item of parsed.history.sessions) if (!sessions.some(x => same(x, item))) sessions.push(item);
    s.meta.put({ id: 'history', value: { days: [...new Set([...old.days, ...parsed.history.days])].sort(), sessions } });
    s.meta.put({ id: 'pendingSources', value: pending.pendingSources });
    if (extraMeta) s.meta.put(extraMeta);
    return { added: merged.added, copies: merged.copies, pendingAdded: pending.added };
  });
}

export async function migrateLegacy() {
  const raw = localStorage.getItem('matcha-learning-v1');
  if (!raw || await meta('legacyMigrated')) return null;
  return importData(JSON.parse(raw), '同源旧版自动迁移', { id: 'legacyMigrated', value: true });
}

export async function acceptRemote(remote) {
  validateCard(remote.payload);
  if (remote.id !== remote.payload.id || !Number.isSafeInteger(remote.version) || remote.version < 1) throw Error('云端记录格式不正确。');
  return tx(['records', 'conflicts'], 'readwrite', async s => {
    const local = await request(s.records.get(remote.id));
    const action = reconcile(local, remote);
    if (action === 'pull') s.records.put({ id: remote.id, data: remote.payload, baseVersion: remote.version, dirty: false, localRevision: (local?.localRevision ?? 0) + 1 });
    if (action === 'ack') s.records.put({ ...local, baseVersion: remote.version, dirty: false });
    if (action === 'conflict') s.conflicts.put({ id: remote.id, local: local.data, remote, at: new Date().toISOString() });
    return action;
  });
}

export async function acknowledge(remote, sentRevision) {
  return tx(['records'], 'readwrite', async s => {
    const current = await request(s.records.get(remote.id));
    if (!current) return;
    s.records.put({ ...current, baseVersion: remote.version, dirty: current.localRevision !== sentRevision });
  });
}

export async function resolveConflict(id, choice) {
  return tx(['records', 'conflicts', 'backups', 'meta', 'archives', ...KNOWLEDGE_STORES], 'readwrite', async s => {
    const c = await request(s.conflicts.get(id));
    if (!c) return;
    await snapshotIn(s, '解决同步冲突前');
    const row = await request(s.records.get(id));
    if (choice === 'both') {
      const copy = { ...row.data, id: uid(), title: (row.data.title + '（本机冲突副本）').slice(0, 200), deleted: false };
      s.records.put({ id: copy.id, data: copy, dirty: true, baseVersion: 0, localRevision: 1 });
    }
    const data = choice === 'local' ? row.data : c.remote.payload;
    s.records.put({ id, data, baseVersion: c.remote.version, dirty: choice === 'local', localRevision: row.localRevision + 1 });
    s.conflicts.delete(id);
  });
}

// Classification-only upgrade: keep IDs, user fields, review events and tombstones.
export async function finalizePhaseOneRecords() {
  return tx(['records', 'meta', 'archives', 'backups', ...KNOWLEDGE_STORES], 'readwrite', async s => {
    if ((await request(s.meta.get('phase1FinalV1')))?.value) return { changed: 0 };
    const rows = await request(s.records.getAll());
    const changes = rows.map(row => ({ row, data: organizeRecord(row.data) })).filter(({ row, data }) => !same(row.data, data));
    if (changes.length) {
      await snapshotIn(s, '阶段一最后完善前的完整备份', { id: 'before-phase1-final-v1', pinned: true });
      for (const { row, data } of changes) s.records.put({ ...row, data, dirty: true, localRevision: (row.localRevision ?? 0) + 1 });
    }
    s.meta.put({ id: 'phase1FinalV1', value: true });
    return { changed: changes.length };
  });
}

export async function organizeExistingRecords() {
  return tx(['records', 'meta', 'archives', 'backups', ...KNOWLEDGE_STORES], 'readwrite', async s => {
    if ((await request(s.meta.get('cardOrganizationV1')))?.value) return { changed: 0 };
    const rows = await request(s.records.getAll());
    const changes = rows.map(row => ({ row, data: organizeRecord(row.data) })).filter(({ row, data }) => data.recordType !== row.data.recordType);
    if (changes.length) {
      await snapshotIn(s, '卡片整理前的完整备份', { id: 'before-card-organization-v1', pinned: true });
      for (const { row, data } of changes) s.records.put({ ...row, data, dirty: true, localRevision: (row.localRevision ?? 0) + 1 });
    }
    s.meta.put({ id: 'cardOrganizationV1', value: true });
    return { changed: changes.length };
  });
}

// Preserve raw notes/history and create a permanent snapshot before repairing
// classifications from an already-installed 3.4.0 database.
export async function repairPhaseOneRecords() {
  return tx(['records', 'meta', 'archives', 'backups', ...KNOWLEDGE_STORES], 'readwrite', async s => {
    if ((await request(s.meta.get('phase1RepairV1')))?.value) return { changed: 0 };
    const rows = await request(s.records.getAll());
    const changes = rows.map(row => ({ row, data: organizeRecord(row.data) })).filter(({ row, data }) => !same(row.data, data));
    if (changes.length) {
      await snapshotIn(s, '阶段一缺陷修复前的完整备份', { id: 'before-phase1-repair-v1', pinned: true });
      for (const { row, data } of changes) s.records.put({ ...row, data, dirty: true, localRevision: (row.localRevision ?? 0) + 1 });
    }
    s.meta.put({ id: 'phase1RepairV1', value: true });
    return { changed: changes.length };
  });
}
