// 教材本地 PDF 魔数校验、章节页码与偏移量计算、移动端兜底检测及 V5 往返兼容单测。
import test from 'node:test';
import assert from 'node:assert/strict';
import { newCard, parseImport } from '../public/src/core.js';
import {
  createBuiltinSubjects,
  emptyKnowledgeState,
  normalizeKnowledgeEntity,
  validateKnowledgeEntity
} from '../public/src/knowledge/model.js';
import {
  buildFullBackup,
  canonicalJson,
  parseV5Backup,
  planKnowledgeImport
} from '../public/src/knowledge/backup.js';
import {
  computeSectionPdfTarget,
  formatFileSize,
  formatSectionPageLabel,
  isPdfMagicHeader,
  normalizePageOffset,
  validateSectionPageInput
} from '../public/src/knowledge/pdf-store.js';
import { detectInlinePdfFallback } from '../public/src/knowledge/pdf-viewer.js';

const NOW = '2026-11-20T08:00:00.000Z';

test('isPdfMagicHeader accepts genuine PDF headers and rejects spoofed files', () => {
  const enc = new TextEncoder();
  assert.equal(isPdfMagicHeader(enc.encode('%PDF-1.4\n...')), true);
  assert.equal(isPdfMagicHeader(new Uint8Array([0xef, 0xbb, 0xbf, 0x20, 0x0a, ...enc.encode('%PDF-1.7')])), true);
  assert.equal(isPdfMagicHeader(enc.encode('This is fake PDF text').buffer), false);
  assert.equal(isPdfMagicHeader(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a])), false);
  assert.equal(isPdfMagicHeader(new Uint8Array([])), false);
  assert.equal(isPdfMagicHeader(null), false);
});

test('textbookSections pageStart/pageEnd validation rejects illegal ranges and stays backward compatible', () => {
  const legacySec = normalizeKnowledgeEntity('textbookSections', {
    id: 'sec-legacy',
    textbookId: 'tb-1',
    code: '1-1',
    name: '旧结构章节',
    createdAt: NOW,
    updatedAt: NOW
  });
  validateKnowledgeEntity('textbookSections', legacySec);
  assert.equal(legacySec.pageStart, null);
  assert.equal(legacySec.pageEnd, null);

  const rangedSec = normalizeKnowledgeEntity('textbookSections', {
    id: 'sec-ranged',
    textbookId: 'tb-1',
    code: '1-2',
    name: '区间章节',
    pageStart: 12,
    pageEnd: 35,
    createdAt: NOW,
    updatedAt: NOW
  });
  validateKnowledgeEntity('textbookSections', rangedSec);

  const explicitNullSec = normalizeKnowledgeEntity('textbookSections', {
    id: 'sec-legacy',
    textbookId: 'tb-1',
    code: '1-1',
    name: '旧结构章节',
    pageStart: null,
    pageEnd: null,
    createdAt: NOW,
    updatedAt: NOW
  });
  assert.equal(canonicalJson(legacySec), canonicalJson(explicitNullSec));

  assert.deepEqual(validateSectionPageInput('', ''), { pageStart: null, pageEnd: null });
  assert.deepEqual(validateSectionPageInput('18', ''), { pageStart: 18, pageEnd: null });
  assert.deepEqual(validateSectionPageInput('2', '10'), { pageStart: 2, pageEnd: 10 });

  for (const [s, e] of [['', '8'], ['20', '10'], ['0', '5'], ['1.5', '3'], ['abc', ''], ['100000', '']]) {
    assert.throws(() => validateSectionPageInput(s, e), /页码/);
  }
  assert.throws(() => validateKnowledgeEntity('textbookSections', normalizeKnowledgeEntity('textbookSections', {
    id: 'bad-sec',
    textbookId: 'tb-1',
    name: '坏页码',
    pageStart: 30,
    pageEnd: 20,
    createdAt: NOW,
    updatedAt: NOW
  })), /不能小于起始页码/);
});

