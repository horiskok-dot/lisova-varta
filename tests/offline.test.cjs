const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
function worker(){const listeners={},stores=new Map();let mode='app',activated=false;const key=x=>typeof x==='string'?x:x.url;const cache=name=>{if(!stores.has(name))stores.set(name,new Map());return {put:async(k,v)=>stores.get(name).set(key(k),v.clone()),match:async k=>stores.get(name).get(key(k))?.clone(),keys:async()=>[...stores.get(name).keys()].map(url=>new Request(url)),delete:async k=>stores.get(name).delete(key(k))};};const caches={open:async name=>cache(name),keys:async()=>[...stores.keys()],delete:async name=>stores.delete(name),match:async k=>{for(const store of stores.values())if(store.has(key(k)))return store.get(key(k)).clone();}};
  const self={registration:{scope:'https://field.example/'},location:new URL('https://field.example/'),addEventListener:(name,fn)=>listeners[name]=fn,skipWaiting:async()=>{activated=true;},clients:{claim:async()=>{}}};
  const fetch=async req=>{if(mode==='offline')throw Error('Offline');if(mode==='login')return new Response('Login page');return new Response('Application '+new URL(key(req)).pathname,{headers:{'X-Forest-App':'1'}});};
  vm.runInNewContext(fs.readFileSync(__dirname+'/../web/sw.js','utf8'),{self,caches,fetch,URL,Request,Response,Set,Error,Promise});
  const event=async name=>{let promise;listeners[name]({waitUntil:p=>promise=p});return promise;};
  return {caches,mode:value=>mode=value,activated:()=>activated,install:()=>event('install'),activate:()=>event('activate'),request:async path=>{let response;const tasks=[];listeners.fetch({request:new Request('https://field.example'+path),respondWith:p=>response=p,waitUntil:p=>tasks.push(p)});const result=await response;await Promise.all(tasks);return result;}};
}
test('offline shell opens from cache after a successful installation',async()=>{const w=worker();await w.install();assert.equal(w.activated(),true);w.mode('offline');const r=await w.request('/');assert.equal(r.status,200);assert.ok((await r.text()).startsWith('Application'));});
test('login responses cannot replace the cached application',async()=>{const w=worker();await w.install();w.mode('login');assert.equal(await(await w.request('/')).text(),'Login page');w.mode('offline');assert.ok((await(await w.request('/')).text()).startsWith('Application'));});
test('API and sign-in routes are not intercepted by the offline worker',async()=>{const w=worker();await w.install();assert.equal(await w.request('/api/weather?lat=50&lng=30'),undefined);assert.equal(await w.request('/signin-with-chatgpt'),undefined);});
test('installation rejects an authentication page instead of announcing offline readiness',async()=>{const w=worker();w.mode('login');await assert.rejects(w.install(),/Application assets unavailable/);assert.equal(w.activated(),false);});

test('a viewed water cell is available offline only for the same snapshot',async()=>{
  const w=worker();
  await w.install();
  const path='/water-bodies/63_99.json?v=2026-11-30';
  assert.equal((await w.request(path)).status,200);
  w.mode('offline');
  assert.equal(await (await w.request(path)).text(),'Application /water-bodies/63_99.json');
  await assert.rejects(w.request('/water-bodies/63_99.json?v=2026-12-01'),/Offline/);
});

test('updating the offline app preserves viewed water cells while removing the previous shell',async()=>{
  const w=worker();
  const path='/water-bodies/70_96.json?v=2026-11-30-p2';
  const previous=await w.caches.open('forest-watch-v28');
  await previous.put('https://field.example'+path,new Response('Saved water geometry'));
  await previous.put('https://field.example/',new Response('Previous shell'));
  await w.install();
  await w.activate();
  assert.ok(!(await w.caches.keys()).includes('forest-watch-v28'));
  w.mode('offline');
  assert.equal(await (await w.request(path)).text(),'Saved water geometry');
  assert.equal(await (await w.request('/')).text(),'Application /');
});
