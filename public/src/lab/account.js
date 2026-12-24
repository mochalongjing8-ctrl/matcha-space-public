import {esc as e,toast} from '../ui/dom.js';
export const token=()=>sessionStorage.getItem('lab.token')||'';
export function scope(k){return (sessionStorage.getItem('lab.identity')||'guest')+'.'+k;}
export const local={
  getItem:k=>localStorage.getItem(scope(k)),
  setItem:(k,v)=>localStorage.setItem(scope(k),v),
  removeItem:k=>localStorage.removeItem(scope(k))
};
export async function account(el,hooks,open){
  const $=s=>el.querySelector(s);
  const b=(a,t)=>`<button data-account="${a}">${t}</button>`;
  const key='matcha.lab.v1';
  function login(){
    el.innerHTML=`<section><h3>本机学生账户</h3><p>用于本机 AI 出题和手动备份矩阵草稿。注册赠 3 次，签到每天加 1 次。游客可使用本地模板。</p>
    <p>工作台按账户分开，本机旧版学习记录仍由当前浏览器共享。共用设备请用不同浏览器配置文件。登录不迁移游客资料。</p>
    <label>用户名<input id="user" autocomplete="username"></label>
    <label>密码或重置后的新密码<input id="password" type="password" autocomplete="current-password" placeholder="至少 10 位"></label>
    <div class="ml-flex">${b('login','登录')}${b('register','注册学生账户')}</div>
    <details><summary>忘记密码</summary><label>注册时保存的恢复码<input id="recovery" type="password"></label>${b('reset','重置密码')}</details></section>`;
  }
  async function send(action,extra={}){
    const r=await fetch('./api/lab',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({task:'account',action,token:token(),...extra})});
    if(!r.ok)throw Error('请使用本机启动脚本打开账户服务');
    const data=await r.json();
    if(data.error)throw Error(data.error);
    return data;
  }
  function display(data){
    el.innerHTML=`<section><h3>${e(data.name)} · 剩余 ${data.balance} 次 AI 出题</h3>
      ${data.recovery?`<p>请离线保存一次性恢复码，离开后不再显示</p><pre>${e(data.recovery)}</pre>`:''}
      <p>本机服务只保存你主动备份的当前矩阵草稿。离线草稿留在本浏览器。旧版卡片不受此账户管理。</p>
      <div class="ml-flex">${b('checkin','今日签到')}${b('backup','备份矩阵草稿')}${data.hasBackup?b('download','下载备份')+b('restore','恢复草稿'):''}${local.getItem(key+'.beforeRestore')?b('rollback','撤销上次恢复'):''}${b('logout','退出登录')}</div>
      <details><summary>额度流水</summary>${data.ledger.map(x=>`<p>${e(new Date(x.stamp).toLocaleString())}　${x.delta>0?'+':''}${x.delta}</p>`).join('')}</details>
      <details><summary>注销本机学生账户</summary><label>密码<input id="password" type="password"></label>${b('delete','删除账户及本机服务备份')}</details></section>`;
  }
  function clear(){
    sessionStorage.removeItem('lab.token');sessionStorage.removeItem('lab.identity');login();
  }
  el.onclick=async ev=>{
    const action=ev.target.dataset.account;
    if(!action)return;
    ev.target.disabled=true;
    try{
      const draft=local.getItem(key);
      if(action==='rollback'){
        const prior=local.getItem(key+'.beforeRestore');
        if(prior&&confirm('用上次恢复前的草稿替换当前内容？')){
          local.setItem(key,prior);local.removeItem(key+'.beforeRestore');ev.target.remove();toast('已回退到恢复前');
        }
        return;
      }
      if(action==='backup'&&!draft)throw Error('请先录入一道矩阵题');
      if(action==='backup'&&!confirm('将当前矩阵草稿（含题图）备份至本机服务，替换此账户之前的备份？'))return;
      if(action==='delete'&&!confirm('永久删除当前账户、服务备份及此浏览器对应的工作台草稿？'))return;
      const data=await send(action==='restore'?'download':action,{name:$('#user')?.value,password:$('#password')?.value,recovery:$('#recovery')?.value,draft:action==='backup'?draft:undefined});
      if(!el.isConnected)return;
      if(data.out){
        if(action==='delete'){
          const prefix=scope('');
          for(const k of Object.keys(localStorage))if(k.startsWith(prefix))localStorage.removeItem(k);
        }
        clear();return;
      }
      if(action==='download'||action==='restore'){
        const restored=JSON.parse(data.draft);
        if(!Array.isArray(restored?.matrix)||!Array.isArray(restored.steps)||!Array.isArray(restored.history)||!Array.isArray(restored.flags))throw Error('没有可恢复的草稿');
        if(action==='download'){
          const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([data.draft]));a.download='抹茶矩阵备份.json';a.click();
          setTimeout(()=>URL.revokeObjectURL(a.href),2000);return;
        }
        if(confirm('恢复 '+restored.matrix.length+' 行矩阵，替换当前草稿？原草稿另存于此浏览器。')){
          if(draft)local.setItem(key+'.beforeRestore',draft);
          local.setItem(key,data.draft);display(await send('info'));toast('已恢复');
        }
        return;
      }
      if(data.token){sessionStorage.setItem('lab.token',data.token);sessionStorage.setItem('lab.identity',data.id);}
      display(data);
    }catch(err){toast(err.message);}
    finally{ev.target.disabled=false;}
  };
  if(token()){
    try{display(await send('info'));}
    catch(err){toast(err.message);login();el.insertAdjacentHTML('beforeend',b('local','仅退出当前标签页'));el.lastElementChild.onclick=v=>{v.stopPropagation();clear();};}
  }else login();
}
