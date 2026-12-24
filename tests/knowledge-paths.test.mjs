// Phase 2.4 可解释学习路径规划纯引擎、A2/A3 策略、非强制调序警示及 V5 往返测试。
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseImport } from '../public/src/core.js';
import {
  BUILTIN_SUBJECTS,
  createBuiltinSubjects,
  emptyKnowledgeState,
  normalizeKnowledgeEntity
} from '../public/src/knowledge/model.js';
import { normalizeRelation, effectiveKnowledgeState } from '../public/src/knowledge/relations.js';
import { evaluateAllNodesMastery } from '../public/src/knowledge/mastery.js';
import { buildFullBackup, parseV5Backup, planKnowledgeImport } from '../public/src/knowledge/backup.js';
import {
  PATH_GOALS,
  PATH_STATUSES,
  PATH_STEP_STATUSES,
  computePathProgress,
  evaluatePathOrderWarnings,
  generateRecommendedPath,
  normalizeLearningPath,
  reorderPathStep,
  validateLearningPath
} from '../public/src/knowledge/paths.js';

const NOW = '2026-11-22T08:00:00.000Z';
const TODAY = '2026-11-22';
const SUBJ_CALC = BUILTIN_SUBJECTS.find(s => s.id === 'subject-calculus').id;

function makeState() {
  const s = emptyKnowledgeState();
  s.subjects = createBuiltinSubjects(NOW);
  return s;
}

function addNode(state, id, name, opts = {}) {
  const n = normalizeKnowledgeEntity('knowledgeNodes', {
    id,
    subjectId: opts.subjectId || SUBJ_CALC,
    name,
    sortOrder: opts.sortOrder ?? 10,
    manualMastery: opts.manualMastery ?? null,
    createdAt: NOW,
    updatedAt: NOW
  });
  state.knowledgeNodes.push(n);
  return n;
}

function addRel(state, id, fromId, toId, type = 'prerequisite') {
  const r = normalizeRelation({ id, fromId, toId, type, position: 0, createdAt: NOW, updatedAt: NOW });
  state.knowledgeRelations.push(r);
  return r;
}

test('normalizeLearningPath 与 validateLearningPath 校验规则与原型安全', () => {
  const raw = JSON.parse(`{"id":"path-1","title":"极限突击","createdAt":"${NOW}","updatedAt":"${NOW}","steps":[{"nodeId":"n1"}],"__proto__":{"polluted":true}}`);
  const norm = normalizeLearningPath(raw);
  assert.equal(norm.goalType, 'target_node');
  assert.equal(norm.status, 'active');
  assert.equal(norm.includeMastered, false);
  assert.equal(Object.prototype.hasOwnProperty.call({}, 'polluted'), false);
  assert.equal(norm.steps[0].status, 'pending');

  const nodeIdSet = new Set(['n1']);
  const subjectIdSet = new Set([SUBJ_CALC]);
  assert.doesNotThrow(() => validateLearningPath(norm, { nodeIdSet, subjectIdSet }));

  assert.throws(
    () => validateLearningPath({ ...norm, goalType: 'bad_goal' }, { nodeIdSet }),
    /无效的学习路径目标类型/
  );
  assert.throws(
    () => validateLearningPath({ ...norm, status: 'unknown' }, { nodeIdSet }),
    /无效的学习路径状态/
  );
  assert.throws(
    () => validateLearningPath({ ...norm, steps: [{ ...norm.steps[0], nodeId: 'missing-node' }] }, { nodeIdSet }),
    /不存在的知识点/
  );
  assert.throws(
    () => validateLearningPath({ ...norm, steps: [norm.steps[0], norm.steps[0]] }, { nodeIdSet }),
    /重复知识点步骤/
  );
  assert.throws(
    () => validateLearningPath({ ...norm, steps: [{ ...norm.steps[0], status: 'bad_step' }] }, { nodeIdSet }),
    /路径步骤状态非法/
  );

  // 确保枚举常量与契约一致
  assert.deepEqual(PATH_GOALS, ['target_node', 'subject_weak', 'subject_all']);
  assert.deepEqual(PATH_STATUSES, ['active', 'paused', 'completed']);
  assert.deepEqual(PATH_STEP_STATUSES, ['pending', 'in_progress', 'completed', 'skipped']);
});

