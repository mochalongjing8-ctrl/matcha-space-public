importScripts('./precache-manifest.js');
const CACHE='matcha-v3-'+self.MATCHA_VERSION;
const urls=self.MATCHA_FILES.map(p=>new URL(p,self.registration.scope).href);
const allowed=new Set(urls);
self.addEventListener('install',event=>{event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(urls)));});
self.addEventListener('activate',event=>{event.waitUntil((async()=>{for(const key of await caches.keys())if(key.startsWith('matcha-v3-')&&key!==CACHE)await caches.delete(key);await self.clients.claim();})());});
self.addEventListener('message',event=>{if(event.data?.type==='SKIP_WAITING')self.skipWaiting();});
self.addEventListener('fetch',event=>{
 const url=new URL(event.request.url);if(event.request.method!=='GET'||url.origin!==self.location.origin)return;
 // Cloud requests, config, auth tokens, and arbitrary user URLs never enter Cache Storage.
 if(event.request.mode==='navigate'&&url.href.startsWith(self.registration.scope)){
  event.respondWith(caches.open(CACHE).then(async cache=>(await cache.match(new URL('./index.html',self.registration.scope).href))||fetch(event.request)));return;
 }
 url.search='';url.hash='';if(!allowed.has(url.href))return;
 event.respondWith(caches.open(CACHE).then(async cache=>(await cache.match(url.href))||fetch(event.request)));
});
