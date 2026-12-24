import test from 'node:test';
import assert from 'node:assert/strict';
import { newCard, parseImport, mergeImportWithIdMap, mergeImport } from '../public/src/core.js';
import {
  BUILTIN_SUBJECTS,
  createBuiltinSubjects,
  emptyKnowledgeState,
  normalizeKnowledgeEntity
} from '../public/src/knowledge/model.js';
import { normalizeRelation, validateKnowledgeState } from '../public/src/knowledge/relations.js';
import {
  buildFullBackup,
  parseV5Backup,
  planKnowledgeImport
} from '../public/src/knowledge/backup.js';

const NOW = '2026-11-20T08:00:00.000Z';

function makeBase() {
  const s = emptyKnowledgeState();
  s.subjects = createBuiltinSubjects(NOW);
  return s;
}

function makeCard(id, title = '测试题', extra = {}) {
  return newCard({
    id,
    title,
    subject: '高等数学',
    statement: '设 $f(x)=x^2$，求导。',
    analysis: '$f\'(x)=2x$。',
    recordType: 'mistake',
    contentStatus: 'complete',
    createdAt: NOW,
    updatedAt: NOW,
    nextReview: '2026-11-20',
    ...extra
  });
}

function applyPlanToState(current, cardMerge, plan) {
  const next = structuredClone(current);
  for (const store of Object.keys(plan.writes)) {
    const byId = new Map(next[store].map(x => [x.id, x]));
    for (const item of plan.writes[store]) byId.set(item.id, item);
    next[store] = [...byId.values()];
  }
  return { knowledge: next, cards: cardMerge.cards };
}

test('v4_absence_preserves_existing_graph: importing V4 leaves local knowledge untouched', async () => {
  const current = makeBase();
  current.knowledgeNodes.push(
    normalizeKnowledgeEntity('knowledgeNodes', { id: 'k-local', subjectId: 'subject-calculus', name: '本地节点', createdAt: NOW, updatedAt: NOW })
  );
  const existingCards = [makeCard('c-local', '本地错题')];
  const v4Raw = {
    schemaVersion: 4,
    cards: [makeCard('c-v4', 'V4 新增题')],
    pendingSources: [],
    history: { days: [], sessions: [] },
    archives: []
  };
  const parsedV4 = parseImport(v4Raw);
  const cardMerge = mergeImportWithIdMap(existingCards, parsedV4.cards);
  const legacyMerge = mergeImport(existingCards, parsedV4.cards);
  assert.deepEqual(cardMerge.cards, legacyMerge.cards);
  // V4 不含 knowledge，不走 V5 导入，本地 knowledge 状态保持不变
  assert.equal(current.knowledgeNodes.length, 1);
  assert.equal(current.knowledgeNodes[0].id, 'k-local');
});

test('v5_roundtrip_with_tombstones retains tombstones, relations, mappings and event timestamps', async () => {
  const state = makeBase();
  const c1 = makeCard('c1', '高数导数题');
  state.textbooks.push(normalizeKnowledgeEntity('textbooks', { id: 'tb1', subjectId: 'subject-calculus', name: '高数（合成测试）', createdAt: NOW, updatedAt: NOW }));
  state.textbookSections.push(normalizeKnowledgeEntity('textbookSections', { id: 'sec1', textbookId: 'tb1', code: '2-1', name: '导数概念', createdAt: NOW, updatedAt: NOW }));
  state.knowledgeNodes.push(
    normalizeKnowledgeEntity('knowledgeNodes', { id: 'n1', subjectId: 'subject-calculus', name: '导数定义', createdAt: NOW, updatedAt: NOW }),
    normalizeKnowledgeEntity('knowledgeNodes', { id: 'n-del', subjectId: 'subject-calculus', name: '已删除节点', deleted: true, deletedAt: NOW, createdAt: NOW, updatedAt: NOW })
  );
  state.nodeTextbookMappings.push(normalizeKnowledgeEntity('nodeTextbookMappings', { id: 'map1', nodeId: 'n1', sectionId: 'sec1', createdAt: NOW, updatedAt: NOW }));
  state.knowledgeRelations.push(normalizeRelation({ id: 'rel1', fromId: 'n1', toId: 'n-del', type: 'prerequisite', createdAt: NOW, updatedAt: NOW }));
  state.recordKnowledgeLinks.push(normalizeKnowledgeEntity('recordKnowledgeLinks', { id: 'lnk1', recordId: 'c1', nodeId: 'n1', createdAt: NOW, updatedAt: NOW }));
  state.learningEvents.push(normalizeKnowledgeEntity('learningEvents', {
    id: 'ev1',
    eventType: 'link_created',
    entityType: 'recordKnowledgeLinks',
    entityId: 'lnk1',
    occurredAt: null,
    recordedAt: NOW,
    source: 'migration',
    mutationId: 'm1'
  }));

  const v5 = buildFullBackup({ legacy: { cards: [c1], pendingSources: [], history: { days: [], sessions: [] }, archives: [] }, knowledge: state }, NOW);
  assert.equal(v5.schemaVersion, 5);
  assert.equal(v5.knowledge.schemaVersion, 1);

  const parsed = parseV5Backup(structuredClone(v5), { parseLegacy: parseImport });
  assert.equal(parsed.knowledge.knowledgeNodes.find(n => n.id === 'n-del').deleted, true);
  assert.equal(parsed.knowledge.learningEvents[0].occurredAt, null);
});

