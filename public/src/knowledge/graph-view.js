// Phase 2.2/2.3 交互式可视化知识图谱 UI（纯原生 SVG + 完整列表替代视图 + 同步节点检查器）。
// 严守：只读派生视图，拖动节点仅调整视图内坐标不写库；集成 Phase 2.3 五级掌握状态与前置缺口概览。
import { today } from '../core.js';
import { RECORD_TYPES } from '../records.js';
import { studyTitle } from '../lessons.js';
import { esc } from '../ui/dom.js';
import { deriveNodeConnections } from './relations.js';
import {
  MASTERY_LEVELS,
  MASTERY_META,
  evaluateAllNodesMastery,
  evaluatePrerequisites
} from './mastery.js';
import {
  GRAPH_LIMITS,
  RELATION_STYLE_META,
  buildEdgePath,
  buildGraphSubgraph,
  computeGraphLayout
} from './graph.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const REL_ORDER = ['prerequisite', 'contains', 'related', 'applies_to'];
const LIST_PAGE_SIZE = 100;

function truncateLabel(str, maxUnits = 22) {
  const s = String(str ?? '');
  let used = 0;
  let out = '';
  for (const ch of s) {
    const w = ch.charCodeAt(0) > 255 ? 2 : 1.05;
    if (used + w > maxUnits) return out + '…';
    used += w;
    out += ch;
  }
  return out;
}

function subjectColorToken(subjectId) {
  if (subjectId === 'subject-calculus') return 'var(--c-math)';
  if (subjectId === 'subject-linear-algebra') return 'var(--c-algebra)';
  if (subjectId === 'subject-c') return 'var(--c-code)';
  return 'var(--c-other)';
}

function edgeDashArray(type) {
  if (type === 'contains') return '7 4';
  if (type === 'related') return '2.5 4.5';
  if (type === 'applies_to') return '9 3.5 2.5 3.5';
  return '';
}

function shortSubjectName(subj) {
  const n = subj?.name || '未知';
  if (n === '高等数学') return '高数';
  if (n === '线性代数') return '线代';
  if (n === 'C语言') return 'C语言';
  return truncateLabel(n, 8);
}

/**
 * 挂载交互式知识图谱与完整列表替代视图。
 * @returns {{ dispose: () => void, isInteracting: () => boolean }}
 */