test('normalizePageOffset, computeSectionPdfTarget and formatting calculate clamped targets', () => {
  assert.equal(normalizePageOffset(''), 0);
  assert.equal(normalizePageOffset('-3'), -3);
  assert.equal(normalizePageOffset(14), 14);
  for (const bad of ['1.5', 'abc', -501, 5001, Number.NaN]) {
    assert.throws(() => normalizePageOffset(bad), /偏移量/);
  }

  assert.equal(formatSectionPageLabel(null), '');
  assert.equal(formatSectionPageLabel({ pageStart: 7, pageEnd: null }), 'P.7');
  assert.equal(formatSectionPageLabel({ pageStart: 7, pageEnd: 7 }), 'P.7');
  assert.equal(formatSectionPageLabel({ pageStart: 7, pageEnd: 19 }), 'P.7–19');

  assert.deepEqual(computeSectionPdfTarget({ pageStart: 10, pageEnd: 25 }, 4), {
    hasSectionPage: true,
    bookStart: 10,
    bookEnd: 25,
    bookRangeText: 'P.10–25',
    pdfPage: 14,
    clamped: false,
    offset: 4
  });

  // 负偏移导致算得 <= 0 时钳位到 PDF 第 1 页
  assert.deepEqual(computeSectionPdfTarget({ pageStart: 3, pageEnd: null }, -10), {
    hasSectionPage: true,
    bookStart: 3,
    bookEnd: null,
    bookRangeText: 'P.3',
    pdfPage: 1,
    clamped: true,
    offset: -10
  });

  assert.deepEqual(computeSectionPdfTarget({ pageStart: null, pageEnd: null }, 5), {
    hasSectionPage: false,
    bookStart: null,
    bookEnd: null,
    bookRangeText: '',
    pdfPage: 1,
    clamped: false,
    offset: 5
  });

  assert.equal(formatFileSize(512), '512 B');
  assert.equal(formatFileSize(2048), '2.0 KB');
  assert.equal(formatFileSize(3 * 1024 * 1024), '3.0 MB');
});

test('detectInlinePdfFallback triggers cleanly for mobile UAs and disabled viewer', () => {
  assert.equal(detectInlinePdfFallback({
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Edg/130.0',
    pdfViewerEnabled: true,
    coarsePointer: false,
    viewportWidth: 1440
  }).fallback, false);

  assert.equal(detectInlinePdfFallback({
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)',
    pdfViewerEnabled: true,
    coarsePointer: true,
    viewportWidth: 390
  }).fallback, true);

  assert.equal(detectInlinePdfFallback({
    userAgent: 'Mozilla/5.0 (Windows NT 10.0)',
    pdfViewerEnabled: false,
    viewportWidth: 1440
  }).fallback, true);

  assert.equal(detectInlinePdfFallback({ forceOverride: true }).fallback, true);
  assert.equal(detectInlinePdfFallback({ userAgent: 'Android Mobile', forceOverride: false }).fallback, false);
});

test('V5 backup roundtrips section page numbers cleanly and preserves idempotence', async () => {
  const s = emptyKnowledgeState();
  s.subjects = createBuiltinSubjects(NOW);
  s.textbooks.push(normalizeKnowledgeEntity('textbooks', {
    id: 'tb-math',
    subjectId: 'subject-calculus',
    name: '高数测试',
    createdAt: NOW,
    updatedAt: NOW
  }));
  s.textbookSections.push(normalizeKnowledgeEntity('textbookSections', {
    id: 'sec-1',
    textbookId: 'tb-math',
    code: '1-1',
    name: '映射与函数',
    pageStart: 2,
    pageEnd: 16,
    createdAt: NOW,
    updatedAt: NOW
  }));

  const card = newCard({
    id: 'c-1',
    title: '极限例题',
    subject: '高等数学',
    statement: '$\\lim x$',
    analysis: '解析',
    recordType: 'mistake',
    contentStatus: 'complete',
    createdAt: NOW,
    updatedAt: NOW,
    nextReview: '2026-11-20'
  });

  const v5 = buildFullBackup({
    legacy: { cards: [card], pendingSources: [], history: { days: [], sessions: [] }, archives: [] },
    knowledge: s
  }, NOW);
  const parsed = parseV5Backup(structuredClone(v5), { parseLegacy: parseImport });
  assert.equal(parsed.knowledge.textbookSections[0].pageStart, 2);
  assert.equal(parsed.knowledge.textbookSections[0].pageEnd, 16);

  // 重复导入同一包严格幂等（0 新增、0 副本、0 冲突）
  const repeatPlan = await planKnowledgeImport({
    current: s,
    incoming: parsed.knowledge,
    cardMerge: { idMap: Object.assign(Object.create(null), { 'c-1': 'c-1' }) },
    existingArchives: []
  });
  assert.equal(repeatPlan.counts.added, 0);
  assert.equal(repeatPlan.counts.copies, 0);
  assert.equal(repeatPlan.counts.archivedConflicts, 0);
});
