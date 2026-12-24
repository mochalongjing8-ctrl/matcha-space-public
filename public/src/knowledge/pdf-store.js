// 教材本地 PDF 独立离线存储（IndexedDB matcha-local-pdfs v1）与章节页码计算纯函数。
// 严守：绝不修改主库 matcha-space（v4 / 13 stores），绝不将大体积 PDF Blob 写入 V4/V5 JSON 备份。

export const PDF_DB_NAME = 'matcha-local-pdfs';
export const PDF_DB_VERSION = 1;
export const PDF_STORE_NAME = 'textbookPdfs';
export const MAX_PDF_BYTES = 200 * 1024 * 1024;
export const MIN_PAGE_OFFSET = -500;
export const MAX_PAGE_OFFSET = 5000;

const MAX_SECTION_PAGE = 99999;
const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-

const isBrowserEnv = typeof window !== 'undefined' && typeof indexedDB !== 'undefined';
export const pdfEvents = typeof EventTarget !== 'undefined' ? new EventTarget() : null;
const pdfChannel = (isBrowserEnv && typeof BroadcastChannel !== 'undefined')
  ? new BroadcastChannel('matcha-local-pdfs-v1')
  : null;
pdfChannel?.addEventListener('message', () => {
  pdfEvents?.dispatchEvent(new Event('change'));
});

function notifyPdfChanged() {
  // 跨标签同步通过 BroadcastChannel 广播，避免当前页面挂载面板在提交瞬间重复重绘
  try { pdfChannel?.postMessage('changed'); } catch {}
}

let pdfConnection = null;

/**
 * 校验前 16 字节内是否包含 `%PDF-` 魔数（兼容偶发 UTF-8 BOM 或前导空白，拒绝文本/图片伪装 PDF）。
 */
export function isPdfMagicHeader(bytes) {
  if (!bytes) return false;
  let view;
  if (bytes instanceof Uint8Array) {
    view = bytes;
  } else if (bytes instanceof ArrayBuffer || ArrayBuffer.isView(bytes)) {
    view = new Uint8Array(bytes.buffer || bytes, bytes.byteOffset || 0, bytes.byteLength);
  } else {
    return false;
  }
  const limit = Math.min(view.length, 16);
  if (limit < PDF_MAGIC.length) return false;

  // 允许极少数文件开头的 UTF-8 BOM（EF BB BF）与空白字节（空格/Tab/CR/LF）
  let idx = 0;
  if (limit >= 3 && view[0] === 0xef && view[1] === 0xbb && view[2] === 0xbf) {
    idx = 3;
  }
  while (idx < limit && (view[idx] === 0x20 || view[idx] === 0x09 || view[idx] === 0x0a || view[idx] === 0x0d)) {
    idx++;
  }
  if (idx + PDF_MAGIC.length > limit) return false;
  for (let i = 0; i < PDF_MAGIC.length; i++) {
    if (view[idx + i] !== PDF_MAGIC[i]) return false;
  }
  return true;
}

/** 校验并规范化教材 PDF 页码偏移量（整数，范围 -500 到 5000）。 */
export function normalizePageOffset(raw) {
  if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')) {
    return 0;
  }
  let num;
  if (typeof raw === 'number') {
    num = raw;
  } else if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!/^[+-]?\d+$/.test(trimmed)) {
      throw Error(`PDF 页码偏移量必须为 ${MIN_PAGE_OFFSET} 到 ${MAX_PAGE_OFFSET} 之间的整数。`);
    }
    num = Number(trimmed);
  } else {
    throw Error(`PDF 页码偏移量必须为 ${MIN_PAGE_OFFSET} 到 ${MAX_PAGE_OFFSET} 之间的整数。`);
  }
  if (!Number.isSafeInteger(num) || num < MIN_PAGE_OFFSET || num > MAX_PAGE_OFFSET) {
    throw Error(`PDF 页码偏移量必须在 ${MIN_PAGE_OFFSET} 到 ${MAX_PAGE_OFFSET} 之间。`);
  }
  return num;
}