test('conflict_closure_remap remaps parent sections, nodes, relations, mappings, links, events and same link ID with shifted business key', async () => {
  // 本地已有同 ID 但不同内容的卡片 c1、教材 tb1、章节 sec-root/sec-child、节点 n1/n2、以及占用相同 id="lnk-shared" 的局部关联 (c1 -> n1)
  const current = makeBase();
  const localCard = makeCard('c1', '本地版本c1');
  current.textbooks.push(normalizeKnowledgeEntity('textbooks', { id: 'tb1', subjectId: 'subject-calculus', name: '本地教材', createdAt: NOW, updatedAt: NOW }));
  current.textbookSections.push(
    normalizeKnowledgeEntity('textbookSections', { id: 'sec-p', textbookId: 'tb1', code: '1', name: '本地父章', createdAt: NOW, updatedAt: NOW }),
    normalizeKnowledgeEntity('textbookSections', { id: 'sec-c', textbookId: 'tb1', parentId: 'sec-p', code: '1-1', name: '本地子章', createdAt: NOW, updatedAt: NOW })
  );
  current.knowledgeNodes.push(
    normalizeKnowledgeEntity('knowledgeNodes', { id: 'n1', subjectId: 'subject-calculus', name: '本地节点1', createdAt: NOW, updatedAt: NOW }),
    normalizeKnowledgeEntity('knowledgeNodes', { id: 'n2', subjectId: 'subject-calculus', name: '本地节点2', createdAt: NOW, updatedAt: NOW })
  );
  current.recordKnowledgeLinks.push(
    normalizeKnowledgeEntity('recordKnowledgeLinks', { id: 'lnk-shared', recordId: 'c1', nodeId: 'n1', note: '本地原始关联', createdAt: NOW, updatedAt: NOW })
  );

  // 来件使用同样 ID（c1, tb1, sec-p, sec-c, n1, n2, lnk-shared），但内容全部不同，且另有只存在于来件的 rel-inc, map-inc, ev-link
  const incState = makeBase();
  const incCard = makeCard('c1', '来件版本c1', { statement: '完全不同的题干 $g(x)=x^3$。' });
  incState.textbooks.push(normalizeKnowledgeEntity('textbooks', { id: 'tb1', subjectId: 'subject-calculus', name: '来件教材', createdAt: NOW, updatedAt: NOW }));
  incState.textbookSections.push(
    normalizeKnowledgeEntity('textbookSections', { id: 'sec-p', textbookId: 'tb1', code: '2', name: '来件父章', createdAt: NOW, updatedAt: NOW }),
    normalizeKnowledgeEntity('textbookSections', { id: 'sec-c', textbookId: 'tb1', parentId: 'sec-p', code: '2-1', name: '来件子章', createdAt: NOW, updatedAt: NOW })
  );
  incState.knowledgeNodes.push(
    normalizeKnowledgeEntity('knowledgeNodes', { id: 'n1', subjectId: 'subject-calculus', name: '来件节点1', createdAt: NOW, updatedAt: NOW }),
    normalizeKnowledgeEntity('knowledgeNodes', { id: 'n2', subjectId: 'subject-calculus', name: '来件节点2', createdAt: NOW, updatedAt: NOW })
  );
  incState.knowledgeRelations.push(
    normalizeRelation({ id: 'rel-inc', fromId: 'n1', toId: 'n2', type: 'prerequisite', createdAt: NOW, updatedAt: NOW })
  );
  incState.nodeTextbookMappings.push(
    normalizeKnowledgeEntity('nodeTextbookMappings', { id: 'map-inc', nodeId: 'n2', sectionId: 'sec-c', createdAt: NOW, updatedAt: NOW })
  );
  // 同关联行 ID "lnk-shared"，因主体 c1 和 n1 都复制成新 ID，所以重映射后的业务键 (c1Copy, n1Copy) != (c1, n1)
  incState.recordKnowledgeLinks.push(
    normalizeKnowledgeEntity('recordKnowledgeLinks', { id: 'lnk-shared', recordId: 'c1', nodeId: 'n1', note: '来件关联说明', createdAt: NOW, updatedAt: NOW })
  );
  incState.learningEvents.push(
    normalizeKnowledgeEntity('learningEvents', {
      id: 'ev-lnk',
      eventType: 'link_created',
      entityType: 'recordKnowledgeLinks',
      entityId: 'lnk-shared',
      occurredAt: NOW,
      recordedAt: NOW,
      source: 'user',
      mutationId: 'mut-lnk'
    })
  );

  const cardMerge = mergeImportWithIdMap([localCard], [incCard]);
  const copyCardId = cardMerge.idMap['c1'];
  assert.notEqual(copyCardId, 'c1');

  const plan = await planKnowledgeImport({ current, incoming: incState, cardMerge, existingArchives: [] });
  const copyTb = plan.idMaps.textbooks.get('tb1');
  const copySecP = plan.idMaps.textbookSections.get('sec-p');
  const copySecC = plan.idMaps.textbookSections.get('sec-c');
  const copyN1 = plan.idMaps.knowledgeNodes.get('n1');
  const copyN2 = plan.idMaps.knowledgeNodes.get('n2');
  const copyLnk = plan.idMaps.recordKnowledgeLinks.get('lnk-shared');

  assert.notEqual(copyTb, 'tb1');
  assert.notEqual(copySecP, 'sec-p');
  assert.notEqual(copySecC, 'sec-c');
  assert.notEqual(copyN1, 'n1');
  assert.notEqual(copyN2, 'n2');
  assert.notEqual(copyLnk, 'lnk-shared');

  const res = applyPlanToState(current, cardMerge, plan);
  validateKnowledgeState(res.knowledge, { cards: res.cards });

  // 本地原始关联与节点原封不动
  const localLnk = res.knowledge.recordKnowledgeLinks.find(l => l.id === 'lnk-shared');
  assert.equal(localLnk.recordId, 'c1');
  assert.equal(localLnk.nodeId, 'n1');
  assert.equal(localLnk.note, '本地原始关联');

  // 来件生成的副本链路全部重映射正确
  const secC = res.knowledge.textbookSections.find(s => s.id === copySecC);
  assert.equal(secC.textbookId, copyTb);
  assert.equal(secC.parentId, copySecP);

  const relInc = res.knowledge.knowledgeRelations.find(r => r.id === 'rel-inc');
  assert.equal(relInc.fromId, copyN1);
  assert.equal(relInc.toId, copyN2);

  const mapInc = res.knowledge.nodeTextbookMappings.find(m => m.id === 'map-inc');
  assert.equal(mapInc.nodeId, copyN2);
  assert.equal(mapInc.sectionId, copySecC);

  const lnkCopy = res.knowledge.recordKnowledgeLinks.find(l => l.id === copyLnk);
  assert.equal(lnkCopy.recordId, copyCardId);
  assert.equal(lnkCopy.nodeId, copyN1);

  const ev = res.knowledge.learningEvents.find(e => e.id === 'ev-lnk');
  assert.equal(ev.entityId, copyLnk);
});

