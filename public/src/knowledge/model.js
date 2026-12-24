// Phase 2 知识网络实体纯数据模型与校验（无 DOM / IndexedDB 副作用）。
// 严守：特殊合法数据键（constructor/__proto__/toString 等）一律使用 Object.hasOwn / Map / Object.defineProperty，绝不触碰原型链。

export const KNOWLEDGE_STORES = [
  'subjects',
  'textbooks',
  'textbookSections',
  'knowledgeNodes',
  'nodeTextbookMappings',
  'knowledgeRelations',
  'recordKnowledgeLinks',
  'learningEvents'
];

export const BUILTIN_SUBJECTS = [
  { id: 'subject-calculus', name: '高等数学', description: '高等数学核心概念与教材章节体系', sortOrder: 0, builtinKey: '高等数学' },
  { id: 'subject-linear-algebra', name: '线性代数', description: '线性代数核心概念与教材章节体系', sortOrder: 1, builtinKey: '线性代数' },
  { id: 'subject-c', name: 'C语言', description: 'C 语言核心语法与程序设计体系', sortOrder: 2, builtinKey: 'C语言' },
  { id: 'subject-other', name: '其他', description: '跨学科及其他学习资料兼容学科', sortOrder: 3, builtinKey: '其他' }
];

export const BUILTIN_SUBJECT_BY_KEY = Object.assign(
  Object.create(null),
  Object.fromEntries(BUILTIN_SUBJECTS.map(s => [s.builtinKey, s.id]))
);

export const BUILTIN_SUBJECT_BY_ID = Object.assign(
  Object.create(null),
  Object.fromEntries(BUILTIN_SUBJECTS.map(s => [s.id, s]))
);

export const RELATION_TYPES = ['prerequisite', 'related', 'contains', 'applies_to'];
export const EVENT_SOURCES = ['user', 'import', 'migration'];
export const VERIFICATION_STATUSES = ['pending', 'confirmed'];
export const MASTERY_LEVELS = ['unlearned', 'learning', 'needs_review', 'basic', 'proficient'];

const MAX_ID_LEN = 180;
const MAX_TITLE_LEN = 200;
const MAX_CODE_LEN = 60;
const MAX_TEXT_LEN = 100000;
const MAX_ARRAY_ITEMS = 100;
const MAX_PAGE_NUM = 99999;
const MAX_MASTERY_NOTE_LEN = 500;

const own = (obj, key) => Object.hasOwn(obj, key);
const isStr = (v, max = MAX_TEXT_LEN) => typeof v === 'string' && v.length <= max;
const isNonEmptyId = v => typeof v === 'string' && v.trim().length > 0 && v.length <= MAX_ID_LEN;
const isValidIso = v => typeof v === 'string' && !Number.isNaN(Date.parse(v));
const isNonNegInt = v => Number.isSafeInteger(v) && v >= 0;
const isPosInt = v => Number.isSafeInteger(v) && v >= 1;
const isValidOptionalPage = v => v === null || (Number.isSafeInteger(v) && v >= 1 && v <= MAX_PAGE_NUM);

/** 按 card.subject 返回固定内置学科 ID；若非内置学科名则返回 null。 */
export function builtinSubjectIdForCardSubject(subjectName) {
  if (typeof subjectName !== 'string') return null;
  return own(BUILTIN_SUBJECT_BY_KEY, subjectName) ? BUILTIN_SUBJECT_BY_KEY[subjectName] : null;
}

/** 构造四个预置内置学科实体（默认空体系但学科身份固定）。 */
export function createBuiltinSubjects(nowIso = new Date().toISOString()) {
  return BUILTIN_SUBJECTS.map(s => ({
    id: s.id,
    name: s.name,
    description: s.description,
    sortOrder: s.sortOrder,
    builtinKey: s.builtinKey,
    disabled: false,
    revision: 1,
    createdAt: nowIso,
    updatedAt: nowIso,
    deleted: false,
    deletedAt: null
  }));
}

/** 创建空的 8 类知识状态对象。 */
export function emptyKnowledgeState() {
  return {
    subjects: [],
    textbooks: [],
    textbookSections: [],
    knowledgeNodes: [],
    nodeTextbookMappings: [],
    knowledgeRelations: [],
    recordKnowledgeLinks: [],
    learningEvents: []
  };
}