/** 解析并校验章节表单的起止页码输入（允许双空，支持单起始页或起止区间）。 */
export function validateSectionPageInput(rawStart, rawEnd) {
  const parseSingle = (raw, label) => {
    if (raw === undefined || raw === null) return null;
    if (typeof raw === 'number') {
      if (!Number.isSafeInteger(raw) || raw < 1 || raw > MAX_SECTION_PAGE) {
        throw Error(`${label}必须为 1–${MAX_SECTION_PAGE} 的正整数。`);
      }
      return raw;
    }
    const trimmed = String(raw).trim();
    if (!trimmed) return null;
    if (!/^\d+$/.test(trimmed)) {
      throw Error(`${label}必须为 1–${MAX_SECTION_PAGE} 的正整数。`);
    }
    const n = Number(trimmed);
    if (!Number.isSafeInteger(n) || n < 1 || n > MAX_SECTION_PAGE) {
      throw Error(`${label}必须为 1–${MAX_SECTION_PAGE} 的正整数。`);
    }
    return n;
  };

  const pageStart = parseSingle(rawStart, '书本起始页码');
  const pageEnd = parseSingle(rawEnd, '书本结束页码');
  if (pageStart === null && pageEnd !== null) {
    throw Error('填写结束页码时请同时填写起始页码。');
  }
  if (pageStart !== null && pageEnd !== null && pageEnd < pageStart) {
    throw Error('章节结束页码不能小于起始页码。');
  }
  return { pageStart, pageEnd };
}

/** 格式化章节书本页码标签（无页码返回空串）。 */
export function formatSectionPageLabel(section) {
  if (!section || !Number.isSafeInteger(section.pageStart) || section.pageStart < 1) return '';
  if (!Number.isSafeInteger(section.pageEnd) || section.pageEnd === section.pageStart) {
    return `P.${section.pageStart}`;
  }
  return `P.${section.pageStart}–${section.pageEnd}`;
}

/** 按章节书本起始页码与 PDF 偏移量计算实际 PDF 页码（最小钳位为 1）。 */
export function computeSectionPdfTarget(section, pageOffset = 0) {
  const offset = normalizePageOffset(pageOffset);
  if (!section || !Number.isSafeInteger(section.pageStart) || section.pageStart < 1) {
    return {
      hasSectionPage: false,
      bookStart: null,
      bookEnd: null,
      bookRangeText: '',
      pdfPage: 1,
      clamped: false,
      offset
    };
  }
  const rawPage = section.pageStart + offset;
  const clamped = rawPage < 1;
  return {
    hasSectionPage: true,
    bookStart: section.pageStart,
    bookEnd: Number.isSafeInteger(section.pageEnd) ? section.pageEnd : null,
    bookRangeText: formatSectionPageLabel(section),
    pdfPage: clamped ? 1 : rawPage,
    clamped,
    offset
  };
}