export function mountKnowledgeGraph(
  container,
  {
    effectiveState,
    cards = [],
    lookups,
    initialPrefs = {},
    onPrefsChange = () => {},
    onOpenNodeDetail = () => {},
    onNavigateToRecord = () => {},
    onJumpSection = () => {},
    onCreateNode = () => {},
    onStartPath = () => {}
  } = {}
) {
  let disposed = false;

  const prefs = {
    subjectId: initialPrefs.subjectId || '',
    textbookId: initialPrefs.textbookId || '',
    sectionId: initialPrefs.sectionId || '',
    query: initialPrefs.query || '',
    hops: Number(initialPrefs.hops) === 2 ? 2 : 1,
    scope: initialPrefs.scope === 'overview' ? 'overview' : 'neighborhood',
    layoutMode: initialPrefs.layoutMode === 'radial' ? 'radial' : 'layered',
    attentionOnly: Boolean(initialPrefs.attentionOnly),
    masteryLevel: MASTERY_LEVELS.includes(initialPrefs.masteryLevel) ? initialPrefs.masteryLevel : '',
    relationTypes: Array.isArray(initialPrefs.relationTypes) && initialPrefs.relationTypes.length
      ? initialPrefs.relationTypes.filter(t => REL_ORDER.includes(t))
      : [...REL_ORDER],
    displayMode: initialPrefs.displayMode === 'list' ? 'list' : 'canvas',
    focusNodeId: initialPrefs.focusNodeId || null,
    selectedNodeId: initialPrefs.selectedNodeId || null,
    listScope: initialPrefs.listScope === 'neighborhood' ? 'neighborhood' : 'all',
    listPage: Math.max(1, Number(initialPrefs.listPage) || 1)
  };

  let subgraph = null;
  let fullMasteryMap = null;
  let layout = null;
  const nodeOverrides = new Map(); // 节点临时拖拽偏移 { x, y }
  const viewportState = { tx: 0, ty: 0, scale: 1 };
  let interaction = null; // { kind: 'pan' | 'node', ... }
  let activeCleanupFns = [];

  function savePrefs() {
    onPrefsChange({ ...prefs, relationTypes: [...prefs.relationTypes] });
  }

  function recomputeModel() {
    const todayStr = today();
    fullMasteryMap = evaluateAllNodesMastery(effectiveState, cards, { todayStr });
    subgraph = buildGraphSubgraph(effectiveState, {
      cards,
      today: todayStr,
      subjectId: prefs.subjectId,
      textbookId: prefs.textbookId,
      sectionId: prefs.sectionId,
      relationTypes: prefs.relationTypes,
      query: prefs.query,
      hops: prefs.hops,
      scope: prefs.scope,
      attentionOnly: prefs.attentionOnly,
      masteryLevel: prefs.masteryLevel,
      focusNodeId: prefs.focusNodeId,
      maxNodes: GRAPH_LIMITS.maxNodes,
      maxEdges: GRAPH_LIMITS.maxEdges
    });

    if (subgraph.focusNodeId !== prefs.focusNodeId) {
      prefs.focusNodeId = subgraph.focusNodeId;
    }

    const availableIds = new Set(subgraph.allFilteredNodes.map(n => n.id));
    if (!prefs.selectedNodeId || !availableIds.has(prefs.selectedNodeId)) {
      prefs.selectedNodeId = subgraph.focusNodeId || subgraph.allFilteredNodes[0]?.id || null;
    }

    layout = computeGraphLayout(subgraph, { mode: prefs.layoutMode });
    // 清理不再当前画布的节点临时位置
    const canvasIds = new Set(subgraph.nodes.map(n => n.id));
    for (const key of nodeOverrides.keys()) {
      if (!canvasIds.has(key)) nodeOverrides.delete(key);
    }
    savePrefs();
  }

  function currentNodePos(nodeId) {
    return nodeOverrides.get(nodeId) || layout?.positions.get(nodeId) || null;
  }

  function applyViewportTransform(svgEl) {
    const vp = svgEl?.querySelector('#nk-graph-viewport');
    if (vp) {
      vp.setAttribute(
        'transform',
        `translate(${viewportState.tx.toFixed(2)}, ${viewportState.ty.toFixed(2)}) scale(${viewportState.scale.toFixed(4)})`
      );
    }
    const label = container.querySelector('#nk-graph-zoom-label');
    if (label) {
      label.textContent = `${Math.round(viewportState.scale * 100)}%`;
    }
  }

  function fitViewportToCanvas({ centerNodeId = null } = {}) {
    const stage = container.querySelector('.nk-graph-stage');
    const svgEl = container.querySelector('#nk-graph-svg');
    if (!stage || !svgEl || !layout || subgraph.nodes.length === 0) return;

    const sw = Math.max(300, stage.clientWidth || 860);
    const sh = Math.max(260, stage.clientHeight || 450);
    svgEl.setAttribute('viewBox', `0 0 ${sw} ${sh}`);

    if (centerNodeId) {
      const p = currentNodePos(centerNodeId);
      if (p) {
        viewportState.scale = Math.max(0.7, Math.min(1.15, viewportState.scale));
        viewportState.tx = sw / 2 - p.x * viewportState.scale;
        viewportState.ty = sh / 2 - p.y * viewportState.scale;
        applyViewportTransform(svgEl);
        return;
      }
    }

    // 按当前坐标或临时拖动后坐标求实时边界
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const n of subgraph.nodes) {
      const p = currentNodePos(n.id);
      if (!p) continue;
      minX = Math.min(minX, p.x - layout.nodeWidth / 2);
      maxX = Math.max(maxX, p.x + layout.nodeWidth / 2);
      minY = Math.min(minY, p.y - layout.nodeHeight / 2);
      maxY = Math.max(maxY, p.y + layout.nodeHeight / 2);
    }
    if (!Number.isFinite(minX)) return;

    const gw = Math.max(240, maxX - minX + 88);
    const gh = Math.max(180, maxY - minY + 80);
    const fitScale = Math.max(0.35, Math.min(1.15, Math.min(sw / gw, sh / gh)));
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;

    viewportState.scale = fitScale;
    viewportState.tx = sw / 2 - cx * fitScale;
    viewportState.ty = sh / 2 - cy * fitScale;
    applyViewportTransform(svgEl);
  }

  function renderInspectorHTML() {
    const selId = prefs.selectedNodeId;
    const item = subgraph.nodes.find(n => n.id === selId)
      || subgraph.allFilteredNodes.find(n => n.id === selId)
      || null;

    if (!item) {
      return `
        <div class="panel nk-graph-inspector" id="nk-graph-inspector">
          <div class="nk-panel-head"><h3>节点检查器</h3></div>
          <p class="muted" style="font-size:13px">当前筛选下未选中知识点。你可以在画布点击节点、通过键盘 Tab + Enter 切换，或在列表替代视图中选择任意条目查看详情。</p>
        </div>`;
    }

    const node = item.node;
    const subj = item.subject;
    const sig = item.signal;
    const m = item.mastery || fullMasteryMap?.get(node.id);
    const prereqCheck = evaluatePrerequisites(node.id, effectiveState, fullMasteryMap);
    const conns = deriveNodeConnections(effectiveState, node.id);

    const secMap = lookups?.secMap || new Map(effectiveState.textbookSections.map(s => [s.id, s]));
    const bookMap = lookups?.bookMap || new Map(effectiveState.textbooks.map(t => [t.id, t]));
    const activeNodeMap = lookups?.activeNodeMap || new Map(effectiveState.knowledgeNodes.map(n => [n.id, n]));
    const cardMap = new Map(cards.filter(c => !c.deleted).map(c => [c.id, c]));
    const linkedRows = effectiveState.recordKnowledgeLinks
      .filter(l => !l.deleted && l.nodeId === node.id)
      .map(l => ({ link: l, card: cardMap.get(l.recordId) }))
      .filter(x => x.card);

    const connGroup = (label, list, noteSuffix = '') => {
      if (!list.length) return '';
      return `
        <div class="nk-insp-group">
          <div class="nk-insp-group-title">${esc(label)} (${list.length})${noteSuffix ? ` <span class="nk-badge is-readonly">${esc(noteSuffix)}</span>` : ''}</div>
          <div class="nk-insp-links">
            ${list.slice(0, 8).map(rel => {
              const target = activeNodeMap.get(rel.nodeId);
              if (!target) return '';
              return `<button type="button" class="nk-mini-btn" data-insp-focus="${esc(target.id)}" title="以「${esc(target.name)}」为图谱中心">${esc(target.name)}</button>`;
            }).join('')}
            ${list.length > 8 ? `<span class="muted" style="font-size:11.5px">+ 另有 ${list.length - 8} 个</span>` : ''}
          </div>
        </div>`;
    };

    const sigBadgeClass = sig.level === 'attention' ? 'is-signal' : sig.level === 'linked' ? 'is-confirmed' : '';
    const mLevel = m.effective.level;
    const mMeta = m.effective.meta;
    const mSourceText = m.effective.source === 'manual' ? '手动设置' : '自动评估';

    return `
      <aside class="panel nk-graph-inspector" id="nk-graph-inspector" aria-label="选中知识点检查器">
        <div class="nk-panel-head">
          <h3>节点检查器</h3>
          <div class="nk-action-group">
            ${node.id !== prefs.focusNodeId ? `<button id="nk-insp-center" type="button" class="nk-mini-btn" data-insp-center="${esc(node.id)}">设为中心</button>` : '<span class="nk-badge is-signal">★ 当前中心</span>'}
            <button id="nk-insp-path" type="button" class="nk-mini-btn" data-insp-path="${esc(node.id)}">生成路径 ↗</button>
            <button id="nk-insp-detail" type="button" class="nk-mini-btn primary-mini" data-insp-detail="${esc(node.id)}">完整详情 ↗</button>
          </div>
        </div>

        <div>
          <div class="nk-item-top" style="margin-bottom:6px">
            <span class="nk-badge">${esc(subj?.name || '未知学科')}</span>
            <span class="nk-badge nk-mastery-badge is-${esc(mLevel)}">${esc(mMeta.symbol)} ${esc(mMeta.label)}</span>
            <span class="nk-badge ${sigBadgeClass}">${esc(sig.symbol)} ${esc(sig.label)}</span>
          </div>
          <h4 class="nk-insp-title">${esc(node.name)}</h4>
          <p class="muted" style="font-size:12.5px;margin:4px 0 0">${esc(node.description || lookups?.nodeContextText?.(node) || node.id)}</p>
        </div>

        <div class="nk-subbox">
          <h4>五级掌握状态与记录线索</h4>
          <div class="nk-item-top" style="margin-bottom:8px">
            <span class="nk-badge nk-mastery-badge is-${esc(mLevel)}">${esc(mMeta.symbol)} ${esc(mMeta.label)}</span>
            <span class="nk-badge">${esc(mSourceText)}</span>
            <span class="nk-badge ${m.auto.evidenceStatus === 'insufficient' ? 'is-pending' : ''}">${esc(m.auto.evidenceMeta.label)}</span>
          </div>
          ${m.hasConflict ? `<div class="hint warning" style="margin:6px 0;font-size:12px">${esc(m.conflictMessage)}</div>` : ''}
          <p class="muted" style="font-size:12.5px;line-height:1.5">${esc(m.auto.reasons[0] || sig.reason)}</p>
          <p class="muted" style="font-size:12px;margin-top:6px">
            前置检查：${prereqCheck.all.length ? `共 ${prereqCheck.all.length} 项（直接 ${prereqCheck.direct.length} 项），建议关注 ${prereqCheck.attentionCount} 项` : '无前置依赖（prerequisite）'}
          </p>
          <div class="nk-insp-metrics">
            <span>正式错题 ${sig.stats.formalMistakes}</span>
            <span>知识盲区 ${sig.stats.knowledgeGaps}</span>
            <span>到期可复习 ${sig.stats.dueReviewCount}</span>
            <span>待整理 ${sig.stats.pendingCount}</span>
          </div>
          <div class="button-row" style="margin-top:8px">
            <button type="button" class="nk-mini-btn" data-insp-detail="${esc(node.id)}">前往详情调整状态 / 检查前置 ↗</button>
          </div>
        </div>

        <div class="nk-subbox">
          <h4>教材章节映射 (${conns.mappings.length})</h4>
          ${conns.mappings.length ? conns.mappings.map(m => {
            const sec = secMap.get(m.sectionId);
            const tb = sec ? bookMap.get(sec.textbookId) : null;
            if (!sec || !tb) return '';
            return `<div class="nk-row">
              <div class="nk-row-main">
                <strong>${esc(tb.name)}</strong>
                <small>${sec.code ? esc(sec.code) + ' ' : ''}${esc(sec.name)} · ${tb.verification === 'confirmed' ? '已核对' : '目录待核对'}</small>
              </div>
              <button type="button" class="nk-mini-btn" data-insp-section="${esc(sec.id)}">前往</button>
            </div>`;
          }).join('') : '<p class="muted" style="font-size:12.5px">尚未映射教材章节。</p>'}
        </div>

        <div class="nk-subbox">
          <h4>直接关系（点击节点定焦）</h4>
          ${connGroup('前置知识', conns.prerequisites)}
          ${connGroup('后续知识 (follows)', conns.follows, '只读派生')}
          ${connGroup('上级包含', conns.parents, 'contains')}
          ${connGroup('下级包含', conns.children, 'contains')}
          ${connGroup('相关知识', conns.related)}
          ${connGroup('应用关系', [...conns.appliesTo, ...conns.appliedFrom], 'applies_to')}
          ${!conns.prerequisites.length && !conns.follows.length && !conns.parents.length && !conns.children.length && !conns.related.length && !conns.appliesTo.length && !conns.appliedFrom.length
            ? '<p class="muted" style="font-size:12.5px">暂无活跃知识关系。</p>'
            : ''}
        </div>

        <div class="nk-subbox">
          <h4>关联学习记录 (${linkedRows.length})</h4>
          ${linkedRows.slice(0, 5).map(({ card }) => `
            <div class="nk-row">
              <div class="nk-row-main">
                <strong>${esc(studyTitle(card))}</strong>
                <small>${esc(card.subject)} · ${esc(RECORD_TYPES[card.recordType] || card.recordType)}</small>
              </div>
              <button type="button" class="nk-mini-btn" data-insp-record="${esc(card.id)}">查看</button>
            </div>
          `).join('') || '<p class="muted" style="font-size:12.5px">尚未关联学习记录。</p>'}
          ${linkedRows.length > 5 ? `<button type="button" class="nk-mini-btn" style="margin-top:8px" data-insp-detail="${esc(node.id)}">查看全部 ${linkedRows.length} 条记录 ↗</button>` : ''}
        </div>
      </aside>`;
  }

  function renderCanvasSectionHTML() {
    const sw = 860;
    const sh = 450;
    const edgeHTML = subgraph.edges.map(e => {
      const fPos = currentNodePos(e.fromId);
      const tPos = currentNodePos(e.toId);
      if (!fPos || !tPos) return '';
      const geom = buildEdgePath(
        { x: fPos.x, y: fPos.y, width: layout.nodeWidth, height: layout.nodeHeight },
        { x: tPos.x, y: tPos.y, width: layout.nodeWidth, height: layout.nodeHeight },
        e.parallelIndex,
        e.parallelCount
      );
      const markerEndAttr = e.meta.markerEnd ? `marker-end="url(#nk-${e.meta.markerEnd})"` : '';
      const markerStartAttr = e.meta.markerStart ? `marker-start="url(#nk-${e.meta.markerStart})"` : '';
      const dash = edgeDashArray(e.type);
      const dashAttr = dash ? `stroke-dasharray="${dash}"` : '';
      const isHighlight = prefs.selectedNodeId && (e.fromId === prefs.selectedNodeId || e.toId === prefs.selectedNodeId);

      return `<g class="nk-gedge nk-gedge--${esc(e.type)} ${isHighlight ? 'is-highlight' : ''}"
        data-edge-id="${esc(e.id)}"
        data-edge-type="${esc(e.type)}"
        data-from-id="${esc(e.fromId)}"
        data-to-id="${esc(e.toId)}"
        data-directed="${e.meta.directed ? 'true' : 'false'}">
        <path class="nk-gedge-hit" d="${geom.d}" fill="none" stroke="transparent" stroke-width="14"/>
        <path class="nk-gedge-line" d="${geom.d}" fill="none" ${dashAttr} ${markerEndAttr} ${markerStartAttr}/>
        <g class="nk-gedge-label" transform="translate(${geom.labelX.toFixed(1)}, ${geom.labelY.toFixed(1)})">
          <rect class="nk-gedge-tag-bg" x="-28" y="-10" width="56" height="19" rx="3"/>
          <text class="nk-gedge-tag" x="0" y="3" text-anchor="middle">${esc(e.meta.shortLabel)}</text>
        </g>
      </g>`;
    }).join('');

    const nodeHTML = subgraph.nodes.map(item => {
      const p = currentNodePos(item.id);
      if (!p) return '';
      const w = layout.nodeWidth;
      const h = layout.nodeHeight;
      const left = p.x - w / 2;
      const top = p.y - h / 2;
      const isSelected = item.id === prefs.selectedNodeId;
      const color = subjectColorToken(item.node.subjectId);
      const prefix = item.isFocus ? '★ ' : '';
      const m = item.mastery || fullMasteryMap?.get(item.id);
      const mLevel = m.effective.level;
      const mMeta = m.effective.meta;
      const mSource = m.effective.source;
      const manualTag = mSource === 'manual' ? '·手' : '';
      const metaText = `${prefix}${mMeta.symbol} ${mMeta.label}${manualTag} · ${shortSubjectName(item.subject)}`;
      const titleText = truncateLabel(item.node.name, 22);
      const footText = `前置${item.inDegree} · 出边${item.outDegree} · 教材${item.mappingCount} · 记录${item.signal.stats.totalActiveLinks}`;
      const classes = [
        'nk-gnode',
        isSelected ? 'is-selected' : '',
        item.isFocus ? 'is-focus' : '',
        item.isMatched ? 'is-matched' : '',
        `is-signal-${item.signal.level}`,
        `is-mastery-${mLevel}`
      ].filter(Boolean).join(' ');

      return `<g class="${classes}"
        data-graph-node-id="${esc(item.id)}"
        data-signal-level="${esc(item.signal.level)}"
        data-mastery-level="${esc(mLevel)}"
        data-mastery-source="${esc(mSource)}"
        data-subject-id="${esc(item.node.subjectId)}"
        tabindex="0"
        role="button"
        aria-pressed="${isSelected ? 'true' : 'false'}"
        aria-label="${esc(item.node.name)}，${esc(mMeta.label)}（${mSource === 'manual' ? '手动' : '自动'}），${esc(item.subject?.name || '')}"
        transform="translate(${left.toFixed(1)}, ${top.toFixed(1)})">
        <title>${esc(item.node.name)}（${esc(mMeta.label)} · ${esc(lookups?.nodeContextText?.(item.node) || item.id)}）</title>
        <rect class="nk-gnode-shadow" x="3" y="3" width="${w}" height="${h}" rx="4"/>
        <rect class="nk-gnode-box" x="0" y="0" width="${w}" height="${h}" rx="4"/>
        <rect class="nk-gnode-accent" x="0" y="0" width="5" height="${h}" rx="2" style="fill:${color}"/>
        <text class="nk-gnode-meta" x="14" y="19">${esc(truncateLabel(metaText, 30))}</text>
        <text class="nk-gnode-title" x="14" y="42">${esc(titleText)}</text>
        <text class="nk-gnode-foot" x="14" y="59">${esc(footText)}</text>
      </g>`;
    }).join('');

    return `
      <div class="panel nk-graph-canvas-wrap">
        <div class="nk-graph-hud">
          <div class="nk-graph-hud-left">
            <span class="nk-badge">${prefs.layoutMode === 'radial' ? '焦点放射布局' : '分层流向布局'}</span>
            <span class="nk-badge" id="nk-graph-zoom-label">${Math.round(viewportState.scale * 100)}%</span>
            <span class="muted" style="font-size:12px">拖动空白平移 · 滚轮缩放 · 拖动节点调位 · 双击设为中心</span>
          </div>
          <div class="nk-action-group">
            <button id="nk-graph-zoom-out" type="button" class="nk-mini-btn" title="缩小 (-)">－</button>
            <button id="nk-graph-zoom-in" type="button" class="nk-mini-btn" title="放大 (+)">＋</button>
            <button id="nk-graph-fit" type="button" class="nk-mini-btn" title="适应画布 (0)">适应画布</button>
            <button id="nk-graph-center" type="button" class="nk-mini-btn" title="居中当前焦点">居中焦点</button>
            <button id="nk-graph-reset" type="button" class="nk-mini-btn">重置</button>
          </div>
        </div>
        <div class="nk-graph-stage" tabindex="0" aria-label="知识图谱交互画布，可用方向键平移，加减号缩放，0适应画布">
          ${subgraph.nodes.length ? `
            <svg id="nk-graph-svg" viewBox="0 0 ${sw} ${sh}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="知识关系图谱画布">
              <defs>
                <pattern id="nk-grid-pat" width="32" height="32" patternUnits="userSpaceOnUse">
                  <path d="M 32 0 L 0 0 0 32" fill="none" stroke="var(--grid-line)" stroke-width="1"/>
                </pattern>
                <marker id="nk-arrow-solid" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto">
                  <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="var(--line-strong)"/>
                </marker>
                <marker id="nk-arrow-hollow" viewBox="0 0 12 10" refX="10" refY="5" markerWidth="8" markerHeight="7" orient="auto">
                  <path d="M 1 1.5 L 10.5 5 L 1 8.5 z" fill="var(--surface-solid)" stroke="var(--accent)" stroke-width="1.5"/>
                </marker>
                <marker id="nk-diamond" viewBox="0 0 12 10" refX="2" refY="5" markerWidth="8" markerHeight="7" orient="auto">
                  <path d="M 1 5 L 6 1.5 L 11 5 L 6 8.5 z" fill="var(--c-algebra)"/>
                </marker>
              </defs>
              <rect class="nk-graph-bg-hit" x="-10000" y="-10000" width="20000" height="20000" fill="url(#nk-grid-pat)"/>
              <g id="nk-graph-viewport" transform="translate(${viewportState.tx.toFixed(2)}, ${viewportState.ty.toFixed(2)}) scale(${viewportState.scale.toFixed(4)})">
                <g class="nk-gedges">${edgeHTML}</g>
                <g class="nk-gnodes">${nodeHTML}</g>
              </g>
            </svg>
          ` : renderEmptyStageHTML()}
        </div>
        <div class="nk-graph-legend" id="nk-graph-legend">
          <div class="nk-legend-row">
            <span class="nk-legend-item"><svg width="34" height="12"><line x1="2" y1="6" x2="26" y2="6" stroke="var(--line-strong)" stroke-width="2"/><polygon points="24,2 32,6 24,10" fill="var(--line-strong)"/></svg>前置知识（实线箭头 · 反向展示为只读 follows）</span>
            <span class="nk-legend-item"><svg width="34" height="12"><polygon points="2,6 6,2 10,6 6,10" fill="var(--c-algebra)"/><line x1="10" y1="6" x2="26" y2="6" stroke="var(--c-algebra)" stroke-width="2" stroke-dasharray="5 3"/><polygon points="25,2 32,6 25,10" fill="var(--c-algebra)"/></svg>包含层级（双虚线菱形）</span>
            <span class="nk-legend-item"><svg width="34" height="12"><line x1="2" y1="6" x2="32" y2="6" stroke="var(--text-3)" stroke-width="2" stroke-dasharray="2 4"/></svg>相关知识（无方向）</span>
            <span class="nk-legend-item"><svg width="34" height="12"><line x1="2" y1="6" x2="24" y2="6" stroke="var(--accent)" stroke-width="2" stroke-dasharray="8 3 2 3"/><polygon points="24,2.5 32,6 24,9.5" fill="var(--surface-solid)" stroke="var(--accent)" stroke-width="1.3"/></svg>应用关系</span>
          </div>
          <div class="nk-legend-row">
            <span>★ 当前焦点中心</span>
            <span class="nk-badge nk-mastery-badge is-unlearned">○ 未学习</span>
            <span class="nk-badge nk-mastery-badge is-learning">◔ 学习中</span>
            <span class="nk-badge nk-mastery-badge is-needs_review">▲ 待巩固</span>
            <span class="nk-badge nk-mastery-badge is-basic">◑ 基本掌握</span>
            <span class="nk-badge nk-mastery-badge is-proficient">● 熟练掌握</span>
            <span class="muted">含「·手」为手动设置；待整理与第18题不触发待巩固告警。</span>
          </div>
        </div>
      </div>`;
  }

  function renderEmptyStageHTML() {
    const hasAnyNodes = effectiveState.knowledgeNodes.length > 0;
    if (!hasAnyNodes) {
      return `<div class="empty" style="margin:24px">
        <h3>尚未创建知识点，图谱当前为空白</h3>
        <p>请先在「逻辑知识视图」或「教材体系视图」创建知识点与关系（未提供真实教材前不预设假节点）。</p>
        <div class="button-row" style="justify-content:center">
          <button id="nk-graph-empty-create" type="button" class="primary">＋ 前往新建知识点</button>
        </div>
      </div>`;
    }
    return `<div class="empty" style="margin:24px">
      <h3>当前筛选条件下暂无可展示的图谱节点</h3>
      <p>可以调整学科、教材、薄弱筛选开关或搜索词后重新查看。</p>
      <div class="button-row" style="justify-content:center">
        <button id="nk-graph-clear-filters" type="button" class="secondary">重置筛选条件</button>
      </div>
    </div>`;
  }

  function renderListFallbackHTML() {
    const listPool = prefs.listScope === 'neighborhood' ? subgraph.nodes : subgraph.allFilteredNodes;
    const totalPages = Math.max(1, Math.ceil(listPool.length / LIST_PAGE_SIZE));
    prefs.listPage = Math.max(1, Math.min(prefs.listPage, totalPages));
    const start = (prefs.listPage - 1) * LIST_PAGE_SIZE;
    const pagedNodes = listPool.slice(start, start + LIST_PAGE_SIZE);
    const activeNodeMap = lookups?.activeNodeMap || new Map(effectiveState.knowledgeNodes.map(n => [n.id, n]));

    return `
      <div class="panel nk-graph-list-fallback" id="nk-graph-list-fallback">
        <div class="nk-panel-head">
          <h3>列表替代视图 · 完整无截断数据 (${listPool.length} 节点 / ${subgraph.allFilteredEdges.length} 关系)</h3>
          <div class="nk-action-group">
            <button id="nk-list-scope-all" type="button" class="nk-mini-btn ${prefs.listScope === 'all' ? 'primary-mini' : ''}">全部筛选节点 (${subgraph.allFilteredNodes.length})</button>
            <button id="nk-list-scope-nb" type="button" class="nk-mini-btn ${prefs.listScope === 'neighborhood' ? 'primary-mini' : ''}">当前邻域 (${subgraph.nodes.length})</button>
          </div>
        </div>
        <p class="muted" style="font-size:12.5px;margin-bottom:10px">
          替代视图与图谱共享相同筛选条件，支持完整键盘操作及超 50 节点全量浏览；其中 <code>follows</code>（后续知识）均按前置入边只读派生展示，绝不双写。
        </p>

        <div class="nk-list">
          ${pagedNodes.map(item => {
            const isSel = item.id === prefs.selectedNodeId;
            const m = item.mastery || fullMasteryMap?.get(item.id);
            const mMeta = m.effective.meta;
            return `<div class="nk-row ${isSel ? 'selected' : ''}" style="${isSel ? 'border-color:var(--signal);box-shadow:2px 2px 0 var(--signal)' : ''}">
              <div class="nk-row-main">
                <strong>${esc(item.node.name)} <span class="nk-badge nk-mastery-badge is-${esc(m.effective.level)}">${esc(mMeta.symbol)} ${esc(mMeta.label)}</span> <span class="nk-badge">${esc(item.signal.symbol)} ${esc(item.signal.label)}</span> <span class="nk-badge">${esc(item.subject?.name || '')}</span></strong>
                <small>${esc(lookups?.nodeContextText?.(item.node) || item.id)} · 出边${item.outDegree} · 入边${item.inDegree} · 记录${item.signal.stats.totalActiveLinks}</small>
                <small>${esc(m.auto.reasons[0] || item.signal.reason)}</small>
              </div>
              <div class="nk-action-group">
                <button type="button" class="nk-mini-btn" data-list-select="${esc(item.id)}">检查</button>
                <button type="button" class="nk-mini-btn" data-list-focus-canvas="${esc(item.id)}">图谱定焦</button>
                <button type="button" class="nk-mini-btn primary-mini" data-list-detail="${esc(item.id)}">详情 ↗</button>
              </div>
            </div>`;
          }).join('') || '<p class="muted">当前筛选条件下暂无符合条件的知识点。</p>'}
        </div>

        ${totalPages > 1 ? `
          <div class="nk-pagination">
            <button id="nk-graph-list-prev" type="button" class="nk-mini-btn" ${prefs.listPage <= 1 ? 'disabled' : ''}>上一页</button>
            <span>共 ${listPool.length} 条 · 第 ${prefs.listPage} / ${totalPages} 页（每页 ${LIST_PAGE_SIZE} 条）</span>
            <button id="nk-graph-list-next" type="button" class="nk-mini-btn" ${prefs.listPage >= totalPages ? 'disabled' : ''}>下一页</button>
          </div>` : ''}

        <div class="nk-subbox" style="margin-top:14px">
          <h4>当前筛选关系清单 (${subgraph.allFilteredEdges.length})</h4>
          <div class="nk-list">
            ${subgraph.allFilteredEdges.slice(0, 120).map(e => {
              const fromNode = activeNodeMap.get(e.fromId);
              const toNode = activeNodeMap.get(e.toId);
              if (!fromNode || !toNode) return '';
              const dirSym = e.meta.directed ? '→' : '↔';
              const derivedHint = e.type === 'prerequisite' ? `（派生 follows：${toNode.name} ← ${fromNode.name}）` : '';
              return `<div class="nk-row">
                <div class="nk-row-main">
                  <strong>[${esc(e.meta.label)}] ${esc(fromNode.name)} ${dirSym} ${esc(toNode.name)}</strong>
                  <small>${esc(e.meta.description)}${e.note ? ' · 备注：' + esc(e.note) : ''}${esc(derivedHint)}</small>
                </div>
                <button type="button" class="nk-mini-btn" data-list-focus-canvas="${esc(fromNode.id)}">定位起点</button>
              </div>`;
            }).join('') || '<p class="muted" style="font-size:12.5px">当前筛选下无关系边。</p>'}
            ${subgraph.allFilteredEdges.length > 120 ? `<p class="muted" style="font-size:12px">已列出前 120 条关系（共 ${subgraph.allFilteredEdges.length} 条）；请用上方搜索或学科缩小范围。</p>` : ''}
          </div>
        </div>
      </div>`;
  }

  function render(focusSelector = null) {
    if (disposed) return;
    cleanupListeners();
    recomputeModel();

    const subjects = effectiveState.subjects
      .filter(s => !s.deleted)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'zh-CN'));
    const textbooks = effectiveState.textbooks
      .filter(t => !t.deleted && (!prefs.subjectId || t.subjectId === prefs.subjectId))
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'zh-CN'));

    // 供焦点下拉框显示的活跃节点（超出 250 时优先保留已选中与筛选内）
    const focusOptionsPool = subgraph.allFilteredNodes.length ? subgraph.allFilteredNodes : [];
    const focusList = focusOptionsPool.slice(0, 200);
    if (prefs.focusNodeId && !focusList.some(x => x.id === prefs.focusNodeId)) {
      const sel = focusOptionsPool.find(x => x.id === prefs.focusNodeId);
      if (sel) focusList.unshift(sel);
    }

    const truncNotice = (subgraph.truncated.nodes || subgraph.truncated.edges)
      ? `<span class="nk-badge is-pending">画布受 ${GRAPH_LIMITS.maxNodes} 节点 / ${GRAPH_LIMITS.maxEdges} 边上限保护（当前显示 ${subgraph.truncated.shownNodes}/${subgraph.truncated.totalNodes} 节点、${subgraph.truncated.shownEdges}/${subgraph.truncated.totalEdges} 边）</span> <button type="button" class="nk-mini-btn primary-mini" data-switch-list-all="1">在列表替代视图查看全部 ${subgraph.allFilteredNodes.length} 条 →</button>`
      : `<span class="muted">当前展示 ${subgraph.nodes.length} 节点 / ${subgraph.edges.length} 条关系（筛选匹配共 ${subgraph.allFilteredNodes.length} 节点 · 画布上限 ${GRAPH_LIMITS.maxNodes} 节点/${GRAPH_LIMITS.maxEdges} 边）</span>`;

    container.innerHTML = `
      <div class="nk-graph-toolbar" role="region" aria-label="知识图谱筛选与模式控制">
        <label>学科
          <select id="nk-graph-subject">
            <option value="">全部学科</option>
            ${subjects.map(s => `<option value="${esc(s.id)}" ${prefs.subjectId === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
          </select>
        </label>
        <label>教材
          <select id="nk-graph-textbook">
            <option value="">全部教材</option>
            ${textbooks.map(t => `<option value="${esc(t.id)}" ${prefs.textbookId === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}
          </select>
        </label>
        <label>掌握
          <select id="nk-graph-mastery">
            <option value="">全部掌握状态</option>
            ${MASTERY_LEVELS.map(lv => `<option value="${esc(lv)}" ${prefs.masteryLevel === lv ? 'selected' : ''}>${esc(MASTERY_META[lv].symbol)} ${esc(MASTERY_META[lv].label)}</option>`).join('')}
          </select>
        </label>
        <input id="nk-graph-search" type="search" value="${esc(prefs.query)}" placeholder="搜索名称/公式/ID（高亮定位）…" aria-label="图谱搜索知识点">
        <label>中心焦点
          <select id="nk-graph-focus" ${focusList.length ? '' : 'disabled'}>
            ${focusList.map(n => `<option value="${esc(n.id)}" ${n.id === prefs.focusNodeId ? 'selected' : ''}>${esc(truncateLabel(n.node.name, 20))}（${esc((n.mastery?.effective.meta || n.signal).symbol)}）</option>`).join('') || '<option value="">暂无节点</option>'}
          </select>
        </label>
        <label>范围
          <select id="nk-graph-scope">
            <option value="neighborhood" ${prefs.scope === 'neighborhood' ? 'selected' : ''}>中心邻域</option>
            <option value="overview" ${prefs.scope === 'overview' ? 'selected' : ''}>筛选总览</option>
          </select>
        </label>
        <label>跳数
          <select id="nk-graph-hops" ${prefs.scope === 'overview' ? 'disabled' : ''}>
            <option value="1" ${prefs.hops === 1 ? 'selected' : ''}>1 跳（直连）</option>
            <option value="2" ${prefs.hops === 2 ? 'selected' : ''}>2 跳（扩展）</option>
          </select>
        </label>
        <label>布局
          <select id="nk-graph-layout">
            <option value="layered" ${prefs.layoutMode === 'layered' ? 'selected' : ''}>分层流向</option>
            <option value="radial" ${prefs.layoutMode === 'radial' ? 'selected' : ''}>焦点放射</option>
          </select>
        </label>

        <div class="nk-graph-rel-checks" role="group" aria-label="关系类型筛选">
          ${REL_ORDER.map(t => {
            const m = RELATION_STYLE_META[t];
            const on = prefs.relationTypes.includes(t);
            return `<label class="check-label nk-rel-chip"><input type="checkbox" data-graph-rel="${esc(t)}" ${on ? 'checked' : ''}><span>${esc(m.label)}</span></label>`;
          }).join('')}
          <label class="check-label nk-rel-chip nk-weak-chip"><input id="nk-graph-attention-only" type="checkbox" ${prefs.attentionOnly ? 'checked' : ''}><span>▲ 仅聚焦薄弱线索</span></label>
        </div>

        <div class="nk-graph-mode-switch">
          <button id="nk-graph-mode-canvas" type="button" class="nk-mini-btn ${prefs.displayMode === 'canvas' ? 'primary-mini' : ''}" aria-pressed="${prefs.displayMode === 'canvas'}">交互图谱</button>
          <button id="nk-graph-mode-list" type="button" class="nk-mini-btn ${prefs.displayMode === 'list' ? 'primary-mini' : ''}" aria-pressed="${prefs.displayMode === 'list'}">列表替代视图</button>
        </div>
      </div>

      <div class="nk-graph-status" id="nk-graph-status" role="status">${truncNotice}</div>

      <div class="nk-graph-main">
        <div class="nk-graph-primary">
          ${prefs.displayMode === 'canvas' ? renderCanvasSectionHTML() : renderListFallbackHTML()}
        </div>
        ${renderInspectorHTML()}
      </div>`;

    if (prefs.displayMode === 'canvas' && subgraph.nodes.length) {
      fitViewportToCanvas();
      wireCanvasInteractions();
    }
    wireToolbarAndFallbackEvents();

    if (focusSelector) {
      requestAnimationFrame(() => {
        if (disposed) return;
        const t = container.querySelector(focusSelector);
        if (t) t.focus({ preventScroll: false });
      });
    }
  }

  function updateInspectorAndSelectionInPlace(nextNodeId) {
    prefs.selectedNodeId = nextNodeId;
    savePrefs();

    const svgEl = container.querySelector('#nk-graph-svg');
    if (svgEl) {
      svgEl.querySelectorAll('.nk-gnode').forEach(el => {
        const on = el.dataset.graphNodeId === nextNodeId;
        el.classList.toggle('is-selected', on);
        el.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      svgEl.querySelectorAll('.nk-gedge').forEach(el => {
        const on = el.dataset.fromId === nextNodeId || el.dataset.toId === nextNodeId;
        el.classList.toggle('is-highlight', on);
      });
    }

    const oldInsp = container.querySelector('#nk-graph-inspector');
    if (oldInsp) {
      const tmp = document.createElement('div');
      tmp.innerHTML = renderInspectorHTML().trim();
      const nextInsp = tmp.firstElementChild;
      oldInsp.replaceWith(nextInsp);
      wireInspectorEvents();
    }
  }

  function refreshEdgeDomForNode(svgEl, movedNodeId) {
    if (!svgEl || !subgraph || !layout) return;
    for (const e of subgraph.edges) {
      if (e.fromId !== movedNodeId && e.toId !== movedNodeId) continue;
      const g = svgEl.querySelector(`.nk-gedge[data-edge-id="${CSS.escape(e.id)}"]`);
      if (!g) continue;
      const fPos = currentNodePos(e.fromId);
      const tPos = currentNodePos(e.toId);
      if (!fPos || !tPos) continue;
      const geom = buildEdgePath(
        { x: fPos.x, y: fPos.y, width: layout.nodeWidth, height: layout.nodeHeight },
        { x: tPos.x, y: tPos.y, width: layout.nodeWidth, height: layout.nodeHeight },
        e.parallelIndex,
        e.parallelCount
      );
      g.querySelector('.nk-gedge-hit')?.setAttribute('d', geom.d);
      g.querySelector('.nk-gedge-line')?.setAttribute('d', geom.d);
      const lbl = g.querySelector('.nk-gedge-label');
      if (lbl) lbl.setAttribute('transform', `translate(${geom.labelX.toFixed(1)}, ${geom.labelY.toFixed(1)})`);
    }
  }

  function wireCanvasInteractions() {
    const stage = container.querySelector('.nk-graph-stage');
    const svgEl = container.querySelector('#nk-graph-svg');
    if (!stage || !svgEl) return;

    const toSvgUnits = (dxPx, dyPx) => {
      const rect = svgEl.getBoundingClientRect();
      const vb = svgEl.viewBox.baseVal;
      const sx = vb.width / Math.max(1, rect.width);
      const sy = vb.height / Math.max(1, rect.height);
      const factor = Math.max(sx, sy);
      return { dx: dxPx * factor, dy: dyPx * factor };
    };

    const clientToSvgCoord = (clientX, clientY) => {
      const rect = svgEl.getBoundingClientRect();
      const vb = svgEl.viewBox.baseVal;
      const scaleX = rect.width / vb.width;
      const scaleY = rect.height / vb.height;
      const uniform = Math.min(scaleX, scaleY);
      const offsetX = (rect.width - vb.width * uniform) / 2;
      const offsetY = (rect.height - vb.height * uniform) / 2;
      return {
        x: (clientX - rect.left - offsetX) / Math.max(1e-6, uniform),
        y: (clientY - rect.top - offsetY) / Math.max(1e-6, uniform)
      };
    };

    const zoomAroundSvgPoint = (nextScale, svgPt) => {
      const clamped = Math.max(0.35, Math.min(2.2, nextScale));
      const worldX = (svgPt.x - viewportState.tx) / viewportState.scale;
      const worldY = (svgPt.y - viewportState.ty) / viewportState.scale;
      viewportState.scale = clamped;
      viewportState.tx = svgPt.x - worldX * clamped;
      viewportState.ty = svgPt.y - worldY * clamped;
      applyViewportTransform(svgEl);
    };

    // 滚轮以指针坐标为中心缩放
    const onWheel = e => {
      e.preventDefault();
      const pt = clientToSvgCoord(e.clientX, e.clientY);
      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      zoomAroundSvgPoint(viewportState.scale * factor, pt);
    };
    svgEl.addEventListener('wheel', onWheel, { passive: false });

    // 节点悬浮高亮 1 跳邻接边
    svgEl.querySelectorAll('.nk-gnode').forEach(nodeEl => {
      const nid = nodeEl.dataset.graphNodeId;
      nodeEl.addEventListener('pointerenter', () => {
        svgEl.querySelectorAll('.nk-gedge').forEach(ed => {
          if (ed.dataset.fromId === nid || ed.dataset.toId === nid) ed.classList.add('is-hover');
        });
      });
      nodeEl.addEventListener('pointerleave', () => {
        svgEl.querySelectorAll('.nk-gedge.is-hover').forEach(ed => ed.classList.remove('is-hover'));
      });
      nodeEl.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          updateInspectorAndSelectionInPlace(nid);
        }
      });
      nodeEl.addEventListener('dblclick', e => {
        e.stopPropagation();
        prefs.focusNodeId = nid;
        prefs.selectedNodeId = nid;
        nodeOverrides.clear();
        render();
      });
    });

    const svgCenter = () => ({
      x: (svgEl.viewBox.baseVal.width || 860) / 2,
      y: (svgEl.viewBox.baseVal.height || 450) / 2
    });

    // Pointer 拖拽（空白区平移 / 节点区拖节点调位）
    const onPointerDown = e => {
      if (e.button !== 0) return;
      e.preventDefault();
      stage.focus({ preventScroll: true });
      const nodeEl = e.target.closest('.nk-gnode');
      if (nodeEl) {
        const nid = nodeEl.dataset.graphNodeId;
        const pos = currentNodePos(nid);
        if (!pos) return;
        interaction = {
          kind: 'node',
          nodeId: nid,
          nodeEl,
          startClientX: e.clientX,
          startClientY: e.clientY,
          startWorldX: pos.x,
          startWorldY: pos.y,
          moved: false
        };
      } else {
        interaction = {
          kind: 'pan',
          startClientX: e.clientX,
          startClientY: e.clientY,
          startTx: viewportState.tx,
          startTy: viewportState.ty,
          moved: false
        };
        stage.classList.add('is-panning');
      }
    };

    const onPointerMove = e => {
      if (!interaction) return;
      const dxPx = e.clientX - interaction.startClientX;
      const dyPx = e.clientY - interaction.startClientY;
      if (!interaction.moved && Math.hypot(dxPx, dyPx) < 4) return;
      interaction.moved = true;

      const { dx, dy } = toSvgUnits(dxPx, dyPx);
      if (interaction.kind === 'pan') {
        viewportState.tx = interaction.startTx + dx;
        viewportState.ty = interaction.startTy + dy;
        applyViewportTransform(svgEl);
      } else if (interaction.kind === 'node') {
        const nextX = interaction.startWorldX + dx / viewportState.scale;
        const nextY = interaction.startWorldY + dy / viewportState.scale;
        nodeOverrides.set(interaction.nodeId, { x: nextX, y: nextY });
        const left = nextX - layout.nodeWidth / 2;
        const top = nextY - layout.nodeHeight / 2;
        interaction.nodeEl.setAttribute('transform', `translate(${left.toFixed(1)}, ${top.toFixed(1)})`);
        refreshEdgeDomForNode(svgEl, interaction.nodeId);
      }
    };

    const onPointerUp = () => {
      if (!interaction) return;
      const finished = interaction;
      interaction = null;
      stage.classList.remove('is-panning');
      if (finished.kind === 'node' && !finished.moved) {
        updateInspectorAndSelectionInPlace(finished.nodeId);
      }
    };

    svgEl.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);

    // 舞台键盘操作：方向键平移，+/=放大，-缩小，0 适应画布
    const onStageKeyDown = e => {
      if (e.target !== stage) return;
      const vbCenter = svgCenter();
      if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        zoomAroundSvgPoint(viewportState.scale * 1.15, vbCenter);
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        zoomAroundSvgPoint(viewportState.scale * 0.87, vbCenter);
      } else if (e.key === '0') {
        e.preventDefault();
        fitViewportToCanvas();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        viewportState.tx += 40;
        applyViewportTransform(svgEl);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        viewportState.tx -= 40;
        applyViewportTransform(svgEl);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        viewportState.ty += 40;
        applyViewportTransform(svgEl);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        viewportState.ty -= 40;
        applyViewportTransform(svgEl);
      }
    };
    stage.addEventListener('keydown', onStageKeyDown);

    // HUD 按钮
    container.querySelector('#nk-graph-zoom-in')?.addEventListener('click', () => {
      zoomAroundSvgPoint(viewportState.scale * 1.18, svgCenter());
    });
    container.querySelector('#nk-graph-zoom-out')?.addEventListener('click', () => {
      zoomAroundSvgPoint(viewportState.scale * 0.85, svgCenter());
    });
    container.querySelector('#nk-graph-fit')?.addEventListener('click', () => {
      fitViewportToCanvas();
    });
    container.querySelector('#nk-graph-center')?.addEventListener('click', () => {
      fitViewportToCanvas({ centerNodeId: prefs.focusNodeId });
    });
    container.querySelector('#nk-graph-reset')?.addEventListener('click', () => {
      nodeOverrides.clear();
      render();
    });

    activeCleanupFns.push(() => {
      svgEl.removeEventListener('wheel', onWheel);
      svgEl.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      stage.removeEventListener('keydown', onStageKeyDown);
    });
  }

  function wireInspectorEvents() {
    container.querySelectorAll('[data-insp-focus], [data-insp-center]').forEach(btn => {
      btn.onclick = () => {
        const nid = btn.dataset.inspFocus || btn.dataset.inspCenter;
        if (!nid) return;
        prefs.focusNodeId = nid;
        prefs.selectedNodeId = nid;
        nodeOverrides.clear();
        render();
      };
    });
    container.querySelectorAll('[data-insp-detail]').forEach(btn => {
      btn.onclick = () => onOpenNodeDetail(btn.dataset.inspDetail);
    });
    container.querySelectorAll('[data-insp-path]').forEach(btn => {
      btn.onclick = () => onStartPath(btn.dataset.inspPath);
    });
    container.querySelectorAll('[data-insp-section]').forEach(btn => {
      btn.onclick = () => onJumpSection(btn.dataset.inspSection);
    });
    container.querySelectorAll('[data-insp-record]').forEach(btn => {
      btn.onclick = () => onNavigateToRecord(btn.dataset.inspRecord, false);
    });
  }

  function wireToolbarAndFallbackEvents() {
    wireInspectorEvents();

    const bindSelect = (sel, key, post) => {
      const el = container.querySelector(sel);
      if (!el) return;
      el.onchange = () => {
        prefs[key] = el.value;
        if (post) post();
        nodeOverrides.clear();
        render(sel);
      };
    };

    bindSelect('#nk-graph-subject', 'subjectId', () => {
      prefs.textbookId = '';
      prefs.sectionId = '';
      prefs.listPage = 1;
    });
    bindSelect('#nk-graph-textbook', 'textbookId', () => {
      prefs.sectionId = '';
      prefs.listPage = 1;
    });
    bindSelect('#nk-graph-mastery', 'masteryLevel', () => {
      prefs.listPage = 1;
    });
    bindSelect('#nk-graph-focus', 'focusNodeId', () => {
      prefs.selectedNodeId = prefs.focusNodeId;
    });
    bindSelect('#nk-graph-scope', 'scope', () => {});
    bindSelect('#nk-graph-layout', 'layoutMode', () => {});

    const hopsEl = container.querySelector('#nk-graph-hops');
    if (hopsEl) {
      hopsEl.onchange = () => {
        prefs.hops = Number(hopsEl.value) === 2 ? 2 : 1;
        nodeOverrides.clear();
        render('#nk-graph-hops');
      };
    }

    const searchEl = container.querySelector('#nk-graph-search');
    if (searchEl) {
      let composing = false;
      const commitSearch = () => {
        const pos = searchEl.selectionStart ?? searchEl.value.length;
        prefs.query = searchEl.value;
        prefs.listPage = 1;
        nodeOverrides.clear();
        render();
        const nextSearch = container.querySelector('#nk-graph-search');
        if (nextSearch) {
          nextSearch.focus();
          nextSearch.setSelectionRange(pos, pos);
        }
      };
      searchEl.addEventListener('compositionstart', () => { composing = true; });
      searchEl.addEventListener('compositionend', () => {
        composing = false;
        commitSearch();
      });
      searchEl.oninput = () => {
        if (!composing) commitSearch();
      };
    }

    container.querySelectorAll('[data-graph-rel]').forEach(cb => {
      cb.onchange = () => {
        const next = [];
        container.querySelectorAll('[data-graph-rel]:checked').forEach(x => next.push(x.dataset.graphRel));
        prefs.relationTypes = next.length ? next : ['prerequisite'];
        if (!next.length) {
          const fallbackCb = container.querySelector('[data-graph-rel="prerequisite"]');
          if (fallbackCb) fallbackCb.checked = true;
        }
        nodeOverrides.clear();
        render();
      };
    });

    const attCb = container.querySelector('#nk-graph-attention-only');
    if (attCb) {
      attCb.onchange = () => {
        prefs.attentionOnly = attCb.checked;
        prefs.listPage = 1;
        nodeOverrides.clear();
        render('#nk-graph-attention-only');
      };
    }

    const modeCanvas = container.querySelector('#nk-graph-mode-canvas');
    const modeList = container.querySelector('#nk-graph-mode-list');
    if (modeCanvas) {
      modeCanvas.onclick = () => {
        prefs.displayMode = 'canvas';
        render('#nk-graph-mode-canvas');
      };
    }
    if (modeList) {
      modeList.onclick = () => {
        prefs.displayMode = 'list';
        render('#nk-graph-mode-list');
      };
    }

    container.querySelectorAll('[data-switch-list-all]').forEach(b => {
      b.onclick = () => {
        prefs.displayMode = 'list';
        prefs.listScope = 'all';
        prefs.listPage = 1;
        render('#nk-graph-mode-list');
      };
    });

    container.querySelector('#nk-graph-empty-create')?.addEventListener('click', () => onCreateNode());
    container.querySelector('#nk-graph-clear-filters')?.addEventListener('click', () => {
      prefs.subjectId = '';
      prefs.textbookId = '';
      prefs.sectionId = '';
      prefs.query = '';
      prefs.attentionOnly = false;
      prefs.masteryLevel = '';
      prefs.relationTypes = [...REL_ORDER];
      prefs.listPage = 1;
      nodeOverrides.clear();
      render();
    });

    // 列表替代视图控件
    container.querySelector('#nk-list-scope-all')?.addEventListener('click', () => {
      prefs.listScope = 'all';
      prefs.listPage = 1;
      render('#nk-list-scope-all');
    });
    container.querySelector('#nk-list-scope-nb')?.addEventListener('click', () => {
      prefs.listScope = 'neighborhood';
      prefs.listPage = 1;
      render('#nk-list-scope-nb');
    });
    container.querySelector('#nk-graph-list-prev')?.addEventListener('click', () => {
      prefs.listPage = Math.max(1, prefs.listPage - 1);
      render('#nk-graph-list-prev');
    });
    container.querySelector('#nk-graph-list-next')?.addEventListener('click', () => {
      prefs.listPage++;
      render('#nk-graph-list-next');
    });

    container.querySelectorAll('[data-list-select]').forEach(b => {
      b.onclick = () => updateInspectorAndSelectionInPlace(b.dataset.listSelect);
    });
    container.querySelectorAll('[data-list-focus-canvas]').forEach(b => {
      b.onclick = () => {
        const nid = b.dataset.listFocusCanvas;
        prefs.focusNodeId = nid;
        prefs.selectedNodeId = nid;
        prefs.displayMode = 'canvas';
        nodeOverrides.clear();
        render('#nk-graph-mode-canvas');
      };
    });
    container.querySelectorAll('[data-list-detail]').forEach(b => {
      b.onclick = () => onOpenNodeDetail(b.dataset.listDetail);
    });
  }

  function cleanupListeners() {
    while (activeCleanupFns.length) {
      try { activeCleanupFns.pop()(); } catch {}
    }
  }

  render();

  return {
    dispose() {
      disposed = true;
      cleanupListeners();
    },
    isInteracting() {
      return interaction !== null;
    }
  };
}
