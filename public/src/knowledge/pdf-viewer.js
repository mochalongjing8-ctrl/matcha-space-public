// 教材本地 PDF 阅读器面板组件（桌面端内置 iframe / 离线内置 PDF.js Canvas 直读与缩放 / 系统阅读器兜底三模式）。
// 离线 PDF.js 资产完全静态化位于 public/vendor/pdfjs/，0 外部网络请求；所有数据隔离在独立 matcha-local-pdfs IndexedDB。
import { esc, toast } from '../ui/dom.js';
import {
  computeSectionPdfTarget,
  formatFileSize,
  formatSectionPageLabel,
  getTextbookPdfRecord,
  normalizePageOffset,
  removeTextbookPdf,
  saveTextbookPdf,
  updateTextbookPdfOffset
} from './pdf-store.js';

const MOBILE_UA_RE = /Android|iPhone|iPad|iPod|Mobile/i;
const MIN_ZOOM = 0.75;
const MAX_ZOOM = 2.0;
const ZOOM_STEP = 0.25;

let pdfjsLibPromise = null;
// 复用最近一本本地 PDF 的解析句柄，避免切换章节/翻页/缩放时重复全量解析大文件
let activePdfDocCache = null; // { cacheKey, textbookId, pdfDoc }

async function loadOfflinePdfjs() {
  if (!pdfjsLibPromise) {
    pdfjsLibPromise = import('../../vendor/pdfjs/pdf.min.mjs').then(mod => {
      const lib = mod?.getDocument ? mod : (mod?.default || mod);
      if (!lib || typeof lib.getDocument !== 'function') {
        throw Error('离线 PDF.js 核心模块缺少 getDocument 接口。');
      }
      lib.GlobalWorkerOptions.workerSrc = new URL('../../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
      return lib;
    }).catch(err => {
      pdfjsLibPromise = null;
      throw err;
    });
  }
  return pdfjsLibPromise;
}

async function releaseCachedPdfDoc(textbookId = null) {
  if (!activePdfDocCache) return;
  if (textbookId && activePdfDocCache.textbookId !== textbookId) return;
  const stale = activePdfDocCache;
  activePdfDocCache = null;
  try { await stale.pdfDoc?.destroy(); } catch {}
}

/**
 * 纯函数判定当前运行环境是否处于移动端 / 窄屏触控 / 禁用了浏览器原生内嵌 PDF 的环境。
 */
export function detectInlinePdfFallback({
  userAgent = '',
  pdfViewerEnabled = true,
  coarsePointer = false,
  viewportWidth = 1280,
  forceOverride = null
} = {}) {
  if (forceOverride === true) {
    return {
      fallback: true,
      reason: '检测到当前浏览器环境不支持网页内嵌 PDF 翻页，已自动切换为直达页码与系统阅读器打开卡片。'
    };
  }
  if (forceOverride === false) {
    return { fallback: false, reason: '' };
  }
  if (pdfViewerEnabled === false) {
    return {
      fallback: true,
      reason: '当前浏览器未启用原生内嵌 PDF 插件，可使用离线内置 PDF.js 网页内直读或新标签页打开。'
    };
  }
  if (MOBILE_UA_RE.test(String(userAgent))) {
    return {
      fallback: true,
      reason: '移动浏览器原生内嵌框通常无法按页跳页，已内置离线 PDF.js 支持网页内直接渲染翻页与缩放。'
    };
  }
  if (coarsePointer && Number(viewportWidth) <= 860) {
    return {
      fallback: true,
      reason: '触屏窄屏设备推荐使用离线内置 PDF.js 网页内直读，或改用系统阅读器打开。'
    };
  }
  return { fallback: false, reason: '' };
}

/** 读取浏览器运行时环境判定。 */
export function shouldUseMobilePdfFallback() {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return { fallback: false, reason: '' };
  }
  const forceOverride = typeof window.__matchaForcePdfFallback === 'boolean'
    ? window.__matchaForcePdfFallback
    : null;
  const coarsePointer = typeof window.matchMedia === 'function'
    ? window.matchMedia('(pointer: coarse)').matches
    : false;
  return detectInlinePdfFallback({
    userAgent: navigator.userAgent || '',
    pdfViewerEnabled: navigator.pdfViewerEnabled !== false,
    coarsePointer,
    viewportWidth: window.innerWidth || 1280,
    forceOverride
  });
}

/**
 * 根据环境判定、显式测试开关与用户偏好决定当前阅读器渲染模式：'iframe' | 'pdfjs' | 'card'。
 */
