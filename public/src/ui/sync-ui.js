// 云同步界面与定时调度：SupabaseRemote、账号绑定校验、冲突解决、指数退避与知识网络增量同步。
// 负责人：Claude。保留 60000ms 定时轮询间隔以便 hardening-check 拦截测试。
import * as db from '../db.js';
import {SupabaseRemote,SyncEngine,validateConfig} from '../sync.js';
import {
  KNOWLEDGE_CLOUD_ENABLED_KEY,
  createKnowledgeRemoteAdapter,
  runKnowledgeCloudSync
} from '../knowledge/cloud-sync.js';
import {$,$$,esc,fail,toast} from './dom.js';
import {S,reload} from './state.js';

let hooks={onRender:async()=>{}};
let syncTimer,syncLoopStarted=false;

export function setSyncHooks(nextHooks){
  hooks={...hooks,...nextHooks};
}

export function updateConnection(){
  const mode=!navigator.onLine?'离线 · 本地保存':S.remote?.session?(S.syncing?'同步中…':S.conflicts.length?`${S.conflicts.length} 个冲突待处理`:'本地 + 云同步'):'本地模式';
  if($('#connection'))$('#connection').textContent=mode;
  if($('#offline-state'))$('#offline-state').textContent=`${navigator.serviceWorker?.controller?'离线资源已就绪':'离线资源准备中'} · ${S.syncMessage}`;
  if($('#sync-status'))$('#sync-status').textContent=S.syncMessage;
  if($('#knowledge-sync-status')&&S.knowledgeSyncMessage)$('#knowledge-sync-status').textContent=S.knowledgeSyncMessage;
}

export function queueSync(){
  clearTimeout(syncTimer);
  if(S.remote?.session&&navigator.onLine)syncTimer=setTimeout(runSync,2000);
}

function formatKnowledgeSyncSummary(res){
  if(!res||res.skipped)return '';
  const timeText=new Date().toLocaleTimeString('zh-CN');
  const st=res.stats||{};
  const details=[];
  if(st.fastForwarded)details.push(`更新 ${st.fastForwarded} 项`);
  if(st.added)details.push(`新增 ${st.added} 项`);
  if(st.copies)details.push(`保留冲突副本 ${st.copies} 份`);
  if(st.conflicts)details.push(`留档冲突 ${st.conflicts} 处`);
  const summaryText=details.length?`（${details.join('，')}）`:'（双端已对齐）';
  return `上次完成知识网络同步：${timeText} · 云端版本 v${res.version} ${summaryText}`;
}

async function executeKnowledgeSync(client,guard){
  try{
    const enabled=Boolean(await db.meta(KNOWLEDGE_CLOUD_ENABLED_KEY,false));
    if(!enabled)return null;
    const kRemote=createKnowledgeRemoteAdapter(client);
    const run=()=>runKnowledgeCloudSync({db,remote:kRemote,guard});
    const res=navigator.locks
      ?await navigator.locks.request('matcha-knowledge-cloud-sync',run)
      :await run();
    if(res&&!res.skipped){
      S.knowledgeSyncMessage=formatKnowledgeSyncSummary(res);
    }
    return res;
  }catch(e){
    S.knowledgeSyncMessage='知识网络增量同步未完成：'+(e?.message||'未知错误');
    return null;
  }
}

export async function runKnowledgeSyncOnly(){
  if(S.syncing||!S.remote?.session||!navigator.onLine)return null;
  const enabled=Boolean(await db.meta(KNOWLEDGE_CLOUD_ENABLED_KEY,false));
  if(!enabled){
    toast('请先勾选开启「知识网络与学习路径增量云同步」。');
    return null;
  }
  S.syncing=true;
  S.knowledgeSyncMessage='正在增量同步知识网络与学习路径…';
  updateConnection();
  try{
    const client=S.remote;
    const guard=async()=>{
      if(!client.session)throw Error('已退出云同步。');
      await db.assertCloudBinding(client.session.user.id,client.config.url);
    };
    await guard();
    const res=await executeKnowledgeSync(client,guard);
    if(!$('#editor')?.open)await hooks.onRender();
    return res;
  }catch(e){
    S.knowledgeSyncMessage='知识网络增量同步未完成：'+e.message;
    return null;
  }finally{
    S.syncing=false;
    updateConnection();
  }
}

export async function runSync(){
  if(S.syncing||!S.remote?.session||!navigator.onLine)return;
  S.syncing=true;
  updateConnection();
  try{
    const client=S.remote;
    const guard=async()=>{
      if(!client.session)throw Error('已退出云同步。');
      await db.assertCloudBinding(client.session.user.id,client.config.url);
    };
    const scoped={
      pull:async offset=>{await guard();return client.pull(offset);},
      push:async row=>{await guard();return client.push(row);}
    };
    await guard();
    const run=()=>new SyncEngine(db,scoped).run();
    if(navigator.locks)await navigator.locks.request('matcha-cloud-sync',run);
    else await run();
    await executeKnowledgeSync(client,guard);
    S.retry=0;
    await reload();
    S.syncMessage=`上次完成同步：${new Date().toLocaleTimeString('zh-CN')}；待处理冲突 ${S.conflicts.length}；待上传 ${S.rows.filter(r=>r.dirty).length}`;
    if(!$('#editor')?.open)await hooks.onRender();
  }catch(e){
    S.syncMessage='同步未完成：'+e.message;
    S.retry++;
    clearTimeout(syncTimer);
    if(S.remote?.session)syncTimer=setTimeout(runSync,Math.min(300000,5000*2**Math.min(S.retry,6)));
  }finally{
    S.syncing=false;
    updateConnection();
  }
}