test('generateRecommendedPath 严格仅沿 prerequisite 链排序 + A2 略过熟练保留基本掌握', () => {
  const state = makeState();
  // 链路：n-prof(熟练●) -> n-basic(基本◑) -> n-weak(待巩固▲/manual) -> n-target(目标未学习)
  // 干扰关系：n-contains(contains->n-target), n-related(related->n-target), n-applies(applies_to->n-target) 绝不得拉入前置路径
  addNode(state, 'n-prof', '实数与集合基础', {
    sortOrder: 1,
    manualMastery: { level: 'proficient', note: '已熟练', updatedAt: NOW }
  });
  addNode(state, 'n-basic', '数列收敛概念', {
    sortOrder: 2,
    manualMastery: { level: 'basic', note: '已基本掌握', updatedAt: NOW }
  });
  addNode(state, 'n-weak', '极限四则运算', {
    sortOrder: 3,
    manualMastery: { level: 'needs_review', note: '需巩固', updatedAt: NOW }
  });
  addNode(state, 'n-target', '洛必达法则与泰勒求极限', { sortOrder: 4 });

  // 非学习先后顺序边
  addNode(state, 'n-contains', '微积分总览容器', { sortOrder: 0 });
  addNode(state, 'n-related', '级数收敛对比', { sortOrder: 20 });
  addNode(state, 'n-applies', '工程误差估计应用', { sortOrder: 30 });

  addRel(state, 'r-p1', 'n-prof', 'n-basic', 'prerequisite');
  addRel(state, 'r-p2', 'n-basic', 'n-weak', 'prerequisite');
  addRel(state, 'r-p3', 'n-weak', 'n-target', 'prerequisite');
  addRel(state, 'r-c1', 'n-contains', 'n-target', 'contains');
  addRel(state, 'r-rel1', 'n-related', 'n-target', 'related');
  addRel(state, 'r-app1', 'n-applies', 'n-target', 'applies_to');

  const eff = effectiveKnowledgeState(state, { cards: [] });
  const masteryMap = evaluateAllNodesMastery(eff, [], { todayStr: TODAY });

  // 默认 A2：略过 proficient，但保留 basic，按拓扑序排列，绝不拉入 contains/related/applies_to
  const resDefault = generateRecommendedPath(eff, [], {
    goalType: 'target_node',
    targetNodeId: 'n-target',
    todayStr: TODAY,
    masteryMap
  });
  assert.equal(resDefault.omittedMasteredNodes.length, 1);
  assert.equal(resDefault.omittedMasteredNodes[0].nodeId, 'n-prof');
  const idsDefault = resDefault.planDraft.steps.map(s => s.nodeId);
  assert.deepEqual(idsDefault, ['n-basic', 'n-weak', 'n-target']);
  assert.equal(idsDefault.includes('n-contains'), false);
  assert.equal(idsDefault.includes('n-related'), false);
  assert.equal(idsDefault.includes('n-applies'), false);
  assert.match(resDefault.planDraft.steps[0].reason, /基本掌握/);
  assert.match(resDefault.planDraft.steps[2].reason, /本次设定目标/);

  // 若目标节点本身被标为 proficient，也必须保留在路径尾部
  const stateProfTarget = makeState();
  addNode(stateProfTarget, 'n-a', '前置A', {
    manualMastery: { level: 'proficient', note: '', updatedAt: NOW }
  });
  addNode(stateProfTarget, 'n-b', '目标B', {
    manualMastery: { level: 'proficient', note: '', updatedAt: NOW }
  });
  addRel(stateProfTarget, 'r-ab', 'n-a', 'n-b', 'prerequisite');
  const effPT = effectiveKnowledgeState(stateProfTarget, { cards: [] });
  const resPT = generateRecommendedPath(effPT, [], {
    goalType: 'target_node',
    targetNodeId: 'n-b',
    todayStr: TODAY
  });
  assert.deepEqual(resPT.planDraft.steps.map(s => s.nodeId), ['n-a', 'n-b'].filter(id => id !== 'n-a'));
  assert.equal(resPT.omittedMasteredNodes.length, 1);

  // includeMastered = true 重新纳入熟练前置
  const resFull = generateRecommendedPath(eff, [], {
    goalType: 'target_node',
    targetNodeId: 'n-target',
    includeMastered: true,
    todayStr: TODAY,
    masteryMap
  });
  assert.equal(resFull.omittedMasteredNodes.length, 0);
  assert.deepEqual(resFull.planDraft.steps.map(s => s.nodeId), ['n-prof', 'n-basic', 'n-weak', 'n-target']);
});

