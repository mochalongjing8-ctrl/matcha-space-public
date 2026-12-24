// Phase 3 模块 C2 增量云同步单元测试：载荷纯洁度、默认关闭零请求、跨端快进、真并发无损副本、环路隔离与 CAS 重试。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  KNOWLEDGE_STORES,
  createBuiltinSubjects,
  emptyKnowledgeState,
  normalizeKnowledgeEntity
} from '../public/src/knowledge/model.js';
import { normalizeRelation, validateKnowledgeState } from '../public/src/knowledge/relations.js';
import { normalizeLearningPath } from '../public/src/knowledge/paths.js';
import {
  KNOWLEDGE_CLOUD_ENABLED_KEY,
  KNOWLEDGE_CLOUD_META_KEY,
  buildKnowledgeCloudPayload,
  createKnowledgeRemoteAdapter,
  mergeCloudKnowledgeState,
  runKnowledgeCloudSync,
  validateKnowledgeCloudPayload
} from '../public/src/knowledge/cloud-sync.js';

const NOW_A = '2026-11-22T08:00:00.000Z';
const NOW_B = '2026-11-22T09:30:00.000Z';

function makeStoreBox(initialRows = []) {
  const map = new Map(initialRows.map(x => [x.id, structuredClone(x)]));
  const reqWrap = val => ({
    set onsuccess(fn) { queueMicrotask(() => fn()); },
    set onerror(_) {},
    result: val
  });
  return {
    _map: map,
    getAll: () => reqWrap([...map.values()].map(v => structuredClone(v))),
    get: id => reqWrap(map.has(id) ? structuredClone(map.get(id)) : undefined),
    put: val => {
      map.set(val.id, structuredClone(val));
      return reqWrap(val.id);
    }
  };
}

function createMemorySyncDb({ state = null, paths = [], enabled = false, syncMeta = null } = {}) {
  const initState = state || { ...emptyKnowledgeState(), subjects: createBuiltinSubjects(NOW_A) };
  const storeBoxes = Object.fromEntries(
    KNOWLEDGE_STORES.map(s => [s, makeStoreBox(initState[s] || [])])
  );
  const metaRows = [];
  if (enabled !== undefined) metaRows.push({ id: KNOWLEDGE_CLOUD_ENABLED_KEY, value: enabled });
  if (paths.length) metaRows.push({ id: 'learningPathsV1', value: { revision: 1, plans: paths } });
  if (syncMeta) metaRows.push({ id: KNOWLEDGE_CLOUD_META_KEY, value: syncMeta });
  storeBoxes.meta = makeStoreBox(metaRows);
  storeBoxes.archives = makeStoreBox([]);
  const backups = [];

  return {
    backups,
    dumpState: () => Object.fromEntries(
      KNOWLEDGE_STORES.map(s => [s, [...storeBoxes[s]._map.values()].map(v => structuredClone(v))])
    ),
    dumpPaths: () => structuredClone(storeBoxes.meta._map.get('learningPathsV1')?.value?.plans || []),
    dumpArchives: () => [...storeBoxes.archives._map.values()].map(v => structuredClone(v)),
    async meta(id, fallback = null) {
      return storeBoxes.meta._map.has(id) ? structuredClone(storeBoxes.meta._map.get(id).value) : fallback;
    },
    async setMeta(id, value) {
      storeBoxes.meta._map.set(id, { id, value: structuredClone(value) });
    },
    async backup(label) {
      backups.push({ label, at: new Date().toISOString() });
    },
    async withStores(names, _mode, cb) {
      const selected = Object.fromEntries(names.map(n => [n, storeBoxes[n]]));
      return await cb(selected);
    }
  };
}

function makeFakeRemote() {
  let row = null;
  let pullCount = 0;
  let pushCount = 0;
  return {
    get calls() { return { pullCount, pushCount }; },
    seedRemote(version, payload) {
      row = { version, payload: structuredClone(payload), updated_at: NOW_B };
    },
    async pull() {
      pullCount++;
      return row ? structuredClone(row) : null;
    },
    async push(expectedVersion, payload) {
      pushCount++;
      const curVer = row ? row.version : 0;
      if (curVer !== expectedVersion) {
        return { applied: false, conflict: true, record: row ? structuredClone(row) : null };
      }
      row = { version: curVer + 1, payload: structuredClone(payload), updated_at: new Date().toISOString() };
      return { applied: true, conflict: false, record: structuredClone(row) };
    }
  };
}

function makeNode(id, name, revision = 1, extra = {}) {
  return normalizeKnowledgeEntity('knowledgeNodes', {
    id,
    subjectId: 'subject-calculus',
    name,
    revision,
    createdAt: NOW_A,
    updatedAt: NOW_A,
    ...extra
  });
}

function makePath(id, nodeId, revision = 1, stepStatus = 'pending') {
  return normalizeLearningPath({
    id,
    title: `学习路径-${id}`,
    goalType: 'target_node',
    subjectId: 'subject-calculus',
    targetNodeId: nodeId,
    status: stepStatus === 'completed' ? 'completed' : 'active',
    revision,
    steps: [{ nodeId, status: stepStatus, reason: '核心前置', isTarget: true, prereqDepth: 0 }],
    createdAt: NOW_A,
    updatedAt: NOW_A
  });
}

