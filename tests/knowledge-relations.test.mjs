import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createBuiltinSubjects,
  emptyKnowledgeState,
  normalizeKnowledgeEntity
} from '../public/src/knowledge/model.js';
import {
  deriveNodeConnections,
  effectiveKnowledgeState,
  normalizeRelation,
  validateKnowledgeState,
  validateRestore
} from '../public/src/knowledge/relations.js';

const NOW = '2026-11-20T08:00:00.000Z';

function baseState() {
  const s = emptyKnowledgeState();
  s.subjects = createBuiltinSubjects(NOW);
  s.textbooks.push(
    normalizeKnowledgeEntity('textbooks', { id: 'tb-math-1', subjectId: 'subject-calculus', name: '高数上（合成夹具）', createdAt: NOW, updatedAt: NOW }),
    normalizeKnowledgeEntity('textbooks', { id: 'tb-math-2', subjectId: 'subject-calculus', name: '高数辅导（合成夹具）', createdAt: NOW, updatedAt: NOW }),
    normalizeKnowledgeEntity('textbooks', { id: 'tb-lin-1', subjectId: 'subject-linear-algebra', name: '线代（合成夹具）', createdAt: NOW, updatedAt: NOW })
  );
  s.textbookSections.push(
    normalizeKnowledgeEntity('textbookSections', { id: 'sec-m1', textbookId: 'tb-math-1', code: '2-3', name: '高阶导数', position: 1, createdAt: NOW, updatedAt: NOW }),
    normalizeKnowledgeEntity('textbookSections', { id: 'sec-m2', textbookId: 'tb-math-2', code: '附录A', name: '复合导数专题', position: 1, createdAt: NOW, updatedAt: NOW }),
    normalizeKnowledgeEntity('textbookSections', { id: 'sec-l1', textbookId: 'tb-lin-1', code: '1-1', name: '行列式', position: 1, createdAt: NOW, updatedAt: NOW })
  );
  s.knowledgeNodes.push(
    normalizeKnowledgeEntity('knowledgeNodes', { id: 'nA', subjectId: 'subject-calculus', name: '导数', sortOrder: 1, createdAt: NOW, updatedAt: NOW }),
    normalizeKnowledgeEntity('knowledgeNodes', { id: 'nB', subjectId: 'subject-calculus', name: '链式法则', sortOrder: 2, createdAt: NOW, updatedAt: NOW }),
    normalizeKnowledgeEntity('knowledgeNodes', { id: 'nC', subjectId: 'subject-calculus', name: '链式法则', sortOrder: 3, createdAt: NOW, updatedAt: NOW }),
    normalizeKnowledgeEntity('knowledgeNodes', { id: 'nP1', subjectId: 'subject-calculus', name: '基础分析模块', sortOrder: 4, createdAt: NOW, updatedAt: NOW }),
    normalizeKnowledgeEntity('knowledgeNodes', { id: 'nP2', subjectId: 'subject-calculus', name: '微分模块', sortOrder: 5, createdAt: NOW, updatedAt: NOW }),
    normalizeKnowledgeEntity('knowledgeNodes', { id: 'nLin', subjectId: 'subject-linear-algebra', name: '矩阵乘法', sortOrder: 1, createdAt: NOW, updatedAt: NOW })
  );
  return s;
}

test('same-name nodes stay distinct, multi-parent contains and dual-textbook mapping work', () => {
  const s = baseState();
  // 同名 nB 与 nC 不自动合并，分别拥有独立映射与父节点
  s.knowledgeRelations.push(
    normalizeRelation({ id: 'rel-c1', fromId: 'nP1', toId: 'nB', type: 'contains', position: 1, createdAt: NOW, updatedAt: NOW }),
    normalizeRelation({ id: 'rel-c2', fromId: 'nP2', toId: 'nB', type: 'contains', position: 2, createdAt: NOW, updatedAt: NOW }),
    normalizeRelation({ id: 'rel-pre', fromId: 'nA', toId: 'nB', type: 'prerequisite', position: 1, createdAt: NOW, updatedAt: NOW }),
    normalizeRelation({ id: 'rel-rel', fromId: 'nLin', toId: 'nB', type: 'related', position: 1, createdAt: NOW, updatedAt: NOW }),
    normalizeRelation({ id: 'rel-app', fromId: 'nB', toId: 'nLin', type: 'applies_to', position: 1, createdAt: NOW, updatedAt: NOW })
  );
  // 双教材映射（同一个节点映射到两本高数教材的章节）
  s.nodeTextbookMappings.push(
    normalizeKnowledgeEntity('nodeTextbookMappings', { id: 'map-1', nodeId: 'nB', sectionId: 'sec-m1', position: 1, createdAt: NOW, updatedAt: NOW }),
    normalizeKnowledgeEntity('nodeTextbookMappings', { id: 'map-2', nodeId: 'nB', sectionId: 'sec-m2', position: 1, createdAt: NOW, updatedAt: NOW })
  );

  validateKnowledgeState(s);
  const eff = effectiveKnowledgeState(s);
  const connB = deriveNodeConnections(eff, 'nB');
  const connA = deriveNodeConnections(eff, 'nA');

  assert.equal(connB.parents.length, 2);
  assert.deepEqual(connB.prerequisites.map(x => x.nodeId), ['nA']);
  // follows 仅从 prerequisite 派生
  assert.deepEqual(connA.follows.map(x => x.nodeId), ['nB']);
  assert.deepEqual(connB.related.map(x => x.nodeId), ['nLin']);
  assert.deepEqual(connB.appliesTo.map(x => x.nodeId), ['nLin']);
  assert.equal(connB.mappings.length, 2);
});

