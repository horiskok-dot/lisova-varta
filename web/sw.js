const CACHE='forest-watch-v31';
const WATER_CACHE='forest-water-contours';
const ASSETS=['./','./index.html','./map-only.html','./map-only.css','./map-only.js','./ukraine-boundary.json','./ukraine-mask.js','./style.css','./design.css','./water-sites.css','./core.js','./app.js','./country.js','./ua-places.json','./live.js','./water-sites.js','./water-sites.json','./water-bodies.js','./water-bodies/index.json','./dnipro.js','./dnipro-areas.json','./install.js','./ui.js','./sync.js','./vendor/leaflet.js','./vendor/leaflet.css','./icon.svg','./icons/icon-192.png','./icons/icon-512.png','./manifest.webmanifest'];
const urls=ASSETS.map(p=>new URL(p,self.registration.scope).href);
const allowed=new Set(urls.map(p=>new URL(p).pathname));
const waterBodyPath=new URL('./water-bodies/',self.registration.scope).pathname;
const isWaterCell=path=>path.startsWith(waterBodyPath)&&/^-?\d+_-?\d+\.json$/.test(path.slice(waterBodyPath.length));
const appResponse=r=>r.ok&&!r.redirected&&r.headers.get('X-Forest-App')==='1';
self.addEventListener('install',e=>e.waitUntil((async()=>{const cache=await caches.open(CACHE);for(const url of urls){const r=await fetch(new Request(url,{cache:'reload'}));if(!appResponse(r))throw Error('Application assets unavailable');await cache.put(url,r);}await self.skipWaiting();})()));
async function migrateWaterCells(name){
  const previous=await caches.open(name);
  for(const request of await previous.keys()){
    if(!isWaterCell(new URL(request.url).pathname))continue;
    const saved=await previous.match(request);
    if(!saved)continue;
    const water=await caches.open(WATER_CACHE);
    if(!await water.match(request))await water.put(request,saved);
    await previous.delete(request);
  }
  await caches.delete(name);
}
self.addEventListener('activate',e=>e.waitUntil((async()=>{
  const names=(await caches.keys()).filter(name=>name.startsWith('forest-watch-')&&name!==CACHE);
  // Keep the previous cache readable if storage is too full to move one of its contours.
  for(const name of names)await migrateWaterCells(name).catch(()=>{});
  await self.clients.claim();
})()));
self.addEventListener('fetch',e=>{
  const url=new URL(e.request.url);
  if(url.origin!==self.location.origin||e.request.method!=='GET'||(!allowed.has(url.pathname)&&!isWaterCell(url.pathname)))return;
  const waterCell=isWaterCell(url.pathname);
  const stamp=url.searchParams.get('v');
  url.search='';
  if(waterCell&&/^\d{4}-\d{2}-\d{2}(?:-p2)?$/.test(stamp ?? ''))url.searchParams.set('v',stamp);
  const canonical=url.href;
  if(waterCell){
    e.respondWith((async()=>{
      const cache=await caches.open(WATER_CACHE);
      const saved=await cache.match(canonical)||await caches.match(canonical);
      if(saved)return saved;
      const response=await fetch(e.request);
      if(appResponse(response))await cache.put(canonical,response.clone()).catch(()=>{});
      return response;
    })());
    return;
  }
  e.respondWith((async()=>{try{const r=await fetch(e.request);if(appResponse(r)){const copy=r.clone();e.waitUntil(caches.open(CACHE).then(cache=>cache.put(canonical,copy)));}return r;}catch{return await caches.match(canonical)||(e.request.mode==='navigate'?await caches.match(new URL('./',self.registration.scope).href):null)||Response.error();}})());
});