export async function initCloudConfig(){
  let config=await db.meta('cloudConfig');
  if(!config){
    try{
      const response=await fetch('./config.json',{cache:'no-store'}),file=await response.json();
      if(file.url&&file.publishableKey){
        config=validateConfig(file);
        await db.setMeta('cloudConfig',config);
      }
    }catch{}
  }
  if(config){
    try{
      S.remote=new SupabaseRemote(config);
      S.syncMessage='已配置，未登录；尚未连接云端';
    }catch{
      S.syncMessage='云配置无效，请在设置中修改';
    }
  }
  if(!syncLoopStarted){
    syncLoopStarted=true;
    window.addEventListener('online',()=>{updateConnection();queueSync();});
    window.addEventListener('offline',updateConnection);
    setInterval(()=>{if(S.remote?.session&&navigator.onLine)runSync();},60000);
  }
}

export function wireSyncSettings(){
  $('#cloud-config').onsubmit=async e=>{
    e.preventDefault();
    try{
      const form=e.target;
      const config=validateConfig({url:form.elements.url.value.trim(),publishableKey:form.elements.key.value.trim()});
      const owner=await db.meta('cloudOwner'),old=await db.meta('cloudConfig');
      if(owner&&old?.url!==config.url)throw Error('此设备已绑定原云项目。其他项目请使用独立浏览器个人资料。');
      await db.setMeta('cloudConfig',config);
      S.remote=new SupabaseRemote(config);
      S.syncMessage='配置已保存，尚未登录；连通性未验证';
      await hooks.onRender();
      toast(S.syncMessage);
    }catch(e){
      $('#cloud-error').innerHTML=`<p class="error">${esc(e.message)}</p>`;
    }
  };

  if($('#toggle-knowledge-cloud-sync')){
    $('#toggle-knowledge-cloud-sync').onchange=async e=>{
      try{
        const on=Boolean(e.target.checked);
        await db.setMeta(KNOWLEDGE_CLOUD_ENABLED_KEY,on);
        S.knowledgeSyncMessage=on
          ?'已开启知识网络与学习路径增量云同步（点击下方同步或主同步生效）。'
          :'已关闭知识网络与学习路径增量云同步（仅保留本机保存与 V5 导出）。';
        await hooks.onRender();
        toast(S.knowledgeSyncMessage);
      }catch(err){fail(err);}
    };
  }
  if($('#sync-knowledge-now'))$('#sync-knowledge-now').onclick=()=>runKnowledgeSyncOnly();

  if($('#login-form')){
    $('#login-form').onsubmit=async e=>{
      e.preventDefault();
      const form=e.target,button=form.querySelector('button');
      button.disabled=true;
      try{
        const config=await db.meta('cloudConfig');
        if(!config)throw Error('请先保存有效的云端配置。');
        const candidate=new SupabaseRemote(config);
        const user=await candidate.login(form.elements.email.value.trim(),form.elements.password.value);
        try{await db.bindCloud(user.id,config.url);}
        catch(err){candidate.logout().catch(()=>{});throw err;}
        S.remote=candidate;
        S.syncMessage='已登录，准备同步';
        await hooks.onRender();
        await runSync();
      }catch(e){
        if($('#cloud-error'))$('#cloud-error').innerHTML=`<p class="error">${esc(e.message)}</p>`;
        S.syncMessage=e.message;
        updateConnection();
      }finally{button.disabled=false;}
    };

    $('#signup').onclick=async()=>{
      const form=$('#login-form');
      if(!form.reportValidity())return;
      try{
        const config=await db.meta('cloudConfig');
        if(!config)throw Error('请先保存云端配置。');
        const client=new SupabaseRemote(config);
        await client.signup(form.elements.email.value.trim(),form.elements.password.value);
        toast('注册请求已提交。若启用了邮箱确认，请确认后再登录。');
      }catch(e){
        $('#cloud-error').innerHTML=`<p class="error">${esc(e.message)}</p>`;
      }
    };
  }

  if($('#sync-now'))$('#sync-now').onclick=()=>runSync();
  if($('#logout'))$('#logout').onclick=async()=>{
    clearTimeout(syncTimer);
    try{await S.remote.logout();}catch{}
    S.syncMessage='已退出；此设备记录和账户绑定仍保留';
    S.knowledgeSyncMessage='';
    await hooks.onRender();
  };

  $$('[data-resolve]').forEach(b=>b.onclick=async()=>{
    try{
      await db.resolveConflict(b.dataset.id,b.dataset.resolve);
      await hooks.onRender();
      queueSync();
      toast('已保存冲突选择。同步前仍会核对最新云端版本。');
    }catch(e){fail(e);}
  });
}