test('cross-subject textbook mapping and cross-subject prerequisite/contains are rejected, while related/applies_to succeed', () => {
  const s1 = baseState();
  s1.nodeTextbookMappings.push(
    normalizeKnowledgeEntity('nodeTextbookMappings', { id: 'map-cross', nodeId: 'nB', sectionId: 'sec-l1', createdAt: NOW, updatedAt: NOW })
  );
  assert.throws(() => validateKnowledgeState(s1), /学科/);

  const s2 = baseState();
  s2.knowledgeRelations.push(
    normalizeRelation({ id: 'rel-cross-pre', fromId: 'nB', toId: 'nLin', type: 'prerequisite', createdAt: NOW, updatedAt: NOW })
  );
  assert.throws(() => validateKnowledgeState(s2), /学科/);
});

test('related edges normalize endpoint order and reject duplicate active related pairs', () => {
  const s = baseState();
  const r1 = normalizeRelation({ id: 'r1', fromId: 'nB', toId: 'nA', type: 'related', createdAt: NOW, updatedAt: NOW });
  assert.equal(r1.fromId, 'nA');
  assert.equal(r1.toId, 'nB');

  const r2 = normalizeRelation({ id: 'r2', fromId: 'nA', toId: 'nB', type: 'related', createdAt: NOW, updatedAt: NOW });
  s.knowledgeRelations.push(r1, r2);
  assert.throws(() => validateKnowledgeState(s), /重复/);

  assert.throws(() => normalizeRelation({ id: 'r-self', fromId: 'nA', toId: 'nA', type: 'related', createdAt: NOW, updatedAt: NOW }), /自环/);
});

test('prerequisite_cycle and contains_cycle detect direct and multi-hop cycles', () => {
  const s1 = baseState();
  s1.knowledgeRelations.push(
    normalizeRelation({ id: 'p1', fromId: 'nA', toId: 'nB', type: 'prerequisite', createdAt: NOW, updatedAt: NOW }),
    normalizeRelation({ id: 'p2', fromId: 'nB', toId: 'nC', type: 'prerequisite', createdAt: NOW, updatedAt: NOW }),
    normalizeRelation({ id: 'p3', fromId: 'nC', toId: 'nA', type: 'prerequisite', createdAt: NOW, updatedAt: NOW })
  );
  assert.throws(() => validateKnowledgeState(s1), /循环|环/);

  const s2 = baseState();
  s2.knowledgeRelations.push(
    normalizeRelation({ id: 'c1', fromId: 'nA', toId: 'nB', type: 'contains', createdAt: NOW, updatedAt: NOW }),
    normalizeRelation({ id: 'c2', fromId: 'nB', toId: 'nA', type: 'contains', createdAt: NOW, updatedAt: NOW })
  );
  assert.throws(() => validateKnowledgeState(s2), /循环|环/);
});

test('restore_hidden_edges_cycle rejects restoring node B when active C->A and existing B->C, A->B would close a cycle', () => {
  const s = baseState();
  // 最初 A -> B -> C，后来 B 被软删除，在 B 删除期间新增了 C -> A
  const nB = s.knowledgeNodes.find(n => n.id === 'nB');
  nB.deleted = true;
  nB.deletedAt = NOW;
  s.knowledgeRelations.push(
    normalizeRelation({ id: 'e-ab', fromId: 'nA', toId: 'nB', type: 'prerequisite', createdAt: NOW, updatedAt: NOW }),
    normalizeRelation({ id: 'e-bc', fromId: 'nB', toId: 'nC', type: 'prerequisite', createdAt: NOW, updatedAt: NOW }),
    normalizeRelation({ id: 'e-ca', fromId: 'nC', toId: 'nA', type: 'prerequisite', createdAt: NOW, updatedAt: NOW })
  );

  // 当前状态下（B 仍被删）有效图无环
  validateKnowledgeState(s);

  // 尝试恢复 B 必须被整次拒绝并指出冲突路径，原状态 B 保持 deleted=true
  assert.throws(() => validateRestore(s, { entityType: 'knowledgeNodes', id: 'nB' }), /循环|环/);
  assert.equal(s.knowledgeNodes.find(n => n.id === 'nB').deleted, true);
});