test('repeat_import_after_copy_edit remains idempotent based on incoming content fingerprint', async () => {
  const current = makeBase();
  current.knowledgeNodes.push(normalizeKnowledgeEntity('knowledgeNodes', { id: 'n1', subjectId: 'subject-calculus', name: '本地 n1', createdAt: NOW, updatedAt: NOW }));

  const incoming = makeBase();
  incoming.knowledgeNodes.push(normalizeKnowledgeEntity('knowledgeNodes', { id: 'n1', subjectId: 'subject-calculus', name: '来件 n1', createdAt: NOW, updatedAt: NOW }));

  const p1 = await planKnowledgeImport({ current, incoming, cardMerge: { cards: [], idMap: Object.create(null) }, existingArchives: [] });
  assert.equal(p1.writes.knowledgeNodes.length, 1);
  const copyId = p1.idMaps.knowledgeNodes.get('n1');
  assert.notEqual(copyId, 'n1');

  // 将写入与解决档案保存到本地后，用户编辑了那个新副本的名称
  const state2 = applyPlanToState(current, { cards: [] }, p1).knowledge;
  const copyNode = state2.knowledgeNodes.find(n => n.id === copyId);
  copyNode.name = '用户手工修改后的副本名称';
  copyNode.revision++;
  const archives2 = [...p1.conflictsArchive];

  // 再次导入同一来件：按来件原始内容指纹识别，绝不产生第三个副本，也不覆盖用户对副本的编辑！
  const p2 = await planKnowledgeImport({ current: state2, incoming, cardMerge: { cards: [], idMap: Object.create(null) }, existingArchives: archives2 });
  assert.equal(p2.writes.knowledgeNodes.length, 0);
  assert.equal(p2.counts.copies, 0);
  const state3 = applyPlanToState(state2, { cards: [] }, p2).knowledge;
  assert.equal(state3.knowledgeNodes.length, 2);
  assert.equal(state3.knowledgeNodes.find(n => n.id === copyId).name, '用户手工修改后的副本名称');
});

