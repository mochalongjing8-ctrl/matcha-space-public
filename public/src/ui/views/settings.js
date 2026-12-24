// 设置与数据视图：备份恢复、待核实来源、本机离线储存、云端同步、冲突解决、自动快照、回收站。
// 负责人：Gemini（视图渲染与静态接线；数据/同步逻辑全部委托给 data-ops.js / sync-ui.js / pwa.js）。
import * as db from '../../db.js';
import {$,$$,esc,fail,toast} from '../dom.js';
import {S} from '../state.js';
import {title} from '../cards.js';
import {pendingHTML,previewImport,previewRealMigration,importCquTextbookPack,loadSamples,download} from '../data-ops.js';
import {formatFileSize,getLocalPdfStorageSummary} from '../../knowledge/pdf-store.js';
import {KNOWLEDGE_CLOUD_ENABLED_KEY,KNOWLEDGE_CLOUD_META_KEY} from '../../knowledge/cloud-sync.js';
import {queueSync,wireSyncSettings} from '../sync-ui.js';
import {wirePwaSettings} from '../pwa.js';
import {getNickname} from '../nickname.js';
import {weeklyRecap} from '../today-extras.js';
import {recapHTML} from '../today-fx.js';
import {today} from '../../core.js';

export async function settingsHTML(){
  const config=await db.meta('cloudConfig',{url:'',publishableKey:''});
  const owner=await db.meta('cloudOwner');
  const knowledgeSyncEnabled=Boolean(await db.meta(KNOWLEDGE_CLOUD_ENABLED_KEY,false));
  const knowledgeSyncMeta=await db.meta(KNOWLEDGE_CLOUD_META_KEY,null);
  const knowledgeSyncLine=S.knowledgeSyncMessage
    ?S.knowledgeSyncMessage
    :(!knowledgeSyncEnabled
      ?'当前关闭（仅本地保存知识网络与路径，对只执行 supabase.sql 的项目零请求）。'
      :(knowledgeSyncMeta?.lastSyncedAt
        ?`已开启 · 上次同步于 ${new Date(knowledgeSyncMeta.lastSyncedAt).toLocaleTimeString('zh-CN')} · 云端版本 v${knowledgeSyncMeta.remoteVersion||1}`
        :'已开启 · 登录后点击同步即可增量同步知识网络与学习路径。'));
  const backups=(await db.listBackups()).sort((a,b)=>b.id.localeCompare(a.id));
  const pdfSummary=await getLocalPdfStorageSummary().catch(()=>({count:0,totalBytes:0,items:[]}));
  const trash=S.cards.filter(c=>c.deleted);

  const jumps=[['set-backup','备份与迁移'],['set-sources','待核实来源'],['set-device','设备与离线'],['set-cloud','云端同步'],['set-conflicts','同步冲突'],['set-snapshots','自动快照'],['set-trash','回收站']];

  return `<div class="settings-page">
  ${title('设置与数据','把成长留住，让数据去向清楚。','本地存储与同步')}
  <nav class="settings-jumps" aria-label="设置分区">${jumps.map(([id,t])=>`<button type="button" data-jump-to="${id}">${t}</button>`).join('')}</nav>
  <div class="settings-grid">
    <section id="set-name" class="panel">
      <h3>称呼</h3>
      <p>今日页的问候会用这个称呼。只保存在这台设备，不进备份。留空就不带称呼。</p>
      <form class="nick-form" data-nickname-form aria-label="修改称呼"><label for="set-nick">怎么称呼你</label><input id="set-nick" maxlength="12" autocomplete="nickname" value="${esc(getNickname())}" placeholder="例如 小林"><button type="submit" class="secondary">保存称呼</button></form>
    </section>
    <section id="set-recap" class="panel">
      <h3>学习回顾</h3>
      <p>每周日今日页会出现本周回顾。这里随时看最近 7 天，可以存成图片分享。</p>
      ${recapHTML(weeklyRecap(S.cards.filter(c=>!c.deleted),today(),{rolling:true}),'最近 7 天')}
    </section>
    <section id="set-backup" class="panel">
      <h3>备份与迁移</h3>
      <p><strong>V5 全部数据备份</strong>包含所有题目、图片、复习历程、回收站、待核实来源、旧档案及<strong>知识网络（学科、教材、章节、知识点、关系、记录关联、学习路径与审计历史）</strong>。原 V4 格式导出<strong>仅包含学习记录，不含知识网络</strong>。所有导出均不含云账号密码和令牌。</p>
      <div class="button-row">
        <button id="export-v5" class="primary" data-action="export-v5">导出全部数据 V5（含知识网络）</button>
        <button class="secondary" data-action="export">导出完整 JSON</button>
        <label class="upload">导入 JSON<input id="import-file" type="file" accept=".json,application/json"></label>
      </div>
      <p id="v4-scope-note" class="muted" style="margin-top:8px;font-size:12.5px">说明：「导出完整 JSON」保留第一阶段 V4 格式，<strong>仅含学习记录，不含知识网络</strong>；恢复全部内容请使用「导出全部数据 V5（含知识网络）」。</p>
      <div id="import-preview" aria-live="polite"></div>
      <p>支持 V5 全部备份、V3/V4 学习记录、V1/V2 旧记录与旧 questions 数组。导入前自动留存快照；导入 V4 不清空或覆盖本地知识网络。</p>
      <div class="button-row">
        <button id="load-real-migration" class="primary">导入历史学习记录（10 条）</button>
        <button id="set-import-cqu-pack" class="secondary">导入三门教材目录包（待核对）</button>
        <button id="load-phase1" class="secondary">预览阶段一迁移清单</button>
        <button id="load-samples" class="secondary">加载 / 更新 4 道示例（保留原卡）</button>
      </div>
      <div class="hint warning">历史10条记录保留：6条可复习概念记录（含原有秩课程）、1条正确解题经历、3条待整理。第18题保留已确认答案；原题补全状态以卡片为准，完整推导待核验，暂不参与正式复习。升级会保留原有内容，待整理不计入正式错题，也不安排复习。</div>
    </section>

    <div id="set-sources">${pendingHTML()}</div>

    <section id="set-device" class="panel">
      <h3>此设备与离线</h3>
      <p id="storage-info">正在读取储存空间…</p>
      <p id="local-pdf-storage-info" class="muted" style="font-size:12.5px">本机教材 PDF（独立离线库 <code>matcha-local-pdfs</code>）：当前已挂载 <strong>${pdfSummary.count}</strong> 本（共 ${esc(formatFileSize(pdfSummary.totalBytes))}）。本地挂载的教材 PDF 仅保存在当前设备浏览器，不写入 V4/V5 JSON 备份也不参与云同步；手机访问需在手机本地重新挂载，章节页码则随 V5 备份同步流转。</p>
      <div class="button-row">
        <button id="persist-storage" class="secondary">请求持久保存</button>
        <button id="install-settings" class="secondary">安装 / 使用说明</button>
        <button id="check-update" class="secondary">检查应用更新</button>
      </div>
      <div id="install-help" class="hint" hidden>电脑：使用支持安装的浏览器地址栏安装按钮。Android：浏览器菜单 → 安装应用。iPhone / iPad：Safari 分享 → 添加到主屏幕。第一次联网打开后，等待底部出现“离线资源已就绪”。</div>
      <p>备份与记录在同一浏览器，清除网站数据会一起删除。请定期导出到其他位置。无痕模式不适合长期保存。</p>
    </section>

    <section id="set-cloud" class="panel full">
      <h3>云端同步 <span class="pill">${S.remote?.session?'已登录':'尚未登录'}</span></h3>
      <p id="sync-status">${esc(S.syncMessage)}。本地编辑始终可用。未配置时不会把资料发送到云端。</p>
      <div id="cloud-scope-note" class="hint warning">同步范围说明：基础同步脚本（<code>supabase.sql</code>）仅同步学习记录；若另行执行根目录 <code>supabase-knowledge-sync.sql</code> 并开启下方开关，可增量同步知识网络与学习路径（本地教材 PDF 仍仅存本机）；亦可随时使用上方「导出全部数据 V5（含知识网络）」完整备份。</div>
      <div id="knowledge-cloud-box" class="knowledge-cloud-box">
        <label class="check-label" style="margin:0">
          <input id="toggle-knowledge-cloud-sync" type="checkbox" ${knowledgeSyncEnabled?'checked':''}>
          <span>启用知识网络与学习路径增量云同步（需先在 Supabase 执行 <code>supabase-knowledge-sync.sql</code>）</span>
        </label>
        <p id="knowledge-sync-status" class="muted" style="font-size:12.5px;margin:6px 0 0">${esc(knowledgeSyncLine)}</p>
        ${S.remote?.session&&knowledgeSyncEnabled?'<div class="button-row" style="margin-top:8px"><button type="button" class="secondary" id="sync-knowledge-now">仅同步知识网络与路径</button></div>':''}
      </div>
      <form id="cloud-config">
        <div class="form-grid">
          <label>Supabase 项目地址<input name="url" value="${esc(config.url)}" placeholder="https://项目编号.supabase.co" autocomplete="off"></label>
          <label>公开 publishable / anon key<input name="key" value="${esc(config.publishableKey)}" placeholder="sb_publishable_…" autocomplete="off"></label>
        </div>
        <div class="button-row"><button class="secondary" ${S.remote?.session?'disabled':''}>保存同步配置</button></div>
      </form>
      <p style="margin-top:14px">先按项目中的 docs/CLOUD.md 创建私有数据库并执行 supabase.sql，再填写公开密钥。不要填写 service_role 或 secret key。</p>
      ${S.remote?.session
        ?`<div class="hint">当前账号：${esc(S.remote.session.user.email)}。此设备已绑定该账号，避免把不同人的学习资料混在一起。关闭或刷新页面后需要重新登录。</div><div class="button-row"><button class="primary" id="sync-now">立即同步</button><button class="secondary" id="logout">退出云同步</button></div>`
        :`<form id="login-form"><div class="form-grid"><label>邮箱<input name="email" type="email" autocomplete="username" required></label><label>密码<input name="password" type="password" autocomplete="current-password" minlength="8" required></label></div><label class="check-label"><input type="checkbox" name="consent" required><span>我同意将此设备的题目、图片和复习记录同步到我配置的 Supabase 项目，并将此设备绑定到该账号。</span></label><div class="button-row"><button class="primary" name="login">登录并开启同步</button><button type="button" class="secondary" id="signup">注册账号</button></div></form>${owner?'<p>此设备已有绑定。只能登录同一个账号；其他账号请使用独立浏览器个人资料。</p>':''}`}
      <div id="cloud-error" role="alert"></div>
    </section>

    <section id="set-conflicts" class="panel full">
      <h3>同步冲突 · ${S.conflicts.length}</h3>
      <p>两台设备修改了同一道题时，会保留两个版本。选择之前，该题暂停上传。保留双方会将本机版本另存为新题；原卡片采用云端版本。</p>
      ${S.conflicts.map(c=>`<div class="conflict"><h3>${esc(c.local.title)}</h3><div class="conflict-versions"><div><small>本机当前版本</small><pre>${esc(JSON.stringify(S.rows.find(r=>r.id===c.id)?.data??c.local,null,2))}</pre></div><div><small>云端版本 ${c.remote.version}</small><pre>${esc(JSON.stringify(c.remote.payload,null,2))}</pre></div></div><div class="button-row"><button class="primary" data-resolve="both" data-id="${esc(c.id)}">保留双方</button><button class="secondary" data-resolve="local" data-id="${esc(c.id)}">保留本机</button><button class="secondary" data-resolve="remote" data-id="${esc(c.id)}">采用云端</button></div></div>`).join('')||'<p class="muted">当前没有需要处理的冲突。</p>'}
    </section>

    <section id="set-snapshots" class="panel">
      <h3>自动快照与升级备份</h3>
      <p>导入、同步和解决冲突前自动留存。先下载快照，核对后按普通 JSON 导入；导入始终合并，不清空现有记录。</p>
      ${backups.map(b=>`<div class="backup-row"><span>${esc(b.label)}<small style="display:block">${b.schemaVersion===5?'V5 全部（含知识网络）':'V4 学习记录'} · ${new Date(b.createdAt).toLocaleString('zh-CN')} · ${b.cards.length} 题</small></span><button class="secondary" data-backup="${esc(b.id)}">下载</button></div>`).join('')||'<p class="muted">尚无快照。</p>'}
    </section>

    <section id="set-trash" class="panel danger-zone">
      <h3>回收站 · ${trash.length}</h3>
      <p>删除保留墓碑，避免离线设备重新同步时让题目“复活”。你可以在此恢复。</p>
      ${trash.map(c=>`<div class="backup-row"><span>${esc(c.title)}</span><button class="secondary" data-restore="${esc(c.id)}">恢复</button></div>`).join('')||'<p class="muted">回收站是空的。</p>'}
    </section>
  </div>
</div>`;
}

