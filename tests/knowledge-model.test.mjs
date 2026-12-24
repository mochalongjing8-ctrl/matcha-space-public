import test from 'node:test';
import assert from 'node:assert/strict';
import {
  KNOWLEDGE_STORES,
  BUILTIN_SUBJECTS,
  builtinSubjectIdForCardSubject,
  createBuiltinSubjects,
  emptyKnowledgeState,
  normalizeKnowledgeEntity,
  validateKnowledgeEntity
} from '../public/src/knowledge/model.js';

const NOW = '2026-11-20T08:00:00.000Z';

test('builtin subjects include calculus, linear algebra, C and compatible other with fixed IDs', () => {
  assert.equal(KNOWLEDGE_STORES.length, 8);
  assert.deepEqual(
    BUILTIN_SUBJECTS.map(s => s.id),
    ['subject-calculus', 'subject-linear-algebra', 'subject-c', 'subject-other']
  );
  assert.equal(builtinSubjectIdForCardSubject('高等数学'), 'subject-calculus');
  assert.equal(builtinSubjectIdForCardSubject('线性代数'), 'subject-linear-algebra');
  assert.equal(builtinSubjectIdForCardSubject('C语言'), 'subject-c');
  assert.equal(builtinSubjectIdForCardSubject('其他'), 'subject-other');
  assert.equal(builtinSubjectIdForCardSubject('constructor'), null);
  assert.equal(builtinSubjectIdForCardSubject('__proto__'), null);

  const built = createBuiltinSubjects(NOW);
  assert.equal(built.length, 4);
  for (const s of built) validateKnowledgeEntity('subjects', s);
});

test('normalizeKnowledgeEntity provides neutral empty defaults without inventing content or study time', () => {
  const empty = emptyKnowledgeState();
  assert.deepEqual(Object.keys(empty).sort(), [...KNOWLEDGE_STORES].sort());

  const book = normalizeKnowledgeEntity('textbooks', {
    id: 'tb-1',
    subjectId: 'subject-calculus',
    name: '高等数学（合成测试教材）',
    createdAt: NOW,
    updatedAt: NOW
  });
  validateKnowledgeEntity('textbooks', book);
  assert.equal(book.edition, '');
  assert.equal(book.sourceNote, '');
  assert.equal(book.verification, 'pending');
  assert.equal(book.revision, 1);
  assert.equal(book.deleted, false);
  assert.equal(book.deletedAt, null);

  const sec = normalizeKnowledgeEntity('textbookSections', {
    id: 'sec-2-3',
    textbookId: 'tb-1',
    code: '2-3',
    name: '高阶导数',
    createdAt: NOW,
    updatedAt: NOW
  });
  validateKnowledgeEntity('textbookSections', sec);
  assert.equal(sec.parentId, null);

  const secAppendix = normalizeKnowledgeEntity('textbookSections', {
    id: 'sec-app-a',
    textbookId: 'tb-1',
    code: '附录A',
    name: '预备定理',
    createdAt: NOW,
    updatedAt: NOW
  });
  validateKnowledgeEntity('textbookSections', secAppendix);

  const node = normalizeKnowledgeEntity('knowledgeNodes', {
    id: 'node-1',
    subjectId: 'subject-calculus',
    name: '链式法则',
    createdAt: NOW,
    updatedAt: NOW
  });
  validateKnowledgeEntity('knowledgeNodes', node);
  assert.deepEqual(node.formulas, []);
  assert.deepEqual(node.examples, []);
  assert.deepEqual(node.methods, []);
  assert.equal(node.definition, '');

  const ev = normalizeKnowledgeEntity('learningEvents', {
    id: 'ev-1',
    eventType: 'link_created',
    entityType: 'recordKnowledgeLinks',
    entityId: 'link-1',
    recordedAt: NOW,
    source: 'migration',
    mutationId: 'mut-1'
  });
  validateKnowledgeEntity('learningEvents', ev);
  assert.equal(ev.occurredAt, null);
  assert.equal(ev.revision, 1);
  assert.equal(ev.deleted, false);
});

test('validateKnowledgeEntity rejects follows relation and tampered builtin subject identity', () => {
  assert.throws(() => validateKnowledgeEntity('knowledgeRelations', normalizeKnowledgeEntity('knowledgeRelations', {
    id: 'rel-follows',
    fromId: 'n1',
    toId: 'n2',
    type: 'follows',
    createdAt: NOW,
    updatedAt: NOW
  })), /关系类型/);

  assert.throws(() => validateKnowledgeEntity('subjects', normalizeKnowledgeEntity('subjects', {
    id: 'custom-subject-id',
    name: '高等数学',
    builtinKey: '高等数学',
    createdAt: NOW,
    updatedAt: NOW
  })), /内置学科/);

  assert.throws(() => validateKnowledgeEntity('learningEvents', {
    id: 'ev-bad',
    eventType: 'x',
    entityType: 'knowledgeNodes',
    entityId: 'n1',
    fromId: null,
    toId: null,
    occurredAt: null,
    recordedAt: NOW,
    source: 'user',
    mutationId: 'm1',
    details: null,
    revision: 2,
    createdAt: NOW,
    updatedAt: NOW,
    deleted: false,
    deletedAt: null
  }), /审计事件/);
});

test('prototype_keys_as_data: prototype-like IDs and names remain inert data', () => {
  const keys = ['constructor', 'prototype', 'proto', '__proto__', 'toString', 'valueOf', 'hasOwnProperty'];
  for (const k of keys) {
    const raw = JSON.parse(`{"id":${JSON.stringify(k)},"subjectId":"subject-calculus","name":${JSON.stringify(k)},"description":"text","createdAt":${JSON.stringify(NOW)},"updatedAt":${JSON.stringify(NOW)},"__proto__":{"polluted":true}}`);
    const node = normalizeKnowledgeEntity('knowledgeNodes', raw);
    validateKnowledgeEntity('knowledgeNodes', node);
    assert.equal(node.id, k);
    assert.equal(({}).polluted, undefined);
    assert.equal(Object.getPrototypeOf(node), Object.prototype);
  }
});