/**
 * 原型安全的浅层自有属性克隆，防止输入含 `"__proto__"` 键污染对象原型。
 */
export function safeClonePlain(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw Error('知识实体必须为普通对象。');
  }
  const out = {};
  for (const key of Object.keys(input)) {
    Object.defineProperty(out, key, {
      value: structuredClone(input[key]),
      writable: true,
      enumerable: true,
      configurable: true
    });
  }
  return out;
}

function setIfMissing(target, defaults) {
  for (const key of Object.keys(defaults)) {
    if (!own(target, key) || target[key] === undefined) {
      Object.defineProperty(target, key, {
        value: structuredClone(defaults[key]),
        writable: true,
        enumerable: true,
        configurable: true
      });
    }
  }
  return target;
}

/**
 * 仅补充缺失字段的合法中性默认值；绝不生成虚构 ID、来源或真实学习时间。
 */
export function normalizeKnowledgeEntity(type, input) {
  if (!KNOWLEDGE_STORES.includes(type)) throw Error(`未知知识实体类型：${String(type)}`);
  const out = safeClonePlain(input);

  if (type === 'learningEvents') {
    return setIfMissing(out, {
      fromId: null,
      toId: null,
      occurredAt: null,
      details: null,
      revision: 1,
      deleted: false,
      deletedAt: null
    });
  }

  setIfMissing(out, {
    revision: 1,
    deleted: false,
    deletedAt: null
  });

  if (type === 'subjects') {
    return setIfMissing(out, { description: '', sortOrder: 0, builtinKey: null, disabled: false });
  }
  if (type === 'textbooks') {
    return setIfMissing(out, { edition: '', sourceNote: '', verification: 'pending', sortOrder: 0 });
  }
  if (type === 'textbookSections') {
    return setIfMissing(out, {
      parentId: null,
      code: '',
      description: '',
      position: 0,
      pageStart: null,
      pageEnd: null
    });
  }
  if (type === 'knowledgeNodes') {
    setIfMissing(out, {
      description: '',
      definition: '',
      formulas: [],
      examples: [],
      methods: [],
      pitfalls: '',
      sortOrder: 0,
      manualMastery: null
    });
    if (out.manualMastery && typeof out.manualMastery === 'object' && !Array.isArray(out.manualMastery)) {
      const m = out.manualMastery;
      out.manualMastery = {
        level: own(m, 'level') ? m.level : undefined,
        note: own(m, 'note') && m.note !== undefined ? m.note : '',
        updatedAt: own(m, 'updatedAt') ? m.updatedAt : undefined
      };
    }
    return out;
  }
  if (type === 'nodeTextbookMappings') {
    return setIfMissing(out, { position: 0, note: '' });
  }
  if (type === 'knowledgeRelations') {
    return setIfMissing(out, { position: 0, note: '' });
  }
  if (type === 'recordKnowledgeLinks') {
    return setIfMissing(out, { note: '' });
  }
  return out;
}

function validateTextArray(arr, label) {
  if (!Array.isArray(arr) || arr.length > MAX_ARRAY_ITEMS) {
    throw Error(`${label}必须为最多 ${MAX_ARRAY_ITEMS} 项的数组。`);
  }
  for (const item of arr) {
    if (!isStr(item, MAX_TEXT_LEN)) {
      throw Error(`${label}的每一项须为不超过 10 万字符的文本。`);
    }
  }
}