/** 格式化字节大小为易读文本。 */
export function formatFileSize(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return '0 B';
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function extractMeta(rec) {
  if (!rec) return null;
  return {
    textbookId: rec.textbookId,
    fileName: rec.fileName || '教材.pdf',
    mimeType: rec.mimeType || 'application/pdf',
    size: Number(rec.size) || 0,
    lastModified: Number(rec.lastModified) || 0,
    pageOffset: Number.isSafeInteger(rec.pageOffset) ? rec.pageOffset : 0,
    attachedAt: rec.attachedAt || ''
  };
}

function reqPromise(r) {
  return new Promise((ok, no) => {
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
}

function normalizeQuotaError(err) {
  if (err?.name === 'QuotaExceededError') {
    return Error('浏览器本地离线存储空间不足，无法保存该 PDF 文件（现有学习记录与知识网络不受影响）。');
  }
  return err instanceof Error ? err : Error('保存本地 PDF 时发生未知错误。');
}

async function openPdfDB() {
  if (typeof indexedDB === 'undefined') {
    throw Error('当前环境不支持 IndexedDB 本地文件存储。');
  }
  if (pdfConnection) return pdfConnection;
  pdfConnection = await new Promise((ok, no) => {
    const r = indexedDB.open(PDF_DB_NAME, PDF_DB_VERSION);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains(PDF_STORE_NAME)) {
        db.createObjectStore(PDF_STORE_NAME, { keyPath: 'textbookId' });
      }
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error || Error('无法打开本地 PDF 离线数据库。'));
    r.onblocked = () => no(Error('请关闭其他占用本地 PDF 数据库的页面后重试。'));
  });
  pdfConnection.onversionchange = () => {
    try { pdfConnection?.close(); } catch {}
    pdfConnection = null;
  };
  return pdfConnection;
}

async function withPdfStore(mode, fn) {
  const db = await openPdfDB();
  return new Promise((ok, no) => {
    const t = db.transaction([PDF_STORE_NAME], mode);
    const store = t.objectStore(PDF_STORE_NAME);
    let value;
    t.oncomplete = () => {
      if (mode === 'readwrite') notifyPdfChanged();
      ok(value);
    };
    t.onabort = () => no(normalizeQuotaError(t.error));
    t.onerror = () => {};
    Promise.resolve(fn(store))
      .then(v => { value = v; })
      .catch(e => {
        try { t.abort(); } catch {}
        no(normalizeQuotaError(e));
      });
  });
}

/** 校验并把教材本地 PDF 保存到独立数据库 `matcha-local-pdfs`。 */
export async function saveTextbookPdf(textbookId, file, { pageOffset } = {}) {
  if (typeof textbookId !== 'string' || !textbookId.trim()) {
    throw Error('缺少有效的教材 ID，无法挂载 PDF。');
  }
  if (!file || typeof file.slice !== 'function') {
    throw Error('请选择要挂载的本地 PDF 文件。');
  }
  if (!Number.isFinite(file.size) || file.size <= 0) {
    throw Error('所选 PDF 文件为空，不能挂载。');
  }
  if (file.size > MAX_PDF_BYTES) {
    throw Error(`所选 PDF 超过 ${Math.round(MAX_PDF_BYTES / (1024 * 1024))} MB 安全上限，建议先拆分后再挂载。`);
  }

  const headBuf = await file.slice(0, 16).arrayBuffer();
  if (!isPdfMagicHeader(new Uint8Array(headBuf))) {
    throw Error('所选文件不是有效的 PDF 文件（缺少 %PDF- 文件头），现有内容未改动。');
  }

  const explicitOffset = pageOffset !== undefined ? normalizePageOffset(pageOffset) : null;
  const pdfBlob = file.type === 'application/pdf' ? file : file.slice(0, file.size, 'application/pdf');
  const now = new Date().toISOString();

  return withPdfStore('readwrite', async store => {
    const prev = await reqPromise(store.get(textbookId));
    const resolvedOffset = explicitOffset !== null
      ? explicitOffset
      : (prev && Number.isSafeInteger(prev.pageOffset) ? prev.pageOffset : 0);
    const record = {
      textbookId,
      fileName: file.name || prev?.fileName || '教材.pdf',
      mimeType: 'application/pdf',
      size: file.size,
      lastModified: Number(file.lastModified) || 0,
      pageOffset: resolvedOffset,
      attachedAt: now,
      blob: pdfBlob
    };
    store.put(record);
    return extractMeta(record);
  });
}

/** 更新已挂载本地 PDF 的页码偏移量。 */
export async function updateTextbookPdfOffset(textbookId, pageOffset) {
  if (typeof textbookId !== 'string' || !textbookId.trim()) {
    throw Error('缺少有效的教材 ID。');
  }
  const offset = normalizePageOffset(pageOffset);
  return withPdfStore('readwrite', async store => {
    const prev = await reqPromise(store.get(textbookId));
    if (!prev) {
      throw Error('该教材尚未挂载本地 PDF，无法保存偏移量。');
    }
    const next = { ...prev, pageOffset: offset };
    store.put(next);
    return extractMeta(next);
  });
}

/** 读取单本教材本地 PDF 的轻量元信息（不含二进制 Blob）。 */
export async function getTextbookPdfMeta(textbookId) {
  if (typeof indexedDB === 'undefined' || !textbookId) return null;
  return withPdfStore('readonly', async store => extractMeta(await reqPromise(store.get(textbookId))));
}

/** 批量列出全部已挂载教材 PDF 的轻量元信息（按 textbookId 索引）。 */
export async function listTextbookPdfMetas() {
  if (typeof indexedDB === 'undefined') return new Map();
  const rows = await withPdfStore('readonly', store => reqPromise(store.getAll()));
  const map = new Map();
  for (const row of rows || []) {
    const meta = extractMeta(row);
    if (meta) map.set(meta.textbookId, meta);
  }
  return map;
}

/** 读取含 Blob 二进制数据的完整本地 PDF 记录（仅用于打开阅读或下载）。 */
export async function getTextbookPdfRecord(textbookId) {
  if (typeof indexedDB === 'undefined' || !textbookId) return null;
  return withPdfStore('readonly', store => reqPromise(store.get(textbookId)));
}

/** 从本机移除指定教材挂载的 PDF。 */
export async function removeTextbookPdf(textbookId) {
  if (typeof indexedDB === 'undefined' || !textbookId) return false;
  return withPdfStore('readwrite', store => {
    store.delete(textbookId);
    return true;
  });
}

/** 获取本机所有教材 PDF 占用统计（供设置页只读展示）。 */
export async function getLocalPdfStorageSummary() {
  if (typeof indexedDB === 'undefined') {
    return { count: 0, totalBytes: 0, items: [] };
  }
  const metas = await listTextbookPdfMetas();
  const items = [...metas.values()].sort((a, b) => (b.attachedAt || '').localeCompare(a.attachedAt || ''));
  const totalBytes = items.reduce((sum, item) => sum + (item.size || 0), 0);
  return { count: items.length, totalBytes, items };
}