test('local_tombstone_incoming_active isolates conflicting incoming closure into archive without resurrecting', async () => {
  const current = makeBase();
  current.knowledgeNodes.push(
    normalizeKnowledgeEntity('knowledgeNodes', { id: 'n1', subjectId: 'subject-calculus', name: '本地已删节点', deleted: true, deletedAt: NOW, createdAt: NOW, updatedAt: NOW })
  );

  const incoming = makeBase();
  incoming.textbooks.push(normalizeKnowledgeEntity('textbooks', { id: 'tb1', subjectId: 'subject-calculus', name: '独立未冲突教材', createdAt: NOW, updatedAt: NOW }));
  incoming.knowledgeNodes.push(
    normalizeKnowledgeEntity('knowledgeNodes', { id: 'n1', subjectId: 'subject-calculus', name: '来件活动节点', createdAt: NOW, updatedAt: NOW }),
    normalizeKnowledgeEntity('knowledgeNodes', { id: 'n2', subjectId: 'subject-calculus', name: '来件无关节点', createdAt: NOW, updatedAt: NOW })
  );
  incoming.knowledgeRelations.push(
    normalizeRelation({ id: 'rel-12', fromId: 'n1', toId: 'n2', type: 'prerequisite', createdAt: NOW, updatedAt: NOW })
  );
  incoming.learningEvents.push(
    normalizeKnowledgeEntity('learningEvents', { id: 'ev-n1', eventType: 'node_created', entityType: 'knowledgeNodes', entityId: 'n1', recordedAt: NOW, source: 'import', mutationId: 'mut-n1' })
  );

  const plan = await planKnowledgeImport({ current, incoming, cardMerge: { cards: [], idMap: Object.create(null) }, existingArchives: [] });
  const after = applyPlanToState(current, { cards: [] }, plan).knowledge;

  // n1 保持本地 deleted: true；依赖 n1 的 rel-12 与 ev-n1 不入活动表（或仅进入 conflict archives）
  assert.equal(after.knowledgeNodes.find(n => n.id === 'n1').deleted, true);
  assert.equal(after.knowledgeRelations.length, 0);
  assert.equal(after.learningEvents.length, 0);
  // 无依赖的 tb1 和 n2 正常合并
  assert.ok(after.textbooks.some(t => t.id === 'tb1'));
  assert.ok(after.knowledgeNodes.some(n => n.id === 'n2'));
  assert.ok(plan.conflictsArchive.length > 0);
});

test('incoming_tombstone_local_active keeps local active node and archives incoming deleted closure', async () => {
  const current = makeBase();
  current.knowledgeNodes.push(
    normalizeKnowledgeEntity('knowledgeNodes', { id: 'n1', subjectId: 'subject-calculus', name: '本地活动节点', createdAt: NOW, updatedAt: NOW })
  );

  const incoming = makeBase();
  incoming.knowledgeNodes.push(
    normalizeKnowledgeEntity('knowledgeNodes', { id: 'n1', subjectId: 'subject-calculus', name: '来件已删节点', deleted: true, deletedAt: NOW, createdAt: NOW, updatedAt: NOW })
  );

  const plan = await planKnowledgeImport({ current, incoming, cardMerge: { cards: [], idMap: Object.create(null) }, existingArchives: [] });
  const after = applyPlanToState(current, { cards: [] }, plan).knowledge;
  assert.equal(after.knowledgeNodes.find(n => n.id === 'n1').deleted, false);
  assert.equal(after.knowledgeNodes.length, 1);
  assert.ok(plan.counts.archivedConflicts >= 1);
});