test('subject_weak / subject_all 与 环路防御及只读零副作用验证', () => {
  const state = makeState();
  addNode(state, 'n-pre', '基础极限', { sortOrder: 1 });
  addNode(state, 'n-w1', '连续性', {
    sortOrder: 2,
    manualMastery: { level: 'needs_review', note: '', updatedAt: NOW }
  });
  addNode(state, 'n-ok', '稳固内容', {
    sortOrder: 3,
    manualMastery: { level: 'proficient', note: '', updatedAt: NOW }
  });
  addRel(state, 'r-1', 'n-pre', 'n-w1', 'prerequisite');

  const eff = effectiveKnowledgeState(state, { cards: [] });
  const snapBefore = JSON.stringify(eff);

  const weakRes = generateRecommendedPath(eff, [], { goalType: 'subject_weak', subjectId: SUBJ_CALC, todayStr: TODAY });
  assert.deepEqual(weakRes.planDraft.steps.map(s => s.nodeId), ['n-pre', 'n-w1']);

  const allRes = generateRecommendedPath(eff, [], { goalType: 'subject_all', subjectId: SUBJ_CALC, todayStr: TODAY });
  assert.equal(allRes.planDraft.steps.length, 2); // n-ok 被 A2 略过
  assert.equal(allRes.omittedMasteredNodes.length, 1);

  // 空薄弱集安全返回 null 草案
  const stateClean = makeState();
  addNode(stateClean, 'n-only', '完美节点', { manualMastery: { level: 'proficient', note: '', updatedAt: NOW } });
  const effClean = effectiveKnowledgeState(stateClean, { cards: [] });
  const emptyWeak = generateRecommendedPath(effClean, [], { goalType: 'subject_weak', subjectId: SUBJ_CALC, todayStr: TODAY });
  assert.equal(emptyWeak.planDraft, null);
  assert.ok(emptyWeak.warnings.length > 0);

  // 确认调用无任何副作用
  assert.equal(JSON.stringify(eff), snapBefore);
});

test('evaluatePathOrderWarnings 非强制提醒、reorderPathStep 调序与 computePathProgress 进度计算', () => {
  const state = makeState();
  addNode(state, 'n1', '未学习前置', { sortOrder: 1 });
  addNode(state, 'n2', '已掌握前置', {
    sortOrder: 2,
    manualMastery: { level: 'basic', note: '', updatedAt: NOW }
  });
  addNode(state, 'n3', '目标微积分定理', { sortOrder: 3 });
  addRel(state, 'r1', 'n1', 'n3', 'prerequisite');
  addRel(state, 'r2', 'n2', 'n3', 'prerequisite');

  const eff = effectiveKnowledgeState(state, { cards: [] });
  const masteryMap = evaluateAllNodesMastery(eff, [], { todayStr: TODAY });
  const { planDraft } = generateRecommendedPath(eff, [], {
    goalType: 'target_node',
    targetNodeId: 'n3',
    todayStr: TODAY,
    masteryMap
  });

  // 初始推荐顺序应无乱序提醒
  assert.equal(evaluatePathOrderWarnings(planDraft, eff, masteryMap).allWarnings.length, 0);

  // 将 n3（索引 2）上移到最前面（索引 0）：排在未学习前置 n1 之前 -> 出现非强制提醒；而 n2 已 basic 不误报
  const movedSteps = reorderPathStep(planDraft.steps, 2, 0);
  assert.deepEqual(movedSteps.map(s => s.nodeId), ['n3', 'n1', 'n2']);
  const movedPlan = { ...planDraft, steps: movedSteps };
  const warnAfterMove = evaluatePathOrderWarnings(movedPlan, eff, masteryMap);
  assert.equal(warnAfterMove.allWarnings.length, 1);
  assert.match(warnAfterMove.byStepIndex.get(0)[0], /未学习前置/);

  // 回到正常顺序后跳过 n1 -> 同样提示「被跳过」，但仍允许标记完成进度推进
  const skippedPlan = {
    ...planDraft,
    steps: planDraft.steps.map(s => (s.nodeId === 'n1' ? { ...s, status: 'skipped', skippedAt: NOW } : s))
  };
  const warnAfterSkip = evaluatePathOrderWarnings(skippedPlan, eff, masteryMap);
  assert.equal(warnAfterSkip.allWarnings.length, 1);
  assert.match(warnAfterSkip.allWarnings[0].message, /被跳过/);

  // 进度统计
  skippedPlan.steps[1].status = 'completed';
  skippedPlan.steps[1].completedAt = NOW;
  const prog = computePathProgress(skippedPlan, eff);
  assert.equal(prog.total, 3);
  assert.equal(prog.completed, 1);
  assert.equal(prog.skipped, 1);
  assert.equal(prog.pending, 1);
  assert.equal(prog.percent, 67);
  assert.equal(prog.nextStep.nodeId, 'n3');
  assert.equal(prog.isAllResolved, false);
});