/** 校验八类知识实体的字段类型、长度、版本与日期契约。 */
export function validateKnowledgeEntity(type, entity) {
  if (!KNOWLEDGE_STORES.includes(type)) throw Error(`未知知识实体类型：${String(type)}`);
  if (!entity || typeof entity !== 'object' || Array.isArray(entity)) {
    throw Error(`实体 ${type} 必须为对象。`);
  }
  if (!isNonEmptyId(entity.id)) throw Error(`${type} 缺少有效 id（非空且不超过 180 字符）。`);

  if (type === 'learningEvents') {
    if (entity.revision !== 1 || entity.deleted !== false || entity.deletedAt !== null) {
      throw Error('审计事件不可修改或删除：revision 必须为 1，deleted 为 false，deletedAt 为 null。');
    }
    if (!isStr(entity.eventType, 120) || !entity.eventType.trim()) throw Error('审计事件缺少 eventType。');
    if (!isStr(entity.entityType, 60) || !entity.entityType.trim()) throw Error('审计事件缺少 entityType。');
    if (!isNonEmptyId(entity.entityId)) throw Error('审计事件缺少有效 entityId。');
    if (entity.fromId !== null && !isNonEmptyId(entity.fromId)) throw Error('审计事件 fromId 格式不正确。');
    if (entity.toId !== null && !isNonEmptyId(entity.toId)) throw Error('审计事件 toId 格式不正确。');
    if (entity.occurredAt !== null && !isValidIso(entity.occurredAt)) throw Error('审计事件 occurredAt 必须为有效 ISO 时间或 null。');
    if (!isValidIso(entity.recordedAt)) throw Error('审计事件 recordedAt 必须为有效 ISO 时间。');
    if (!EVENT_SOURCES.includes(entity.source)) throw Error('审计事件 source 必须为 user/import/migration。');
    if (!isNonEmptyId(entity.mutationId)) throw Error('审计事件缺少有效 mutationId。');
    if (entity.details !== null && (typeof entity.details !== 'object' || Array.isArray(entity.details))) {
      throw Error('审计事件 details 必须为 null 或普通对象。');
    }
    return entity;
  }

  if (!isPosInt(entity.revision)) throw Error(`${type} revision 必须为正整数。`);
  if (!isValidIso(entity.createdAt) || !isValidIso(entity.updatedAt)) {
    throw Error(`${type} 的 createdAt / updatedAt 必须为有效 ISO 时间。`);
  }
  if (typeof entity.deleted !== 'boolean') throw Error(`${type} deleted 必须为布尔值。`);
  if (entity.deleted) {
    if (!isValidIso(entity.deletedAt)) throw Error(`${type} 已软删除时 deletedAt 必须为有效 ISO 时间。`);
  } else if (entity.deletedAt !== null) {
    throw Error(`${type} 未删除时 deletedAt 必须为 null。`);
  }

  if (type === 'subjects') {
    if (!isStr(entity.name, MAX_TITLE_LEN) || !entity.name.trim()) throw Error('学科名称不能为空且不超过 200 字符。');
    if (!isStr(entity.description, MAX_TEXT_LEN)) throw Error('学科说明格式或长度不正确。');
    if (!isNonNegInt(entity.sortOrder)) throw Error('学科 sortOrder 必须为非负整数。');
    if (typeof entity.disabled !== 'boolean') throw Error('学科 disabled 必须为布尔值。');
    if (entity.builtinKey !== null) {
      if (!own(BUILTIN_SUBJECT_BY_KEY, entity.builtinKey)) throw Error('内置学科 builtinKey 非法。');
      if (BUILTIN_SUBJECT_BY_KEY[entity.builtinKey] !== entity.id) {
        throw Error('内置学科 id 与 builtinKey 不匹配，禁止伪造内置身份。');
      }
    } else if (own(BUILTIN_SUBJECT_BY_ID, entity.id)) {
      throw Error('内置学科固定 id 必须保留对应的 builtinKey。');
    }
  } else if (type === 'textbooks') {
    if (!isNonEmptyId(entity.subjectId)) throw Error('教材缺少有效 subjectId。');
    if (!isStr(entity.name, MAX_TITLE_LEN) || !entity.name.trim()) throw Error('教材名称不能为空且不超过 200 字符。');
    if (!isStr(entity.edition, MAX_TITLE_LEN)) throw Error('教材版本说明不超过 200 字符。');
    if (!isStr(entity.sourceNote, MAX_TEXT_LEN)) throw Error('教材来源说明格式不正确。');
    if (!VERIFICATION_STATUSES.includes(entity.verification)) throw Error('教材 verification 必须为 pending 或 confirmed。');
    if (!isNonNegInt(entity.sortOrder)) throw Error('教材 sortOrder 必须为非负整数。');
  } else if (type === 'textbookSections') {
    if (!isNonEmptyId(entity.textbookId)) throw Error('章节缺少有效 textbookId。');
    if (entity.parentId !== null && !isNonEmptyId(entity.parentId)) throw Error('章节 parentId 格式不正确。');
    if (!isStr(entity.code, MAX_CODE_LEN)) throw Error('章节编号须为不超过 60 字符的字符串。');
    if (!isStr(entity.name, MAX_TITLE_LEN) || !entity.name.trim()) throw Error('章节名称不能为空且不超过 200 字符。');
    if (!isStr(entity.description, MAX_TEXT_LEN)) throw Error('章节简介格式不正确。');
    if (!isNonNegInt(entity.position)) throw Error('章节 position 必须为非负整数。');
    if (!isValidOptionalPage(entity.pageStart)) throw Error('章节起始页码必须为 1–99999 的正整数或留空。');
    if (!isValidOptionalPage(entity.pageEnd)) throw Error('章节结束页码必须为 1–99999 的正整数或留空。');
    if (entity.pageStart === null && entity.pageEnd !== null) throw Error('填写结束页码时请同时填写起始页码。');
    if (entity.pageStart !== null && entity.pageEnd !== null && entity.pageEnd < entity.pageStart) {
      throw Error('章节结束页码不能小于起始页码。');
    }
  } else if (type === 'knowledgeNodes') {
    if (!isNonEmptyId(entity.subjectId)) throw Error('知识点缺少有效 subjectId。');
    if (!isStr(entity.name, MAX_TITLE_LEN) || !entity.name.trim()) throw Error('知识点名称不能为空且不超过 200 字符。');
    if (!isStr(entity.description, MAX_TEXT_LEN)) throw Error('知识点简介格式不正确。');
    if (!isStr(entity.definition, MAX_TEXT_LEN)) throw Error('知识点定义格式不正确。');
    if (!isStr(entity.pitfalls, MAX_TEXT_LEN)) throw Error('知识点易错点格式不正确。');
    validateTextArray(entity.formulas, '核心公式');
    validateTextArray(entity.examples, '典型例题');
    validateTextArray(entity.methods, '解题方法');
    if (!isNonNegInt(entity.sortOrder)) throw Error('知识点 sortOrder 必须为非负整数。');
    if (entity.manualMastery !== null) {
      const m = entity.manualMastery;
      if (!m || typeof m !== 'object' || Array.isArray(m)) {
        throw Error('手动掌握状态 manualMastery 必须为 null 或对象。');
      }
      if (!MASTERY_LEVELS.includes(m.level)) {
        throw Error(`手动掌握级别非法：${String(m.level)}`);
      }
      if (!isStr(m.note, MAX_MASTERY_NOTE_LEN)) {
        throw Error(`手动掌握备注须为不超过 ${MAX_MASTERY_NOTE_LEN} 字符的字符串。`);
      }
      if (!isValidIso(m.updatedAt)) {
        throw Error('手动掌握状态 updatedAt 必须为有效 ISO 时间。');
      }
    }
  } else if (type === 'nodeTextbookMappings') {
    if (!isNonEmptyId(entity.nodeId) || !isNonEmptyId(entity.sectionId)) throw Error('教材映射缺少有效 nodeId 或 sectionId。');
    if (!isNonNegInt(entity.position)) throw Error('教材映射 position 必须为非负整数。');
    if (!isStr(entity.note, MAX_TEXT_LEN)) throw Error('教材映射备注格式不正确。');
  } else if (type === 'knowledgeRelations') {
    if (!isNonEmptyId(entity.fromId) || !isNonEmptyId(entity.toId)) throw Error('知识关系缺少有效端点。');
    if (entity.type === 'follows') throw Error('知识关系类型 follows 仅为前置关系的派生视图，禁止独立保存。');
    if (!RELATION_TYPES.includes(entity.type)) throw Error(`未知知识关系类型：${String(entity.type)}`);
    if (!isNonNegInt(entity.position)) throw Error('知识关系 position 必须为非负整数。');
    if (!isStr(entity.note, MAX_TEXT_LEN)) throw Error('知识关系备注格式不正确。');
  } else if (type === 'recordKnowledgeLinks') {
    if (!isNonEmptyId(entity.recordId) || !isNonEmptyId(entity.nodeId)) throw Error('学习记录关联缺少有效 recordId 或 nodeId。');
    if (!isStr(entity.note, MAX_TEXT_LEN)) throw Error('学习记录关联备注格式不正确。');
  }

  return entity;
}
