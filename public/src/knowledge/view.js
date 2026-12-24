// Phase 2 知识网络视图与编辑器（方案 A 瘦身导航：学习与讲义 × 知识图谱 × 导航与诊断 + 管理抽屉）。
// 严守：仅展示真实规则与客观指标；待整理与第18题不计入正式掌握评分；绝不改写第一阶段卡片原件。
import * as db from '../db.js';
import { today } from '../core.js';
import { RECORD_TYPES } from '../records.js';
import { studyTitle } from '../lessons.js';
import { builtinSubjectIdForCardSubject } from './model.js';
import {
  deriveNodeConnections,
  effectiveKnowledgeState
} from './relations.js';
import {
  MASTERY_LEVELS,
  MASTERY_META,
  buildWeaknessAnalysis,
  evaluateAllNodesMastery,
  evaluatePrerequisites
} from './mastery.js';
import {
  PATH_GOAL_LABELS,
  PATH_STATUS_META,
  PATH_STEP_META,
  computePathProgress,
  evaluatePathOrderWarnings,
  generateRecommendedPath,
  reorderPathStep
} from './paths.js';
import {
  TRAJECTORY_CATEGORIES,
  buildLearningTrajectory,
  buildLearningTrend,
  deriveNodeFirstLearnedAt
} from './trajectory.js';
import { mountKnowledgeGraph } from './graph-view.js';
import {
  computeSectionPdfTarget,
  formatSectionPageLabel,
  listTextbookPdfMetas,
  pdfEvents,
  validateSectionPageInput
} from './pdf-store.js';
import { mountTextbookPdfPanel } from './pdf-viewer.js';
import { splitExampleForCard } from './recommend.js';
import { importCquTextbookPack } from '../ui/data-ops.js';
import { esc, fail, renderRich, richHTML, toast } from '../ui/dom.js';

const PAGE_SIZE = 100;
const own = (obj, key) => Object.hasOwn(obj, key);

const STUDY_MODES = new Set(['textbook', 'logic']);
const INSIGHTS_MODES = new Set(['mastery', 'paths', 'trajectory']);
const MANAGE_MODES = new Set(['subjects', 'trash']);

/** 将外部调用或顶层 Tab 标识映射为精确内部子模式，兼容 Phase 2.1~2.4 全部入口参数。 */
function normalizeRouteMode(rawMode, initialRoute = null) {
  if (rawMode === 'study') {
    return initialRoute?.textbookId || initialRoute?.sectionId ? 'textbook' : 'logic';
  }
  if (rawMode === 'insights') return 'mastery';
  if (rawMode === 'navigation') return 'paths';
  if (rawMode === 'manage') return 'subjects';
  if (
    STUDY_MODES.has(rawMode) ||
    rawMode === 'graph' ||
    INSIGHTS_MODES.has(rawMode) ||
    MANAGE_MODES.has(rawMode)
  ) {
    return rawMode;
  }
  return initialRoute?.textbookId || initialRoute?.sectionId ? 'textbook' : 'logic';
}

function getMainTabKey(mode) {
  if (STUDY_MODES.has(mode)) return 'study';
  if (mode === 'graph') return 'graph';
  if (INSIGHTS_MODES.has(mode)) return 'insights';
  return 'manage';
}

function formatIsoReadable(iso) {
  if (!iso || typeof iso !== 'string') return '';
  return iso.slice(0, 19).replace('T', ' ');
}

function formTextToArray(text) {
  const s = String(text ?? '').trim();
  if (!s) return [];
  if (/^\s*---\s*$/m.test(s)) {
    return s.split(/^\s*---\s*$/m).map(x => x.trim()).filter(Boolean);
  }
  return s.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
}

function arrayToFormText(arr) {
  if (!Array.isArray(arr) || !arr.length) return '';
  if (arr.some(item => typeof item === 'string' && item.includes('\n'))) {
    return arr.join('\n\n---\n\n');
  }
  return arr.join('\n');
}

function extractExampleTitle(text, idx) {
  const firstLine = String(text ?? '').split(/\r?\n/)[0]?.trim() || '';
  if (!firstLine) return `典型例题 ${idx + 1}`;
  if (firstLine.length <= 120) return firstLine;
  // 在完整公式/代码块边界处安全裁剪，避免从 $...$ 中间截断引发 KaTeX 报错
  const chunks = firstLine.split(/(\$\$[\s\S]*?\$\$|\$[^\n$]+\$)/g);
  let acc = '';
  for (const ch of chunks) {
    if (!ch) continue;
    if (acc.length + ch.length <= 120) {
      acc += ch;
    } else if (!ch.startsWith('$') && acc.length < 110) {
      acc += ch.slice(0, 110 - acc.length);
      break;
    } else {
      break;
    }
  }
  return (acc.trim() || `典型例题 ${idx + 1}`) + (acc.length < firstLine.length ? '…' : '');
}

function exampleDetailsHTML(ex, idx, open = true, node = null, sectionName = '') {
  const titleLine = extractExampleTitle(ex, idx);
  const actionHTML = node
    ? `<div class="nk-example-actions">
        <button type="button" class="nk-mini-btn primary-mini" data-ex-to-card="${esc(node.id)}:${idx}" data-ex-sec="${esc(sectionName)}">转存复习卡 ＋</button>
      </div>`
    : '';
  return `
    <details class="nk-example-details" ${open ? 'open' : ''}>
      <summary>${richHTML(titleLine)}</summary>
      <div class="nk-example-body">${richHTML(ex)}${actionHTML}</div>
    </details>`;
}

function masteryBadgeHTML(mastery, showSource = false) {
  const eff = mastery?.effective || { level: 'unlearned', meta: MASTERY_META.unlearned, source: 'auto' };
  const srcSuffix = showSource ? ` · ${eff.source === 'manual' ? '手动' : '自动'}` : '';
  return `<span class="nk-badge nk-mastery-badge is-${esc(eff.level)}">${esc(eff.meta.symbol)} ${esc(eff.meta.label)}${esc(srcSuffix)}</span>`;
}

function subjectBadgeHTML(subj) {
  const cls = subj?.id === 'subject-linear-algebra'
    ? 'purple'
    : subj?.id === 'subject-c'
      ? 'orange'
      : '';
  return `<span class="pill ${cls}">${esc(subj?.name || '未知学科')}</span>`;
}