export function resolvePdfRenderMode({
  fallbackInfo,
  forceInline = false,
  preferredMode = null,
  globalForceMode = null,
  globalForceFallback = null
} = {}) {
  if (globalForceMode === 'pdfjs' || globalForceMode === 'iframe' || globalForceMode === 'card') {
    return globalForceMode;
  }
  if (globalForceFallback === true) {
    if (forceInline) return 'iframe';
    return preferredMode === 'pdfjs' ? 'pdfjs' : 'card';
  }
  if (preferredMode === 'pdfjs' || preferredMode === 'iframe' || preferredMode === 'card') {
    return preferredMode;
  }
  if (fallbackInfo?.fallback && !forceInline) {
    return 'pdfjs';
  }
  return 'iframe';
}

function clampZoom(z) {
  const num = Number(z);
  if (!Number.isFinite(num)) return 1;
  const snapped = Math.round(num * 4) / 4;
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, snapped));
}

/**
 * 在教材视图下方挂载「教材本地 PDF 阅读器」面板。
 * 返回句柄 `{ dispose(), jumpToSection(section) }`。
 */
export function mountTextbookPdfPanel(
  container,
  {
    textbook = null,
    sections = [],
    selectedSectionId = null,
    pdfMeta = null,
    expanded = false,
    tall = false,
    forceInline = false,
    preferredMode = null,
    pdfZoom = 1,
    autoScrollIntoView = false,
    onSelectSection = () => {},
    onPdfChanged = async () => {},
    onSaveSectionStartPage = async () => {},
    onToggleExpanded = () => {},
    onToggleTall = () => {},
    onToggleForceInline = () => {},
    onChangePreferredMode = () => {},
    onChangeZoom = () => {}
  } = {}
) {
  let disposed = false;
  let errorMessage = '';
  let cachedBlob = null;
  let currentPdfPage = 1;
  let currentZoom = clampZoom(pdfZoom);
  let totalPdfPages = null;
  let activeObjectUrl = null;
  let canvasRenderSeq = 0;
  let activeRenderTask = null;
  let runtimeFallbackReason = '';
  const revokeTimers = new Set();
  const heldUrls = new Set();

  function trackUrl(blob) {
    const url = URL.createObjectURL(blob);
    heldUrls.add(url);
    return url;
  }

  function scheduleRevoke(url, delayMs = 1500) {
    if (!url) return;
    const t = setTimeout(() => {
      revokeTimers.delete(t);
      if (heldUrls.has(url)) {
        try { URL.revokeObjectURL(url); } catch {}
        heldUrls.delete(url);
      }
    }, delayMs);
    revokeTimers.add(t);
  }

  function cleanupAllUrls() {
    for (const t of revokeTimers) clearTimeout(t);
    revokeTimers.clear();
    for (const url of heldUrls) {
      try { URL.revokeObjectURL(url); } catch {}
    }
    heldUrls.clear();
    activeObjectUrl = null;
  }

  function cancelActiveCanvasTask() {
    if (activeRenderTask) {
      try { activeRenderTask.cancel(); } catch {}
      activeRenderTask = null;
    }
  }

  function currentRenderMode() {
    if (runtimeFallbackReason) return 'card';
    const fallbackInfo = shouldUseMobilePdfFallback();
    const globalForceMode = typeof window !== 'undefined' ? (window.__matchaForcePdfMode || null) : null;
    const globalForceFallback = typeof window !== 'undefined' && typeof window.__matchaForcePdfFallback === 'boolean'
      ? window.__matchaForcePdfFallback
      : null;
    return resolvePdfRenderMode({
      fallbackInfo,
      forceInline,
      preferredMode,
      globalForceMode,
      globalForceFallback
    });
  }

  const selectedSecRow = sections.find(row => row.sec.id === selectedSectionId)?.sec || null;
  const target = computeSectionPdfTarget(selectedSecRow, pdfMeta?.pageOffset ?? 0);
  currentPdfPage = target.pdfPage;

  function renderPanelShell() {
    if (disposed) return;

    if (!textbook) {
      container.innerHTML = `
        <section id="tb-pdf-panel" class="panel nk-pdf-panel">
          <div class="nk-pdf-head">
            <div>
              <h3>教材本地 PDF 阅读器</h3>
              <p class="muted" style="font-size:12.5px">请先在上方选择或新建一本教材，即可为其挂载本地 PDF 并按章节页码直达阅读。</p>
            </div>
          </div>
          <p class="muted" style="font-size:12px">说明：本地 PDF 仅保存在当前设备浏览器的独立离线库 <code>matcha-local-pdfs</code> 中，不写入 V4/V5 JSON 备份也不参与云同步；手机端访问需在手机本地挂载副本（章节页码可随 V5 备份跨设备保留）。</p>
        </section>`;
      return;
    }

    const fallbackInfo = shouldUseMobilePdfFallback();
    const mode = currentRenderMode();

    if (!pdfMeta) {
      container.innerHTML = `
        <section id="tb-pdf-panel" class="panel nk-pdf-panel">
          <div class="nk-pdf-head">
            <div>
              <div class="nk-item-top">
                <span class="nk-badge">本机 PDF · 单机离线</span>
                <span class="muted" style="font-size:12px">${esc(textbook.name)}</span>
              </div>
              <h3>教材本地 PDF 尚未挂载</h3>
            </div>
            <div class="nk-action-group">
              <button id="tb-pdf-attach-btn" type="button" class="nk-mini-btn primary-mini">选择本地 PDF 文件挂载</button>
              <input id="tb-pdf-file-input" type="file" accept="application/pdf,.pdf" hidden>
            </div>
          </div>
          ${errorMessage ? `<div id="tb-pdf-error" class="error">${esc(errorMessage)}</div>` : '<div id="tb-pdf-error" class="error" hidden></div>'}
          <p class="muted" style="font-size:12.5px;margin-top:6px">
            说明：系统不内置也不上传正版教材 PDF；你选择的 PDF 仅保存在本机浏览器的独立离线库 <code>matcha-local-pdfs</code>（单本上限 200 MB），<strong>不写入 V5/V4 JSON 备份、不参与云端同步</strong>。如在手机使用，需在手机浏览器中单独挂载 PDF（支持离线内置 PDF.js 网页内直读），已录入的章节页码会随 V5 备份同步流转。
          </p>
        </section>`;
      wireCommonHandlers();
      return;
    }

    const secTitleText = selectedSecRow
      ? `${selectedSecRow.code ? selectedSecRow.code + ' ' : ''}${selectedSecRow.name}`
      : '未选定具体章节（默认第 1 页）';

    const statusLine = target.hasSectionPage
      ? `当前章节「${secTitleText}」 · 书本 ${target.bookRangeText}（偏移 ${target.offset >= 0 ? '+' : ''}${target.offset}）→ PDF 第 ${currentPdfPage} 页${target.clamped ? '（已下限钳位到第 1 页）' : ''}`
      : `当前章节「${secTitleText}」暂未设置书本页码 · PDF 第 ${currentPdfPage} 页`;

    const modeBadge = mode === 'pdfjs'
      ? '<span class="nk-badge is-signal">离线 PDF.js 直读</span>'
      : mode === 'card'
        ? '<span class="nk-badge is-pending">系统阅读器提示卡</span>'
        : '<span class="nk-badge">原生内嵌预览</span>';

    container.innerHTML = `
      <section id="tb-pdf-panel" class="panel nk-pdf-panel">
        <div class="nk-pdf-head">
          <div>
            <div class="nk-item-top">
              <span class="nk-badge is-pdf">PDF 已挂载</span>
              ${modeBadge}
              <span class="nk-badge">${esc(formatFileSize(pdfMeta.size))}</span>
              <span class="nk-badge">偏移 ${pdfMeta.pageOffset >= 0 ? '+' : ''}${pdfMeta.pageOffset}</span>
            </div>
            <h3>${esc(textbook.name)} · ${esc(pdfMeta.fileName)}</h3>
            <p id="tb-pdf-status" class="nk-item-meta">${esc(statusLine)}</p>
          </div>
          <div class="nk-action-group">
            <button id="tb-pdf-toggle-btn" type="button" class="nk-mini-btn">${expanded ? '收起阅读器' : '展开阅读器'}</button>
            <button id="tb-pdf-open-tab-btn" type="button" class="nk-mini-btn primary-mini">新标签页打开</button>
            <button id="tb-pdf-download-btn" type="button" class="nk-mini-btn">下载副本</button>
            <button id="tb-pdf-attach-btn" type="button" class="nk-mini-btn">更换 PDF</button>
            <button id="tb-pdf-remove-btn" type="button" class="nk-mini-btn danger-mini">移除本地 PDF</button>
            <input id="tb-pdf-file-input" type="file" accept="application/pdf,.pdf" hidden>
          </div>
        </div>
        ${errorMessage ? `<div id="tb-pdf-error" class="error">${esc(errorMessage)}</div>` : '<div id="tb-pdf-error" class="error" hidden></div>'}

        ${expanded ? `
          <div class="nk-pdf-controls">
            <label>页码偏移（PDF页 = 书本页 + 偏移）
              <input id="tb-pdf-offset" type="number" min="-500" max="5000" value="${pdfMeta.pageOffset}">
            </label>
            <button id="tb-pdf-offset-save" type="button" class="nk-mini-btn">应用偏移</button>
            <label>跳到 PDF 页
              <input id="tb-pdf-page-input" type="number" min="1" max="99999" value="${currentPdfPage}">
            </label>
            <button id="tb-pdf-page-go" type="button" class="nk-mini-btn">跳转</button>
            ${selectedSecRow ? `<button id="tb-pdf-mark-section-btn" type="button" class="nk-mini-btn">将当前 PDF 页设为本节起始页</button>` : ''}
            ${mode === 'iframe' ? `<button id="tb-pdf-tall-btn" type="button" class="nk-mini-btn">${tall ? '标准高度' : '加高阅读区'}</button>` : ''}
            ${mode === 'iframe' ? `<button id="tb-pdf-mode-toggle-btn" type="button" class="nk-mini-btn">切至离线 PDF.js 直读</button>` : ''}
            ${mode === 'pdfjs' ? `<button id="tb-pdf-mode-toggle-btn" type="button" class="nk-mini-btn">${fallbackInfo.fallback ? '切回系统打开提示卡' : '切回原生内嵌预览'}</button>` : ''}
            ${fallbackInfo.fallback && forceInline && mode === 'iframe' ? `<button id="tb-pdf-force-inline-btn" type="button" class="nk-mini-btn">切回系统打开提示卡</button>` : ''}
          </div>

          <div class="nk-pdf-workspace">
            <aside class="nk-pdf-toc" aria-label="PDF 章节快捷目录">
              <div class="nk-panel-head" style="margin-bottom:8px;padding-bottom:6px">
                <strong style="font-size:13px">章节快捷跳页 (${sections.length})</strong>
              </div>
              <div class="nk-list">
                ${sections.map(({ sec, depth }) => {
                  const isSel = selectedSectionId === sec.id;
                  const pLabel = formatSectionPageLabel(sec);
                  const secTarget = computeSectionPdfTarget(sec, pdfMeta.pageOffset);
                  return `<button type="button" class="nk-pdf-toc-item ${isSel ? 'selected' : ''}" style="--depth:${Math.min(depth, 4)}" data-pdf-toc-sec="${esc(sec.id)}" aria-current="${isSel ? 'true' : 'false'}">
                    <span class="nk-pdf-toc-main">
                      ${sec.code ? `<span class="nk-sec-code">${esc(sec.code)}</span>` : ''}
                      <span>${esc(sec.name)}</span>
                    </span>
                    <span class="nk-pdf-toc-meta">
                      ${pLabel ? `<span class="nk-page-tag">${esc(pLabel)}</span>` : '<span class="muted">未标页</span>'}
                      ${secTarget.hasSectionPage ? `<small class="muted">PDF ${secTarget.pdfPage}</small>` : ''}
                    </span>
                  </button>`;
                }).join('') || '<p class="muted" style="font-size:12px">当前教材暂无章节。</p>'}
              </div>
            </aside>

            <div id="tb-pdf-stage" class="nk-pdf-stage">
              ${mode === 'card' ? `
                <div id="tb-pdf-mobile-card" class="nk-pdf-mobile-card">
                  <span class="nk-badge is-signal">移动端 / 系统阅读器推荐模式</span>
                  <h4>${esc(secTitleText)}</h4>
                  <p class="nk-pdf-mobile-target">
                    目标定位：<strong>PDF 第 ${currentPdfPage} 页</strong>
                    ${target.hasSectionPage ? `（书本 ${esc(target.bookRangeText)}，页码偏移 ${target.offset >= 0 ? '+' : ''}${target.offset}）` : '（当前章节暂未设定书本起始页码）'}
                  </p>
                  <p class="muted" style="font-size:12.5px">${esc(runtimeFallbackReason || fallbackInfo.reason)}</p>
                  <p class="muted" style="font-size:12px">本地挂载的 PDF 仅存在于当前设备，不会通过 V5 备份或云同步传到另一台设备；若在手机查看，请先将 PDF 挂载到手机浏览器本机。</p>
                  <div class="button-row" style="margin-top:10px">
                    <button id="tb-pdf-mobile-open-btn" type="button" class="primary">在新标签页 / 系统阅读器打开（第 ${currentPdfPage} 页）</button>
                    <button id="tb-pdf-mobile-dl-btn" type="button" class="secondary">下载 PDF 副本</button>
                    <button id="tb-pdf-use-pdfjs-btn" type="button" class="nk-mini-btn primary-mini">使用离线 PDF.js 网页内直读</button>
                    <button id="tb-pdf-force-inline-btn" type="button" class="nk-mini-btn">仍尝试网页内嵌预览</button>
                  </div>
                </div>
              ` : mode === 'pdfjs' ? `
                <div id="tb-pdf-canvas-shell" class="nk-pdf-canvas-shell">
                  <div id="tb-pdf-canvas-bar" class="nk-pdf-canvas-bar">
                    <div class="nk-action-group">
                      <button id="tb-pdf-prev-btn" type="button" class="nk-mini-btn">上一页</button>
                      <span id="tb-pdf-page-meta" class="nk-pdf-page-meta">第 ${currentPdfPage}${totalPdfPages ? ` / ${totalPdfPages}` : ''} 页</span>
                      <button id="tb-pdf-next-btn" type="button" class="nk-mini-btn">下一页</button>
                    </div>
                    <div class="nk-action-group">
                      <button id="tb-pdf-zoom-out" type="button" class="nk-mini-btn" aria-label="缩小页面">－</button>
                      <span id="tb-pdf-zoom-label" class="nk-pdf-zoom-label">${Math.round(currentZoom * 100)}%</span>
                      <button id="tb-pdf-zoom-in" type="button" class="nk-mini-btn" aria-label="放大页面">＋</button>
                      <button id="tb-pdf-zoom-fit" type="button" class="nk-mini-btn">适宽</button>
                    </div>
                  </div>
                  <div id="tb-pdf-canvas-wrap" class="nk-pdf-canvas-wrap ${tall ? 'is-tall' : ''}">
                    <canvas id="tb-pdf-canvas" data-pdf-renderer="pdfjs" data-pdf-page="${currentPdfPage}" data-pdf-scale="${currentZoom}"></canvas>
                  </div>
                </div>
              ` : `<div id="tb-pdf-stage-msg" class="muted" style="padding:20px;font-size:13px">正在从本机离线库加载教材 PDF…</div>`}
            </div>
          </div>
        ` : `<p class="muted" style="font-size:12px;margin-top:6px">阅读器已收起，点击「展开阅读器」或任意章节的「在 PDF 中查看」即可展开并直达对应页码。</p>`}
      </section>`;

    wireCommonHandlers();
    if (expanded) wireExpandedHandlers(mode);
  }

  function showError(msg) {
    errorMessage = msg || '';
    const box = container.querySelector('#tb-pdf-error');
    if (box) {
      box.hidden = !errorMessage;
      box.textContent = errorMessage;
    }
  }

  function updateStatusText(page, total = totalPdfPages) {
    const statusEl = container.querySelector('#tb-pdf-status');
    if (statusEl) {
      const secTitleText = selectedSecRow
        ? `${selectedSecRow.code ? selectedSecRow.code + ' ' : ''}${selectedSecRow.name}`
        : '未选定具体章节';
      const offset = pdfMeta?.pageOffset ?? 0;
      const matchesTarget = target.hasSectionPage && page === target.pdfPage;
      const totalSuffix = total ? `（共 ${total} 页）` : '';
      statusEl.textContent = matchesTarget
        ? `当前章节「${secTitleText}」 · 书本 ${target.bookRangeText}（偏移 ${offset >= 0 ? '+' : ''}${offset}）→ PDF 第 ${page} 页${totalSuffix}${target.clamped ? '（已下限钳位到第 1 页）' : ''}`
        : `当前章节「${secTitleText}」 · 手动定位 PDF 第 ${page} 页${totalSuffix}（当前偏移 ${offset >= 0 ? '+' : ''}${offset}）`;
    }

    const mobileTargetEl = container.querySelector('.nk-pdf-mobile-target');
    if (mobileTargetEl) {
      const offset = pdfMeta?.pageOffset ?? 0;
      mobileTargetEl.innerHTML = `目标定位：<strong>PDF 第 ${page} 页</strong>${target.hasSectionPage ? `（书本 ${esc(target.bookRangeText)}，页码偏移 ${offset >= 0 ? '+' : ''}${offset}）` : ''}`;
    }
    const mobileOpenBtn = container.querySelector('#tb-pdf-mobile-open-btn');
    if (mobileOpenBtn) {
      mobileOpenBtn.textContent = `在新标签页 / 系统阅读器打开（第 ${page} 页）`;
    }
    const pageMeta = container.querySelector('#tb-pdf-page-meta');
    if (pageMeta) {
      pageMeta.textContent = `第 ${page}${total ? ` / ${total}` : ''} 页`;
    }
    const zoomLabel = container.querySelector('#tb-pdf-zoom-label');
    if (zoomLabel) {
      zoomLabel.textContent = `${Math.round(currentZoom * 100)}%`;
    }
    const prevBtn = container.querySelector('#tb-pdf-prev-btn');
    if (prevBtn) prevBtn.disabled = page <= 1;
    const nextBtn = container.querySelector('#tb-pdf-next-btn');
    if (nextBtn) nextBtn.disabled = Boolean(total && page >= total);
  }

  async function ensurePdfjsDocument() {
    if (!textbook || !pdfMeta) throw Error('缺少教材 PDF 元数据。');
    const cacheKey = `${textbook.id}:${pdfMeta.uploadedAt}:${pdfMeta.size}`;
    if (activePdfDocCache && activePdfDocCache.cacheKey === cacheKey && activePdfDocCache.pdfDoc) {
      return activePdfDocCache.pdfDoc;
    }
    await releaseCachedPdfDoc();
    const blob = await ensureBlobLoaded();
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const pdfjs = await loadOfflinePdfjs();
    const task = pdfjs.getDocument({
      data: bytes,
      cMapUrl: new URL('../../vendor/pdfjs/cmaps/', import.meta.url).href,
      cMapPacked: true,
      standardFontDataUrl: new URL('../../vendor/pdfjs/standard_fonts/', import.meta.url).href,
      useSystemFonts: true,
      isEvalSupported: false
    });
    const pdfDoc = await task.promise;
    if (disposed) {
      try { await pdfDoc.destroy(); } catch {}
      throw Error('面板已卸载。');
    }
    activePdfDocCache = { cacheKey, textbookId: textbook.id, pdfDoc };
    return pdfDoc;
  }

  async function renderPdfjsPage(requestedPage) {
    const seq = ++canvasRenderSeq;
    const canvas = container.querySelector('#tb-pdf-canvas');
    const wrap = container.querySelector('#tb-pdf-canvas-wrap');
    if (!canvas || !wrap || disposed) return;

    canvas.removeAttribute('data-pdf-rendered');
    cancelActiveCanvasTask();

    try {
      const pdfDoc = await ensurePdfjsDocument();
      if (disposed || seq !== canvasRenderSeq) return;

      totalPdfPages = pdfDoc.numPages;
      const safePage = Math.max(1, Math.min(totalPdfPages, Number.parseInt(requestedPage, 10) || 1));
      currentPdfPage = safePage;

      const pageInput = container.querySelector('#tb-pdf-page-input');
      if (pageInput) pageInput.value = String(safePage);
      updateStatusText(safePage, totalPdfPages);

      const page = await pdfDoc.getPage(safePage);
      if (disposed || seq !== canvasRenderSeq) return;

      const unscaled = page.getViewport({ scale: 1 });
      const availWidth = Math.max(240, (wrap.clientWidth || container.clientWidth || 360) - 18);
      const fitScale = availWidth / Math.max(1, unscaled.width);
      const displayScale = Math.max(0.25, fitScale * currentZoom);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      const viewport = page.getViewport({ scale: displayScale });
      const ctx = canvas.getContext('2d');
      canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
      canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
      canvas.style.width = `${Math.floor(viewport.width)}px`;
      canvas.style.height = `${Math.floor(viewport.height)}px`;
      canvas.dataset.pdfRenderer = 'pdfjs';
      canvas.dataset.pdfPage = String(safePage);
      canvas.dataset.pdfTotal = String(totalPdfPages);
      canvas.dataset.pdfScale = String(currentZoom);

      const renderContext = {
        canvasContext: ctx,
        viewport,
        transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null
      };
      activeRenderTask = page.render(renderContext);
      await activeRenderTask.promise;
      activeRenderTask = null;

      if (!disposed && seq === canvasRenderSeq) {
        canvas.dataset.pdfRendered = 'true';
        wrap.scrollTop = 0;
        showError('');
      }
    } catch (err) {
      if (err?.name === 'RenderingCancelledException' || disposed || seq !== canvasRenderSeq) return;
      runtimeFallbackReason = `离线内置 PDF.js 渲染未完成（${err?.message || '未知格式错误'}），已自动切换至系统阅读器打开卡片。`;
      showError(runtimeFallbackReason);
      renderPanelShell();
    }
  }

  function applyPdfPage(pageNum, mode = currentRenderMode()) {
    if (disposed || !cachedBlob) return;
    const safePage = Number.isSafeInteger(Number(pageNum)) && Number(pageNum) >= 1
      ? Math.min(99999, Math.trunc(Number(pageNum)))
      : 1;
    currentPdfPage = safePage;

    const pageInput = container.querySelector('#tb-pdf-page-input');
    if (pageInput) pageInput.value = String(safePage);
    updateStatusText(safePage);

    if (mode === 'card') return;
    if (mode === 'pdfjs') {
      renderPdfjsPage(safePage);
      return;
    }

    const stage = container.querySelector('#tb-pdf-stage');
    if (!stage) return;

    // 每次切换页码生成独立 ObjectURL 并重建 src，确保 Chromium/Edge 重新解析 #page=N
    const prevUrl = activeObjectUrl;
    const nextUrl = trackUrl(cachedBlob);
    activeObjectUrl = nextUrl;

    let frame = stage.querySelector('#tb-pdf-frame');
    if (!frame) {
      stage.innerHTML = '';
      frame = document.createElement('iframe');
      frame.id = 'tb-pdf-frame';
      frame.className = `nk-pdf-frame ${tall ? 'is-tall' : ''}`;
      frame.title = `${textbook.name} 本地 PDF 预览`;
      stage.appendChild(frame);
    } else {
      frame.className = `nk-pdf-frame ${tall ? 'is-tall' : ''}`;
    }
    frame.dataset.pdfPage = String(safePage);
    frame.src = `${nextUrl}#page=${safePage}`;

    if (prevUrl && prevUrl !== nextUrl) {
      scheduleRevoke(prevUrl, 1500);
    }
  }

  async function ensureBlobLoaded() {
    if (cachedBlob) return cachedBlob;
    const rec = await getTextbookPdfRecord(textbook.id);
    if (!rec?.blob) throw Error('未在本机离线库中找到该教材的 PDF 数据，请重新选择文件挂载。');
    cachedBlob = rec.blob;
    return cachedBlob;
  }

  async function openInNewTab() {
    try {
      const blob = await ensureBlobLoaded();
      const url = trackUrl(blob);
      const win = window.open(`${url}#page=${currentPdfPage}`, '_blank', 'noopener');
      if (!win) {
        toast('浏览器拦截了新标签页弹窗，请点击「下载副本」并用系统 PDF 阅读器打开。');
        scheduleRevoke(url, 2000);
      } else {
        scheduleRevoke(url, 60000);
      }
    } catch (e) {
      showError(e.message);
    }
  }

  async function downloadPdfCopy() {
    try {
      const blob = await ensureBlobLoaded();
      const url = trackUrl(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = pdfMeta?.fileName || `${textbook?.name || '教材'}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      scheduleRevoke(url, 4000);
    } catch (e) {
      showError(e.message);
    }
  }

  function wireCommonHandlers() {
    const fileInput = container.querySelector('#tb-pdf-file-input');
    const attachBtn = container.querySelector('#tb-pdf-attach-btn');
    if (attachBtn && fileInput) {
      attachBtn.onclick = () => {
        showError('');
        fileInput.click();
      };
      fileInput.onchange = async e => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          attachBtn.disabled = true;
          await releaseCachedPdfDoc(textbook.id);
          const savedMeta = await saveTextbookPdf(textbook.id, file);
          if (disposed) return;
          runtimeFallbackReason = '';
          errorMessage = '';
          cachedBlob = file;
          toast(`已本地挂载 PDF「${savedMeta.fileName}」（${formatFileSize(savedMeta.size)}）。`);
          onToggleExpanded(true);
          await onPdfChanged();
        } catch (err) {
          if (!disposed) {
            attachBtn.disabled = false;
            showError(err.message);
          }
        } finally {
          e.target.value = '';
        }
      };
    }

    const openBtn = container.querySelector('#tb-pdf-open-tab-btn');
    if (openBtn) openBtn.onclick = () => openInNewTab();

    const dlBtn = container.querySelector('#tb-pdf-download-btn');
    if (dlBtn) dlBtn.onclick = () => downloadPdfCopy();

    const toggleBtn = container.querySelector('#tb-pdf-toggle-btn');
    if (toggleBtn) {
      toggleBtn.onclick = () => {
        onToggleExpanded(!expanded);
      };
    }

    const removeBtn = container.querySelector('#tb-pdf-remove-btn');
    if (removeBtn) {
      removeBtn.onclick = async () => {
        try {
          removeBtn.disabled = true;
          cancelActiveCanvasTask();
          await releaseCachedPdfDoc(textbook.id);
          await removeTextbookPdf(textbook.id);
          if (disposed) return;
          cachedBlob = null;
          totalPdfPages = null;
          cleanupAllUrls();
          toast('已从本机浏览器移除该教材 PDF（章节目录与页码已保留）。');
          await onPdfChanged();
        } catch (err) {
          if (!disposed) {
            removeBtn.disabled = false;
            showError(err.message);
          }
        }
      };
    }
  }

  function wireExpandedHandlers(mode) {
    const offsetInput = container.querySelector('#tb-pdf-offset');
    const offsetSaveBtn = container.querySelector('#tb-pdf-offset-save');
    const saveOffset = async () => {
      if (!offsetInput) return;
      try {
        const normalized = normalizePageOffset(offsetInput.value);
        await updateTextbookPdfOffset(textbook.id, normalized);
        if (disposed) return;
        showError('');
        toast(`已保存 PDF 页码偏移量：${normalized >= 0 ? '+' : ''}${normalized}。`);
        await onPdfChanged();
      } catch (err) {
        if (!disposed) showError(err.message);
      }
    };
    if (offsetSaveBtn && offsetInput) {
      offsetSaveBtn.onclick = saveOffset;
      offsetInput.onkeydown = e => {
        if (e.key === 'Enter') {
          e.preventDefault();
          saveOffset();
        }
      };
    }

    const pageInput = container.querySelector('#tb-pdf-page-input');
    const pageGoBtn = container.querySelector('#tb-pdf-page-go');
    const goPage = async () => {
      if (!pageInput) return;
      const n = Number.parseInt(String(pageInput.value).trim(), 10);
      if (!Number.isSafeInteger(n) || n < 1 || n > 99999) {
        showError('请输入 1–99999 之间的目标 PDF 页码。');
        return;
      }
      showError('');
      try {
        await ensureBlobLoaded();
        if (!disposed) applyPdfPage(n, currentRenderMode());
      } catch (e) {
        if (!disposed) showError(e.message);
      }
    };
    if (pageGoBtn && pageInput) {
      pageGoBtn.onclick = goPage;
      pageInput.onkeydown = e => {
        if (e.key === 'Enter') {
          e.preventDefault();
          goPage();
        }
      };
    }

    const markBtn = container.querySelector('#tb-pdf-mark-section-btn');
    if (markBtn && selectedSecRow) {
      markBtn.onclick = async () => {
        try {
          const bookPage = Math.max(1, currentPdfPage - (pdfMeta?.pageOffset ?? 0));
          await onSaveSectionStartPage(selectedSecRow.id, bookPage);
        } catch (e) {
          if (!disposed) showError(e.message);
        }
      };
    }

    const tallBtn = container.querySelector('#tb-pdf-tall-btn');
    if (tallBtn) tallBtn.onclick = () => onToggleTall(!tall);

    const forceBtn = container.querySelector('#tb-pdf-force-inline-btn');
    if (forceBtn) {
      forceBtn.onclick = () => {
        runtimeFallbackReason = '';
        onToggleForceInline(!forceInline);
      };
    }

    const modeToggleBtn = container.querySelector('#tb-pdf-mode-toggle-btn');
    if (modeToggleBtn) {
      modeToggleBtn.onclick = () => {
        runtimeFallbackReason = '';
        const fallbackInfo = shouldUseMobilePdfFallback();
        if (mode === 'pdfjs') {
          onChangePreferredMode(fallbackInfo.fallback ? 'card' : 'iframe');
        } else {
          onChangePreferredMode('pdfjs');
        }
      };
    }

    const usePdfjsBtn = container.querySelector('#tb-pdf-use-pdfjs-btn');
    if (usePdfjsBtn) {
      usePdfjsBtn.onclick = () => {
        runtimeFallbackReason = '';
        onChangePreferredMode('pdfjs');
      };
    }

    const prevBtn = container.querySelector('#tb-pdf-prev-btn');
    if (prevBtn) {
      prevBtn.onclick = () => {
        if (currentPdfPage > 1) applyPdfPage(currentPdfPage - 1, 'pdfjs');
      };
    }
    const nextBtn = container.querySelector('#tb-pdf-next-btn');
    if (nextBtn) {
      nextBtn.onclick = () => {
        const maxP = totalPdfPages || 99999;
        if (currentPdfPage < maxP) applyPdfPage(currentPdfPage + 1, 'pdfjs');
      };
    }
    const zoomOutBtn = container.querySelector('#tb-pdf-zoom-out');
    if (zoomOutBtn) {
      zoomOutBtn.onclick = () => {
        const nextZ = clampZoom(currentZoom - ZOOM_STEP);
        if (nextZ === currentZoom) return;
        currentZoom = nextZ;
        onChangeZoom(nextZ);
        applyPdfPage(currentPdfPage, 'pdfjs');
      };
    }
    const zoomInBtn = container.querySelector('#tb-pdf-zoom-in');
    if (zoomInBtn) {
      zoomInBtn.onclick = () => {
        const nextZ = clampZoom(currentZoom + ZOOM_STEP);
        if (nextZ === currentZoom) return;
        currentZoom = nextZ;
        onChangeZoom(nextZ);
        applyPdfPage(currentPdfPage, 'pdfjs');
      };
    }
    const zoomFitBtn = container.querySelector('#tb-pdf-zoom-fit');
    if (zoomFitBtn) {
      zoomFitBtn.onclick = () => {
        currentZoom = 1;
        onChangeZoom(1);
        applyPdfPage(currentPdfPage, 'pdfjs');
      };
    }

    const mobileOpenBtn = container.querySelector('#tb-pdf-mobile-open-btn');
    if (mobileOpenBtn) mobileOpenBtn.onclick = () => openInNewTab();

    const mobileDlBtn = container.querySelector('#tb-pdf-mobile-dl-btn');
    if (mobileDlBtn) mobileDlBtn.onclick = () => downloadPdfCopy();

    container.querySelectorAll('[data-pdf-toc-sec]').forEach(btn => {
      btn.onclick = () => {
        onSelectSection(btn.dataset.pdfTocSec);
      };
    });

    // 异步读取本机离线 PDF Blob 并定位到目标页码
    (async () => {
      try {
        await ensureBlobLoaded();
        if (disposed) return;
        applyPdfPage(currentPdfPage, mode);
      } catch (err) {
        if (disposed) return;
        const stage = container.querySelector('#tb-pdf-stage');
        if (stage && mode === 'iframe') {
          stage.innerHTML = `<div class="error">${esc(err.message)}</div>`;
        }
        showError(err.message);
      }
    })();
  }

  renderPanelShell();

  if (autoScrollIntoView) {
    requestAnimationFrame(() => {
      if (disposed) return;
      container.querySelector('#tb-pdf-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  return {
    dispose() {
      disposed = true;
      canvasRenderSeq++;
      cancelActiveCanvasTask();
      cleanupAllUrls();
    },
    async jumpToSection(nextSec) {
      if (disposed) return;
      const nextTarget = computeSectionPdfTarget(nextSec, pdfMeta?.pageOffset ?? 0);
      await ensureBlobLoaded();
      if (!disposed) applyPdfPage(nextTarget.pdfPage, currentRenderMode());
    }
  };
}