export function wireSettings({onRender}){
  $('#load-real-migration').onclick=()=>previewRealMigration().catch(fail);
  $('#set-import-cqu-pack').onclick=()=>importCquTextbookPack().catch(fail);
  $('#load-phase1').onclick=async()=>{
    try{
      const r=await fetch('./data/phase1-migration.json');
      if(!r.ok)throw Error('无法读取随附迁移清单。');
      await previewImport(await r.json(),'阶段一迁移清单');
    }catch(e){fail(e);}
  };
  $('#load-samples').onclick=()=>loadSamples().catch(fail);
  $('#import-file').onchange=async e=>{
    const file=e.target.files[0];
    if(!file)return;
    const box=$('#import-preview');
    try{await previewImport(JSON.parse(await file.text()),file.name);}
    catch(error){box.innerHTML=`<p class="error">${esc(error instanceof SyntaxError?'无法读取 JSON，现有记录未改动。':error.message)}</p>`;}
    finally{e.target.value='';}
  };

  $$('[data-backup]').forEach(b=>b.onclick=async()=>{
    try{
      const backup=await db.getBackup(b.dataset.backup);
      download(backup,'抹茶自动快照-'+backup.createdAt.slice(0,10)+'.json');
    }catch(e){fail(e);}
  });

  $$('[data-restore]').forEach(b=>b.onclick=async()=>{
    try{
      const row=S.rows.find(r=>r.id===b.dataset.restore);
      await db.saveCard({...row.data,deleted:false,updatedAt:new Date().toISOString()},row.localRevision);
      await onRender();
      queueSync();
      toast('卡片已恢复。');
    }catch(e){fail(e);}
  });

  $$('[data-jump-to]').forEach(b=>b.onclick=()=>document.getElementById(b.dataset.jumpTo)?.scrollIntoView({behavior:'smooth',block:'start'}));
  wirePwaSettings();
  wireSyncSettings();
}
