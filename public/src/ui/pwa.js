// PWA 离线注册、保存后更新横幅、应用安装引导与本机储存空间查询。
// 负责人：Claude。保持 sw.js 注册及 controllerchange 前排空编辑器队列的保护逻辑。
import {$,fail,toast} from './dom.js';
import {S} from './state.js';
import {updateConnection} from './sync-ui.js';

let hooks={onDrainEditor:async()=>{}};

export function setPwaHooks(nextHooks){
  hooks={...hooks,...nextHooks};
}

export async function installApp(){
  if(!S.installPrompt)return;
  await S.installPrompt.prompt();
  S.installPrompt=null;
  $('#install').hidden=true;
}

export function wireInstallButton(){
  window.addEventListener('beforeinstallprompt',e=>{
    e.preventDefault();
    S.installPrompt=e;
    $('#install').hidden=false;
  });
  $('#install').onclick=installApp;
  $('#apply-update').onclick=async()=>{
    try{
      await hooks.onDrainEditor();
      S.registration?.waiting?.postMessage({type:'SKIP_WAITING'});
    }catch(e){fail(e);}
  };
}

export async function showStorage(){
  const el=$('#storage-info');
  if(!el)return;
  const estimate=await navigator.storage?.estimate?.();
  const persisted=await navigator.storage?.persisted?.();
  el.textContent=`本机约使用 ${estimate?Math.round((estimate.usage||0)/1024/1024*10)/10:'未知'} MB。${persisted?'已获持久保存许可。':'尚未获持久保存许可。'} ${navigator.serviceWorker?.controller?'离线资源已就绪。':'首次缓存准备中，请保持联网片刻。'}`;
}

export function wirePwaSettings(){
  $('#persist-storage').onclick=async()=>{
    try{
      const granted=await navigator.storage?.persist?.();
      toast(granted?'浏览器已同意持久保存，仍建议定期导出备份。':'浏览器尚未授予持久保存；可以安装应用后再试，并定期导出。');
      showStorage();
    }catch(e){fail(e);}
  };
  $('#install-settings').onclick=()=>{
    $('#install-help').hidden=false;
    if(S.installPrompt)installApp();
  };
  $('#check-update').onclick=async()=>{
    try{
      await S.registration?.update();
      toast('已检查更新。有新版本时会显示更新入口。');
    }catch{toast('无法检查更新，请联网后重试。');}
  };
}

export async function setupPWA(){
  if(!('serviceWorker'in navigator))return;
  try{
    S.registration=await navigator.serviceWorker.register('./sw.js');
    const show=()=>{
      if(S.registration.waiting&&navigator.serviceWorker.controller)$('#update-banner').hidden=false;
    };
    show();
    S.registration.addEventListener('updatefound',()=>{
      const worker=S.registration.installing;
      worker?.addEventListener('statechange',()=>{
        if(worker.state==='installed'){show();updateConnection();}
      });
    });
    let controlled=!!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange',async()=>{
      if(controlled){
        try{
          await hooks.onDrainEditor();
          if($('#detail')?.open)toast('新版本已就绪。关闭学习卡片后刷新即可完成更新。');
          else location.reload();
        }catch(e){toast('更新已暂缓：'+e.message);}
      }
      controlled=true;
      updateConnection();
    });
    await navigator.serviceWorker.ready;
    updateConnection();
  }catch{
    S.syncMessage='离线缓存未完成，请使用 localhost 或 HTTPS 并重新打开';
    updateConnection();
  }
}