test('V5 备份含 learningPaths 往返、节点重映射、幂等与旧版不含 learningPaths 兼容', async () => {
  const localState = makeState();
  addNode(localState, 'n-shared', '本地导数定义', { sortOrder: 1 });
  const localPath = normalizeLearningPath({
    id: 'path-local-1',
    title: '本地路径',
    goalType: 'target_node',
    subjectId: SUBJ_CALC,
    targetNodeId: 'n-shared',
    status: 'paused',
    pausedAt: NOW,
    steps: [{ nodeId: 'n-shared', status: 'completed', completedAt: NOW, isTarget: true, reason: '本地已完成' }],
    createdAt: NOW,
    updatedAt: NOW
  });

  // 构造远端备份：同 id 节点内容不同触发副本重映射，关联路径同步重映射 targetNodeId 和 steps[].nodeId
  const incomingState = makeState();
  addNode(incomingState, 'n-shared', '远端导数新版本', { sortOrder: 9 });
  addNode(incomingState, 'n-in-2', '远端微分应用', { sortOrder: 10 });
  addRel(incomingState, 'r-in', 'n-shared', 'n-in-2', 'prerequisite');
  const incomingPath = normalizeLearningPath({
    id: 'path-in-1',
    title: '远端突击路径',
    goalType: 'target_node',
    subjectId: SUBJ_CALC,
    targetNodeId: 'n-in-2',
    status: 'active',
    steps: [
      { nodeId: 'n-shared', status: 'pending', isTarget: false, prereqDepth: 1, reason: '前置' },
      { nodeId: 'n-in-2', status: 'pending', isTarget: true, prereqDepth: 0, reason: '目标' }
    ],
    createdAt: NOW,
    updatedAt: NOW
  });

  const backup = buildFullBackup({
    legacy: { cards: [] },
    knowledge: incomingState,
    learningPaths: [incomingPath]
  }, NOW);
  assert.ok(Array.isArray(backup.knowledge.learningPaths));
  assert.equal(backup.knowledge.learningPaths.length, 1);

  const parsed = parseV5Backup(backup, { parseLegacy: parseImport });
  assert.equal(parsed.learningPaths.length, 1);

  const plan = await planKnowledgeImport({
    current: localState,
    incoming: parsed.knowledge,
    currentLearningPaths: [localPath],
    incomingLearningPaths: parsed.learningPaths
  });

  const remappedNodeShared = plan.idMaps.knowledgeNodes.get('n-shared');
  assert.ok(remappedNodeShared && remappedNodeShared !== 'n-shared');
  assert.equal(plan.learningPathsWrites.length, 1);
  const importedPath = plan.learningPathsWrites[0];
  assert.equal(importedPath.targetNodeId, 'n-in-2');
  assert.equal(importedPath.steps[0].nodeId, remappedNodeShared);

  // 同路径同 id 内容冲突会保留为带 -import- 后缀的安全副本且重复导入幂等
  const conflictBackup = buildFullBackup({
    legacy: { cards: [] },
    knowledge: localState,
    learningPaths: [{ ...localPath, title: '同ID冲突路径版本2' }]
  }, NOW);
  const conflictParsed = parseV5Backup(conflictBackup, { parseLegacy: parseImport });
  const p2 = await planKnowledgeImport({
    current: localState,
    incoming: conflictParsed.knowledge,
    currentLearningPaths: [localPath],
    incomingLearningPaths: conflictParsed.learningPaths
  });
  assert.equal(p2.learningPathsWrites.length, 1);
  assert.notEqual(p2.learningPathsWrites[0].id, localPath.id);
  assert.equal(p2.conflictsArchive.length, 1);

  // 重复导入上述已建档冲突路径：幂等不再新增第三份
  const mergedLocalPaths = [localPath, p2.learningPathsWrites[0]];
  const p3 = await planKnowledgeImport({
    current: localState,
    incoming: conflictParsed.knowledge,
    currentLearningPaths: mergedLocalPaths,
    incomingLearningPaths: conflictParsed.learningPaths,
    existingArchives: p2.conflictsArchive
  });
  assert.equal(p3.learningPathsWrites.length, 0);

  // 旧版不含 learningPaths 的 V5 备份正常解析且向后兼容
  const legacyV5 = buildFullBackup({ legacy: { cards: [] }, knowledge: localState }, NOW);
  assert.equal(ownProp(legacyV5.knowledge, 'learningPaths'), false);
  const parsedLegacyV5 = parseV5Backup(legacyV5, { parseLegacy: parseImport });
  assert.deepEqual(parsedLegacyV5.learningPaths, []);
});

function ownProp(obj, k) {
  return Object.hasOwn(obj, k);
}