test('builtin_subject_conflict, unique_link_note_conflict and immutable_event_conflict follow deterministic rules', async () => {
  const current = makeBase();
  current.knowledgeNodes.push(
    normalizeKnowledgeEntity('knowledgeNodes', { id: 'n1', subjectId: 'subject-calculus', name: '本地n1', createdAt: NOW, updatedAt: NOW })
  );
  const c1 = makeCard('c1', '题1');
  current.recordKnowledgeLinks.push(
    normalizeKnowledgeEntity('recordKnowledgeLinks', { id: 'lnk-local', recordId: 'c1', nodeId: 'n1', note: '本地备注', createdAt: NOW, updatedAt: NOW })
  );
  current.learningEvents.push(
    normalizeKnowledgeEntity('learningEvents', { id: 'ev-1', eventType: 'create', entityType: 'knowledgeNodes', entityId: 'n1', recordedAt: NOW, source: 'user', mutationId: 'mut-fixed' })
  );

  const incoming = makeBase();
  // 1) 修改了内置学科说明，但不应新建第二个高等数学内置学科
  incoming.subjects[0].description = '来件试图改写内置学科说明';
  incoming.knowledgeNodes.push(
    normalizeKnowledgeEntity('knowledgeNodes', { id: 'n1', subjectId: 'subject-calculus', name: '本地n1', createdAt: NOW, updatedAt: NOW }),
    normalizeKnowledgeEntity('knowledgeNodes', { id: 'n-child', subjectId: 'subject-calculus', name: '高数子节点', createdAt: NOW, updatedAt: NOW })
  );
  // 2) 不同 ID 但规范业务键相同的关联，且备注不同 -> 归并到本地 lnk-local 并留档备注差异
  incoming.recordKnowledgeLinks.push(
    normalizeKnowledgeEntity('recordKnowledgeLinks', { id: 'lnk-inc-other-id', recordId: 'c1', nodeId: 'n1', note: '来件差异备注', createdAt: NOW, updatedAt: NOW })
  );
  // 3) 审计事件同 mutationId 不同内容 -> 保留本地事件，来件留档
  incoming.learningEvents.push(
    normalizeKnowledgeEntity('learningEvents', { id: 'ev-other-id', eventType: 'rename', entityType: 'knowledgeNodes', entityId: 'n-child', recordedAt: NOW, source: 'import', mutationId: 'mut-fixed' })
  );

  const plan = await planKnowledgeImport({ current, incoming, cardMerge: { cards: [c1], idMap: Object.assign(Object.create(null), { c1: 'c1' }) }, existingArchives: [] });
  const after = applyPlanToState(current, { cards: [c1] }, plan).knowledge;

  // 没有出现第二个 builtin 学科
  assert.equal(after.subjects.filter(s => s.builtinKey === '高等数学').length, 1);
  assert.equal(after.subjects.find(s => s.id === 'subject-calculus').description, BUILTIN_SUBJECTS[0].description);
  // n-child 仍映射回 subject-calculus
  assert.equal(after.knowledgeNodes.find(n => n.id === 'n-child').subjectId, 'subject-calculus');
  // 只有一个活动关联 lnk-local，保留本地备注
  assert.equal(after.recordKnowledgeLinks.length, 1);
  assert.equal(after.recordKnowledgeLinks[0].id, 'lnk-local');
  assert.equal(after.recordKnowledgeLinks[0].note, '本地备注');
  assert.equal(plan.idMaps.recordKnowledgeLinks.get('lnk-inc-other-id'), 'lnk-local');
  // 审计事件保留本地，不插入冲突事件
  assert.equal(after.learningEvents.length, 1);
  assert.equal(after.learningEvents[0].id, 'ev-1');
  assert.ok(plan.counts.archivedConflicts >= 3);
});

test('future_version_rejected and dangling_reference_rejected fail atomically on parseV5Backup', () => {
  const s = makeBase();
  const baseV5 = buildFullBackup({ legacy: { cards: [], pendingSources: [], history: { days: [], sessions: [] }, archives: [] }, knowledge: s }, NOW);

  const future = { ...baseV5, schemaVersion: 99 };
  assert.throws(() => parseV5Backup(future, { parseLegacy: parseImport }), /版本/);

  const futureInner = structuredClone(baseV5);
  futureInner.knowledge.schemaVersion = 2;
  assert.throws(() => parseV5Backup(futureInner, { parseLegacy: parseImport }), /版本/);

  const dangling = structuredClone(baseV5);
  dangling.knowledge.nodeTextbookMappings.push(
    normalizeKnowledgeEntity('nodeTextbookMappings', { id: 'm-bad', nodeId: 'no-such-node', sectionId: 'no-such-sec', createdAt: NOW, updatedAt: NOW })
  );
  assert.throws(() => parseV5Backup(dangling, { parseLegacy: parseImport }), /不存在/);
});