test('buildKnowledgeCloudPayload 严禁包含 PDF 二进制或登录凭据', () => {
  const state = {
    ...emptyKnowledgeState(),
    subjects: createBuiltinSubjects(NOW_A),
    knowledgeNodes: [makeNode('kn-1', '极限存在准则')],
    pdfBlobs: [{ id: 'book-1', blob: new Uint8Array([1, 2, 3]) }],
    credentials: { access_token: 'secret-jwt' }
  };
  const payload = buildKnowledgeCloudPayload(state, [makePath('path-1', 'kn-1')]);
  const text = JSON.stringify(payload);
  assert.equal(Object.hasOwn(payload, 'pdfBlobs'), false);
  assert.equal(Object.hasOwn(payload, 'credentials'), false);
  assert.equal(text.includes('secret-jwt'), false);
  assert.equal(payload.schemaVersion, 1);
  assert.equal(payload.learningPaths.length, 1);
  assert.doesNotThrow(() => validateKnowledgeCloudPayload(payload));
});

test('默认关闭开关时 runKnowledgeCloudSync 跳过同步且 0 网络请求', async () => {
  const db = createMemorySyncDb({ enabled: false });
  const remote = makeFakeRemote();
  const res = await runKnowledgeCloudSync({ db, remote });
  assert.equal(res.skipped, true);
  assert.equal(res.reason, 'disabled');
  assert.equal(remote.calls.pullCount, 0);
  assert.equal(remote.calls.pushCount, 0);
  assert.equal(db.backups.length, 0);
});

test('设备 A 推送 → 新设备 B（含不同初始内置学科时间戳）无冲突拉取并可继续双向快进', async () => {
  const remote = makeFakeRemote();

  // 设备 A：新建节点 kn-limit 与学习路径 path-limit，推上云端 version=1
  const stateA = { ...emptyKnowledgeState(), subjects: createBuiltinSubjects(NOW_A), knowledgeNodes: [makeNode('kn-limit', '函数极限')] };
  const pathA = makePath('path-limit', 'kn-limit', 1, 'pending');
  const dbA = createMemorySyncDb({ state: stateA, paths: [pathA], enabled: true });

  const resA1 = await runKnowledgeCloudSync({ db: dbA, remote });
  assert.equal(resA1.ok, true);
  assert.equal(resA1.action, 'pushed');
  assert.equal(resA1.version, 1);
  assert.equal(dbA.backups.length, 1);

  // 设备 B：另一台全新浏览器（内置 4 学科 createdAt 不同）开启同步后拉取
  const stateB = { ...emptyKnowledgeState(), subjects: createBuiltinSubjects(NOW_B) };
  const dbB = createMemorySyncDb({ state: stateB, paths: [], enabled: true });
  const resB1 = await runKnowledgeCloudSync({ db: dbB, remote });
  assert.equal(resB1.ok, true);
  assert.equal(resB1.action, 'pulled');
  assert.equal(dbB.dumpState().knowledgeNodes.length, 1);
  assert.equal(dbB.dumpPaths().length, 1);
  assert.equal(dbB.dumpArchives().length, 0, '内置学科不同初始时间戳不得误判冲突归档');

  // 设备 A 将路径步标记完成（revision 升至 2）与节点更新笔记（revision 升至 2）并再同步 -> v2
  const stA2 = dbA.dumpState();
  stA2.knowledgeNodes[0] = { ...stA2.knowledgeNodes[0], description: '已更新讲义重点', revision: 2, updatedAt: NOW_B };
  await dbA.withStores(['knowledgeNodes'], 'readwrite', async s => s.knowledgeNodes.put(stA2.knowledgeNodes[0]));
  const updatedPath = makePath('path-limit', 'kn-limit', 2, 'completed');
  await dbA.setMeta('learningPathsV1', { revision: 2, plans: [updatedPath] });

  const resA2 = await runKnowledgeCloudSync({ db: dbA, remote });
  assert.equal(resA2.ok, true);
  assert.equal(resA2.version, 2);

  // 设备 B（未动过以上两条）再次同步：应无损快进（fastForwarded === 2）且不生成副本！
  const resB2 = await runKnowledgeCloudSync({ db: dbB, remote });
  assert.equal(resB2.ok, true);
  assert.equal(resB2.action, 'pulled');
  assert.equal(resB2.stats.fastForwarded, 2);
  assert.equal(resB2.stats.copies, 0);
  const bNodes = dbB.dumpState().knowledgeNodes;
  assert.equal(bNodes.length, 1);
  assert.equal(bNodes[0].description, '已更新讲义重点');
  assert.equal(dbB.dumpPaths()[0].steps[0].status, 'completed');
});

