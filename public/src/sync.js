export function validateConfig(config){
 let url;try{url=new URL(config.url);}catch{throw Error('请先填写 Supabase 项目地址和公开密钥。');}
 if(url.protocol!=='https:'||url.username||url.password||url.pathname!=='/'||url.search||url.hash||!url.hostname.endsWith('.supabase.co'))throw Error('请使用 https://项目编号.supabase.co 格式的官方项目地址。');
 const key=config.publishableKey;if(typeof key!=='string'||!key||key.startsWith('sb_secret_')||key==='service_role')throw Error('只能填写 publishable / anon 公开密钥，不能使用服务端密钥。');
 if(!key.startsWith('sb_publishable_')){try{const payload=JSON.parse(atob(key.split('.')[1].replace(/-/g,'+').replace(/_/g,'/')));if(payload.role!=='anon')throw Error();}catch{throw Error('请填写有效的 publishable key 或 role=anon 的公开密钥。');}}
 return {url:url.origin,publishableKey:key};
}
export class SupabaseRemote {
 constructor(config){this.config=validateConfig(config);this.session=null;}
 async request(path,options={},authenticated=true){
  if(authenticated&&!this.session)throw Error('请先登录云同步账号。');
  if(authenticated&&Date.now()>this.session.expires_at-60000)await this.refresh();
  const response=await fetch(this.config.url+path,{...options,headers:{apikey:this.config.publishableKey,'Content-Type':'application/json',...(authenticated?{Authorization:'Bearer '+this.session.access_token}:{}),...options.headers},cache:'no-store',signal:AbortSignal.timeout(30000)});
  const body=await response.json().catch(()=>({}));if(!response.ok){if(response.status===401)this.session=null;throw Error(body.msg||body.message||body.error_description||'云同步请求失败（'+response.status+'），本地记录已保留。');}return body;
 }
 keepSession(s){if(!s?.access_token||!s?.user?.id)throw Error('登录未完成，请检查邮箱确认状态。');this.session={...s,expires_at:Date.now()+(s.expires_in??3600)*1000};return s.user;}
 async login(email,password){return this.keepSession(await this.request('/auth/v1/token?grant_type=password',{method:'POST',body:JSON.stringify({email,password})},false));}
 async signup(email,password){return this.request('/auth/v1/signup',{method:'POST',body:JSON.stringify({email,password})},false);}
 async refresh(){const token=this.session?.refresh_token;if(!token)throw Error('登录已过期，请重新登录。');try{this.keepSession(await this.request('/auth/v1/token?grant_type=refresh_token',{method:'POST',body:JSON.stringify({refresh_token:token})},false));}catch(e){this.session=null;throw e;}}
 async logout(){const previous=this.session;this.session=null;if(previous)await this.request('/auth/v1/logout',{method:'POST',headers:{Authorization:'Bearer '+previous.access_token}},false);}
 pull(offset){return this.request(`/rest/v1/matcha_records?select=id,version,payload&order=id.asc&limit=100&offset=${offset}`);}
 push(row){return this.request('/rest/v1/rpc/apply_matcha_record',{method:'POST',body:JSON.stringify({p_id:row.id,p_expected:row.baseVersion??0,p_payload:row.data})});}
}
export class SyncEngine {
 constructor(store,remote){this.store=store;this.remote=remote;}
 async run(){
  await this.store.backup('同步前自动快照');
  let offset=0,page;do{page=await this.remote.pull(offset);if(!Array.isArray(page))throw Error('云端返回格式不正确。');for(const row of page)await this.store.acceptRemote(row);offset+=page.length;}while(page.length===100);
  const blocked=new Set((await this.store.allConflicts()).map(c=>c.id));
  for(const row of await this.store.allRecords()){if(!row.dirty||blocked.has(row.id))continue;const result=await this.remote.push(row);if(!result?.record)throw Error('云端响应缺少版本信息。');if(result.conflict)await this.store.acceptRemote(result.record);else await this.store.acknowledge(result.record,row.localRevision);}
 }
}