export function mountKnowledgeView(
  container,
  {
    repository,
    initialRoute = null,
    navigateToRecord = () => {},
    onCreateCardFromExample = () => {},
    onSaveStateChange = () => {}
  } = {}
) {
  let disposed = false;
  let state = null;
  let pathsBucket = { revision: 0, plans: [] };
  let cards = [];
  let eff = null;
  let linkedRecordsResult = { activeRecords: [], trashedLinks: [] };

  const initMode = normalizeRouteMode(initialRoute?.mode, initialRoute);
  const route = {
    mode: initMode,
    subjectId: initialRoute?.subjectId || '',
    textbookId: initialRoute?.textbookId || null,
    sectionId: initialRoute?.sectionId || null,
    nodeId: initialRoute?.nodeId || null
  };

  // 记住各主 Tab 下次切回时的默认子胶囊
  const lastSubMode = {
    study: STUDY_MODES.has(initMode) ? initMode : 'logic',
    insights: INSIGHTS_MODES.has(initMode) ? initMode : 'mastery',
    manage: MANAGE_MODES.has(initMode) ? initMode : 'subjects'
  };

  const filters = {
    query: '',
    sort: 'sortOrder',
    logicDisplay: 'list',
    masteryLevel: '',
    page: 1,
    showDisabledSubjects: false,
    analysisSubjectId: initialRoute?.subjectId || '',
    analysisFilterLevel: '',
    lectureExpandAllSolutions: true,
    tbManageOverrideBySec: new Map(),
    trajSubjectId: initialRoute?.subjectId || '',
    trajCategory: 'all',
    trendWindowDays: 30
  };

  const pathUi = {
    builderOpen: false,
    goalType: 'target_node',
    subjectId: initialRoute?.subjectId || '',
    targetNodeId: initialRoute?.nodeId || '',
    includeMastered: false,
    title: '',
    previewResult: null,
    selectedPlanId: null
  };

  let masteryMap = new Map();
  const dismissedPrereqBannerSecs = new Set();

  // 自动保存与并发草稿状态（仅用于知识节点自动保存，其它短表单提交走常规状态）
  const editor = {
    kind: null, // 'knowledgeNodes' | 'textbooks' | 'textbookSections' | 'subjects' | null
    mode: null, // 'create' | 'edit'
    id: null,
    expectedRevision: 0,
    draft: null,
    dirty: false,
    pending: false,
    failed: false,
    errorMessage: '',
    statusText: '尚未修改',
    returnFocusSelector: null,
    contextExtra: null
  };

  let saveTimer = null;
  let saveQueue = Promise.resolve();
  let pathSaveQueue = Promise.resolve();
  let pendingSaves = 0;

  let graphHandle = null;
  let graphPrefs = {
    subjectId: initialRoute?.subjectId || '',
    focusNodeId: initialRoute?.nodeId || null,
    selectedNodeId: initialRoute?.nodeId || null
  };

  let pdfMetaMap = new Map();
  let pdfViewerHandle = null;
  const pdfPanelState = {
    collapsedBooks: new Set(),
    tall: false,
    forceInline: false,
    preferredMode: null,
    pdfZoom: 1,
    scrollIntoView: false
  };
  let lastTextbookRenderCtx = null;

  let uiAlert = { section: '', message: '' };
  let deleteConfirm = null; // { nodeId, mappingCount, relationCount, linkCount }

  function setRouteMode(nextMode) {
    const normalized = normalizeRouteMode(nextMode, route);
    route.mode = normalized;
    const tabKey = getMainTabKey(normalized);
    if (tabKey === 'study') lastSubMode.study = normalized;
    else if (tabKey === 'insights') lastSubMode.insights = normalized;
    else if (tabKey === 'manage') lastSubMode.manage = normalized;
  }

  function emitSaveState() {
    if (disposed) return;
    onSaveStateChange({
      dirty: editor.dirty,
      pending: editor.pending || pendingSaves > 0,
      failed: editor.failed,
      flush: drainEditorSave
    });
  }

  function updateNodeSaveBadge(text, isErr = false, isSaved = false) {
    editor.statusText = text;
    const el = container.querySelector('#nk-save-state');
    if (el) {
      el.textContent = text;
      el.classList.toggle('is-error', isErr);
      el.classList.toggle('is-saved', isSaved);
    }
    const conflictBtn = container.querySelector('#nk-reload-latest');
    if (conflictBtn) {
      conflictBtn.hidden = !(editor.failed && editor.id);
    }
    const errBox = container.querySelector('#nk-node-form-error');
    if (errBox) {
      errBox.hidden = !isErr;
      errBox.textContent = isErr ? editor.errorMessage : '';
    }
  }

  function captureNodeFormFromDom() {
    const form = container.querySelector('#nk-node-form');
    if (!form || !editor.draft) return editor.draft;
    const sortNum = Number.parseInt(form.elements.sortOrder.value, 10);
    editor.draft = {
      ...editor.draft,
      subjectId: form.elements.subjectId.value,
      name: form.elements.name.value,
      sortOrder: Number.isSafeInteger(sortNum) && sortNum >= 0 ? sortNum : 0,
      description: form.elements.description.value,
      definition: form.elements.definition.value,
      formulas: formTextToArray(form.elements.formulas.value),
      methods: formTextToArray(form.elements.methods.value),
      examples: formTextToArray(form.elements.examples.value),
      pitfalls: form.elements.pitfalls.value
    };
    return structuredClone(editor.draft);
  }

  async function flushNodeAutosave() {
    clearTimeout(saveTimer);
    if (editor.kind !== 'knowledgeNodes') return saveQueue;
    if (!editor.dirty) {
      await saveQueue;
      if (editor.failed) throw Error(editor.errorMessage || '知识点草稿保存失败。');
      return;
    }

    const snap = captureNodeFormFromDom();
    if (!snap.name || !snap.name.trim()) {
      editor.failed = true;
      editor.errorMessage = '知识点名称不能为空（已保留当前未提交草稿）。';
      updateNodeSaveBadge('未保存：' + editor.errorMessage, true, false);
      emitSaveState();
      throw Error(editor.errorMessage);
    }

    editor.dirty = false;
    pendingSaves++;
    editor.pending = true;
    updateNodeSaveBadge('保存中…', false, false);
    emitSaveState();

    saveQueue = saveQueue.catch(() => {}).then(async () => {
      try {
        const expected = editor.id ? editor.expectedRevision : 0;
        const payload = editor.id ? { ...snap, id: editor.id } : snap;
        const saved = await repository.saveKnowledgeEntity('knowledgeNodes', payload, expected);
        editor.id = saved.entity.id;
        editor.mode = 'edit';
        editor.expectedRevision = saved.entity.revision;
        editor.draft.id = saved.entity.id;
        editor.failed = false;
        editor.errorMessage = '';
        route.nodeId = saved.entity.id;
        updateNodeSaveBadge('已保存 · ' + new Date().toLocaleTimeString('zh-CN'), false, true);
        await loadAllData();
        return saved;
      } catch (e) {
        editor.failed = true;
        editor.dirty = true;
        editor.errorMessage = e.message || '保存失败。';
        updateNodeSaveBadge('保存失败：' + editor.errorMessage, true, false);
        throw e;
      } finally {
        pendingSaves--;
        editor.pending = pendingSaves > 0;
        emitSaveState();
      }
    });

    return saveQueue;
  }

  async function drainEditorSave() {
    if (editor.kind !== 'knowledgeNodes') return;
    do {
      await flushNodeAutosave();
    } while (editor.dirty || pendingSaves > 0);
    if (editor.failed) {
      throw Error(editor.errorMessage || '知识网络尚有未保存草稿。');
    }
  }

  async function loadAllData() {
    const [rawState, rawPaths, rawRows, pdfMetas] = await Promise.all([
      repository.readKnowledgeState(),
      typeof repository.readLearningPathsState === 'function'
        ? repository.readLearningPathsState().catch(() => ({ revision: 0, plans: [] }))
        : Promise.resolve({ revision: 0, plans: [] }),
      db.allRecords(),
      listTextbookPdfMetas().catch(() => new Map())
    ]);
    state = rawState;
    pathsBucket = rawPaths || { revision: 0, plans: [] };
    cards = rawRows.map(r => r.data);
    pdfMetaMap = pdfMetas instanceof Map ? pdfMetas : new Map();
    eff = effectiveKnowledgeState(state, { cards });
    masteryMap = evaluateAllNodesMastery(eff, cards, { todayStr: today() });

    if (route.mode === 'logic' && route.nodeId) {
      const activeNode = eff.knowledgeNodes.find(n => n.id === route.nodeId);
      if (activeNode) {
        linkedRecordsResult = await repository.listRecordsForKnowledge(route.nodeId);
      } else {
        linkedRecordsResult = { activeRecords: [], trashedLinks: [] };
      }
    } else {
      linkedRecordsResult = { activeRecords: [], trashedLinks: [] };
    }
  }

  function buildLookups() {
    const subjMap = new Map(state.subjects.map(s => [s.id, s]));
    const bookMap = new Map(state.textbooks.map(t => [t.id, t]));
    const secMap = new Map(state.textbookSections.map(s => [s.id, s]));
    const nodeMap = new Map(state.knowledgeNodes.map(n => [n.id, n]));
    const activeNodeMap = new Map(eff.knowledgeNodes.map(n => [n.id, n]));

    const parentNamesByNode = new Map();
    for (const r of eff.knowledgeRelations) {
      if (r.type !== 'contains') continue;
      const pName = activeNodeMap.get(r.fromId)?.name;
      if (!pName) continue;
      if (!parentNamesByNode.has(r.toId)) parentNamesByNode.set(r.toId, []);
      parentNamesByNode.get(r.toId).push(pName);
    }

    const mappingSummaryByNode = new Map();
    for (const m of eff.nodeTextbookMappings) {
      const sec = secMap.get(m.sectionId);
      const tb = sec ? bookMap.get(sec.textbookId) : null;
      if (!sec || !tb) continue;
      if (!mappingSummaryByNode.has(m.nodeId)) mappingSummaryByNode.set(m.nodeId, []);
      mappingSummaryByNode.get(m.nodeId).push(`${tb.name} ${sec.code ? sec.code + ' ' : ''}${sec.name}`);
    }

    const firstSectionByNode = new Map();
    for (const m of eff.nodeTextbookMappings) {
      if (!firstSectionByNode.has(m.nodeId) && secMap.has(m.sectionId)) {
        firstSectionByNode.set(m.nodeId, m.sectionId);
      }
    }

    const nodeContextText = n => {
      const parents = parentNamesByNode.get(n.id);
      const maps = mappingSummaryByNode.get(n.id);
      const parts = [subjMap.get(n.subjectId)?.name || n.subjectId];
      if (parents?.length) parts.push('上级：' + parents.join(' / '));
      else parts.push('顶层节点');
      if (maps?.length) parts.push('教材：' + maps[0]);
      parts.push('ID:' + n.id.slice(0, 6));
      return parts.join(' · ');
    };

    return { subjMap, bookMap, secMap, nodeMap, activeNodeMap, masteryMap, firstSectionByNode, nodeContextText };
  }

  function closeEditor(focusOverride = null) {
    clearTimeout(saveTimer);
    const selector = focusOverride || editor.returnFocusSelector;
    editor.kind = null;
    editor.mode = null;
    editor.id = null;
    editor.expectedRevision = 0;
    editor.draft = null;
    editor.dirty = false;
    editor.pending = false;
    editor.failed = false;
    editor.errorMessage = '';
    editor.statusText = '尚未修改';
    editor.returnFocusSelector = null;
    editor.contextExtra = null;
    emitSaveState();
    renderView(selector);
  }

  function openNodeEditor(nodeId = null, triggerSelector = '#nk-new-node') {
    const existing = nodeId ? eff.knowledgeNodes.find(n => n.id === nodeId) : null;
    editor.kind = 'knowledgeNodes';
    editor.mode = existing ? 'edit' : 'create';
    editor.id = existing ? existing.id : null;
    editor.expectedRevision = existing ? existing.revision : 0;
    editor.draft = existing
      ? structuredClone(existing)
      : {
          subjectId: route.subjectId || state.subjects.find(s => !s.deleted && !s.disabled)?.id || 'subject-calculus',
          name: '',
          description: '',
          definition: '',
          formulas: [],
          examples: [],
          methods: [],
          pitfalls: '',
          sortOrder: 0,
          manualMastery: null
        };
    editor.dirty = false;
    editor.pending = false;
    editor.failed = false;
    editor.errorMessage = '';
    editor.statusText = existing ? `已加载版本 r${existing.revision}，输入自动保存` : '输入名称后自动保存';
    editor.returnFocusSelector = triggerSelector;
    emitSaveState();
    renderView('#nk-node-form [name="name"]');
  }

  function sortedVisibleSubjects() {
    return eff.subjects
      .filter(s => filters.showDisabledSubjects || !s.disabled)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'zh-CN'));
  }

  function buildPathPreview(lu, overrides = {}) {
    const goalType = overrides.goalType || pathUi.goalType || 'target_node';
    const subjectId = own(overrides, 'subjectId') ? overrides.subjectId : pathUi.subjectId;
    let targetNodeId = own(overrides, 'targetNodeId') ? overrides.targetNodeId : pathUi.targetNodeId;
    const includeMastered = own(overrides, 'includeMastered') ? Boolean(overrides.includeMastered) : pathUi.includeMastered;
    const title = own(overrides, 'title') ? overrides.title : pathUi.title;

    if (goalType === 'target_node' && (!targetNodeId || !lu.activeNodeMap.has(targetNodeId))) {
      const candidate = eff.knowledgeNodes
        .filter(n => !subjectId || n.subjectId === subjectId)
        .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))[0];
      targetNodeId = candidate?.id || '';
    }

    pathUi.goalType = goalType;
    pathUi.subjectId = subjectId;
    pathUi.targetNodeId = targetNodeId;
    pathUi.includeMastered = includeMastered;
    pathUi.title = title;

    try {
      pathUi.previewResult = generateRecommendedPath(eff, cards, {
        goalType,
        subjectId,
        targetNodeId: targetNodeId || null,
        includeMastered,
        title,
        todayStr: today(),
        masteryMap: lu.masteryMap
      });
      uiAlert = { section: '', message: '' };
    } catch (e) {
      pathUi.previewResult = null;
      uiAlert = { section: 'pathBuilder', message: e.message };
    }
  }

  function startPathForGoal({ goalType = 'target_node', nodeId = null, subjectId = '' } = {}) {
    uiAlert = { section: '', message: '' };
    setRouteMode('paths');
    pathUi.builderOpen = true;
    pathUi.title = '';
    const lu = buildLookups();
    const resolvedSubject = nodeId ? (lu.activeNodeMap.get(nodeId)?.subjectId || subjectId) : subjectId;
    buildPathPreview(lu, {
      goalType,
      subjectId: resolvedSubject,
      targetNodeId: nodeId || pathUi.targetNodeId
    });
    renderView('#nk-path-preview-box', { scrollToSelector: '#nk-path-builder-box' });
  }

  function renderSectionLecturePanel(lu, selectedBook, treeRows, selectedSec, mappingsForSec) {
    if (!selectedSec) return '';
    const secLabel = `${selectedSec.code ? selectedSec.code + ' ' : ''}${selectedSec.name}`;
    const mappedNodes = mappingsForSec
      .map(m => lu.activeNodeMap.get(m.nodeId))
      .filter(Boolean);

    if (mappedNodes.length > 0) {
      const expandAll = filters.lectureExpandAllSolutions;
      const cardsHTML = mappedNodes.map(node => {
        const subj = lu.subjMap.get(node.subjectId);
        const m = lu.masteryMap.get(node.id);
        const prereq = evaluatePrerequisites(node.id, eff, lu.masteryMap);
        const bannerKey = `${selectedSec.id}:${node.id}`;
        const showPrereqHint = prereq.attentionCount > 0 && !dismissedPrereqBannerSecs.has(bannerKey);
        const hasLectureContent = Boolean(
          node.description || node.definition || node.formulas.length || node.methods.length || node.examples.length || node.pitfalls
        );

        return `
          <article class="nk-lecture-card" data-lecture-node="${esc(node.id)}">
            <div class="nk-lecture-card-head">
              <div>
                <div class="nk-item-top" style="margin-bottom:6px">
                  ${subjectBadgeHTML(subj)}
                  ${masteryBadgeHTML(m, true)}
                  <span class="nk-badge is-readonly">${esc(m.auto.evidenceMeta.label)}</span>
                </div>
                <h4 class="nk-lecture-title">${esc(node.name)}</h4>
              </div>
              <div class="nk-action-group">
                <button type="button" class="nk-mini-btn" data-quick-mastery="${esc(node.id)}:learning:${node.revision}">标为学习中</button>
                <button type="button" class="nk-mini-btn" data-quick-mastery="${esc(node.id)}:basic:${node.revision}">标为基本掌握</button>
                <button type="button" class="nk-mini-btn" data-generate-path="${esc(node.id)}">生成路径</button>
                <button type="button" class="nk-mini-btn" data-open-in-graph="${esc(node.id)}">图谱</button>
                <button type="button" class="nk-mini-btn primary-mini" data-jump-node="${esc(node.id)}">详情 / 评估 ↗</button>
              </div>
            </div>

            ${showPrereqHint ? `
              <div class="hint warning nk-sec-prereq-hint">
                <div class="nk-sec-prereq-top">
                  <strong>前置提醒（非强制）：建议先巩固以下前置知识</strong>
                  <button type="button" class="nk-mini-btn" data-dismiss-sec-prereq="${esc(bannerKey)}">忽略提醒，直接学</button>
                </div>
                <div class="nk-insp-links" style="margin-top:6px">
                  ${prereq.all.filter(x => x.recommendReview).map(x => `
                    <button type="button" class="nk-mini-btn" data-jump-node="${esc(x.node.id)}" title="${esc(x.recommendReason)}">
                      ${esc(x.mastery.effective.meta.symbol)} ${esc(x.node.name)}（${esc(x.mastery.effective.meta.label)}）↗
                    </button>
                  `).join('')}
                </div>
              </div>` : ''}

            ${hasLectureContent ? `
              <div class="nk-lecture-sections">
                ${node.description ? `
                  <div class="nk-lecture-block">
                    <h5>核心定位与目标</h5>
                    ${richHTML(node.description)}
                  </div>` : ''}
                ${node.definition ? `
                  <div class="nk-lecture-block">
                    <h5>严谨定义与分步推导</h5>
                    ${richHTML(node.definition)}
                  </div>` : ''}
                ${node.formulas.length ? `
                  <div class="nk-lecture-block">
                    <h5>核心公式 / 代码模板 (${node.formulas.length})</h5>
                    <div class="nk-lecture-items">
                      ${node.formulas.map(f => `<div class="nk-lecture-item-card">${richHTML(f)}</div>`).join('')}
                    </div>
                  </div>` : ''}
                ${node.methods.length ? `
                  <div class="nk-lecture-block">
                    <h5>常用解题方法与套路 (${node.methods.length})</h5>
                    <div class="nk-lecture-items">
                      ${node.methods.map(md => `<div class="nk-lecture-item-card">${richHTML(md)}</div>`).join('')}
                    </div>
                  </div>` : ''}
                ${node.examples.length ? `
                  <div class="nk-lecture-block">
                    <h5>典型例题与分步解析 (${node.examples.length})</h5>
                    <div class="nk-lecture-items">
                      ${node.examples.map((ex, idx) => exampleDetailsHTML(ex, idx, expandAll, node, `${selectedBook ? selectedBook.name + ' · ' : ''}${secLabel}`)).join('')}
                    </div>
                  </div>` : ''}
                ${node.pitfalls ? `
                  <div class="nk-lecture-block nk-lecture-pitfall">
                    <h5>易错点与混淆对比</h5>
                    ${richHTML(node.pitfalls)}
                  </div>` : ''}
              </div>` : '<p class="muted" style="font-size:13px">该知识点暂未编写讲义正文，可点右上角「详情 / 评估 ↗」后编辑补充。</p>'}
          </article>`;
      }).join('');

      return `
        <section id="tb-section-lecture" tabindex="-1" class="panel nk-lecture-panel" aria-label="章节自学讲义阅读">
          <div class="nk-panel-head">
            <div>
              <h3>章节自学讲义 / 微课模式 · ${esc(secLabel)}</h3>
              <small class="muted">本节包含 ${mappedNodes.length} 篇精讲内容，无需原书扫描页也可点开即学；支持快捷标定学习状态。</small>
            </div>
            <div class="nk-action-group">
              <span class="nk-badge is-readonly">通用自学讲义 · 非实体书扫描原稿</span>
              <button id="tb-lecture-toggle-all" type="button" class="nk-mini-btn">${expandAll ? '先思考（折叠例题解析）' : '展开全部例题解析'}</button>
            </div>
          </div>
          <div class="nk-lecture-stack">${cardsHTML}</div>
        </section>`;
    }

    // 若选中为一级大章，汇总其下级子小节的讲义直达导航
    const childSubSecs = treeRows.filter(r => r.sec.parentId === selectedSec.id && r.count > 0);
    if (childSubSecs.length > 0) {
      return `
        <section id="tb-section-lecture" tabindex="-1" class="panel nk-lecture-panel" aria-label="本章小节讲义导航">
          <div class="nk-panel-head">
            <div>
              <h3>本章讲义导览 · ${esc(secLabel)}</h3>
              <small class="muted">当前选中的是章级节点，可点击下列已挂载知识点的小节直接进入完整自学讲义。</small>
            </div>
            <span class="nk-badge is-readonly">共 ${childSubSecs.length} 节含讲义</span>
          </div>
          <div class="nk-lecture-subgrid">
            ${childSubSecs.map(({ sec }) => {
              const secMaps = eff.nodeTextbookMappings.filter(m => m.sectionId === sec.id);
              const firstNode = secMaps.map(m => lu.activeNodeMap.get(m.nodeId)).find(Boolean);
              const firstMastery = firstNode ? lu.masteryMap.get(firstNode.id) : null;
              return `
                <button type="button" class="nk-item nk-subsec-jump" data-select-sec="${esc(sec.id)}">
                  <div class="nk-item-top">
                    <span class="nk-sec-code">${esc(sec.code || '小节')}</span>
                    ${firstMastery ? masteryBadgeHTML(firstMastery) : ''}
                  </div>
                  <div class="nk-item-title">${esc(sec.name)}</div>
                  <div class="nk-item-meta">${firstNode ? `讲义：${esc(firstNode.name)}` : `含 ${secMaps.length} 个知识点`}</div>
                </button>`;
            }).join('')}
          </div>
        </section>`;
    }

    const isCquSubSection = Boolean(
      selectedBook && /^tb-cqu-(calc|la|cpp)-/.test(selectedBook.id) && selectedSec.parentId !== null
    );
    return `
      <section id="tb-section-lecture" tabindex="-1" class="panel nk-lecture-panel nk-lecture-empty">
        <div class="nk-panel-head" style="margin-bottom:4px;padding-bottom:6px">
          <h3>章节自学讲义 / 微课模式 · ${esc(secLabel)}</h3>
          <span class="nk-badge is-readonly">当前小节尚未挂载知识点讲义</span>
        </div>
        <p class="muted" style="font-size:12.5px">在下方「章节与知识点映射维护」添加映射，或挂载本地 PDF 对照学习。</p>
        ${isCquSubSection ? '<div class="button-row" style="margin-top:8px"><button type="button" class="nk-mini-btn primary-mini" data-import-cqu-pack="1">一键补齐全部 87 节自学讲义（不覆盖已有记录）</button></div>' : ''}
      </section>`;
  }

  /** 「按教材目录」瘦身两栏布局：顶部紧凑选书胶囊 + 左侧目录树 + 右侧讲义与 PDF 首屏，映射表单可折叠收纳。 */
  function renderTextbookView(lu) {
    const visibleSubjects = sortedVisibleSubjects();
    const subjOptions = visibleSubjects
      .map(s => `<option value="${esc(s.id)}" ${route.subjectId === s.id ? 'selected' : ''}>${esc(s.name)}</option>`)
      .join('');

    const books = eff.textbooks
      .filter(t => !route.subjectId || t.subjectId === route.subjectId)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'zh-CN'));

    const rawBook = route.textbookId ? lu.bookMap.get(route.textbookId) : null;
    const rawSec = route.sectionId ? lu.secMap.get(route.sectionId) : null;
    const selectedBook = books.find(b => b.id === route.textbookId) || (!rawBook && books[0] ? books[0] : null);
    if (selectedBook && route.textbookId !== selectedBook.id && !rawBook?.deleted) {
      route.textbookId = selectedBook.id;
    }

    const sections = selectedBook
      ? eff.textbookSections
          .filter(s => s.textbookId === selectedBook.id)
          .sort((a, b) => a.position - b.position || a.code.localeCompare(b.code, 'zh-CN'))
      : [];

    const childrenByParent = new Map();
    for (const s of sections) {
      const k = s.parentId && sections.some(x => x.id === s.parentId) ? s.parentId : '__root__';
      if (!childrenByParent.has(k)) childrenByParent.set(k, []);
      childrenByParent.get(k).push(s);
    }

    const treeRows = [];
    const walkSec = (parentKey, depth) => {
      for (const sec of (childrenByParent.get(parentKey) || [])) {
        const count = eff.nodeTextbookMappings.filter(m => m.sectionId === sec.id).length;
        treeRows.push({ sec, depth, count });
        walkSec(sec.id, depth + 1);
      }
    };
    walkSec('__root__', 0);

    const selectedSec = sections.find(s => s.id === route.sectionId) || (!rawSec && treeRows[0]?.sec ? treeRows[0].sec : null);
    if (selectedSec && route.sectionId !== selectedSec.id && !rawSec?.deleted) {
      route.sectionId = selectedSec.id;
    }

    lastTextbookRenderCtx = { selectedBook, treeRows, selectedSec };
    const selectedBookPdfMeta = selectedBook ? (pdfMetaMap.get(selectedBook.id) || null) : null;
    const secPageLabel = selectedSec ? formatSectionPageLabel(selectedSec) : '';
    const secPdfTarget = selectedSec
      ? computeSectionPdfTarget(selectedSec, selectedBookPdfMeta?.pageOffset ?? 0)
      : null;

    const mappingsForSec = selectedSec
      ? eff.nodeTextbookMappings
          .filter(m => m.sectionId === selectedSec.id)
          .sort((a, b) => a.position - b.position)
      : [];

    const sameSubjectNodes = selectedBook
      ? eff.knowledgeNodes
          .filter(n => n.subjectId === selectedBook.subjectId)
          .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'zh-CN'))
      : [];

    let noticeHTML = '';
    if (rawBook?.deleted) {
      noticeHTML = `<div class="hint warning">教材「${esc(rawBook.name)}」已移入已删除历史。<button class="nk-mini-btn" data-restore-entity="textbooks:${esc(rawBook.id)}:${rawBook.revision}">立即恢复教材</button> <button class="nk-mini-btn" data-nk-tab-jump="trash">查看已删除历史</button></div>`;
    } else if (rawSec?.deleted) {
      noticeHTML = `<div class="hint warning">章节「${esc(rawSec.name)}」已移入已删除历史。<button class="nk-mini-btn" data-restore-entity="textbookSections:${esc(rawSec.id)}:${rawSec.revision}">立即恢复章节</button> <button class="nk-mini-btn" data-nk-tab-jump="trash">查看已删除历史</button></div>`;
    }

    const bookFormHTML = editor.kind === 'textbooks' ? `
      <form id="tb-book-form" class="nk-form">
        <h4>${editor.id ? '编辑教材' : '新建教材'}</h4>
        <div class="form-grid">
          <label>所属学科<select name="subjectId" required>${eff.subjects.filter(s => !s.deleted).map(s => `<option value="${esc(s.id)}" ${editor.draft.subjectId === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
          <label>教材名称<input name="name" maxlength="200" required value="${esc(editor.draft.name)}" placeholder="例如：高等数学（第八版）"></label>
          <label>作者 / 版本说明<input name="edition" maxlength="200" value="${esc(editor.draft.edition)}" placeholder="例如：同济大学数学科学学院 / 高等教育出版社"></label>
          <label>目录核对状态<select name="verification"><option value="pending" ${editor.draft.verification === 'pending' ? 'selected' : ''}>目录待核对（尚未对照实体书）</option><option value="confirmed" ${editor.draft.verification === 'confirmed' ? 'selected' : ''}>已核对目录</option></select></label>
          <label>排序<input name="sortOrder" type="number" min="0" value="${editor.draft.sortOrder}"></label>
          <label class="full">来源说明<textarea name="sourceNote" rows="2" placeholder="说明目录来源、版本差异或待核对范围">${esc(editor.draft.sourceNote)}</textarea></label>
        </div>
        ${uiAlert.section === 'bookForm' ? `<div class="error">${esc(uiAlert.message)}</div>` : ''}
        <div class="button-row">
          <button id="tb-book-save" type="submit" class="primary">保存教材</button>
          <button id="tb-book-cancel" type="button" class="secondary">取消</button>
        </div>
      </form>` : '';

    const secFormHTML = editor.kind === 'textbookSections' ? `
      <form id="tb-sec-form" class="nk-form">
        <h4>${editor.id ? '编辑章节' : '新建章节'}</h4>
        <div class="form-grid">
          <label>上级章节<select name="parentId"><option value="">无（顶层章节）</option>${sections.filter(s => s.id !== editor.id).map(s => `<option value="${esc(s.id)}" ${editor.draft.parentId === s.id ? 'selected' : ''}>${esc((s.code ? s.code + ' ' : '') + s.name)}</option>`).join('')}</select></label>
          <label>章号（支持 2-3、附录A 等字符串）<input name="code" maxlength="60" value="${esc(editor.draft.code)}" placeholder="如：2-3 或 附录A"></label>
          <label>章节名称<input name="name" maxlength="200" required value="${esc(editor.draft.name)}"></label>
          <label>排序<input name="position" type="number" min="0" value="${esc(String(editor.draft.position ?? 0))}"></label>
          <label>书本起始页码（可选）<input name="pageStart" type="number" min="1" max="99999" value="${esc(String(editor.draft.pageStart ?? ''))}" placeholder="如：15"></label>
          <label>书本结束页码（可选）<input name="pageEnd" type="number" min="1" max="99999" value="${esc(String(editor.draft.pageEnd ?? ''))}" placeholder="如：38"></label>
          <label class="full">章节简介<textarea name="description" rows="2">${esc(editor.draft.description)}</textarea></label>
        </div>
        ${uiAlert.section === 'secForm' ? `<div class="error">${esc(uiAlert.message)}</div>` : ''}
        <div class="button-row">
          <button id="tb-sec-save" type="submit" class="primary">保存章节</button>
          <button id="tb-sec-cancel" type="button" class="secondary">取消</button>
        </div>
      </form>` : '';

    const hasChildSubSec = selectedSec ? treeRows.some(r => r.sec.parentId === selectedSec.id) : false;
    const drawerAutoOpen = selectedSec
      ? (filters.tbManageOverrideBySec.has(selectedSec.id)
          ? filters.tbManageOverrideBySec.get(selectedSec.id)
          : Boolean(uiAlert.section === 'secMap' || uiAlert.section === 'secAction' || (!hasChildSubSec && mappingsForSec.length === 0)))
      : false;

    const bookSwitcherHTML = books.length ? `
      <div class="panel nk-book-switcher">
        <div class="nk-book-pills" role="list" aria-label="教材切换">
          ${books.map(b => {
            const subj = lu.subjMap.get(b.subjectId);
            const isSel = selectedBook?.id === b.id;
            return `<div class="nk-book-chip ${isSel ? 'selected' : ''}" role="listitem">
              <button type="button" class="nk-book-chip-btn" data-select-book="${esc(b.id)}" aria-current="${isSel ? 'true' : 'false'}" title="${esc(b.edition || '')} · ${esc(b.sourceNote || '')}">
                ${subjectBadgeHTML(subj)}
                <span class="nk-book-chip-title">${esc(b.name)}</span>
                <span class="nk-badge ${b.verification === 'confirmed' ? 'is-confirmed' : 'is-pending'}">${b.verification === 'confirmed' ? '已核对' : '目录待核对'}</span>
                ${pdfMetaMap.has(b.id) ? '<span class="nk-badge is-pdf">PDF</span>' : ''}
              </button>
              <button type="button" class="nk-mini-btn" data-edit-book="${esc(b.id)}" title="编辑此教材">编</button>
              <button type="button" class="nk-mini-btn danger-mini" data-del-book="${esc(b.id)}:${b.revision}" title="软删除此教材">删</button>
            </div>`;
          }).join('')}
        </div>
        ${uiAlert.section === 'bookAction' ? `<div class="error" style="margin-top:8px">${esc(uiAlert.message)}</div>` : ''}
      </div>` : `
      <div class="panel nk-book-empty-box">
        <p class="muted">当前尚未录入教材。你可以点击上方「＋ 新建教材」开始维护，未提供实体教材前不预先填充假目录。</p>
        <div class="button-row" style="margin-top:8px">
          <button type="button" class="secondary nk-mini-btn" data-import-cqu-pack="1">一键导入实拍三门教材（高数 / 线代 / C++ · 待核对）</button>
        </div>
        ${uiAlert.section === 'bookAction' ? `<div class="error" style="margin-top:8px">${esc(uiAlert.message)}</div>` : ''}
      </div>`;

    return `
      <div class="nk-toolbar">
        <label>按学科筛选<select id="tb-subject-filter"><option value="">全部学科</option>${subjOptions}</select></label>
        <button id="tb-new-book" type="button" class="primary">＋ 新建教材</button>
        <button id="tb-import-cqu-pack" type="button" class="secondary">导入三门教材目录包（待核对）</button>
        <span class="muted" style="font-size:12px">取消冗余三栏，首屏直读自学讲义与 PDF 对照，映射维护可按需折叠。</span>
      </div>
      ${noticeHTML}
      ${bookSwitcherHTML}
      ${bookFormHTML}
      ${secFormHTML}
      <div class="nk-grid-study">
        <section class="panel nk-col nk-tb-toc-col">
          <div class="nk-panel-head">
            <div>
              <h3>章节目录 ${selectedBook ? `(${treeRows.length})` : ''}</h3>
              ${selectedBook ? `<small class="muted">${esc(selectedBook.name)}${selectedBook.edition ? ' · ' + esc(selectedBook.edition) : ''}</small>` : ''}
            </div>
            ${selectedBook ? `<button id="tb-new-sec" type="button" class="nk-mini-btn primary-mini">＋ 章节</button>` : ''}
          </div>
          ${selectedBook ? `
            <div class="nk-list nk-toc-scroll">
              ${treeRows.map(({ sec, depth, count }) => {
                const isSel = selectedSec?.id === sec.id;
                const pLabel = formatSectionPageLabel(sec);
                return `<div class="nk-tree-row ${isSel ? 'selected' : ''}" style="--depth:${Math.min(depth, 4)}">
                  <button type="button" class="nk-tree-select" data-select-sec="${esc(sec.id)}" aria-current="${isSel ? 'true' : 'false'}">
                    ${sec.code ? `<span class="nk-sec-code">${esc(sec.code)}</span>` : ''}
                    <span>${esc(sec.name)}</span>
                    ${pLabel ? `<span class="nk-page-tag">${esc(pLabel)}</span>` : ''}
                    <small class="muted">(${count})</small>
                  </button>
                  <button type="button" class="nk-mini-btn" data-add-subsec="${esc(sec.id)}" title="新增子章节">＋子</button>
                  <button type="button" class="nk-mini-btn" data-edit-sec="${esc(sec.id)}">编</button>
                  <button type="button" class="nk-mini-btn danger-mini" data-del-sec="${esc(sec.id)}:${sec.revision}">删</button>
                </div>`;
              }).join('') || '<p class="muted">该教材暂无章节，点击右上角「＋ 章节」添加（支持 2-3、附录A 等字符串章号）。</p>'}
            </div>
            ${uiAlert.section === 'secAction' ? `<div class="error">${esc(uiAlert.message)}</div>` : ''}
          ` : '<p class="muted">请先在上方选择或新建一本教材。</p>'}
        </section>

        <section class="nk-col nk-tb-main-col">
          ${selectedSec ? `
            <div class="panel nk-tb-sec-hero">
              <div class="nk-panel-head" style="margin-bottom:6px;padding-bottom:8px">
                <div>
                  <h3 style="margin:0">${selectedSec.code ? `<span class="nk-sec-code">${esc(selectedSec.code)}</span> ` : ''}${esc(selectedSec.name)}${secPageLabel ? ` <span class="nk-page-tag">${esc(secPageLabel)}</span>` : ''}</h3>
                  <small class="muted">${esc(selectedSec.description || '本节暂无简介；可在讲义区直读正文或展开下方维护栏映射知识点。')}</small>
                </div>
                <div class="nk-action-group">
                  <button id="tb-open-sec-pdf" type="button" class="nk-mini-btn ${selectedBookPdfMeta ? 'primary-mini' : ''}">${selectedBookPdfMeta ? (secPdfTarget?.hasSectionPage ? `在 PDF 中查看（第 ${secPdfTarget.pdfPage} 页）` : '打开教材 PDF') : '挂载本地 PDF'}</button>
                </div>
              </div>
              ${mappingsForSec.length ? `
                <div class="nk-insp-links">
                  ${mappingsForSec.map(m => {
                    const n = lu.activeNodeMap.get(m.nodeId);
                    if (!n) return '';
                    const nm = lu.masteryMap.get(n.id);
                    return `<button type="button" class="nk-mini-btn" data-jump-node="${esc(n.id)}">${esc(nm?.effective?.meta?.symbol || '○')} ${esc(n.name)} ↗</button>`;
                  }).join('')}
                </div>` : ''}
            </div>
          ` : ''}

          ${renderSectionLecturePanel(lu, selectedBook, treeRows, selectedSec, mappingsForSec)}

          <div id="tb-pdf-mount"></div>

          ${selectedSec ? `
            <details id="tb-manage-drawer" class="panel nk-manage-drawer" ${drawerAutoOpen ? 'open' : ''}>
              <summary class="nk-manage-summary">章节与知识点映射维护（已关联 ${mappingsForSec.length} 个知识点）</summary>
              <div class="nk-manage-body">
                <div class="nk-list">
                  ${mappingsForSec.map(m => {
                    const n = lu.activeNodeMap.get(m.nodeId);
                    if (!n) return '';
                    const nodeMastery = lu.masteryMap.get(n.id);
                    return `<div class="nk-row">
                      <div class="nk-row-main">
                        <strong>${esc(n.name)} ${masteryBadgeHTML(nodeMastery)}</strong>
                        <small>${esc(lu.nodeContextText(n))}${m.note ? ' · 备注：' + esc(m.note) : ''}</small>
                      </div>
                      <div class="nk-action-group">
                        <button type="button" class="nk-mini-btn primary-mini" data-jump-node="${esc(n.id)}">查看详情 ↗</button>
                        <button type="button" class="nk-mini-btn danger-mini" data-del-map="${esc(m.id)}:${m.revision}">解除映射</button>
                      </div>
                    </div>`;
                  }).join('') || '<p class="muted">尚未关联知识点。下方可将本学科知识点映射到此章节（支持一对多及跨多本教材映射）。</p>'}
                </div>
                <form id="tb-map-form" class="nk-subbox" style="margin-top:12px">
                  <h4>为本章节映射已有知识点</h4>
                  ${sameSubjectNodes.length ? `
                    <div class="form-grid">
                      <label class="full">选择本学科知识点<select name="nodeId" required>${sameSubjectNodes.map(n => `<option value="${esc(n.id)}">${esc(n.name)}（${esc(lu.nodeContextText(n))}）</option>`).join('')}</select></label>
                      <label>节内顺序<input name="position" type="number" min="0" value="${mappingsForSec.length}"></label>
                      <label>映射说明<input name="note" maxlength="500" placeholder="可选，如：核心定义 / 重点例题"></label>
                    </div>
                    ${uiAlert.section === 'secMap' ? `<div class="error">${esc(uiAlert.message)}</div>` : ''}
                    <div class="button-row"><button id="tb-map-add" type="submit" class="primary">添加到本章节</button></div>
                  ` : '<p class="muted">当前学科尚无活跃知识点，可先切换至「按知识点列表」创建知识点后再回来映射。</p>'}
                </form>
              </div>
            </details>` : '<div class="panel"><p class="muted">在左侧选择教材章节后，可在此阅读精讲讲义、对照 PDF 或维护知识点映射。</p></div>'}
        </section>
      </div>`;
  }

  function renderLogicNodeForm(lu) {
    if (editor.kind !== 'knowledgeNodes' || !editor.draft) return '';
    const d = editor.draft;
    const subjects = eff.subjects.filter(s => !s.deleted).sort((a, b) => a.sortOrder - b.sortOrder);
    return `<form id="nk-node-form" class="nk-form">
      <div class="nk-panel-head">
        <h3>${editor.id ? '编辑逻辑知识点' : '新建逻辑知识点'}</h3>
        <button id="nk-reload-latest" type="button" class="nk-mini-btn danger-mini" ${editor.failed && editor.id ? '' : 'hidden'}>重新加载最新版本（放弃未保存草稿）</button>
      </div>
      <div class="form-grid">
        <label>所属学科<select name="subjectId" required>${subjects.map(s => `<option value="${esc(s.id)}" ${d.subjectId === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
        <label>知识点名称（允许同名，按上下文与 ID 区分）<input name="name" maxlength="200" required value="${esc(d.name)}" placeholder="例如：函数极限的唯一性"></label>
        <label>显式排序值 sortOrder<input name="sortOrder" type="number" min="0" value="${d.sortOrder}"></label>
        <label>一句话简介<input name="description" value="${esc(d.description)}" placeholder="可选简要概括"></label>
        <label class="full">严谨定义与推导（支持 $公式$ / $$公式$$ / 代码块）<textarea name="definition" rows="4">${esc(d.definition)}</textarea></label>
        <label>核心公式 / 代码模板（多条可用独占一行的 --- 分隔）<textarea name="formulas" rows="4" placeholder="例如：\\lim_{x\\to 0}\\frac{\\sin x}{x}=1">${esc(arrayToFormText(d.formulas))}</textarea></label>
        <label>常用解题方法（多条可用独占一行的 --- 分隔）<textarea name="methods" rows="4">${esc(arrayToFormText(d.methods))}</textarea></label>
        <label>典型例题（多条可用独占一行的 --- 分隔）<textarea name="examples" rows="5">${esc(arrayToFormText(d.examples))}</textarea></label>
        <label>易错与混淆提醒<textarea name="pitfalls" rows="4">${esc(d.pitfalls)}</textarea></label>
      </div>
      <div id="nk-node-form-error" class="error" ${editor.failed && editor.errorMessage ? '' : 'hidden'}>${esc(editor.errorMessage)}</div>
      <div class="nk-save-bar">
        <span id="nk-save-state" class="nk-save-status ${editor.failed ? 'is-error' : ''}" role="status">${esc(editor.statusText)}</span>
        <div class="nk-action-group">
          <button id="nk-node-save-now" type="button" class="secondary">立即保存</button>
          <button id="nk-node-close-editor" type="submit" class="primary">保存并完成</button>
          <button id="nk-node-cancel-editor" type="button" class="secondary">取消</button>
        </div>
      </div>
    </form>`;
  }

  function renderNodeDetail(lu) {
    if (!route.nodeId) {
      return '<div class="empty"><h2>选择或新建一个知识点</h2><p>在左侧列表按学科、关键词或逻辑包含树定位知识点，即可查看教材位置、前后知识关系与关联学习记录。</p></div>';
    }
    const rawNode = lu.nodeMap.get(route.nodeId);
    if (!rawNode) {
      return `<div class="panel"><h3>未找到对应知识点</h3><p class="muted">编号 <code>${esc(route.nodeId)}</code> 不存在或尚未导入。</p><button type="button" class="secondary" id="nk-clear-selection">返回知识点列表</button></div>`;
    }
    if (rawNode.deleted) {
      return `<div class="panel">
        <div class="hint warning">知识点「${esc(rawNode.name)}」当前已移入已删除历史，历史教材映射、知识关系和学习记录关联仍已保留（未删除任何学习记录卡片）。</div>
        <div class="button-row">
          <button type="button" class="primary" data-restore-entity="knowledgeNodes:${esc(rawNode.id)}:${rawNode.revision}">立即恢复该知识点</button>
          <button type="button" class="secondary" data-nk-tab-jump="trash">前往已删除历史</button>
        </div>
      </div>`;
    }

    const node = eff.knowledgeNodes.find(n => n.id === route.nodeId);
    if (!node) {
      const subj = lu.subjMap.get(rawNode.subjectId);
      return `<div class="panel"><div class="hint warning">所属学科「${esc(subj?.name || rawNode.subjectId)}」已删除，需先恢复学科后才能展示该知识点。</div></div>`;
    }

    const subj = lu.subjMap.get(node.subjectId);
    const conns = deriveNodeConnections(eff, node.id);

    const sameSubjSecs = eff.textbookSections.filter(sec => {
      const tb = lu.bookMap.get(sec.textbookId);
      return tb && tb.subjectId === node.subjectId;
    });

    const otherNodes = eff.knowledgeNodes
      .filter(n => n.id !== node.id)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'zh-CN'));

    const activeCards = cards
      .filter(c => !c.deleted)
      .sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'));

    const relGroupHTML = (titleText, rows, badgeText, canRemove = true) => `
      <div class="nk-subbox">
        <h4>${esc(titleText)} ${badgeText ? `<span class="nk-badge is-readonly">${esc(badgeText)}</span>` : ''}</h4>
        ${rows.map(item => {
          const target = lu.activeNodeMap.get(item.nodeId);
          if (!target) return '';
          return `<div class="nk-row">
            <div class="nk-row-main">
              <strong>${esc(target.name)}</strong>
              <small>${esc(lu.nodeContextText(target))}${item.note ? ' · ' + esc(item.note) : ''}</small>
            </div>
            <div class="nk-action-group">
              <button type="button" class="nk-mini-btn" data-jump-node="${esc(target.id)}">查看</button>
              ${canRemove ? `<button type="button" class="nk-mini-btn danger-mini" data-del-rel="${esc(item.relationId)}">移除</button>` : ''}
            </div>
          </div>`;
        }).join('') || '<p class="muted" style="font-size:12.5px">暂无。</p>'}
      </div>`;

    const hasMathContent = node.definition || node.formulas.length || node.methods.length || node.examples.length || node.pitfalls;
    const isCquBuiltinNode = /^(kn-calc-|kn-la-|kn-cpp-)/.test(node.id);
    const firstSecId = conns.mappings[0]?.sectionId || null;
    const mastery = lu.masteryMap.get(node.id);
    const prereqCheck = evaluatePrerequisites(node.id, eff, lu.masteryMap);
    const st = mastery.auto.stats;
    const manualDefaultLevel = mastery.manual ? mastery.manual.level : mastery.auto.level;
    const manualDefaultNote = mastery.manual ? mastery.manual.note : '';

    // 计算当前节点真实轨迹与诚实首次学习时间（禁止用创建时间或导入时间冒充）
    const nodeTraj = buildLearningTrajectory(state, cards, { nodeId: node.id, category: 'all' });
    const firstLearnedAt = deriveNodeFirstLearnedAt(node.id, nodeTraj.allItems);
    const recentNodeTraj = nodeTraj.items.slice(0, 6);

    return `<div class="panel nk-detail-card" id="nk-node-detail" tabindex="-1">
      <div class="nk-detail-header">
        <div>
          <div class="nk-item-top">
            ${subjectBadgeHTML(subj)}
            ${masteryBadgeHTML(mastery, true)}
            <span class="nk-badge">SORT ${node.sortOrder}</span>
            <span class="nk-badge">REV ${node.revision}</span>
            <span class="nk-badge">ID ${esc(node.id.slice(0, 8))}</span>
          </div>
          <h2>${esc(node.name)}</h2>
          <p class="muted" style="margin-top:6px">${esc(node.description || lu.nodeContextText(node))}</p>
        </div>
        <div class="nk-action-group">
          ${firstSecId ? `<button type="button" class="primary" data-jump-lecture-sec="${esc(firstSecId)}">沉浸阅读章节讲义 ↗</button>` : ''}
          <button id="nk-node-to-path" type="button" class="secondary" data-generate-path="${esc(node.id)}">以此为目标生成路径 ↗</button>
          <button type="button" class="secondary" data-open-in-graph="${esc(node.id)}">在图谱中查看</button>
          <button type="button" class="secondary" data-edit-node="${esc(node.id)}">编辑知识点</button>
          <button type="button" class="danger" data-request-delete-node="${esc(node.id)}">软删除</button>
        </div>
      </div>

      ${deleteConfirm && deleteConfirm.nodeId === node.id ? `
        <div class="hint warning" id="nk-delete-confirm-box">
          <strong>确认软删除「${esc(node.name)}」？</strong><br>
          当前关联影响统计：教材映射 <b>${deleteConfirm.mappingCount}</b> 条、知识关系 <b>${deleteConfirm.relationCount}</b> 条、学习记录关联 <b>${deleteConfirm.linkCount}</b> 条。<br>
          软删除后该知识点不可用于新建关联；上述历史映射/关系/关联及已关联的学习记录卡片原件全部完整保留（按活动端点自动隐藏），稍后可在已删除历史中恢复。
          <div class="button-row">
            <button id="nk-confirm-delete-node" type="button" class="danger">确认软删除</button>
            <button id="nk-cancel-delete-node" type="button" class="secondary">取消</button>
          </div>
        </div>` : ''}

      <div class="nk-subbox nk-prereq-panel" id="nk-prereq-check">
        <div class="nk-panel-head" style="margin-bottom:8px">
          <h4>前置知识检查（非强制 · 仅依 prerequisite 链）</h4>
          <span class="nk-badge is-readonly">${prereqCheck.all.length ? `已就绪 ${prereqCheck.readyCount}/${prereqCheck.all.length}` : '无前置依赖'}</span>
        </div>
        <p class="muted" style="font-size:12.5px;margin-bottom:8px">${esc(prereqCheck.summaryText)} 注：<code>related</code> 与 <code>contains</code> 不计入学习先后顺序。</p>
        ${prereqCheck.all.length ? `
          <div class="nk-list" style="margin-bottom:10px">
            ${prereqCheck.all.map(item => `
              <div class="nk-row nk-prereq-row ${item.recommendReview ? 'is-recommend' : ''}">
                <div class="nk-row-main">
                  <strong>
                    ${esc(item.node.name)}
                    <span class="nk-badge">${item.depth === 1 ? '直接前置' : `上游第 ${item.depth} 跳`}</span>
                    <span class="nk-badge">${item.hasStudied ? '已学/有记录' : '尚未学习'}</span>
                    ${masteryBadgeHTML(item.mastery, true)}
                  </strong>
                  <small>
                    ${item.depth >= 2 ? `依赖链：${esc(item.pathNames.join(' → '))} · ` : ''}
                    错题/盲区关联 ${item.weakRecordCount} 条 · ${esc(item.recommendReason)}
                    ${item.relationNote ? `（关系备注：${esc(item.relationNote)}）` : ''}
                  </small>
                </div>
                <div class="nk-action-group">
                  <button type="button" class="nk-mini-btn ${item.recommendReview ? 'primary-mini' : ''}" data-jump-node="${esc(item.node.id)}">先去学习 ↗</button>
                </div>
              </div>
            `).join('')}
          </div>` : ''}
        <div class="button-row">
          <button id="nk-direct-start-study" type="button" class="primary">直接开始学习（查看精讲内容）</button>
          <button type="button" class="secondary" data-open-prereq-graph="${esc(node.id)}">在图谱查看前后联系</button>
        </div>
      </div>

      <div class="nk-subbox nk-node-content" id="nk-node-content" tabindex="-1">
        <h4>精讲知识内容与推导（支持本地 LaTeX 与代码高亮）</h4>
        ${hasMathContent ? `
          ${node.definition ? `<div class="nk-rich-block"><strong>核心定义与分步推导</strong>${richHTML(node.definition)}</div>` : ''}
          ${node.formulas.length ? `<div class="nk-rich-block"><strong>核心公式 / 语法模板</strong>${node.formulas.map(f => `<div class="nk-lecture-item-card">${richHTML(f)}</div>`).join('')}</div>` : ''}
          ${node.methods.length ? `<div class="nk-rich-block"><strong>常用解题方法</strong>${node.methods.map(m => `<div class="nk-lecture-item-card">${richHTML(m)}</div>`).join('')}</div>` : ''}
          ${node.examples.length ? `<div class="nk-rich-block"><strong>典型例题精讲</strong>${node.examples.map((ex, idx) => exampleDetailsHTML(ex, idx, true, node)).join('')}</div>` : ''}
          ${node.pitfalls ? `<div class="nk-rich-block nk-lecture-pitfall"><strong>易错点与混淆对比</strong>${richHTML(node.pitfalls)}</div>` : ''}
        ` : `<p class="muted" style="font-size:13px">尚未填写定义、公式或例题（可点击右上角「编辑知识点」补充，未补充内容绝不自动编造）。</p>${isCquBuiltinNode ? '<div class="button-row" style="margin-top:8px"><button type="button" class="nk-mini-btn primary-mini" data-import-cqu-pack="1">一键补齐全部 87 篇精讲讲义</button></div>' : ''}`}
      </div>

      <div class="nk-subbox nk-mastery-panel" id="nk-mastery-panel">
        <div class="nk-panel-head" style="margin-bottom:8px">
          <h4>五级掌握状态与透明评估规则</h4>
          <div class="nk-action-group">
            ${masteryBadgeHTML(mastery, true)}
            <span class="nk-badge ${mastery.auto.evidenceStatus === 'insufficient' ? 'is-pending' : 'is-confirmed'}">${esc(mastery.auto.evidenceMeta.label)}</span>
          </div>
        </div>
        ${mastery.hasConflict ? `<div class="hint warning" id="nk-mastery-conflict">${esc(mastery.conflictMessage)}</div>` : ''}
        <div class="nk-mastery-summary">
          <div>
            <strong>自动评估建议：</strong>${esc(mastery.auto.meta.symbol)} ${esc(mastery.auto.meta.label)}
            <span class="muted">（时间窗：近 ${mastery.auto.windowDays} 天 · 最近复习：${esc(st.lastReviewedAt ? st.lastReviewedAt.slice(0, 10) : '暂无')}）</span>
          </div>
          <ul class="nk-mastery-reasons">
            ${mastery.auto.reasons.map(r => `<li>${esc(r)}</li>`).join('')}
          </ul>
          <div class="nk-insp-metrics">
            <span>活跃关联 ${linkedRecordsResult.activeRecords.length}</span>
            <span>有效可评 ${st.eligibleCount}</span>
            <span>正式错题 ${st.formalMistakes}</span>
            <span>知识盲区 ${st.knowledgeGaps}</span>
            <span>不会 ${st.unsolvedCount}</span>
            <span>累计复习 ${st.totalReviews}</span>
            <span>近30天(忘${st.recentAgainCount}/难${st.recentHardCount}/良${st.recentGoodCount}/易${st.recentEasyCount})</span>
            <span>待整理(已排) ${st.excludedPendingCount}</span>
            ${st.confirmedExperienceCount ? `<span>第18题(已排) ${st.confirmedExperienceCount}</span>` : ''}
            ${linkedRecordsResult.trashedLinks.length ? `<span>回收站关联 ${linkedRecordsResult.trashedLinks.length}</span>` : ''}
          </div>
        </div>

        <form id="nk-mastery-manual-form" class="form-grid" style="margin-top:12px">
          <label>手动覆盖掌握状态（与自动评估分离保存）
            <select name="level" id="nk-mastery-select">
              ${MASTERY_LEVELS.map(lv => `<option value="${esc(lv)}" ${manualDefaultLevel === lv ? 'selected' : ''}>${esc(MASTERY_META[lv].symbol)} ${esc(MASTERY_META[lv].label)}</option>`).join('')}
            </select>
          </label>
          <label>手动判定说明（可选）
            <input name="note" id="nk-mastery-note" maxlength="500" value="${esc(manualDefaultNote)}" placeholder="如：线下作业已完成三轮刷题">
          </label>
          <div class="full button-row" style="margin-top:4px">
            <button id="nk-mastery-save-manual" type="submit" class="secondary">保存手动状态</button>
            ${mastery.manual ? `<button id="nk-mastery-clear-manual" type="button" class="nk-mini-btn">清除手动覆盖，恢复自动评估</button>` : ''}
          </div>
          ${mastery.manual ? `<p class="muted full" style="font-size:12px;margin:2px 0 0">当前已开启手动设置（${esc(mastery.manual.meta.label)}，更新于 ${esc(formatIsoReadable(mastery.manual.updatedAt) || '未知')}${mastery.manual.note ? ' · 备注：' + esc(mastery.manual.note) : ''}）。</p>` : ''}
        </form>
        <p class="muted" style="font-size:11.5px;margin-top:8px">${esc(mastery.disclaimer)}</p>
      </div>

      <div class="nk-subbox" id="nk-node-trajectory">
        <div class="nk-panel-head" style="margin-bottom:8px">
          <h4>真实学习轨迹与首次学习时间（诚实时间戳）</h4>
          <button id="nk-node-to-trajectory" type="button" class="nk-mini-btn">完整轨迹与趋势 ↗</button>
        </div>
        <div class="nk-node-first-learned">
          <span><strong>首次真实学习时间：</strong>${firstLearnedAt ? `<code>${esc(formatIsoReadable(firstLearnedAt))}</code>` : '<span class="nk-badge is-readonly">未知（尚无真实发生时间的有效学习记录；绝不以导入/创建时间冒充）</span>'}</span>
          <small class="muted">节点档案创建/导入记录时间：<code>${esc(formatIsoReadable(node.createdAt) || '未知')}</code>（仅作档案审计，不计为学习事件）</small>
        </div>
        <div class="nk-list" style="margin-top:8px">
          ${recentNodeTraj.map(item => `
            <div class="nk-row">
              <div class="nk-row-main">
                <strong>${esc(item.summary)}</strong>
                <small>
                  实际发生时间 occurredAt：${item.occurredAt ? esc(formatIsoReadable(item.occurredAt)) : 'null（未知）'} ·
                  记录时间 recordedAt：${esc(formatIsoReadable(item.recordedAt) || 'null')} ·
                  来源：${esc(item.sourceLabel)}
                </small>
              </div>
            </div>
          `).join('') || '<p class="muted" style="font-size:12.5px">暂无与该节点关联的学习或变更轨迹。</p>'}
        </div>
      </div>

      <div class="nk-subbox">
        <h4>教材位置与双体系映射 (${conns.mappings.length})</h4>
        ${conns.mappings.map(m => {
          const sec = lu.secMap.get(m.sectionId);
          const tb = sec ? lu.bookMap.get(sec.textbookId) : null;
          if (!sec || !tb) return '';
          const pLabel = formatSectionPageLabel(sec);
          const hasPdf = pdfMetaMap.has(tb.id);
          return `<div class="nk-row">
            <div class="nk-row-main">
              <strong>${esc(tb.name)} ${tb.edition ? '· ' + esc(tb.edition) : ''} → ${sec.code ? esc(sec.code) + ' ' : ''}${esc(sec.name)}</strong>
              <small>${tb.verification === 'confirmed' ? '已核对' : '目录待核对'}${pLabel ? ' · ' + esc(pLabel) : ''}${m.note ? ' · ' + esc(m.note) : ''}</small>
            </div>
            <div class="nk-action-group">
              <button type="button" class="nk-mini-btn primary-mini" data-jump-section="${esc(sec.id)}">前往教材章节 ↗</button>
              ${hasPdf ? `<button type="button" class="nk-mini-btn" data-jump-section-pdf="${esc(sec.id)}">PDF 跳页 ↗</button>` : ''}
              <button type="button" class="nk-mini-btn danger-mini" data-del-map="${esc(m.id)}:${m.revision}">解除</button>
            </div>
          </div>`;
        }).join('') || '<p class="muted" style="font-size:13px">尚未关联教材章节（支持映射到同科目多本教材）。</p>'}
        ${sameSubjSecs.length ? `<form id="nk-node-map-form" class="form-grid" style="margin-top:12px">
          <label>添加到本学科教材章节<select name="sectionId">${sameSubjSecs.map(s => {
            const tb = lu.bookMap.get(s.textbookId);
            return `<option value="${esc(s.id)}">${esc(tb?.name || '')} · ${esc((s.code ? s.code + ' ' : '') + s.name)}</option>`;
          }).join('')}</select></label>
          <label>定位说明<input name="note" maxlength="500" placeholder="可选"></label>
          <div class="full button-row" style="margin-top:10px"><button type="submit" class="secondary">建立教材映射</button></div>
        </form>` : '<p class="muted" style="font-size:12px;margin-top:8px">当前学科暂无教材章节可供映射。</p>'}
        ${uiAlert.section === 'nodeMap' ? `<div class="error" style="margin-top:10px">${esc(uiAlert.message)}</div>` : ''}
      </div>

      <div class="nk-subbox">
        <h4>直接知识关系（四类权威边 + 只读派生 follows）</h4>
        <div class="nk-rel-groups">
          ${relGroupHTML('前置知识（先学）', conns.prerequisites, 'prerequisite 入边')}
          ${relGroupHTML('后续知识（follows）', conns.follows, '只读派生 · 不可单独保存', false)}
          ${relGroupHTML('上级包含', conns.parents, 'contains · 仅层级')}
          ${relGroupHTML('下级包含', conns.children, 'contains · 仅层级')}
          ${relGroupHTML('相关知识', conns.related, 'related · 无方向')}
          ${relGroupHTML('应用关系', [...conns.appliesTo, ...conns.appliedFrom], 'applies_to')}
        </div>
        ${uiAlert.section === 'relError' ? `<div id="nk-rel-error" class="error" style="margin-top:12px">${esc(uiAlert.message)}</div>` : '<div id="nk-rel-error" class="error" hidden></div>'}
        <form id="nk-rel-form" class="form-grid" style="margin-top:14px">
          <label>关系类型与方向<select name="relMode">
            <option value="prerequisite">前置知识：目标节点 → 当前节点（同学科）</option>
            <option value="prerequisite_out">作为目标节点的前置：当前节点 → 目标节点（同学科）</option>
            <option value="contains">包含下级节点：当前节点 → 目标节点（同学科层级）</option>
            <option value="contains_parent">被上级节点包含：目标节点 → 当前节点（同学科层级）</option>
            <option value="related">相关知识：对称无方向（支持跨学科）</option>
            <option value="applies_to">应用到：当前节点 → 目标节点（支持跨学科）</option>
          </select></label>
          <label>目标知识点<select name="targetNodeId" ${otherNodes.length ? '' : 'disabled'}>${otherNodes.map(n => `<option value="${esc(n.id)}">${esc(n.name)}（${esc(lu.nodeContextText(n))}）</option>`).join('') || '<option value="">暂无其他节点</option>'}</select></label>
          <label>排序<input name="position" type="number" min="0" value="0"></label>
          <label>关系备注<input name="note" maxlength="500" placeholder="可选，说明关联依据"></label>
          <div class="full button-row" style="margin-top:10px"><button id="nk-add-rel-btn" type="submit" class="secondary" ${otherNodes.length ? '' : 'disabled'}>建立知识关系</button></div>
        </form>
      </div>

      <div class="nk-subbox" id="nk-node-links-section">
        <div class="nk-panel-head">
          <h4>关联学习记录 (${linkedRecordsResult.activeRecords.length})</h4>
          <button id="nk-start-practice" type="button" class="nk-mini-btn primary-mini">开始练习（已有可复习记录）</button>
        </div>
        <div id="nk-practice-msg" class="hint warning" hidden></div>
        <div class="nk-list">
          ${linkedRecordsResult.activeRecords.map(({ link, card, canReview: revOk, recordType }) => {
            const pending = recordType === 'pending';
            return `<div class="nk-row">
              <div class="nk-row-main">
                <strong>${esc(studyTitle(card))}</strong>
                <small>
                  ${esc(card.subject)} ·
                  <span class="${pending ? 'pending-label' : ''}">${esc(RECORD_TYPES[recordType] || recordType)}</span> ·
                  ${revOk ? '可参与复习' : '不可复习（待整理或材料待补）'} ·
                  已复习 ${card.reviewHistory.length} 次
                  ${link.note ? ' · 备注：' + esc(link.note) : ''}
                </small>
              </div>
              <div class="nk-action-group">
                <button type="button" class="nk-mini-btn" data-open-record="${esc(card.id)}">查看原记录 ↗</button>
                <button type="button" class="nk-mini-btn danger-mini" data-unlink-record="${esc(link.id)}:${link.revision}">解除关联</button>
              </div>
            </div>`;
          }).join('') || '<p class="muted" style="font-size:13px">尚未关联学习记录（不影响原记录分类或复习门禁）。</p>'}
          ${linkedRecordsResult.trashedLinks.map(({ link, card }) => `
            <div class="nk-row">
              <div class="nk-row-main">
                <strong>${esc(card ? studyTitle(card) : link.recordId)}（在回收站中）</strong>
                <small>学习记录当前位于回收站，历史关联保持不变，恢复卡片后自动恢复活跃可见。</small>
              </div>
            </div>
          `).join('')}
        </div>
        ${uiAlert.section === 'recLink' ? `<div id="nk-rec-link-error" class="error" style="margin-top:10px">${esc(uiAlert.message)}</div>` : '<div id="nk-rec-link-error" class="error" hidden></div>'}
        <form id="nk-rec-link-form" class="form-grid" style="margin-top:12px">
          <label>选择学习记录<select id="nk-rec-select" name="recordId" ${activeCards.length ? '' : 'disabled'}>${activeCards.map(c => `<option value="${esc(c.id)}" data-card-subj="${esc(builtinSubjectIdForCardSubject(c.subject) || '')}">[${esc(RECORD_TYPES[c.recordType] || c.recordType)}] ${esc(studyTitle(c))} (${esc(c.subject)})</option>`).join('') || '<option value="">暂无未删除学习记录</option>'}</select></label>
          <label>关联备注<input name="note" maxlength="500" placeholder="可选，说明该题考查此知识点的哪一步"></label>
          <label id="nk-rec-cross-wrap" class="check-label full" style="margin:6px 0" hidden>
            <input id="nk-rec-cross-confirm" type="checkbox">
            <span>该学习记录与当前知识点属于不同学科，我确认建立跨学科关联。</span>
          </label>
          <div class="full button-row" style="margin-top:8px"><button id="nk-rec-link-btn" type="submit" class="secondary" ${activeCards.length ? '' : 'disabled'}>关联学习记录</button></div>
        </form>
      </div>
    </div>`;
  }

  function renderLogicView(lu) {
    const visibleSubjects = sortedVisibleSubjects();
    const q = filters.query.trim().toLowerCase();

    const matchedAll = eff.knowledgeNodes.filter(n => {
      if (route.subjectId && n.subjectId !== route.subjectId) return false;
      if (filters.masteryLevel) {
        const m = lu.masteryMap.get(n.id);
        if (m?.effective.level !== filters.masteryLevel) return false;
      }
      if (!q) return true;
      const hay = [
        n.name,
        n.description,
        n.definition,
        n.pitfalls,
        n.id,
        ...n.formulas,
        ...n.methods,
        ...n.examples
      ].join(' ').toLowerCase();
      return hay.includes(q);
    });

    const sortedAll = [...matchedAll].sort((a, b) => {
      if (filters.sort === 'updated') return b.updatedAt.localeCompare(a.updatedAt);
      return a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'zh-CN');
    });

    const totalPages = Math.max(1, Math.ceil(sortedAll.length / PAGE_SIZE));
    if (filters.page > totalPages) filters.page = totalPages;
    if (filters.page < 1) filters.page = 1;
    const startIdx = (filters.page - 1) * PAGE_SIZE;
    const pagedNodes = sortedAll.slice(startIdx, startIdx + PAGE_SIZE);

    let listBodyHTML = '';
    if (filters.logicDisplay === 'tree') {
      const nodeSet = new Set(sortedAll.map(n => n.id));
      const childMap = new Map();
      const hasParentInSet = new Set();
      for (const r of eff.knowledgeRelations) {
        if (r.type !== 'contains') continue;
        if (!nodeSet.has(r.fromId) || !nodeSet.has(r.toId)) continue;
        hasParentInSet.add(r.toId);
        if (!childMap.has(r.fromId)) childMap.set(r.fromId, []);
        childMap.get(r.fromId).push({ nodeId: r.toId, pos: r.position });
      }
      for (const arr of childMap.values()) {
        arr.sort((a, b) => a.pos - b.pos);
      }
      const roots = sortedAll.filter(n => !hasParentInSet.has(n.id));
      const treeRows = [];
      const walk = (n, depth, pathSet) => {
        if (pathSet.has(n.id)) return;
        treeRows.push({ n, depth });
        const nextPath = new Set(pathSet);
        nextPath.add(n.id);
        for (const ch of (childMap.get(n.id) || [])) {
          const childNode = lu.activeNodeMap.get(ch.nodeId);
          if (childNode) walk(childNode, depth + 1, nextPath);
        }
      };
      for (const r of roots) walk(r, 0, new Set());
      listBodyHTML = treeRows.map(({ n, depth }) => {
        const isSel = route.nodeId === n.id;
        return `<div class="nk-tree-row ${isSel ? 'selected' : ''}" style="--depth:${Math.min(depth, 4)}">
          <button type="button" class="nk-tree-select" data-select-node="${esc(n.id)}" aria-current="${isSel ? 'true' : 'false'}">
            ${masteryBadgeHTML(lu.masteryMap.get(n.id))}
            <span>${esc(n.name)}</span>
            <small class="muted">${esc(lu.nodeContextText(n))}</small>
          </button>
        </div>`;
      }).join('') || '<p class="muted">暂无可展示的逻辑包含节点。</p>';
    } else {
      const emptyMsg = eff.knowledgeNodes.length === 0
        ? '<p class="muted">当前尚未创建逻辑知识点（未提供真实教材前保持空白）。点击上方「新建知识点」开始建立你的逻辑体系。</p>'
        : '<p class="muted">当前学科或掌握筛选条件下暂无匹配知识点，请调整筛选条件。</p>';
      listBodyHTML = pagedNodes.map(n => {
        const subj = lu.subjMap.get(n.subjectId);
        const isSel = route.nodeId === n.id;
        return `<button type="button" class="nk-item ${isSel ? 'selected' : ''}" data-select-node="${esc(n.id)}" aria-current="${isSel ? 'true' : 'false'}">
          <div class="nk-item-top">
            ${subjectBadgeHTML(subj)}
            ${masteryBadgeHTML(lu.masteryMap.get(n.id))}
            <span class="nk-badge">SORT ${n.sortOrder}</span>
          </div>
          <div class="nk-item-title">${esc(n.name)}</div>
          <div class="nk-item-meta">${esc(lu.nodeContextText(n))}</div>
        </button>`;
      }).join('') || emptyMsg;
    }

    return `
      <div class="nk-toolbar">
        <label>学科<select id="nk-subject-filter"><option value="">全部学科</option>${visibleSubjects.map(s => `<option value="${esc(s.id)}" ${route.subjectId === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
        <label>掌握状态<select id="nk-mastery-filter"><option value="">全部状态</option>${MASTERY_LEVELS.map(lv => `<option value="${esc(lv)}" ${filters.masteryLevel === lv ? 'selected' : ''}>${esc(MASTERY_META[lv].symbol)} ${esc(MASTERY_META[lv].label)}</option>`).join('')}</select></label>
        <input id="nk-search" type="search" value="${esc(filters.query)}" placeholder="搜索全部知识点名称、定义、公式、ID…" aria-label="搜索全部知识点">
        <label>排序<select id="nk-sort"><option value="sortOrder" ${filters.sort === 'sortOrder' ? 'selected' : ''}>按显式排序</option><option value="updated" ${filters.sort === 'updated' ? 'selected' : ''}>按最近更新</option></select></label>
        <label>呈现<select id="nk-display-mode"><option value="list" ${filters.logicDisplay === 'list' ? 'selected' : ''}>全量分页列表 (${PAGE_SIZE}/页)</option><option value="tree" ${filters.logicDisplay === 'tree' ? 'selected' : ''}>多父包含层级树</option></select></label>
        <button id="nk-new-node" type="button" class="primary">＋ 新建知识点</button>
      </div>
      ${renderLogicNodeForm(lu)}
      <div class="nk-grid">
        <section class="panel nk-col nk-logic-sidebar">
          <div class="nk-panel-head">
            <h3>逻辑知识点 (${sortedAll.length})</h3>
            <small class="muted">${filters.logicDisplay === 'list' ? `第 ${filters.page}/${totalPages} 页` : '层级包含树'}</small>
          </div>
          <div class="nk-list" id="nk-node-list">${listBodyHTML}</div>
          ${filters.logicDisplay === 'list' && totalPages > 1 ? `
            <div class="nk-pagination">
              <button id="nk-prev-page" type="button" class="nk-mini-btn" ${filters.page <= 1 ? 'disabled' : ''}>上一页</button>
              <span>共 ${sortedAll.length} 条 · 第 ${filters.page} / ${totalPages} 页</span>
              <button id="nk-next-page" type="button" class="nk-mini-btn" ${filters.page >= totalPages ? 'disabled' : ''}>下一页</button>
            </div>` : ''}
        </section>
        <section class="nk-col">${renderNodeDetail(lu)}</section>
      </div>`;
  }

  function renderMasteryAnalysisView(lu) {
    const visibleSubjects = sortedVisibleSubjects();
    const analysis = buildWeaknessAnalysis(eff, cards, {
      subjectId: filters.analysisSubjectId,
      todayStr: today()
    });
    const dist = analysis.distribution;
    const total = Math.max(1, analysis.totalNodes);
    const activeFilter = filters.analysisFilterLevel;

    const filteredNodesByLevel = activeFilter
      ? eff.knowledgeNodes
          .filter(n => !filters.analysisSubjectId || n.subjectId === filters.analysisSubjectId)
          .map(n => ({ node: n, mastery: analysis.masteryMap.get(n.id) }))
          .filter(x => x.mastery?.effective.level === activeFilter)
          .sort((a, b) => (a.node.sortOrder ?? 0) - (b.node.sortOrder ?? 0))
      : [];

    const firstMappingSectionOf = nodeId => lu.firstSectionByNode.get(nodeId) || null;

    return `
      <div class="nk-toolbar">
        <label>学科范围
          <select id="nk-analysis-subject">
            <option value="">全部学科 (${eff.knowledgeNodes.length} 节点)</option>
            ${visibleSubjects.map(s => `<option value="${esc(s.id)}" ${filters.analysisSubjectId === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
          </select>
        </label>
        <div class="nk-item-top" style="width:auto">
          <span class="nk-badge">证据不足 ${analysis.insufficientCount}</span>
          <span class="nk-badge">手动覆盖 ${analysis.manualOverrideCount}</span>
          ${analysis.conflictCount ? `<span class="nk-badge is-signal">自动与手动冲突 ${analysis.conflictCount}</span>` : '<span class="nk-badge is-confirmed">无覆盖冲突</span>'}
        </div>
        <button id="nk-analysis-to-path" type="button" class="primary">生成薄弱补学路径 →</button>
        <button id="nk-analysis-to-graph" type="button" class="secondary">在图谱查看薄弱网络 →</button>
      </div>

      ${analysis.totalNodes === 0 ? `
        <div class="panel"><p class="muted">当前范围尚无知识点。可在「学习与讲义 → 按教材目录」导入三门教材目录包，或在「按知识点列表」新建知识点后查看掌握评估与薄弱分析。</p></div>
      ` : `
        <div class="nk-mastery-stats-grid" role="region" aria-label="五级掌握状态分布统计">
          ${MASTERY_LEVELS.map(lv => {
            const meta = MASTERY_META[lv];
            const count = dist[lv] || 0;
            const pct = Math.round((count / total) * 100);
            const selected = activeFilter === lv;
            return `
              <button type="button" class="panel nk-stat-card is-${esc(lv)} ${selected ? 'is-selected' : ''}" data-analysis-level="${esc(lv)}" aria-pressed="${selected}">
                <div class="nk-stat-top">
                  <span class="nk-badge nk-mastery-badge is-${esc(lv)}">${esc(meta.symbol)} ${esc(meta.label)}</span>
                  <small class="muted">${pct}%</small>
                </div>
                <div class="nk-stat-num">${count}</div>
                <div class="nk-mastery-bar"><span style="width:${pct}%"></span></div>
              </button>`;
          }).join('')}
        </div>

        ${activeFilter ? `
          <div class="panel" id="nk-analysis-level-list">
            <div class="nk-panel-head">
              <h3>筛选列表：${esc(MASTERY_META[activeFilter].symbol)} ${esc(MASTERY_META[activeFilter].label)} (${filteredNodesByLevel.length})</h3>
              <button id="nk-analysis-clear-level" type="button" class="nk-mini-btn">清除级别筛选</button>
            </div>
            <div class="nk-list">
              ${filteredNodesByLevel.map(({ node, mastery }) => {
                const secId = firstMappingSectionOf(node.id);
                return `<div class="nk-row">
                  <div class="nk-row-main">
                    <strong>${esc(node.name)} ${masteryBadgeHTML(mastery, true)}</strong>
                    <small>${esc(lu.subjMap.get(node.subjectId)?.name || '')} · ${esc(mastery.auto.reasons[0] || '')}</small>
                  </div>
                  <div class="nk-action-group">
                    ${secId ? `<button type="button" class="nk-mini-btn" data-jump-section="${esc(secId)}">看讲义</button>` : ''}
                    <button type="button" class="nk-mini-btn" data-generate-path="${esc(node.id)}">生成路径</button>
                    <button type="button" class="nk-mini-btn primary-mini" data-jump-node="${esc(node.id)}">详情 ↗</button>
                  </div>
                </div>`;
              }).join('') || '<p class="muted">该级别下暂无知识点。</p>'}
            </div>
          </div>` : ''}

        <div class="nk-grid">
          <section class="panel nk-col" id="nk-weak-list">
            <div class="nk-panel-head">
              <h3>薄弱与待关注知识点 (${analysis.weakNodes.length})</h3>
              <span class="nk-badge is-readonly">含待巩固 / 自动冲突 / 到期未稳固</span>
            </div>
            <div class="nk-list">
              ${analysis.weakNodes.map(item => {
                const st = item.mastery.auto.stats;
                const secId = firstMappingSectionOf(item.node.id);
                return `<div class="nk-row">
                  <div class="nk-row-main">
                    <strong>${esc(item.node.name)} ${masteryBadgeHTML(item.mastery, true)} ${item.mastery.hasConflict ? '<span class="nk-badge is-signal">手动/自动冲突</span>' : ''}</strong>
                    <small>
                      ${esc(lu.subjMap.get(item.node.subjectId)?.name || '')} ·
                      近30天忘/难 ${st.recentAgainCount + st.recentHardCount} 次 ·
                      到期 ${st.dueCount} · 最近复习 ${esc(st.lastReviewedAt ? st.lastReviewedAt.slice(0, 10) : '暂无')} ·
                      前置缺口 ${item.prereqSummary.attentionCount}
                    </small>
                    <small>${esc(item.mastery.auto.reasons[0] || '')}</small>
                    <small>建议：${esc(item.suggestedAction)}</small>
                  </div>
                  <div class="nk-action-group">
                    ${secId ? `<button type="button" class="nk-mini-btn" data-jump-section="${esc(secId)}">看讲义 ↗</button>` : ''}
                    <button type="button" class="nk-mini-btn" data-generate-path="${esc(item.node.id)}">生成路径</button>
                    <button type="button" class="nk-mini-btn" data-open-in-graph="${esc(item.node.id)}">图谱</button>
                    <button type="button" class="nk-mini-btn primary-mini" data-jump-node="${esc(item.node.id)}">详情 / 调整 ↗</button>
                  </div>
                </div>`;
              }).join('') || '<p class="muted">当前范围未检测到待巩固或存在过期积压的薄弱知识点。</p>'}
            </div>
          </section>

          <section class="panel nk-col" id="nk-bottleneck-list">
            <div class="nk-panel-head">
              <h3>前置知识缺口瓶颈 (${analysis.prereqBottlenecks.length})</h3>
              <span class="nk-badge is-readonly">沿 prerequisite 依赖统计</span>
            </div>
            <div class="nk-list">
              ${analysis.prereqBottlenecks.map(b => {
                const secId = firstMappingSectionOf(b.node.id);
                return `<div class="nk-row">
                  <div class="nk-row-main">
                    <strong>${esc(b.node.name)} ${masteryBadgeHTML(b.mastery, true)}</strong>
                    <small>影响下游 <b>${b.affectedCount}</b> 个知识点：${esc(b.dependentNames.slice(0, 4).join('、'))}${b.dependentNames.length > 4 ? ` 等 ${b.dependentNames.length} 个` : ''}</small>
                    <small>${esc(b.mastery.auto.reasons[0] || '')}</small>
                  </div>
                  <div class="nk-action-group">
                    ${secId ? `<button type="button" class="nk-mini-btn primary-mini" data-jump-section="${esc(secId)}">开始补学讲义 ↗</button>` : ''}
                    <button type="button" class="nk-mini-btn ${secId ? '' : 'primary-mini'}" data-jump-node="${esc(b.node.id)}">节点详情 / 评估</button>
                  </div>
                </div>`;
              }).join('') || '<p class="muted">当前范围没有阻塞下游学习的薄弱/未学习前置卡点。</p>'}
            </div>
          </section>
        </div>

        <details class="panel" style="margin-top:4px">
          <summary style="font-weight:700;cursor:pointer">查看五级掌握评估透明规则与阶段一门禁保护说明</summary>
          <ul class="nk-mastery-reasons" style="margin-top:10px">
            <li><b>未学习 ○</b>：尚无符合 <code>canReview</code> 的完整关联记录，标注为「证据不足」。</li>
            <li><b>待巩固 ▲</b>：最近一次复习评为「忘记重来」、存在尚未稳定的反复失误、含未通过的「不会」记录、到期且吃力/超期 14 天以上，或近 30 天内重来+吃力比例达到 50% 以上。</li>
            <li><b>熟练掌握 ●</b>：近 30 天内无到期且无重来/吃力、全部关联卡均处于未到期通过态、累计复习至少 3 次且包含良好/熟练巩固反馈（或间隔 ≥7 天）。</li>
            <li><b>基本掌握 ◑</b>：无到期无失误，且已有一轮通过态验证或全为材料完整的正确解题记录。</li>
            <li><b>学习中 ◔</b>：已关联有效完整学习记录但尚在推进复习周期。</li>
            <li><b>严格隔离红线</b>：待整理（3 条）、第 18 题（缺原题与完整推导）及回收站卡片均被透明排除，绝不拉低也不虚增掌握状态；用户可随时手动覆盖，且手动与自动分离持久不篡改第一阶段原卡片。</li>
          </ul>
          <p class="muted" style="font-size:12px;margin-top:8px">${esc(analysis.disclaimer)}</p>
        </details>
      `}`;
  }

  function renderPathsView(lu) {
    const visibleSubjects = sortedVisibleSubjects();
    const activePlans = (pathsBucket?.plans || [])
      .filter(p => !p.deleted)
      .sort((a, b) => {
        const order = { active: 0, paused: 1, completed: 2 };
        const diff = (order[a.status] ?? 9) - (order[b.status] ?? 9);
        return diff || b.updatedAt.localeCompare(a.updatedAt);
      });

    let activePlan = activePlans.find(p => p.id === pathUi.selectedPlanId) || activePlans[0] || null;
    if (activePlan && pathUi.selectedPlanId !== activePlan.id) {
      pathUi.selectedPlanId = activePlan.id;
    }

    const showBuilder = pathUi.builderOpen || activePlans.length === 0 || Boolean(pathUi.previewResult);
    const scopedNodes = eff.knowledgeNodes
      .filter(n => !pathUi.subjectId || n.subjectId === pathUi.subjectId)
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name, 'zh-CN'));

    const targetNodeOk = scopedNodes.some(n => n.id === pathUi.targetNodeId);
    const selectedTargetId = targetNodeOk ? pathUi.targetNodeId : (scopedNodes[0]?.id || '');
    if (pathUi.targetNodeId !== selectedTargetId) pathUi.targetNodeId = selectedTargetId;

    const builderHTML = showBuilder ? `
      <div class="panel nk-path-builder" id="nk-path-builder-box">
        <div class="nk-panel-head">
          <div>
            <h3>可解释学习路径生成器</h3>
            <small class="muted">严格沿 <code>prerequisite</code> 有向前置链计算先后顺序；默认自动略过「熟练掌握 ●」前置，保留「基本掌握 ◑」前置供自选跳过。</small>
          </div>
          ${activePlans.length ? '<button id="nk-close-path-builder" type="button" class="nk-mini-btn">收起生成器</button>' : ''}
        </div>
        <form id="nk-path-builder-form" class="form-grid">
          <label>学习目标类型
            <select id="nk-path-goal" name="goalType">
              <option value="target_node" ${pathUi.goalType === 'target_node' ? 'selected' : ''}>${esc(PATH_GOAL_LABELS.target_node)}</option>
              <option value="subject_weak" ${pathUi.goalType === 'subject_weak' ? 'selected' : ''}>${esc(PATH_GOAL_LABELS.subject_weak)}</option>
              <option value="subject_all" ${pathUi.goalType === 'subject_all' ? 'selected' : ''}>${esc(PATH_GOAL_LABELS.subject_all)}</option>
            </select>
          </label>
          <label>学科范围
            <select id="nk-path-subject" name="subjectId">
              <option value="">全部学科 (${eff.knowledgeNodes.length})</option>
              ${visibleSubjects.map(s => `<option value="${esc(s.id)}" ${pathUi.subjectId === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
            </select>
          </label>
          <label ${pathUi.goalType === 'target_node' ? '' : 'hidden'}>目标知识点
            <select id="nk-path-target" name="targetNodeId" ${scopedNodes.length ? '' : 'disabled'}>
              ${scopedNodes.map(n => `<option value="${esc(n.id)}" ${selectedTargetId === n.id ? 'selected' : ''}>${esc(n.name)}（${esc(lu.subjMap.get(n.subjectId)?.name || '')}）</option>`).join('') || '<option value="">暂无可用知识点</option>'}
            </select>
          </label>
          <label>自定义路径名称（可选）
            <input id="nk-path-title-input" name="title" maxlength="200" value="${esc(pathUi.title)}" placeholder="留空则按目标自动生成">
          </label>
          <label class="check-label full">
            <input id="nk-path-include-mastered" type="checkbox" ${pathUi.includeMastered ? 'checked' : ''}>
            <span>包含已「熟练掌握 ●」的前置知识点（不勾选时将自动略过并在预览区透明列出）</span>
          </label>
        </form>
        ${uiAlert.section === 'pathBuilder' ? `<div class="error" style="margin-top:8px">${esc(uiAlert.message)}</div>` : ''}
        <div class="button-row" style="margin-top:10px">
          <button id="nk-path-preview-btn" type="button" class="primary" ${eff.knowledgeNodes.length ? '' : 'disabled'}>生成可解释推荐路径预览</button>
        </div>
        ${renderPathPreviewBox(lu)}
      </div>` : '';

    const activePlanHTML = activePlan ? renderActivePathPanel(lu, activePlan) : `
      <div class="panel">
        <h3>尚未保存学习路径</h3>
        <p class="muted">你可以在上方选择目标知识点或「薄弱知识点专项突破」，生成路径预览并保存；也可在图谱或知识点详情中点击「生成路径 ↗」。</p>
      </div>`;

    return `
      <div class="nk-toolbar">
        <div class="nk-path-selector-pills">
          ${activePlans.map(p => {
            const prog = computePathProgress(p, eff);
            const stMeta = PATH_STATUS_META[p.status] || PATH_STATUS_META.active;
            const isSel = activePlan?.id === p.id;
            return `<button type="button" class="nk-mini-btn ${isSel ? 'primary-mini' : ''}" data-select-plan="${esc(p.id)}" aria-current="${isSel ? 'true' : 'false'}">
              ${esc(stMeta.symbol)} ${esc(p.title)} (${prog.percent}%)
            </button>`;
          }).join('') || '<span class="muted" style="font-size:12.5px">暂无已保存路径</span>'}
        </div>
        <button id="nk-toggle-path-builder" type="button" class="secondary">＋ 生成 / 规划新路径</button>
      </div>
      ${builderHTML}
      ${uiAlert.section === 'pathAction' ? `<div class="error">${esc(uiAlert.message)}</div>` : ''}
      ${activePlanHTML}
    `;
  }

  function renderPathPreviewBox(lu) {
    const res = pathUi.previewResult;
    if (!res) return '';
    if (!res.planDraft) {
      return `<div id="nk-path-preview-box" class="hint warning" style="margin-top:12px">
        <strong>${esc(res.summary)}</strong>
        ${res.warnings.length ? `<div style="margin-top:4px">${res.warnings.map(w => esc(w)).join('；')}</div>` : ''}
      </div>`;
    }
    const draft = res.planDraft;
    return `
      <div id="nk-path-preview-box" class="nk-subbox" style="margin-top:14px">
        <div class="nk-panel-head">
          <div>
            <h4>路径预览：${esc(draft.title)}</h4>
            <small class="muted">${esc(res.summary)}</small>
          </div>
          <div class="nk-action-group">
            <button id="nk-path-save-btn" type="button" class="primary">保存并开始按此路径学习</button>
            <button id="nk-path-discard-btn" type="button" class="secondary">取消预览</button>
          </div>
        </div>
        ${res.warnings.length ? `<div class="hint warning" style="margin-bottom:8px">${res.warnings.map(w => esc(w)).join('；')}</div>` : ''}
        ${res.omittedMasteredNodes.length ? `
          <div class="nk-path-omitted-box" id="nk-path-omitted-box">
            <strong>已自动略过 ${res.omittedMasteredNodes.length} 个「熟练掌握 ●」前置节点（不计入步骤）：</strong>
            <span>${res.omittedMasteredNodes.map(o => `${esc(o.name)}`).join('、')}</span>
            <button id="nk-path-include-omitted-btn" type="button" class="nk-mini-btn">将以上熟练前置重新纳入路径</button>
          </div>` : ''}
        <div class="nk-list">
          ${draft.steps.map((st, idx) => {
            const node = lu.activeNodeMap.get(st.nodeId);
            if (!node) return '';
            const m = lu.masteryMap.get(node.id);
            return `<div class="nk-row">
              <div class="nk-row-main">
                <strong>Step ${idx + 1} · ${esc(node.name)} ${st.isTarget ? '<span class="nk-badge is-signal">目标节点</span>' : ''} ${masteryBadgeHTML(m)}</strong>
                <small>推荐依据：${esc(st.reason)}</small>
              </div>
            </div>`;
          }).join('')}
        </div>
      </div>`;
  }

  function renderActivePathPanel(lu, plan) {
    const progress = computePathProgress(plan, eff);
    const warnings = evaluatePathOrderWarnings(plan, eff, lu.masteryMap);
    const stMeta = PATH_STATUS_META[plan.status] || PATH_STATUS_META.active;
    const isPaused = plan.status === 'paused';

    return `
      <div class="panel" id="nk-active-path-panel">
        <div class="nk-detail-header">
          <div>
            <div class="nk-item-top">
              <span class="nk-badge ${plan.status === 'completed' ? 'is-confirmed' : (isPaused ? 'is-pending' : 'is-signal')}">${esc(stMeta.symbol)} ${esc(stMeta.label)}</span>
              <span class="nk-badge">${esc(PATH_GOAL_LABELS[plan.goalType] || plan.goalType)}</span>
              <span class="nk-badge">REV ${plan.revision}</span>
              ${plan.includeMastered ? '<span class="nk-badge is-readonly">含熟练前置</span>' : '<span class="nk-badge is-readonly">已略过熟练前置</span>'}
            </div>
            <h2>${esc(plan.title)}</h2>
            <p class="muted" style="margin-top:4px">完成步骤与五级掌握状态解耦：勾选步骤完成只记录路径进度，你可按需要右侧手动标定掌握状态或复习积累自动更新。</p>
          </div>
          <div class="nk-action-group">
            ${isPaused
              ? '<button id="nk-path-resume-btn" type="button" class="primary">▶ 恢复路径</button>'
              : '<button id="nk-path-pause-btn" type="button" class="secondary">⏸ 暂停路径</button>'}
            <button id="nk-path-reset-order-btn" type="button" class="secondary">按前置重排未完成步骤</button>
            <button id="nk-path-delete-btn" type="button" class="danger">软删除路径</button>
          </div>
        </div>

        <div class="nk-path-progress">
          <div class="nk-path-progress-meta">
            <span>路径推进进度：已完成 <b>${progress.completed}</b> · 已跳过 <b>${progress.skipped}</b> · 待学 <b>${progress.pending}</b> / 共 ${progress.total} 步（${progress.percent}%）</span>
            ${progress.nextStep && !isPaused ? `<span>下一建议：<button type="button" class="nk-mini-btn primary-mini" data-jump-node="${esc(progress.nextStep.nodeId)}">${esc(lu.activeNodeMap.get(progress.nextStep.nodeId)?.name || '前往学习')} ↗</button></span>` : ''}
          </div>
          <div class="nk-mastery-bar"><span style="width:${progress.percent}%"></span></div>
        </div>

        ${isPaused ? `
          <div class="hint warning nk-path-paused-banner" id="nk-path-paused-banner">
            <div>
              <strong>此学习路径已暂停（暂停于 ${esc(formatIsoReadable(plan.pausedAt) || '刚才')}）</strong>
              <div>暂停期间进度与自定义顺序完整保留；点击「▶ 恢复路径」可继续推进学习。</div>
            </div>
            <button type="button" class="primary" id="nk-path-resume-btn-inline">▶ 立即恢复</button>
          </div>` : ''}

        ${warnings.allWarnings.length ? `
          <div class="hint warning" id="nk-path-order-summary">
            <strong>非强制顺序提示（${warnings.allWarnings.length} 项）：</strong>
            当前自定义调整了步骤顺序或跳过了尚待巩固的前置知识，系统仅作温和提醒，仍允许你随时直接学习或打卡完成。
          </div>` : ''}

        <div class="nk-list" id="nk-path-steps">
          ${plan.steps.map((step, idx) => {
            const node = lu.activeNodeMap.get(step.nodeId);
            if (!node) {
              return `<div class="nk-path-step is-missing">
                <div class="nk-path-step-head">
                  <strong>Step ${idx + 1} · [已移入回收站的知识点：${esc(step.nodeId)}]</strong>
                  <span class="nk-badge is-readonly">恢复后自动恢复展示</span>
                </div>
              </div>`;
            }
            const subj = lu.subjMap.get(node.subjectId);
            const m = lu.masteryMap.get(node.id);
            const stepMeta = PATH_STEP_META[step.status] || PATH_STEP_META.pending;
            const secId = lu.firstSectionByNode.get(node.id) || null;
            const stepWarns = warnings.byStepIndex.get(idx) || [];
            const isNext = progress.nextStepIndex === idx && !isPaused;
            const showBasicSkipHint = !step.isTarget && step.status === 'pending' && m?.effective?.level === 'basic';

            return `<article class="nk-path-step is-${esc(step.status)} ${isNext ? 'is-next' : ''}" data-step-idx="${idx}" data-step-node="${esc(node.id)}">
              <div class="nk-path-step-head">
                <div class="nk-row-main">
                  <div class="nk-item-top" style="margin-bottom:4px">
                    <span class="nk-sec-code">第 ${String(idx + 1).padStart(2, '0')} 步</span>
                    <span class="nk-badge ${step.status === 'completed' ? 'is-confirmed' : (step.status === 'skipped' ? 'is-readonly' : 'is-signal')}">${esc(stepMeta.symbol)} ${esc(stepMeta.label)}</span>
                    ${step.isTarget ? '<span class="nk-badge is-signal">目标节点</span>' : ''}
                    ${isNext ? '<span class="nk-badge is-confirmed">当前建议学习</span>' : ''}
                    ${subjectBadgeHTML(subj)}
                    ${masteryBadgeHTML(m, true)}
                  </div>
                  <h4 style="margin:2px 0;font-size:15px">${esc(node.name)}</h4>
                  <small class="muted">推荐理由：${esc(step.reason || '按前置拓扑关系安排')}</small>
                </div>

                <div class="nk-action-group">
                  ${secId ? `<button type="button" class="nk-mini-btn" data-jump-lecture-sec="${esc(secId)}">看讲义 ↗</button>` : ''}
                  <button type="button" class="nk-mini-btn" data-jump-node="${esc(node.id)}">详情 ↗</button>
                  <button type="button" class="nk-mini-btn" data-step-up="${idx}" ${idx === 0 ? 'disabled' : ''} title="上移一步">↑</button>
                  <button type="button" class="nk-mini-btn" data-step-down="${idx}" ${idx === plan.steps.length - 1 ? 'disabled' : ''} title="下移一步">↓</button>
                  ${step.status !== 'completed'
                    ? `<button type="button" class="nk-mini-btn primary-mini" data-step-complete="${idx}">标记步骤完成</button>`
                    : `<button type="button" class="nk-mini-btn" data-step-reopen="${idx}">撤销完成</button>`}
                  ${step.status !== 'skipped'
                    ? `<button type="button" class="nk-mini-btn" data-step-skip="${idx}">跳过</button>`
                    : `<button type="button" class="nk-mini-btn" data-step-reopen="${idx}">恢复待学</button>`}
                  <button type="button" class="nk-mini-btn" data-path-quick-mastery="${esc(node.id)}:learning:${node.revision}" title="单独标定掌握状态（不自动绑定步骤完成）">标为学习中</button>
                  <button type="button" class="nk-mini-btn" data-path-quick-mastery="${esc(node.id)}:basic:${node.revision}" title="单独标定掌握状态（不自动绑定步骤完成）">标为基本掌握</button>
                </div>
              </div>

              ${showBasicSkipHint ? `
                <div class="nk-path-basic-hint">
                  提示：该前置节点当前为「基本掌握 ◑」（保留供复习巩固）；如确信已稳固，可点击「跳过」。
                </div>` : ''}

              ${stepWarns.length ? `
                <div class="nk-path-step-warn">
                  ${stepWarns.map(w => `<div>⚠ ${esc(w)}</div>`).join('')}
                </div>` : ''}
            </article>`;
          }).join('') || '<p class="muted">此路径暂无步骤。</p>'}
        </div>
      </div>`;
  }

  /** 绘制纯原生轻量级 SVG 每日学习趋势柱状+7日均线折线图。 */
  function buildTrendSvgHTML(trend) {
    const days = trend.daily || [];
    const W = 760;
    const H = 220;
    const padL = 36;
    const padR = 16;
    const padT = 18;
    const padB = 30;
    const innerW = W - padL - padR;
    const innerH = H - padT - padB;
    const maxAct = Math.max(4, ...days.map(d => d.totalActivity));
    const slotW = innerW / Math.max(1, days.length);
    const barW = Math.max(3, Math.min(20, slotW * 0.66));

    // 7 日滑动均线（每日活动总量）
    const linePts = days.map((d, i) => {
      const winStart = Math.max(0, i - 6);
      let sum = 0;
      for (let j = winStart; j <= i; j++) sum += days[j].totalActivity;
      const avg = sum / (i - winStart + 1);
      const cx = padL + i * slotW + slotW / 2;
      const cy = padT + innerH - (avg / maxAct) * innerH;
      return `${cx.toFixed(1)},${cy.toFixed(1)}`;
    });

    const yTicks = [0, Math.ceil(maxAct / 2), maxAct];
    const xLabelStep = days.length <= 15 ? 2 : (days.length <= 35 ? 5 : 14);

    return `
      <svg id="nk-trend-svg" class="nk-trend-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="近 ${trend.windowDays} 天学习活动与掌握推进趋势图">
        ${yTicks.map(v => {
          const y = padT + innerH - (v / maxAct) * innerH;
          return `
            <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="var(--line)" stroke-dasharray="3 3" />
            <text x="${padL - 6}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="var(--text-3)" font-size="10" font-family="var(--font-mono)">${v}</text>`;
        }).join('')}

        ${days.map((d, i) => {
          const x = padL + i * slotW + (slotW - barW) / 2;
          let curBottom = padT + innerH;
          const segs = [];
          const segSpecs = [
            { val: d.reviewPassCount, color: 'var(--accent)', label: '复习通过' },
            { val: d.progressCount, color: 'var(--amber)', label: '路径/掌握推进' },
            { val: d.reviewStruggleCount, color: 'var(--signal)', label: '忘/吃力信号' }
          ];
          for (const sp of segSpecs) {
            if (!sp.val) continue;
            const h = Math.max(2, (sp.val / maxAct) * innerH);
            curBottom -= h;
            segs.push(`<rect x="${x.toFixed(1)}" y="${curBottom.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="1.5" fill="${sp.color}"><title>${esc(d.date)} · ${sp.label} ${sp.val} 次</title></rect>`);
          }
          const showX = i === 0 || i === days.length - 1 || i % xLabelStep === 0;
          const xText = showX
            ? `<text x="${(padL + i * slotW + slotW / 2).toFixed(1)}" y="${H - 8}" text-anchor="middle" fill="var(--text-3)" font-size="10" font-family="var(--font-mono)">${esc(d.label)}</text>`
            : '';
          return segs.join('') + xText;
        }).join('')}

        ${trend.hasRealData && linePts.length >= 2
          ? `<polyline fill="none" stroke="var(--text)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" opacity="0.72" points="${linePts.join(' ')}" />`
          : ''}

        ${!trend.hasRealData
          ? `<text x="${W / 2}" y="${padT + innerH / 2}" text-anchor="middle" fill="var(--text-2)" font-size="13" font-weight="700">当前窗口内尚无包含真实发生时间（occurredAt）的学习活动</text>`
          : ''}
      </svg>`;
  }

  function renderTrajectoryView(lu) {
    const visibleSubjects = sortedVisibleSubjects();
    const traj = buildLearningTrajectory(state, cards, {
      subjectId: filters.trajSubjectId,
      category: filters.trajCategory
    });
    const trend = buildLearningTrend(traj, eff, cards, {
      windowDays: filters.trendWindowDays,
      subjectId: filters.trajSubjectId,
      todayStr: today()
    });
    const gs = traj.gateSummary;

    return `
      <div class="nk-toolbar">
        <label>学科范围
          <select id="nk-traj-subject">
            <option value="">全部学科</option>
            ${visibleSubjects.map(s => `<option value="${esc(s.id)}" ${filters.trajSubjectId === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
          </select>
        </label>
        <label>事件分类
          <select id="nk-traj-category">
            ${Object.entries(TRAJECTORY_CATEGORIES).map(([k, label]) => `<option value="${esc(k)}" ${filters.trajCategory === k ? 'selected' : ''}>${esc(label)}</option>`).join('')}
          </select>
        </label>
        <div class="nk-action-group" role="group" aria-label="趋势时间窗切换">
          ${[14, 30, 90].map(win => `<button type="button" class="nk-mini-btn ${filters.trendWindowDays === win ? 'primary-mini' : ''}" data-trend-window="${win}">近 ${win} 天</button>`).join('')}
        </div>
      </div>

      <div class="hint" id="nk-traj-disclaimer">
        ${esc(trend.disclaimer)}
        ${gs.excludedPending || gs.excludedQ18 || gs.excludedTrashed || gs.excludedOtherIncomplete
          ? `（已按阶段一门禁排除：待整理 ${gs.excludedPending} 题、第18题 ${gs.excludedQ18} 条、其他不完整 ${gs.excludedOtherIncomplete} 条、回收站卡片 ${gs.excludedTrashed} 张；历史未知时间事件 ${trend.totals.unknownTimeCount} 条与导入审计 ${trend.totals.importedAuditExcludedCount} 条已自动剔出趋势统计）`
          : ''}
      </div>

      <div class="nk-trend-kpis">
        <div class="panel nk-kpi-card"><small class="muted">有效复习作答</small><strong class="nk-stat-num">${trend.totals.reviewTotal}</strong><small class="muted">良/易 ${trend.totals.reviewPass} · 忘/难 ${trend.totals.reviewStruggle}</small></div>
        <div class="panel nk-kpi-card"><small class="muted">路径与手动评定推进</small><strong class="nk-stat-num">${trend.totals.progressTotal}</strong><small class="muted">步骤打卡 + 掌握调整</small></div>
        <div class="panel nk-kpi-card"><small class="muted">具备真实学习时间节点</small><strong class="nk-stat-num">${trend.totals.activeLearnedNodes}</strong><small class="muted">未含仅导入建档节点</small></div>
        <div class="panel nk-kpi-card"><small class="muted">未知实际时间/导入隔离</small><strong class="nk-stat-num">${trend.totals.unknownTimeCount + trend.totals.importedAuditExcludedCount}</strong><small class="muted">不混入趋势与首次学习时间</small></div>
      </div>

      <section class="panel" id="nk-trend-chart-wrap">
        <div class="nk-panel-head">
          <div>
            <h3>近 ${trend.windowDays} 天真实学习与掌握变化趋势（${esc(trend.startDay)} ~ ${esc(trend.todayStr)}）</h3>
            <small class="muted">绿柱 = 复习通过（良/易） · 琥珀柱 = 路径步骤/掌握推进 · 朱红柱 = 忘/吃力信号 · 折线 = 7日均线</small>
          </div>
          <span class="nk-badge is-readonly">原生 SVG 趋势 · 零虚构基线</span>
        </div>
        ${buildTrendSvgHTML(trend)}
        <details id="nk-trend-table-details" style="margin-top:10px">
          <summary style="cursor:pointer;font-size:12.5px;font-weight:700">查看每日聚合明细表（近 ${trend.windowDays} 天共 ${trend.daily.length} 日）</summary>
          <div class="nk-trend-table-scroll">
            <table class="nk-trend-table">
              <thead><tr><th>日期</th><th>总活动</th><th>复习通过</th><th>忘/吃力</th><th>路径与掌握推进</th><th>累计首学节点</th></tr></thead>
              <tbody>
                ${[...trend.daily].reverse().map(d => `
                  <tr>
                    <td><code>${esc(d.date)}</code></td>
                    <td>${d.totalActivity}</td>
                    <td>${d.reviewPassCount}</td>
                    <td>${d.reviewStruggleCount}</td>
                    <td>${d.progressCount}</td>
                    <td>${d.cumulativeNodesLearned}</td>
                  </tr>`).join('')}
              </tbody>
            </table>
          </div>
        </details>
      </section>

      <section class="panel" id="nk-trajectory-list">
        <div class="nk-panel-head">
          <h3>双时间轴真实轨迹流 (${traj.items.length})</h3>
          <small class="muted">严格区分 <code>occurredAt</code>（实际发生时间，历史未知为 null）与 <code>recordedAt</code>（采集/写入时间）</small>
        </div>
        <div class="nk-list">
          ${traj.items.slice(0, 100).map(item => {
            const nodeAlive = item.nodeId && lu.activeNodeMap.has(item.nodeId);
            return `<div class="nk-row nk-traj-row">
              <div class="nk-row-main">
                <div class="nk-item-top" style="margin-bottom:4px">
                  <span class="nk-badge ${item.isRealLearning ? 'is-confirmed' : 'is-readonly'}">${esc(TRAJECTORY_CATEGORIES[item.category] || item.category)}</span>
                  <span class="nk-badge">${esc(item.sourceLabel)}</span>
                  ${item.subjectName ? `<span class="nk-badge">${esc(item.subjectName)}</span>` : ''}
                  ${item.timeUnknown ? '<span class="nk-badge is-pending">历史发生时间未知</span>' : ''}
                </div>
                <strong>${esc(item.summary)}</strong>
                <small class="nk-traj-times">
                  <span>实际发生 occurredAt：<code>${item.occurredAt ? esc(formatIsoReadable(item.occurredAt)) : 'null'}</code></span>
                  <span>采集记录 recordedAt：<code>${esc(formatIsoReadable(item.recordedAt) || 'null')}</code></span>
                </small>
              </div>
              <div class="nk-action-group">
                ${nodeAlive ? `<button type="button" class="nk-mini-btn" data-jump-node="${esc(item.nodeId)}">查看知识点 ↗</button>` : ''}
                ${item.recordId ? `<button type="button" class="nk-mini-btn" data-open-record="${esc(item.recordId)}">原记录 ↗</button>` : ''}
              </div>
            </div>`;
          }).join('') || '<p class="muted">当前筛选条件下尚无学习轨迹或结构事件。</p>'}
        </div>
      </section>
    `;
  }

  function renderSubjectsView() {
    const activeSubjects = eff.subjects.sort((a, b) => a.sortOrder - b.sortOrder);
    const subjForm = editor.kind === 'subjects' ? `
      <form id="nk-subj-form" class="nk-form">
        <h4>${editor.id ? '编辑学科' : '新建自建学科'}</h4>
        <div class="form-grid">
          <label>学科名称<input name="name" maxlength="200" required value="${esc(editor.draft.name)}" ${editor.draft.builtinKey ? 'readonly' : ''}></label>
          <label>排序<input name="sortOrder" type="number" min="0" value="${editor.draft.sortOrder}"></label>
          <label class="full">学科说明<textarea name="description" rows="2">${esc(editor.draft.description)}</textarea></label>
          <label class="check-label full"><input name="disabled" type="checkbox" ${editor.draft.disabled ? 'checked' : ''}><span>在筛选项中停用显示（不删除数据与历史关联）</span></label>
        </div>
        ${uiAlert.section === 'subjForm' ? `<div class="error">${esc(uiAlert.message)}</div>` : ''}
        <div class="button-row">
          <button type="submit" class="primary">保存学科</button>
          <button id="nk-subj-cancel" type="button" class="secondary">取消</button>
        </div>
      </form>` : '';

    return `
      <div class="nk-toolbar">
        <button id="nk-new-subject" type="button" class="primary">＋ 新建自建学科</button>
        <span class="muted" style="font-size:12.5px">三门主学科与「其他」兼容学科拥有固定内置身份，不可删除或伪造；存在活动教材/节点时阻止删除学科。</span>
      </div>
      ${subjForm}
      ${uiAlert.section === 'subjAction' ? `<div class="error">${esc(uiAlert.message)}</div>` : ''}
      <div class="panel">
        <div class="nk-panel-head"><h3>学科列表 (${activeSubjects.length})</h3></div>
        <div class="nk-list">
          ${activeSubjects.map(s => `<div class="nk-row">
            <div class="nk-row-main">
              <strong>${esc(s.name)} ${s.builtinKey ? '<span class="nk-badge is-confirmed">内置固定身份</span>' : '<span class="nk-badge">自建学科</span>'} ${s.disabled ? '<span class="nk-badge is-pending">已停用显示</span>' : ''}</strong>
              <small>ID: ${esc(s.id)} · SORT ${s.sortOrder} · ${esc(s.description || '无说明')}</small>
            </div>
            <div class="nk-action-group">
              <button type="button" class="nk-mini-btn" data-edit-subj="${esc(s.id)}">编辑 / 停用</button>
              ${s.builtinKey ? '' : `<button type="button" class="nk-mini-btn danger-mini" data-del-subj="${esc(s.id)}:${s.revision}">软删除</button>`}
            </div>
          </div>`).join('')}
        </div>
      </div>`;
  }

  function renderTrashView(lu) {
    const groups = [
      ['subjects', '学科'],
      ['textbooks', '教材'],
      ['textbookSections', '教材章节'],
      ['knowledgeNodes', '知识点'],
      ['nodeTextbookMappings', '教材映射'],
      ['knowledgeRelations', '知识关系'],
      ['recordKnowledgeLinks', '学习记录关联']
    ];
    const items = [];
    for (const [type, label] of groups) {
      for (const x of state[type]) {
        if (!x.deleted) continue;
        let titleText = x.name || x.id;
        if (type === 'nodeTextbookMappings') {
          titleText = `${lu.nodeMap.get(x.nodeId)?.name || x.nodeId} ↔ ${lu.secMap.get(x.sectionId)?.name || x.sectionId}`;
        } else if (type === 'knowledgeRelations') {
          titleText = `${lu.nodeMap.get(x.fromId)?.name || x.fromId} -[${x.type}]→ ${lu.nodeMap.get(x.toId)?.name || x.toId}`;
        } else if (type === 'recordKnowledgeLinks') {
          const card = cards.find(c => c.id === x.recordId);
          titleText = `${card ? studyTitle(card) : x.recordId} ↔ ${lu.nodeMap.get(x.nodeId)?.name || x.nodeId}`;
        }
        items.push({ kind: 'entity', type, label, x, titleText });
      }
    }
    const deletedPlans = (pathsBucket?.plans || []).filter(p => p.deleted);
    const totalTrashed = items.length + deletedPlans.length;
    const recentEvents = [...state.learningEvents].slice(-20).reverse();

    return `
      ${uiAlert.section === 'trashAction' ? `<div id="nk-trash-error" class="error">${esc(uiAlert.message)}</div>` : ''}
      <div class="panel">
        <div class="nk-panel-head"><h3>已删除历史 (${totalTrashed})</h3><span class="muted" style="font-size:12px">恢复前自动检验全图无环与引用完整性，单独移除的关联不随端点一并复活</span></div>
        <div class="nk-list">
          ${deletedPlans.map(p => `<div class="nk-row">
            <div class="nk-row-main">
              <strong>[学习路径] ${esc(p.title)}</strong>
              <small>删除时间：${esc(p.deletedAt || '未知')} · REV ${p.revision} · 共 ${p.steps.length} 步</small>
            </div>
            <button type="button" class="nk-mini-btn primary-mini" data-restore-plan="${esc(p.id)}:${p.revision}">恢复路径</button>
          </div>`).join('')}
          ${items.map(({ type, label, x, titleText }) => `<div class="nk-row">
            <div class="nk-row-main">
              <strong>[${esc(label)}] ${esc(titleText)}</strong>
              <small>删除时间：${esc(x.deletedAt || '未知')} · REV ${x.revision} · ID ${esc(x.id.slice(0, 10))}</small>
            </div>
            <button type="button" class="nk-mini-btn primary-mini" data-restore-entity="${esc(type)}:${esc(x.id)}:${x.revision}">恢复</button>
          </div>`).join('')}
          ${totalTrashed === 0 ? '<p class="muted">当前没有已软删除的知识网络条目。</p>' : ''}
        </div>
      </div>
      <details class="panel" style="margin-top:14px">
        <summary style="font-weight:700;cursor:pointer">审计事件轨迹只读查看（最近 ${recentEvents.length} / 共 ${state.learningEvents.length} 条）</summary>
        <p class="muted" style="margin:8px 0;font-size:12.5px">审计事件不可改写、不可单独删除；区分实际发生时间 occurredAt（历史未知时为 null）与采集记录时间 recordedAt。</p>
        <div class="nk-list">
          ${recentEvents.map(ev => `<div class="nk-row">
            <div class="nk-row-main">
              <strong>${esc(ev.eventType)} · ${esc(ev.entityType)}:${esc(ev.entityId.slice(0, 12))}</strong>
              <small>来源：${esc(ev.source)} · occurredAt：${esc(ev.occurredAt || 'null')} · recordedAt：${esc(ev.recordedAt)}</small>
            </div>
          </div>`).join('') || '<p class="muted">暂无审计事件。</p>'}
        </div>
      </details>`;
  }

  function renderSubPillsHTML(mainTab) {
    if (mainTab === 'study') {
      const sub = [
        ['textbook', '按教材目录'],
        ['logic', '按知识点列表']
      ];
      return `<div class="nk-subpills" role="navigation" aria-label="学习与讲义视图切换">
        ${sub.map(([m, label]) => `<button type="button" data-nk-subtab="${m}" class="${route.mode === m ? 'active' : ''}" aria-pressed="${route.mode === m}">${label}</button>`).join('')}
      </div>`;
    }
    if (mainTab === 'insights') {
      const sub = [
        ['mastery', '薄弱诊断'],
        ['paths', '学习路径'],
        ['trajectory', '轨迹与趋势']
      ];
      return `<div class="nk-subpills" role="navigation" aria-label="导航与诊断视图切换">
        ${sub.map(([m, label]) => `<button type="button" data-nk-subtab="${m}" class="${route.mode === m ? 'active' : ''}" aria-pressed="${route.mode === m}">${label}</button>`).join('')}
      </div>`;
    }
    if (mainTab === 'manage') {
      const sub = [
        ['subjects', '学科管理'],
        ['trash', '回收站与审计']
      ];
      return `<div class="nk-subpills" role="navigation" aria-label="知识网络后台管理">
        ${sub.map(([m, label]) => `<button type="button" data-nk-subtab="${m}" class="${route.mode === m ? 'active' : ''}" aria-pressed="${route.mode === m}">${label}</button>`).join('')}
      </div>`;
    }
    return '';
  }

  function renderView(focusSelector = null, { scrollToSelector = null } = {}) {
    if (disposed) return;
    if (graphHandle) {
      graphHandle.dispose();
      graphHandle = null;
    }
    if (pdfViewerHandle) {
      pdfViewerHandle.dispose();
      pdfViewerHandle = null;
    }
    lastTextbookRenderCtx = null;

    const lu = buildLookups();
    const mainTab = getMainTabKey(route.mode);
    const tabs = [
      ['study', '学习与讲义'],
      ['graph', '知识图谱'],
      ['insights', '导航与诊断']
    ];

    let bodyHTML = '';
    if (route.mode === 'textbook') bodyHTML = renderTextbookView(lu);
    else if (route.mode === 'graph') bodyHTML = '<div id="nk-graph-mount"></div>';
    else if (route.mode === 'mastery') bodyHTML = renderMasteryAnalysisView(lu);
    else if (route.mode === 'paths') bodyHTML = renderPathsView(lu);
    else if (route.mode === 'trajectory') bodyHTML = renderTrajectoryView(lu);
    else if (route.mode === 'subjects') bodyHTML = renderSubjectsView();
    else if (route.mode === 'trash') bodyHTML = renderTrashView(lu);
    else bodyHTML = renderLogicView(lu);

    const activePathsCount = (pathsBucket?.plans || []).filter(p => !p.deleted && p.status === 'active').length;

    container.innerHTML = `
      <div class="page-title">
        <div>
          <span class="eyebrow">知识网络 · 学习导航</span>
          <h2>双体系知识网络与学习导航</h2>
        </div>
        <div class="meta-pill">教材 ${eff.textbooks.length} · 章节 ${eff.textbookSections.length} · 节点 ${eff.knowledgeNodes.length} · 路径 ${activePathsCount}</div>
      </div>
      <div class="nk-topbar">
        <div class="nk-tabs" role="tablist" aria-label="知识网络主视图切换">
          ${tabs.map(([m, label]) => `<button type="button" role="tab" aria-selected="${mainTab === m}" class="${mainTab === m ? 'active' : ''}" data-nk-tab="${m}">${label}</button>`).join('')}
        </div>
        <button id="nk-open-manage" type="button" class="nk-manage-btn ${mainTab === 'manage' ? 'active' : ''}" aria-pressed="${mainTab === 'manage'}">⚙ 管理</button>
      </div>
      ${renderSubPillsHTML(mainTab)}
      ${bodyHTML}`;

    renderRich(container);
    wireEvents(lu);

    if (route.mode === 'graph') {
      const mount = container.querySelector('#nk-graph-mount');
      if (mount) {
        graphHandle = mountKnowledgeGraph(mount, {
          effectiveState: eff,
          cards,
          lookups: lu,
          initialPrefs: {
            ...graphPrefs,
            ...(route.nodeId ? { focusNodeId: graphPrefs.focusNodeId || route.nodeId, selectedNodeId: graphPrefs.selectedNodeId || route.nodeId } : {})
          },
          onPrefsChange: next => {
            graphPrefs = next;
          },
          onOpenNodeDetail: async nid => {
            uiAlert = { section: '', message: '' };
            setRouteMode('logic');
            route.nodeId = nid;
            await loadAllData();
            renderView('#nk-node-detail', { scrollToSelector: '#nk-node-detail' });
          },
          onNavigateToRecord: (rid, rev) => navigateToRecord(rid, rev),
          onJumpSection: async secId => {
            uiAlert = { section: '', message: '' };
            const sec = lu.secMap.get(secId);
            setRouteMode('textbook');
            route.sectionId = secId;
            if (sec) route.textbookId = sec.textbookId;
            await loadAllData();
            renderView(`[data-select-sec="${secId}"]`);
          },
          onCreateNode: () => {
            setRouteMode('logic');
            openNodeEditor(null, '#nk-new-node');
          },
          onStartPath: nid => {
            startPathForGoal({ goalType: 'target_node', nodeId: nid });
          }
        });
      }
    }

    if (route.mode === 'textbook') {
      const pdfMount = container.querySelector('#tb-pdf-mount');
      if (pdfMount && lastTextbookRenderCtx) {
        const { selectedBook, treeRows, selectedSec } = lastTextbookRenderCtx;
        const pdfMeta = selectedBook ? (pdfMetaMap.get(selectedBook.id) || null) : null;
        const isExpanded = !!(selectedBook && pdfMeta && !pdfPanelState.collapsedBooks.has(selectedBook.id));
        const autoScroll = pdfPanelState.scrollIntoView;
        pdfPanelState.scrollIntoView = false;
        pdfViewerHandle = mountTextbookPdfPanel(pdfMount, {
          textbook: selectedBook,
          sections: treeRows,
          selectedSectionId: selectedSec?.id || null,
          pdfMeta,
          expanded: isExpanded,
          tall: pdfPanelState.tall,
          forceInline: pdfPanelState.forceInline,
          preferredMode: pdfPanelState.preferredMode,
          pdfZoom: pdfPanelState.pdfZoom,
          autoScrollIntoView: autoScroll,
          onSelectSection: secId => {
            uiAlert = { section: '', message: '' };
            route.sectionId = secId;
            renderView(`[data-select-sec="${secId}"]`);
          },
          onPdfChanged: async () => {
            await loadAllData();
            renderView();
          },
          onSaveSectionStartPage: async (secId, bookPage) => {
            const latest = state.textbookSections.find(s => s.id === secId && !s.deleted);
            if (!latest) return;
            const nextEnd = latest.pageEnd && latest.pageEnd < bookPage ? bookPage : latest.pageEnd;
            await repository.saveKnowledgeEntity('textbookSections', {
              ...latest,
              pageStart: bookPage,
              pageEnd: nextEnd
            }, latest.revision);
            await loadAllData();
            toast(`已将书本第 ${bookPage} 页设为本节起始页。`);
            renderView();
          },
          onToggleExpanded: nextBool => {
            if (!selectedBook) return;
            if (nextBool) pdfPanelState.collapsedBooks.delete(selectedBook.id);
            else pdfPanelState.collapsedBooks.add(selectedBook.id);
            renderView('#tb-pdf-toggle-btn');
          },
          onToggleTall: nextTall => {
            pdfPanelState.tall = !!nextTall;
            renderView('#tb-pdf-tall-btn');
          },
          onToggleForceInline: nextInline => {
            pdfPanelState.forceInline = !!nextInline;
            pdfPanelState.preferredMode = nextInline ? 'iframe' : null;
            renderView('#tb-pdf-force-inline-btn');
          },
          onChangePreferredMode: nextMode => {
            pdfPanelState.preferredMode = nextMode || null;
            if (nextMode === 'iframe') pdfPanelState.forceInline = true;
            else if (nextMode === 'card') pdfPanelState.forceInline = false;
            renderView('#tb-pdf-panel');
          },
          onChangeZoom: nextZoom => {
            pdfPanelState.pdfZoom = Number(nextZoom) || 1;
          }
        });
      }
    }

    if (scrollToSelector || focusSelector) {
      requestAnimationFrame(() => {
        if (disposed) return;
        if (scrollToSelector) {
          container.querySelector(scrollToSelector)?.scrollIntoView({ behavior: 'instant', block: 'start' });
        }
        if (focusSelector) {
          const target = container.querySelector(focusSelector);
          if (target) target.focus({ preventScroll: Boolean(scrollToSelector) });
        }
      });
    }
  }

  function syncCrossConfirmVisibility() {
    const sel = container.querySelector('#nk-rec-select');
    const wrap = container.querySelector('#nk-rec-cross-wrap');
    const cb = container.querySelector('#nk-rec-cross-confirm');
    if (!sel || !wrap || !cb) return;
    const opt = sel.selectedOptions[0];
    const cardSubjId = opt?.dataset?.cardSubj || '';
    const activeNode = eff.knowledgeNodes.find(n => n.id === route.nodeId);
    const isCross = !!activeNode && cardSubjId !== activeNode.subjectId;
    wrap.hidden = !isCross;
    if (!isCross) cb.checked = false;
  }

  function wireEvents(lu) {
    // 顶部 3 主 Tab 切换与键盘左右键导航
    const tabBtns = [...container.querySelectorAll('[data-nk-tab]')];
    tabBtns.forEach((btn, idx) => {
      btn.onclick = () => {
        uiAlert = { section: '', message: '' };
        const t = btn.dataset.nkTab;
        if (t === 'study') setRouteMode(lastSubMode.study);
        else if (t === 'graph') setRouteMode('graph');
        else if (t === 'insights') setRouteMode(lastSubMode.insights);
        renderView(`[data-nk-tab="${t}"]`);
      };
      btn.onkeydown = e => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          e.preventDefault();
          const next = tabBtns[(idx + (e.key === 'ArrowRight' ? 1 : -1) + tabBtns.length) % tabBtns.length];
          next.click();
        }
      };
    });

    // 右上角管理按钮
    const manageBtn = container.querySelector('#nk-open-manage');
    if (manageBtn) {
      manageBtn.onclick = () => {
        uiAlert = { section: '', message: '' };
        setRouteMode(MANAGE_MODES.has(route.mode) ? route.mode : lastSubMode.manage);
        renderView('#nk-open-manage');
      };
    }

    // 子胶囊切换
    container.querySelectorAll('[data-nk-subtab]').forEach(btn => {
      btn.onclick = async () => {
        uiAlert = { section: '', message: '' };
        setRouteMode(btn.dataset.nkSubtab);
        if (route.mode === 'logic' && route.nodeId) await loadAllData();
        renderView(`[data-nk-subtab="${route.mode}"]`);
      };
    });

    container.querySelectorAll('[data-nk-tab-jump]').forEach(b => {
      b.onclick = () => {
        uiAlert = { section: '', message: '' };
        setRouteMode(b.dataset.nkTabJump);
        renderView();
      };
    });

    // 恢复已软删除实体
    container.querySelectorAll('[data-restore-entity]').forEach(b => {
      b.onclick = async () => {
        const [type, id, rev] = b.dataset.restoreEntity.split(':');
        try {
          uiAlert = { section: '', message: '' };
          await repository.setKnowledgeDeleted(type, id, false, Number(rev));
          await loadAllData();
          if (type === 'knowledgeNodes') route.nodeId = id;
          else if (type === 'textbooks') route.textbookId = id;
          else if (type === 'textbookSections') route.sectionId = id;
          toast('条目已成功恢复。');
          renderView();
        } catch (e) {
          uiAlert = { section: 'trashAction', message: e.message };
          renderView();
        }
      };
    });

    // 恢复已软删除学习路径
    container.querySelectorAll('[data-restore-plan]').forEach(b => {
      b.onclick = async () => {
        const [planId, rev] = b.dataset.restorePlan.split(':');
        try {
          uiAlert = { section: '', message: '' };
          await repository.setLearningPathDeleted(planId, false, Number(rev));
          pathUi.selectedPlanId = planId;
          await loadAllData();
          toast('学习路径已成功恢复。');
          renderView();
        } catch (e) {
          uiAlert = { section: 'trashAction', message: e.message };
          renderView();
        }
      };
    });

    // 双向跳转：章节 ↔ 知识点详情 ↔ 生成路径
    container.querySelectorAll('[data-jump-node]').forEach(b => {
      b.onclick = async () => {
        uiAlert = { section: '', message: '' };
        setRouteMode('logic');
        route.nodeId = b.dataset.jumpNode;
        await loadAllData();
        renderView('#nk-node-detail', { scrollToSelector: '#nk-node-detail' });
      };
    });

    container.querySelectorAll('[data-jump-section], [data-jump-lecture-sec]').forEach(b => {
      b.onclick = async () => {
        uiAlert = { section: '', message: '' };
        const secId = b.dataset.jumpSection || b.dataset.jumpLectureSec;
        const sec = lu.secMap.get(secId);
        setRouteMode('textbook');
        route.sectionId = secId;
        if (sec) route.textbookId = sec.textbookId;
        await loadAllData();
        renderView('#tb-section-lecture', { scrollToSelector: '#tb-section-lecture' });
      };
    });

    container.querySelectorAll('[data-jump-section-pdf]').forEach(b => {
      b.onclick = async () => {
        uiAlert = { section: '', message: '' };
        const secId = b.dataset.jumpSectionPdf;
        const sec = lu.secMap.get(secId);
        setRouteMode('textbook');
        route.sectionId = secId;
        if (sec) {
          route.textbookId = sec.textbookId;
          pdfPanelState.collapsedBooks.delete(sec.textbookId);
        }
        pdfPanelState.scrollIntoView = true;
        await loadAllData();
        renderView(`[data-select-sec="${secId}"]`);
      };
    });

    container.querySelectorAll('[data-generate-path]').forEach(b => {
      b.onclick = () => startPathForGoal({ goalType: 'target_node', nodeId: b.dataset.generatePath });
    });

    const nodeToTraj = container.querySelector('#nk-node-to-trajectory');
    if (nodeToTraj) {
      nodeToTraj.onclick = () => {
        uiAlert = { section: '', message: '' };
        const activeNode = eff.knowledgeNodes.find(n => n.id === route.nodeId);
        if (activeNode) filters.trajSubjectId = activeNode.subjectId;
        filters.trajCategory = 'learning_only';
        setRouteMode('trajectory');
        renderView('#nk-trend-chart-wrap');
      };
    }

    const openSecPdfBtn = container.querySelector('#tb-open-sec-pdf');
    if (openSecPdfBtn) {
      openSecPdfBtn.onclick = () => {
        if (route.textbookId) pdfPanelState.collapsedBooks.delete(route.textbookId);
        pdfPanelState.scrollIntoView = true;
        const hasPdf = !!(route.textbookId && pdfMetaMap.has(route.textbookId));
        if (hasPdf) {
          renderView('#tb-pdf-panel');
        } else {
          container.querySelector('#tb-pdf-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          container.querySelector('#tb-pdf-attach-btn')?.focus();
        }
      };
    }

    // 教材视图折叠抽屉仅在用户真实点击 summary 时记录按章节偏好（避免 <details open> 异步 toggle 污染其它章节）
    const tbManageSummary = container.querySelector('#tb-manage-drawer > summary');
    const tbManageDrawer = container.querySelector('#tb-manage-drawer');
    if (tbManageSummary && tbManageDrawer && route.sectionId) {
      const secKey = route.sectionId;
      tbManageSummary.onclick = () => {
        filters.tbManageOverrideBySec.set(secKey, !tbManageDrawer.open);
      };
    }

    // 教材视图事件
    const tbSubj = container.querySelector('#tb-subject-filter');
    if (tbSubj) {
      tbSubj.onchange = () => { route.subjectId = tbSubj.value; route.textbookId = null; route.sectionId = null; renderView(); };
    }
    const tbNewBook = container.querySelector('#tb-new-book');
    if (tbNewBook) {
      tbNewBook.onclick = () => {
        uiAlert = { section: '', message: '' };
        editor.kind = 'textbooks';
        editor.id = null;
        editor.expectedRevision = 0;
        editor.draft = {
          subjectId: route.subjectId || state.subjects.find(s => !s.deleted)?.id || 'subject-calculus',
          name: '',
          edition: '',
          sourceNote: '',
          verification: 'pending',
          sortOrder: eff.textbooks.length
        };
        editor.returnFocusSelector = '#tb-new-book';
        renderView('#tb-book-form [name="name"]');
      };
    }
    container.querySelectorAll('#tb-import-cqu-pack, [data-import-cqu-pack]').forEach(btn => {
      const fromLecturePanel = Boolean(btn.closest('#tb-section-lecture'));
      btn.onclick = async () => {
        btn.disabled = true;
        try {
          await importCquTextbookPack({ skipGlobalRender: true });
          await loadAllData();
          if (route.mode === 'logic' && route.nodeId) {
            renderView('#nk-node-content', { scrollToSelector: '#nk-node-content' });
          } else {
            route.subjectId = '';
            if (!route.textbookId && eff.textbooks.length) {
              route.textbookId = eff.textbooks[0].id;
              route.sectionId = null;
            }
            if (fromLecturePanel && route.sectionId) {
              renderView('#tb-section-lecture', { scrollToSelector: '#tb-section-lecture' });
            } else {
              renderView('#tb-import-cqu-pack');
            }
          }
        } catch (err) {
          btn.disabled = false;
          fail(err);
        }
      };
    });
    container.querySelectorAll('[data-select-book]').forEach(b => {
      b.onclick = () => {
        uiAlert = { section: '', message: '' };
        route.textbookId = b.dataset.selectBook;
        route.sectionId = null;
        renderView(`[data-select-book="${route.textbookId}"]`);
      };
    });
    container.querySelectorAll('[data-edit-book]').forEach(b => {
      b.onclick = () => {
        const book = lu.bookMap.get(b.dataset.editBook);
        if (!book) return;
        uiAlert = { section: '', message: '' };
        editor.kind = 'textbooks';
        editor.id = book.id;
        editor.expectedRevision = book.revision;
        editor.draft = structuredClone(book);
        editor.returnFocusSelector = `[data-edit-book="${book.id}"]`;
        renderView('#tb-book-form [name="name"]');
      };
    });
    container.querySelectorAll('[data-del-book]').forEach(b => {
      b.onclick = async () => {
        const [id, rev] = b.dataset.delBook.split(':');
        try {
          await repository.setKnowledgeDeleted('textbooks', id, true, Number(rev));
          if (route.textbookId === id) { route.textbookId = null; route.sectionId = null; }
          uiAlert = { section: '', message: '' };
          await loadAllData();
          toast('教材已移入已删除历史。');
          renderView();
        } catch (e) {
          uiAlert = { section: 'bookAction', message: e.message };
          renderView();
        }
      };
    });

    const bookForm = container.querySelector('#tb-book-form');
    if (bookForm) {
      container.querySelector('#tb-book-cancel').onclick = () => closeEditor();
      bookForm.onsubmit = async e => {
        e.preventDefault();
        try {
          const saved = await repository.saveKnowledgeEntity('textbooks', {
            ...(editor.id ? { id: editor.id } : {}),
            subjectId: bookForm.elements.subjectId.value,
            name: bookForm.elements.name.value,
            edition: bookForm.elements.edition.value,
            verification: bookForm.elements.verification.value,
            sortOrder: Math.max(0, Number.parseInt(bookForm.elements.sortOrder.value, 10) || 0),
            sourceNote: bookForm.elements.sourceNote.value
          }, editor.id ? editor.expectedRevision : 0);
          route.textbookId = saved.entity.id;
          route.sectionId = null;
          uiAlert = { section: '', message: '' };
          await loadAllData();
          toast('教材已保存。');
          closeEditor(`[data-select-book="${saved.entity.id}"]`);
        } catch (err) {
          uiAlert = { section: 'bookForm', message: err.message };
          renderView('#tb-book-form [name="name"]');
        }
      };
    }

    const tbNewSec = container.querySelector('#tb-new-sec');
    if (tbNewSec) {
      tbNewSec.onclick = () => {
        uiAlert = { section: '', message: '' };
        editor.kind = 'textbookSections';
        editor.id = null;
        editor.expectedRevision = 0;
        editor.draft = { textbookId: route.textbookId, parentId: null, code: '', name: '', position: 0, pageStart: null, pageEnd: null, description: '' };
        editor.returnFocusSelector = '#tb-new-sec';
        renderView('#tb-sec-form [name="code"]');
      };
    }
    container.querySelectorAll('[data-add-subsec]').forEach(b => {
      b.onclick = () => {
        uiAlert = { section: '', message: '' };
        editor.kind = 'textbookSections';
        editor.id = null;
        editor.expectedRevision = 0;
        editor.draft = { textbookId: route.textbookId, parentId: b.dataset.addSubsec, code: '', name: '', position: 0, pageStart: null, pageEnd: null, description: '' };
        editor.returnFocusSelector = `[data-add-subsec="${b.dataset.addSubsec}"]`;
        renderView('#tb-sec-form [name="code"]');
      };
    });
    container.querySelectorAll('[data-select-sec]').forEach(b => {
      b.onclick = () => {
        uiAlert = { section: '', message: '' };
        route.sectionId = b.dataset.selectSec;
        renderView(`[data-select-sec="${route.sectionId}"]`);
      };
    });
    container.querySelectorAll('[data-edit-sec]').forEach(b => {
      b.onclick = () => {
        const sec = lu.secMap.get(b.dataset.editSec);
        if (!sec) return;
        uiAlert = { section: '', message: '' };
        editor.kind = 'textbookSections';
        editor.id = sec.id;
        editor.expectedRevision = sec.revision;
        editor.draft = structuredClone(sec);
        editor.returnFocusSelector = `[data-edit-sec="${sec.id}"]`;
        renderView('#tb-sec-form [name="name"]');
      };
    });
    container.querySelectorAll('[data-del-sec]').forEach(b => {
      b.onclick = async () => {
        const [id, rev] = b.dataset.delSec.split(':');
        try {
          await repository.setKnowledgeDeleted('textbookSections', id, true, Number(rev));
          if (route.sectionId === id) route.sectionId = null;
          uiAlert = { section: '', message: '' };
          await loadAllData();
          toast('章节已移入已删除历史。');
          renderView();
        } catch (err) {
          uiAlert = { section: 'secAction', message: err.message };
          renderView();
        }
      };
    });

    const secForm = container.querySelector('#tb-sec-form');
    if (secForm) {
      container.querySelector('#tb-sec-cancel').onclick = () => closeEditor();
      secForm.onsubmit = async e => {
        e.preventDefault();
        const rawStart = secForm.elements.pageStart ? secForm.elements.pageStart.value : '';
        const rawEnd = secForm.elements.pageEnd ? secForm.elements.pageEnd.value : '';
        editor.draft = {
          ...editor.draft,
          parentId: secForm.elements.parentId.value || null,
          code: secForm.elements.code.value,
          name: secForm.elements.name.value,
          position: secForm.elements.position.value,
          description: secForm.elements.description.value,
          pageStart: rawStart,
          pageEnd: rawEnd
        };
        try {
          const pages = validateSectionPageInput(rawStart, rawEnd);
          const saved = await repository.saveKnowledgeEntity('textbookSections', {
            ...(editor.id ? { id: editor.id } : {}),
            textbookId: editor.draft.textbookId,
            parentId: secForm.elements.parentId.value || null,
            code: secForm.elements.code.value,
            name: secForm.elements.name.value,
            position: Math.max(0, Number.parseInt(secForm.elements.position.value, 10) || 0),
            description: secForm.elements.description.value,
            pageStart: pages.pageStart,
            pageEnd: pages.pageEnd
          }, editor.id ? editor.expectedRevision : 0);
          route.sectionId = saved.entity.id;
          uiAlert = { section: '', message: '' };
          await loadAllData();
          toast('章节已保存。');
          closeEditor(`[data-select-sec="${saved.entity.id}"]`);
        } catch (err) {
          uiAlert = { section: 'secForm', message: err.message };
          renderView('#tb-sec-form [name="pageEnd"]');
        }
      };
    }

    const tbMapForm = container.querySelector('#tb-map-form');
    if (tbMapForm) {
      tbMapForm.onsubmit = async e => {
        e.preventDefault();
        try {
          await repository.saveKnowledgeEntity('nodeTextbookMappings', {
            nodeId: tbMapForm.elements.nodeId.value,
            sectionId: route.sectionId,
            position: Math.max(0, Number.parseInt(tbMapForm.elements.position.value, 10) || 0),
            note: tbMapForm.elements.note.value
          }, 0);
          uiAlert = { section: '', message: '' };
          await loadAllData();
          toast('章节映射已添加。');
          renderView();
        } catch (err) {
          uiAlert = { section: 'secMap', message: err.message };
          renderView();
        }
      };
    }

    container.querySelectorAll('[data-del-map]').forEach(b => {
      b.onclick = async () => {
        const [id, rev] = b.dataset.delMap.split(':');
        try {
          await repository.setKnowledgeDeleted('nodeTextbookMappings', id, true, Number(rev));
          await loadAllData();
          toast('映射已解除。');
          renderView();
        } catch (err) { fail(err); }
      };
    });

    // 章节讲义直读控制与快捷标记
    const lecToggleAll = container.querySelector('#tb-lecture-toggle-all');
    if (lecToggleAll) {
      lecToggleAll.onclick = () => {
        filters.lectureExpandAllSolutions = !filters.lectureExpandAllSolutions;
        container.querySelectorAll('#tb-section-lecture .nk-example-details').forEach(el => {
          el.open = filters.lectureExpandAllSolutions;
        });
        lecToggleAll.textContent = filters.lectureExpandAllSolutions ? '先思考（折叠例题解析）' : '展开全部例题解析';
      };
    }
    container.querySelectorAll('[data-dismiss-sec-prereq]').forEach(b => {
      b.onclick = () => {
        dismissedPrereqBannerSecs.add(b.dataset.dismissSecPrereq);
        renderView('#tb-section-lecture');
      };
    });
    container.querySelectorAll('[data-ex-to-card]').forEach(b => {
      b.onclick = () => {
        const [nid, idxStr] = String(b.dataset.exToCard || '').split(':');
        const idx = Number.parseInt(idxStr, 10);
        const targetNode = lu.activeNodeMap.get(nid);
        if (!targetNode || !Number.isSafeInteger(idx) || !targetNode.examples?.[idx]) return;
        const subjName = lu.subjMap.get(targetNode.subjectId)?.name || '';
        const preset = splitExampleForCard(targetNode.examples[idx], targetNode, idx, {
          subjectName: subjName,
          sectionName: b.dataset.exSec || ''
        });
        onCreateCardFromExample(preset);
      };
    });
    container.querySelectorAll('[data-quick-mastery], [data-path-quick-mastery]').forEach(b => {
      b.onclick = async () => {
        const raw = b.dataset.quickMastery || b.dataset.pathQuickMastery;
        const [nid, level, revStr] = raw.split(':');
        const note = b.dataset.pathQuickMastery ? '于学习路径步骤旁快捷标记' : '于章节讲义快捷标记';
        try {
          await repository.setNodeManualMastery(nid, { level, note }, Number(revStr));
          await loadAllData();
          toast(`已将掌握状态手动标记为「${MASTERY_META[level]?.label || level}」。`);
          renderView();
        } catch (err) {
          fail(err);
        }
      };
    });

    // 掌握与薄弱分析视图事件
    const anaSubj = container.querySelector('#nk-analysis-subject');
    if (anaSubj) {
      anaSubj.onchange = () => {
        filters.analysisSubjectId = anaSubj.value;
        filters.analysisFilterLevel = '';
        renderView('#nk-analysis-subject');
      };
    }
    const anaToPath = container.querySelector('#nk-analysis-to-path');
    if (anaToPath) {
      anaToPath.onclick = () => {
        startPathForGoal({ goalType: 'subject_weak', subjectId: filters.analysisSubjectId });
      };
    }
    const anaToGraph = container.querySelector('#nk-analysis-to-graph');
    if (anaToGraph) {
      anaToGraph.onclick = () => {
        setRouteMode('graph');
        graphPrefs = {
          ...graphPrefs,
          subjectId: filters.analysisSubjectId,
          attentionOnly: true,
          scope: 'overview',
          displayMode: 'canvas'
        };
        renderView('#nk-graph-svg');
      };
    }
    container.querySelectorAll('[data-analysis-level]').forEach(b => {
      b.onclick = () => {
        const lv = b.dataset.analysisLevel;
        filters.analysisFilterLevel = filters.analysisFilterLevel === lv ? '' : lv;
        renderView(`[data-analysis-level="${lv}"]`);
      };
    });
    const anaClearLevel = container.querySelector('#nk-analysis-clear-level');
    if (anaClearLevel) {
      anaClearLevel.onclick = () => {
        filters.analysisFilterLevel = '';
        renderView();
      };
    }

    // Phase 2.4 学习路径生成与执行交互
    const toggleBuilderBtn = container.querySelector('#nk-toggle-path-builder');
    if (toggleBuilderBtn) {
      toggleBuilderBtn.onclick = () => {
        pathUi.builderOpen = !pathUi.builderOpen;
        if (!pathUi.builderOpen) pathUi.previewResult = null;
        renderView('#nk-toggle-path-builder');
      };
    }
    const closeBuilderBtn = container.querySelector('#nk-close-path-builder');
    if (closeBuilderBtn) {
      closeBuilderBtn.onclick = () => {
        pathUi.builderOpen = false;
        pathUi.previewResult = null;
        renderView('#nk-toggle-path-builder');
      };
    }
    const pathGoalEl = container.querySelector('#nk-path-goal');
    if (pathGoalEl) {
      pathGoalEl.onchange = () => {
        pathUi.goalType = pathGoalEl.value;
        if (pathUi.previewResult) buildPathPreview(lu);
        renderView('#nk-path-goal');
      };
    }
    const pathSubjEl = container.querySelector('#nk-path-subject');
    if (pathSubjEl) {
      pathSubjEl.onchange = () => {
        pathUi.subjectId = pathSubjEl.value;
        if (pathUi.previewResult) buildPathPreview(lu);
        renderView('#nk-path-subject');
      };
    }
    const pathTargetEl = container.querySelector('#nk-path-target');
    if (pathTargetEl) {
      pathTargetEl.onchange = () => {
        pathUi.targetNodeId = pathTargetEl.value;
      };
    }
    const pathTitleEl = container.querySelector('#nk-path-title-input');
    if (pathTitleEl) {
      pathTitleEl.oninput = () => {
        pathUi.title = pathTitleEl.value;
      };
    }
    const pathIncludeCb = container.querySelector('#nk-path-include-mastered');
    if (pathIncludeCb) {
      pathIncludeCb.onchange = () => {
        pathUi.includeMastered = pathIncludeCb.checked;
        if (pathUi.previewResult) {
          buildPathPreview(lu);
          renderView('#nk-path-preview-box');
        }
      };
    }
    const pathPreviewBtn = container.querySelector('#nk-path-preview-btn');
    if (pathPreviewBtn) {
      pathPreviewBtn.onclick = () => {
        if (pathTitleEl) pathUi.title = pathTitleEl.value;
        if (pathTargetEl) pathUi.targetNodeId = pathTargetEl.value;
        buildPathPreview(lu);
        renderView('#nk-path-preview-box', { scrollToSelector: '#nk-path-preview-box' });
      };
    }
    const includeOmittedBtn = container.querySelector('#nk-path-include-omitted-btn');
    if (includeOmittedBtn) {
      includeOmittedBtn.onclick = () => {
        buildPathPreview(lu, { includeMastered: true });
        renderView('#nk-path-preview-box');
      };
    }
    const savePreviewBtn = container.querySelector('#nk-path-save-btn');
    if (savePreviewBtn && pathUi.previewResult?.planDraft) {
      savePreviewBtn.onclick = async () => {
        try {
          const draft = structuredClone(pathUi.previewResult.planDraft);
          if (pathUi.title && pathUi.title.trim()) draft.title = pathUi.title.trim();
          const saved = await repository.saveLearningPath(draft, 0, {
            eventType: 'path_created',
            nodeId: draft.targetNodeId || draft.steps[0]?.nodeId || null,
            details: { stepCount: draft.steps.length, goalType: draft.goalType }
          });
          pathUi.previewResult = null;
          pathUi.builderOpen = false;
          pathUi.title = '';
          pathUi.selectedPlanId = saved.plan.id;
          await loadAllData();
          toast('学习路径已保存，可按步骤推进或自主调序。');
          renderView('#nk-active-path-panel');
        } catch (err) {
          uiAlert = { section: 'pathAction', message: err.message };
          renderView();
        }
      };
    }
    const discardPreviewBtn = container.querySelector('#nk-path-discard-btn');
    if (discardPreviewBtn) {
      discardPreviewBtn.onclick = () => {
        pathUi.previewResult = null;
        renderView();
      };
    }

    container.querySelectorAll('[data-select-plan]').forEach(b => {
      b.onclick = () => {
        uiAlert = { section: '', message: '' };
        pathUi.selectedPlanId = b.dataset.selectPlan;
        renderView('#nk-active-path-panel');
      };
    });

    const getCurrentPlan = () => {
      const actives = (pathsBucket?.plans || []).filter(p => !p.deleted);
      return actives.find(p => p.id === pathUi.selectedPlanId) || actives[0] || null;
    };

    const mutateCurrentPath = (transformFn, eventSpecFn, toastMsg) => {
      pathSaveQueue = pathSaveQueue.catch(() => {}).then(async () => {
        const cur = getCurrentPlan();
        if (!cur) return;
        try {
          const nextDraft = transformFn(structuredClone(cur));
          if (!nextDraft) return;
          const prog = computePathProgress(nextDraft, eff);
          if (nextDraft.status !== 'paused') {
            if (prog.isAllResolved) {
              nextDraft.status = 'completed';
              nextDraft.completedAt = nextDraft.completedAt || new Date().toISOString();
            } else {
              nextDraft.status = 'active';
              nextDraft.completedAt = null;
            }
          }
          const evSpec = typeof eventSpecFn === 'function' ? eventSpecFn(nextDraft) : eventSpecFn;
          const saved = await repository.saveLearningPath(nextDraft, cur.revision, evSpec);
          pathUi.selectedPlanId = saved.plan.id;
          uiAlert = { section: '', message: '' };
          await loadAllData();
          if (toastMsg) toast(toastMsg);
          renderView('#nk-active-path-panel');
        } catch (err) {
          uiAlert = { section: 'pathAction', message: err.message };
          renderView();
        }
      });
      return pathSaveQueue;
    };

    const pauseBtn = container.querySelector('#nk-path-pause-btn');
    if (pauseBtn) {
      pauseBtn.onclick = () => {
        const now = new Date().toISOString();
        mutateCurrentPath(p => ({ ...p, status: 'paused', pausedAt: now }), { eventType: 'path_paused' }, '学习路径已暂停，进度已完整保留。');
      };
    }
    container.querySelectorAll('#nk-path-resume-btn, #nk-path-resume-btn-inline').forEach(btn => {
      btn.onclick = () => {
        mutateCurrentPath(p => ({ ...p, status: 'active', pausedAt: null }), { eventType: 'path_resumed' }, '已恢复学习路径。');
      };
    });
    const resetOrderBtn = container.querySelector('#nk-path-reset-order-btn');
    if (resetOrderBtn) {
      resetOrderBtn.onclick = () => {
        const cur = getCurrentPlan();
        if (!cur) return;
        const regen = generateRecommendedPath(eff, cards, {
          goalType: cur.goalType,
          subjectId: cur.subjectId || '',
          targetNodeId: cur.targetNodeId || null,
          includeMastered: cur.includeMastered,
          todayStr: today(),
          masteryMap: lu.masteryMap
        });
        if (!regen.planDraft) return;
        const statusByNode = new Map(cur.steps.map(s => [s.nodeId, s]));
        const orderIds = regen.planDraft.steps.map(s => s.nodeId);
        const reordered = [];
        for (const nid of orderIds) {
          if (statusByNode.has(nid)) reordered.push(statusByNode.get(nid));
        }
        for (const s of cur.steps) {
          if (!orderIds.includes(s.nodeId)) reordered.push(s);
        }
        mutateCurrentPath(p => ({ ...p, steps: reordered }), { eventType: 'path_reordered', details: { reset: true } }, '已按前置依赖重排路径顺序。');
      };
    }
    const delPlanBtn = container.querySelector('#nk-path-delete-btn');
    if (delPlanBtn) {
      delPlanBtn.onclick = async () => {
        const cur = getCurrentPlan();
        if (!cur) return;
        try {
          await repository.setLearningPathDeleted(cur.id, true, cur.revision);
          pathUi.selectedPlanId = null;
          uiAlert = { section: '', message: '' };
          await loadAllData();
          toast('学习路径已移入「⚙ 管理 → 回收站」，可随时恢复。');
          renderView();
        } catch (err) {
          uiAlert = { section: 'pathAction', message: err.message };
          renderView();
        }
      };
    }

    const resolveStepNodeId = (btn, attr) => {
      const idx = Number(btn.dataset[attr]);
      const card = btn.closest('[data-step-node]');
      return card?.dataset?.stepNode || getCurrentPlan()?.steps[idx]?.nodeId || null;
    };
    const queueStepMove = (attr, delta) => {
      container.querySelectorAll(`[data-${attr === 'stepUp' ? 'step-up' : 'step-down'}]`).forEach(btn => {
        btn.onclick = () => {
          const nid = resolveStepNodeId(btn, attr);
          if (!nid) return;
          let moved = null;
          mutateCurrentPath(
            p => {
              const curIdx = p.steps.findIndex(s => s.nodeId === nid);
              const nextIdx = curIdx + delta;
              if (curIdx < 0 || nextIdx < 0 || nextIdx >= p.steps.length) return null;
              moved = { fromIndex: curIdx, toIndex: nextIdx };
              return { ...p, steps: reorderPathStep(p.steps, curIdx, nextIdx) };
            },
            () => ({ eventType: 'path_reordered', nodeId: nid, details: moved || {} }),
            '已调整步骤顺序（前置提醒已同步更新）。'
          );
        };
      });
    };
    const queueStepStatus = (attr, patchFn, eventType, toastMsg) => {
      const kebab = attr === 'stepComplete' ? 'step-complete' : (attr === 'stepSkip' ? 'step-skip' : 'step-reopen');
      container.querySelectorAll(`[data-${kebab}]`).forEach(btn => {
        btn.onclick = () => {
          const nid = resolveStepNodeId(btn, attr);
          if (!nid) return;
          const now = new Date().toISOString();
          mutateCurrentPath(
            p => {
              const curIdx = p.steps.findIndex(s => s.nodeId === nid);
              if (curIdx < 0) return null;
              p.steps[curIdx] = { ...p.steps[curIdx], ...patchFn(now) };
              return p;
            },
            { eventType, nodeId: nid, occurredAt: now },
            toastMsg
          );
        };
      });
    };

    queueStepMove('stepUp', -1);
    queueStepMove('stepDown', 1);
    queueStepStatus(
      'stepComplete',
      now => ({ status: 'completed', completedAt: now, skippedAt: null }),
      'path_step_completed',
      '已标记该学习步骤完成（掌握状态独立保留，未自动变更）。'
    );
    queueStepStatus(
      'stepSkip',
      now => ({ status: 'skipped', skippedAt: now }),
      'path_step_skipped',
      '已跳过当前步骤，随时可点击恢复。'
    );
    queueStepStatus(
      'stepReopen',
      () => ({ status: 'pending', completedAt: null, skippedAt: null }),
      'path_step_reopened',
      '步骤已恢复为待学习状态。'
    );

    // 轨迹与趋势筛选事件
    const trajSubj = container.querySelector('#nk-traj-subject');
    if (trajSubj) {
      trajSubj.onchange = () => {
        filters.trajSubjectId = trajSubj.value;
        renderView('#nk-traj-subject');
      };
    }
    const trajCat = container.querySelector('#nk-traj-category');
    if (trajCat) {
      trajCat.onchange = () => {
        filters.trajCategory = trajCat.value;
        renderView('#nk-traj-category');
      };
    }
    container.querySelectorAll('[data-trend-window]').forEach(btn => {
      btn.onclick = () => {
        filters.trendWindowDays = Number(btn.dataset.trendWindow) || 30;
        renderView(`[data-trend-window="${filters.trendWindowDays}"]`);
      };
    });

    // 逻辑视图列表 & 搜索 & 分页
    const nkSubj = container.querySelector('#nk-subject-filter');
    if (nkSubj) nkSubj.onchange = () => { route.subjectId = nkSubj.value; filters.page = 1; renderView(); };
    const nkMasteryFilter = container.querySelector('#nk-mastery-filter');
    if (nkMasteryFilter) nkMasteryFilter.onchange = () => { filters.masteryLevel = nkMasteryFilter.value; filters.page = 1; renderView('#nk-mastery-filter'); };
    const nkSearch = container.querySelector('#nk-search');
    if (nkSearch) {
      nkSearch.oninput = e => {
        filters.query = e.target.value;
        filters.page = 1;
        const pos = nkSearch.selectionStart;
        renderView();
        const el = container.querySelector('#nk-search');
        if (el) { el.focus(); el.setSelectionRange(pos, pos); }
      };
    }
    const nkSort = container.querySelector('#nk-sort');
    if (nkSort) nkSort.onchange = () => { filters.sort = nkSort.value; filters.page = 1; renderView(); };
    const nkDisplay = container.querySelector('#nk-display-mode');
    if (nkDisplay) nkDisplay.onchange = () => { filters.logicDisplay = nkDisplay.value; renderView(); };
    const nkNewBtn = container.querySelector('#nk-new-node');
    if (nkNewBtn) nkNewBtn.onclick = () => openNodeEditor(null, '#nk-new-node');
    const prevBtn = container.querySelector('#nk-prev-page');
    if (prevBtn) prevBtn.onclick = () => { filters.page--; renderView('#nk-prev-page'); };
    const nextBtn = container.querySelector('#nk-next-page');
    if (nextBtn) nextBtn.onclick = () => { filters.page++; renderView('#nk-next-page'); };

    container.querySelectorAll('[data-select-node]').forEach(b => {
      b.onclick = async () => {
        uiAlert = { section: '', message: '' };
        deleteConfirm = null;
        route.nodeId = b.dataset.selectNode;
        await loadAllData();
        renderView('#nk-node-detail', { scrollToSelector: '#nk-node-detail' });
      };
    });
    const clearSelBtn = container.querySelector('#nk-clear-selection');
    if (clearSelBtn) clearSelBtn.onclick = () => { route.nodeId = null; renderView(); };

    // 逻辑节点编辑器（含 350ms 防抖自动保存、失败保留草稿、并发刷新）
    const nodeForm = container.querySelector('#nk-node-form');
    if (nodeForm) {
      const onFieldChange = () => {
        captureNodeFormFromDom();
        editor.dirty = true;
        editor.failed = false;
        editor.errorMessage = '';
        updateNodeSaveBadge('未保存（等待自动保存）', false, false);
        emitSaveState();
        clearTimeout(saveTimer);
        saveTimer = setTimeout(() => {
          if (!disposed) flushNodeAutosave().catch(() => {});
        }, 350);
      };
      nodeForm.addEventListener('input', onFieldChange);
      nodeForm.addEventListener('change', onFieldChange);

      container.querySelector('#nk-node-save-now').onclick = () => {
        flushNodeAutosave().catch(err => toast(err.message));
      };
      container.querySelector('#nk-node-cancel-editor').onclick = () => closeEditor();
      container.querySelector('#nk-reload-latest').onclick = async () => {
        if (!editor.id) return;
        await loadAllData();
        openNodeEditor(editor.id, editor.returnFocusSelector || '#nk-new-node');
        toast('已重新加载最新已保存版本。');
      };
      nodeForm.onsubmit = async e => {
        e.preventDefault();
        try {
          await drainEditorSave();
          await loadAllData();
          closeEditor(route.nodeId ? `[data-select-node="${route.nodeId}"]` : '#nk-new-node');
        } catch (err) {
          toast(err.message);
        }
      };
    }

    // 知识点详情动作
    const directStartBtn = container.querySelector('#nk-direct-start-study');
    if (directStartBtn) {
      directStartBtn.onclick = () => {
        const contentEl = container.querySelector('#nk-node-content');
        contentEl?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        toast('已直接定位到本节精讲内容（随时可查看上方前置依赖补习）。');
      };
    }
    const masteryManualForm = container.querySelector('#nk-mastery-manual-form');
    if (masteryManualForm) {
      masteryManualForm.onsubmit = async e => {
        e.preventDefault();
        const node = eff.knowledgeNodes.find(x => x.id === route.nodeId);
        if (!node) return;
        try {
          const level = masteryManualForm.elements.level.value;
          const note = masteryManualForm.elements.note.value;
          await repository.setNodeManualMastery(node.id, { level, note }, node.revision);
          uiAlert = { section: '', message: '' };
          await loadAllData();
          toast(`已保存手动掌握状态：${MASTERY_META[level]?.label || level}。`);
          renderView('#nk-mastery-panel');
        } catch (err) {
          fail(err);
        }
      };
    }
    const masteryClearManual = container.querySelector('#nk-mastery-clear-manual');
    if (masteryClearManual) {
      masteryClearManual.onclick = async () => {
        const node = eff.knowledgeNodes.find(x => x.id === route.nodeId);
        if (!node) return;
        try {
          await repository.setNodeManualMastery(node.id, null, node.revision);
          uiAlert = { section: '', message: '' };
          await loadAllData();
          toast('已清除手动覆盖，恢复按本地记录自动评估。');
          renderView('#nk-mastery-panel');
        } catch (err) {
          fail(err);
        }
      };
    }
    container.querySelectorAll('[data-open-in-graph], [data-open-prereq-graph]').forEach(b => {
      b.onclick = () => {
        const nid = b.dataset.openInGraph || b.dataset.openPrereqGraph;
        uiAlert = { section: '', message: '' };
        setRouteMode('graph');
        route.nodeId = nid;
        graphPrefs = {
          ...graphPrefs,
          focusNodeId: nid,
          selectedNodeId: nid,
          displayMode: 'canvas'
        };
        renderView('#nk-graph-svg');
      };
    });
    container.querySelectorAll('[data-edit-node]').forEach(b => {
      b.onclick = () => openNodeEditor(b.dataset.editNode, `[data-edit-node="${b.dataset.editNode}"]`);
    });
    container.querySelectorAll('[data-request-delete-node]').forEach(b => {
      b.onclick = () => {
        const nid = b.dataset.requestDeleteNode;
        deleteConfirm = {
          nodeId: nid,
          mappingCount: eff.nodeTextbookMappings.filter(m => m.nodeId === nid).length,
          relationCount: eff.knowledgeRelations.filter(r => r.fromId === nid || r.toId === nid).length,
          linkCount: eff.recordKnowledgeLinks.filter(l => l.nodeId === nid).length
        };
        renderView('#nk-confirm-delete-node');
      };
    });
    const cancelDelNode = container.querySelector('#nk-cancel-delete-node');
    if (cancelDelNode) cancelDelNode.onclick = () => { deleteConfirm = null; renderView(`[data-request-delete-node="${route.nodeId}"]`); };
    const confirmDelNode = container.querySelector('#nk-confirm-delete-node');
    if (confirmDelNode) {
      confirmDelNode.onclick = async () => {
        const n = eff.knowledgeNodes.find(x => x.id === route.nodeId);
        if (!n) return;
        try {
          await repository.setKnowledgeDeleted('knowledgeNodes', n.id, true, n.revision);
          deleteConfirm = null;
          await loadAllData();
          toast('知识点已移入已删除历史，关联卡片保持不变。');
          renderView();
        } catch (err) { fail(err); }
      };
    }

    const nodeMapForm = container.querySelector('#nk-node-map-form');
    if (nodeMapForm) {
      nodeMapForm.onsubmit = async e => {
        e.preventDefault();
        try {
          await repository.saveKnowledgeEntity('nodeTextbookMappings', {
            nodeId: route.nodeId,
            sectionId: nodeMapForm.elements.sectionId.value,
            note: nodeMapForm.elements.note.value
          }, 0);
          uiAlert = { section: '', message: '' };
          await loadAllData();
          toast('教材位置已关联。');
          renderView();
        } catch (err) {
          uiAlert = { section: 'nodeMap', message: err.message };
          renderView();
        }
      };
    }

    // 关系增删
    const relForm = container.querySelector('#nk-rel-form');
    if (relForm) {
      relForm.onsubmit = async e => {
        e.preventDefault();
        const mode = relForm.elements.relMode.value;
        const targetId = relForm.elements.targetNodeId.value;
        const position = Math.max(0, Number.parseInt(relForm.elements.position.value, 10) || 0);
        const note = relForm.elements.note.value;

        let type = mode;
        let fromId = route.nodeId;
        let toId = targetId;
        if (mode === 'prerequisite') {
          type = 'prerequisite'; fromId = targetId; toId = route.nodeId;
        } else if (mode === 'prerequisite_out') {
          type = 'prerequisite'; fromId = route.nodeId; toId = targetId;
        } else if (mode === 'contains_parent') {
          type = 'contains'; fromId = targetId; toId = route.nodeId;
        }

        try {
          await repository.saveKnowledgeEntity('knowledgeRelations', {
            fromId, toId, type, position, note
          }, 0);
          uiAlert = { section: '', message: '' };
          await loadAllData();
          toast('知识关系已保存。');
          renderView();
        } catch (err) {
          uiAlert = { section: 'relError', message: err.message };
          const box = container.querySelector('#nk-rel-error');
          if (box) { box.hidden = false; box.textContent = err.message; }
          toast(err.message);
        }
      };
    }

    container.querySelectorAll('[data-del-rel]').forEach(b => {
      b.onclick = async () => {
        const rel = state.knowledgeRelations.find(r => r.id === b.dataset.delRel);
        if (!rel) return;
        try {
          await repository.setKnowledgeDeleted('knowledgeRelations', rel.id, true, rel.revision);
          uiAlert = { section: '', message: '' };
          await loadAllData();
          toast('知识关系已移除。');
          renderView();
        } catch (err) { fail(err); }
      };
    });

    // 学习记录关联 & 门禁保护练习跳转
    const startPractice = container.querySelector('#nk-start-practice');
    if (startPractice) {
      startPractice.onclick = () => {
        const reviewable = linkedRecordsResult.activeRecords.filter(r => r.canReview);
        const msgBox = container.querySelector('#nk-practice-msg');
        if (!reviewable.length) {
          msgBox.hidden = false;
          msgBox.textContent = '当前关联记录均不满足复习条件（待整理记录或缺少原题材料的记录不参与正式复习），无法开始练习；请先查看相关记录补充完整材料。';
          return;
        }
        const dueFirst = reviewable.find(r => r.card.nextReview <= today()) || reviewable[0];
        navigateToRecord(dueFirst.card.id, true);
      };
    }

    container.querySelectorAll('[data-open-record]').forEach(b => {
      b.onclick = () => navigateToRecord(b.dataset.openRecord, false);
    });
    container.querySelectorAll('[data-unlink-record]').forEach(b => {
      b.onclick = async () => {
        const [id, rev] = b.dataset.unlinkRecord.split(':');
        try {
          await repository.unlinkRecordKnowledge(id, Number(rev));
          uiAlert = { section: '', message: '' };
          await loadAllData();
          toast('学习记录关联已解除（原卡片不受影响）。');
          renderView();
        } catch (err) { fail(err); }
      };
    });

    const recSelect = container.querySelector('#nk-rec-select');
    if (recSelect) {
      recSelect.onchange = syncCrossConfirmVisibility;
      syncCrossConfirmVisibility();
    }
    const recLinkForm = container.querySelector('#nk-rec-link-form');
    if (recLinkForm) {
      recLinkForm.onsubmit = async e => {
        e.preventDefault();
        const crossCb = container.querySelector('#nk-rec-cross-confirm');
        try {
          const res = await repository.linkRecordKnowledge({
            recordId: recLinkForm.elements.recordId.value,
            nodeId: route.nodeId,
            note: recLinkForm.elements.note.value,
            crossSubjectConfirmed: !!crossCb?.checked
          });
          uiAlert = { section: '', message: '' };
          await loadAllData();
          toast(res.duplicate ? '该学习记录已关联到此知识点，未重复建档。' : '已关联学习记录（未修改原卡片内容）。');
          renderView();
        } catch (err) {
          uiAlert = { section: 'recLink', message: err.message };
          const box = container.querySelector('#nk-rec-link-error');
          if (box) { box.hidden = false; box.textContent = err.message; }
          toast(err.message);
        }
      };
    }

    // 学科管理
    const newSubjBtn = container.querySelector('#nk-new-subject');
    if (newSubjBtn) {
      newSubjBtn.onclick = () => {
        uiAlert = { section: '', message: '' };
        editor.kind = 'subjects';
        editor.id = null;
        editor.expectedRevision = 0;
        editor.draft = { name: '', description: '', sortOrder: eff.subjects.length, disabled: false, builtinKey: null };
        editor.returnFocusSelector = '#nk-new-subject';
        renderView('#nk-subj-form [name="name"]');
      };
    }
    container.querySelectorAll('[data-edit-subj]').forEach(b => {
      b.onclick = () => {
        const s = state.subjects.find(x => x.id === b.dataset.editSubj);
        if (!s) return;
        uiAlert = { section: '', message: '' };
        editor.kind = 'subjects';
        editor.id = s.id;
        editor.expectedRevision = s.revision;
        editor.draft = structuredClone(s);
        editor.returnFocusSelector = `[data-edit-subj="${s.id}"]`;
        renderView('#nk-subj-form [name="description"]');
      };
    });
    container.querySelectorAll('[data-del-subj]').forEach(b => {
      b.onclick = async () => {
        const [id, rev] = b.dataset.delSubj.split(':');
        try {
          await repository.setKnowledgeDeleted('subjects', id, true, Number(rev));
          uiAlert = { section: '', message: '' };
          await loadAllData();
          toast('学科已移入已删除历史。');
          renderView();
        } catch (err) {
          uiAlert = { section: 'subjAction', message: err.message };
          renderView();
        }
      };
    });
    const subjForm = container.querySelector('#nk-subj-form');
    if (subjForm) {
      container.querySelector('#nk-subj-cancel').onclick = () => closeEditor();
      subjForm.onsubmit = async e => {
        e.preventDefault();
        try {
          await repository.saveKnowledgeEntity('subjects', {
            ...(editor.id ? { id: editor.id } : {}),
            ...(editor.draft.builtinKey !== null ? { builtinKey: editor.draft.builtinKey } : {}),
            name: subjForm.elements.name.value,
            sortOrder: Math.max(0, Number.parseInt(subjForm.elements.sortOrder.value, 10) || 0),
            description: subjForm.elements.description.value,
            disabled: !!subjForm.elements.disabled.checked
          }, editor.id ? editor.expectedRevision : 0);
          uiAlert = { section: '', message: '' };
          await loadAllData();
          toast('学科设置已保存。');
          closeEditor();
        } catch (err) {
          uiAlert = { section: 'subjForm', message: err.message };
          renderView();
        }
      };
    }
  }

  const onPdfChangeExternal = () => {
    refreshExternalSafe();
  };
  function refreshExternalSafe() {
    if (disposed || editor.dirty || editor.pending || editor.failed || pendingSaves > 0) return;
    if (graphHandle?.isInteracting()) return;
    if (container.querySelector('#nk-node-form, #tb-book-form, #tb-sec-form, #nk-subj-form')) return;
    if (document.activeElement && container.contains(document.activeElement) && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) return;
    loadAllData().then(() => { if (!disposed) renderView(); }).catch(() => {});
  }
  pdfEvents?.addEventListener('change', onPdfChangeExternal);

  // 初始载入并首帧渲染
  (async () => {
    try {
      await loadAllData();
      if (!disposed) {
        emitSaveState();
        renderView();
      }
    } catch (e) {
      if (!disposed) {
        container.innerHTML = `<div class="error">知识网络加载失败：${esc(e.message)}</div>`;
      }
    }
  })();

  return {
    dispose() {
      disposed = true;
      clearTimeout(saveTimer);
      pdfEvents?.removeEventListener('change', onPdfChangeExternal);
      if (graphHandle) {
        graphHandle.dispose();
        graphHandle = null;
      }
      if (pdfViewerHandle) {
        pdfViewerHandle.dispose();
        pdfViewerHandle = null;
      }
      onSaveStateChange({ dirty: false, pending: false, failed: false, flush: async () => {} });
    },
    async navigate(next = {}) {
      if (disposed) return;
      if (next.mode) setRouteMode(next.mode);
      if (own(next, 'subjectId')) route.subjectId = next.subjectId || '';
      if (own(next, 'textbookId')) route.textbookId = next.textbookId || null;
      if (own(next, 'sectionId')) route.sectionId = next.sectionId || null;
      if (own(next, 'nodeId')) route.nodeId = next.nodeId || null;
      if (route.mode === 'graph' && next.nodeId) {
        graphPrefs = { ...graphPrefs, focusNodeId: next.nodeId, selectedNodeId: next.nodeId };
      }
      await loadAllData();
      renderView();
    },
    async refreshFromExternal() {
      if (disposed || editor.dirty || editor.pending || editor.failed || pendingSaves > 0) return;
      if (graphHandle?.isInteracting()) return;
      if (container.querySelector('#nk-node-form, #tb-book-form, #tb-sec-form, #nk-subj-form')) return;
      if (document.activeElement && container.contains(document.activeElement) && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) return;
      await loadAllData();
      renderView();
    }
  };
}