test('双端并发修改同一节点触发无损副本保留与冲突档案留存（0 丢数）', async () => {
  const baseNode = makeNode('kn-same', '连续性', 1);
  const localState = {
    ...emptyKnowledgeState(),
    subjects: createBuiltinSubjects(NOW_A),
    knowledgeNodes: [{ ...baseNode, description: '本机修改的笔记', revision: 2 }]
  };
  const remotePayload = buildKnowledgeCloudPayload({
    ...emptyKnowledgeState(),
    subjects: createBuiltinSubjects(NOW_B),
    knowledgeNodes: [{ ...baseNode, description: '云端手机修改的笔记', revision: 2 }]
  });
  const syncMeta = {
    remoteVersion: 1,
    syncedRevisions: { knowledgeNodes: { 'kn-same': 1 } },
    syncedPathRevisions: {}
  };

  const merged = await mergeCloudKnowledgeState({
    localState,
    localPaths: [],
    remotePayload,
    syncMeta,
    existingArchives: []
  });

  assert.equal(merged.changedLocal, true);
  assert.equal(merged.stats.copies, 1);
  assert.equal(merged.mergedState.knowledgeNodes.length, 2, '本机新版与云端并发版均必须保留');
  const descs = merged.mergedState.knowledgeNodes.map(n => n.description).sort();
  assert.deepEqual(descs, ['云端手机修改的笔记', '本机修改的笔记']);
});

test('双端同时离线互加反向 prerequisite 边会安全隔离成环边而不崩溃', async () => {
  const n1 = makeNode('kn-1', 'A', 1);
  const n2 = makeNode('kn-2', 'B', 1);
  const rLocal = normalizeRelation({
    id: 'rel-local-1-2',
    fromId: 'kn-1',
    toId: 'kn-2',
    type: 'prerequisite',
    createdAt: NOW_A,
    updatedAt: NOW_A
  });
  const rRemote = normalizeRelation({
    id: 'rel-remote-2-1',
    fromId: 'kn-2',
    toId: 'kn-1',
    type: 'prerequisite',
    createdAt: NOW_B,
    updatedAt: NOW_B
  });

  const localState = {
    ...emptyKnowledgeState(),
    subjects: createBuiltinSubjects(NOW_A),
    knowledgeNodes: [n1, n2],
    knowledgeRelations: [rLocal]
  };
  const remotePayload = buildKnowledgeCloudPayload({
    ...emptyKnowledgeState(),
    subjects: createBuiltinSubjects(NOW_B),
    knowledgeNodes: [n1, n2],
    knowledgeRelations: [rRemote]
  });

  const merged = await mergeCloudKnowledgeState({ localState, localPaths: [], remotePayload });
  assert.ok(merged.stats.conflicts >= 1);
  assert.equal(merged.conflictsArchive.length >= 1, true);
  assert.equal(merged.mergedState.knowledgeRelations.length, 1);
  assert.doesNotThrow(() => validateKnowledgeState(merged.mergedState, { cards: null }));
});

test('CAS 版本冲突自动拉取重试并合并成功，且缺表时给出 KNOWLEDGE_SCHEMA_MISSING 提示', async () => {
  const db = createMemorySyncDb({
    state: {
      ...emptyKnowledgeState(),
      subjects: createBuiltinSubjects(NOW_A),
      knowledgeNodes: [makeNode('kn-local', '本机新节点')]
    },
    enabled: true
  });

  const initialRemotePayload = buildKnowledgeCloudPayload({
    ...emptyKnowledgeState(),
    subjects: createBuiltinSubjects(NOW_B),
    knowledgeNodes: [makeNode('kn-cloud', '另一台设备先推的节点')]
  });

  let pushAttempt = 0;
  let serverRow = null;
  const casRaceRemote = {
    async pull() {
      return serverRow; // 首次拉取时远端看似为空
    },
    async push(expected, payload) {
      pushAttempt++;
      if (pushAttempt === 1) {
        // 模拟恰巧在 pull 之后另一设备先提交到了 version=1
        serverRow = { version: 1, payload: initialRemotePayload, updated_at: NOW_B };
        return { applied: false, conflict: true, record: serverRow };
      }
      assert.equal(expected, 1);
      serverRow = { version: 2, payload, updated_at: NOW_B };
      return { applied: true, conflict: false, record: serverRow };
    }
  };

  const res = await runKnowledgeCloudSync({ db, remote: casRaceRemote, maxRetries: 2 });
  assert.equal(res.ok, true);
  assert.equal(res.version, 2);
  assert.equal(pushAttempt, 2);
  assert.equal(db.dumpState().knowledgeNodes.length, 2, '重试合并后两端节点都保留');

  // 测试缺表错误转换
  const fakeSupabaseRemote = {
    async request() {
      throw Error('Could not find the table \'public.matcha_knowledge_sync\' in the schema cache (PGRST205)');
    }
  };
  const adapter = createKnowledgeRemoteAdapter(fakeSupabaseRemote);
  await assert.rejects(
    adapter.pull(),
    err => err.code === 'KNOWLEDGE_SCHEMA_MISSING' && /supabase-knowledge-sync\.sql/.test(err.message)
  );
});
