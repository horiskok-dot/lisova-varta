const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {JSDOM,VirtualConsole}=require('jsdom');
const root=require('node:path').resolve(__dirname,'..');
const tick=()=>new Promise(r=>setTimeout(r,0));
async function settle(){for(let i=0;i<4;i++)await tick();}
function setup(t,{failWater=false,seeds={},sitePoints=[]}={}){
  const errors=[],downloads=[],images=[],calls=[],markerOptions=[];
  const vc=new VirtualConsole();vc.on('jsdomError',e=>errors.push(e));
  const dom=new JSDOM(fs.readFileSync(root+'/web/index.html','utf8'),{url:'https://field.example/',runScripts:'outside-only',pretendToBeVisual:true,virtualConsole:vc});
  const w=dom.window,$=s=>w.document.querySelector(s);
  for(const [key,value]of Object.entries(seeds))w.localStorage.setItem(key,value);
  t.after(()=>{dom.window.close();assert.deepEqual(errors.map(e=>e.message),[]);});
  w.confirm=()=>{throw Error('Native confirm must not be used');};
  w.HTMLElement.prototype.scrollIntoView=function(){};
  w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  w.HTMLDialogElement.prototype.close=function(){this.open=false;};
  w.Blob=global.Blob;
  w.URL.createObjectURL=blob=>{downloads.push({blob});return 'blob:fixture/'+downloads.length;};w.URL.revokeObjectURL=()=>{};
  w.HTMLAnchorElement.prototype.click=function(){if(this.download){const entry=downloads.at(-1);if(entry)entry.name=this.download;}};
  w.HTMLCanvasElement.prototype.getContext=()=>({drawImage(){}});
  w.HTMLCanvasElement.prototype.toDataURL=()=> 'data:image/jpeg;base64,aGVsbG8=';
  w.Image=class{constructor(){this.width=64;this.height=64;images.push(this);}set src(value){this._src=value;}get src(){return this._src;}};
  const layers=new Set(),listeners={};
  let center={lat:50.55,lng:30.35};
  const bounds={getSouth:()=>50.53,getNorth:()=>50.57,getWest:()=>30.32,getEast:()=>30.38};
  const map={setView(p){center=Array.isArray(p)?{lat:p[0],lng:p[1]}:p;return this;},getCenter:()=>center,getBounds:()=>bounds,getZoom:()=>14,invalidateSize(){},fitBounds(){return this;},fire(name,event){for(const fn of listeners[name]||[])fn(event);return this;},hasLayer:l=>layers.has(l),removeLayer:l=>layers.delete(l),on(names,fn){for(const name of names.split(' ')){listeners[name]??=[];listeners[name].push(fn);}return this;}};
  const layer=()=>({addTo(target){if(target===map)layers.add(this);return this;},clearLayers(){},on(){return this;},bindPopup(){return this;}});
  w.L={map:()=>map,layerGroup:layer,tileLayer:layer,polyline:layer,polygon:layer,rectangle:layer,marker:(pos,options)=>{markerOptions.push(options);return layer();},divIcon:props=>props,latLngBounds:p=>p};
  const fetchedAt=new Date().toISOString();
  const localDay=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Kyiv',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(fetchedAt));
  w.fetch=async(url,{signal}={})=>{if(signal?.aborted)throw new w.DOMException('Aborted','AbortError');calls.push(String(url));const json=body=>({ok:true,status:200,json:async()=>body});
    if(String(url)==='water-sites.json')return json({source:'OpenStreetMap',fetchedAt,points:sitePoints});
    if(String(url).includes('/forecast'))return json({timezone:'Europe/Kyiv',current:{time:localDay+'T00:00',temperature_2m:13.5,relative_humidity_2m:70,wind_speed_10m:10,wind_direction_10m:20},daily:{time:[localDay],temperature_2m_max:[20],precipitation_sum:[0]}});
    if(String(url).startsWith('/api/fires?'))return json({source:'NASA FIRMS · VIIRS NOAA-20 · Europe 24h',fetchedAt,latestObservation:fetchedAt,bounds:{south:50.53,north:50.57,west:30.32,east:30.38},count:0,points:[]});
    if(String(url).startsWith('/api/road-table?'))return json({close:[true,true],durations:[[0,240],[360,0]]});
    if(String(url).startsWith('/api/road-route?'))return json({distance:3460,legSeconds:[240,360],geometry:[[30.35,50.55],[30.36,50.56],[30.35,50.55]]});
    if(String(url).includes('/api/water'))return failWater?{ok:false,status:502,json:async()=>({error:'Источник недоступен'})}:json({source:'OpenStreetMap',fetchedAt,bounds:{south:50.53,north:50.57,west:30.32,east:30.38},points:[{id:'osm-node-1',name:'Тестовый гидрант',lat:50.551,lng:30.351,geometryType:'node',geometry:null,kind:'fire_hydrant',access:'не указан',url:'https://www.openstreetmap.org/node/1'},{id:'osm-way-2',name:'Тестовый водоём',lat:50.551,lng:30.351,geometryType:'way',geometry:[[[50.55,30.35],[50.56,30.35],[50.56,30.36],[50.55,30.35]]],kind:'pond',access:'не указан',url:'https://www.openstreetmap.org/way/2'}]});
    throw Error('Unexpected fixture request');
  };
  w.eval("'use strict';\n"+['core.js','app.js','live.js','water-sites.js','ui.js'].map(file=>fs.readFileSync(root+'/web/'+file,'utf8')).join('\n'));
  function field(id,value){$('#'+id).value=value;$('#'+id).dispatchEvent(new w.Event('change',{bubbles:true}));}
  function upload(file){Object.defineProperty($('#point-photo'),'files',{configurable:true,value:[file]});$('#point-photo').dispatchEvent(new w.Event('change',{bubbles:true}));}
  function save(){ $('#point-form').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true})); }
  function create(name='Полевой объект'){ $('#add').click();field('point-name',name);save(); }
  const journal=()=>JSON.parse(w.localStorage.getItem('forest-watch-v1'));
  function clickMap(lat,lng,originalEvent){map.fire('click',{latlng:{lat,lng},originalEvent});}
  return {w,$,field,upload,save,create,journal,images,downloads,calls,clickMap,markerOptions,triggerMap:name=>{for(const fn of listeners[name]||[])fn();}};
}
test('a map double-click does not start a new journal record', async t=>{
  const a=setup(t);
  await settle();
  a.clickMap(50.55,30.35,{detail:1});
  a.clickMap(50.55,30.35,{detail:2});
  a.triggerMap('dblclick');
  await new Promise(resolve=>setTimeout(resolve,330));
  assert.equal(a.$('#editor').open,false);
  a.clickMap(50.55,30.35,{detail:1});
  await new Promise(resolve=>setTimeout(resolve,330));
  assert.equal(a.$('#editor').open,true);
});
test('section routes avoid fragment anchors and preserve legacy links',async t=>{const a=setup(t);await settle();assert.equal(a.w.location.hash,'#/map');a.w.location.hash='#tasks';await settle();assert.equal(a.w.document.body.dataset.activeView,'tasks');assert.equal(a.w.location.hash,'#/tasks');a.$('[data-view="map"]').click();assert.equal(a.w.location.hash,'#/map');assert.equal(a.w.document.body.dataset.activeView,'map');});
test('OSM preview cancellation does not save; explicit save creates one record',async t=>{const a=setup(t);await settle();a.$('#source-panel').open=true;a.$('#water-refresh').click();await settle();a.$('.source-list-item').click();assert.ok(a.$('#editor').open);assert.equal(a.journal().points.length,0);a.$('.close-dialog').click();assert.equal(a.$('#editor').open,false);assert.equal(a.journal().points.length,0);a.$('.source-list-item').click();a.save();assert.equal(a.journal().points.length,1);assert.equal(a.journal().points[0].status,'needs');assert.equal(a.journal().points[0].checkedAt,'');assert.ok(a.$('.source-list-item').textContent.includes('Відкрити запис'));});
test('water area needs a user-selected access location before creating a journal point',async t=>{const a=setup(t);await settle();a.$('#water-refresh').click();await settle();a.$('#water-data').querySelectorAll('.source-list-item')[1].click();assert.equal(a.$('#editor').open,false);assert.equal(a.journal().points.length,0);a.clickMap(50.555,30.355);assert.ok(a.$('#editor').open);a.save();const point=a.journal().points[0];assert.equal(point.lat,50.555);assert.equal(point.lng,30.355);assert.match(point.note,/користувач позначив на мапі/);assert.equal(point.status,'needs');});
test('mobile controls retain journal state across object view, expanded map and field mode',async t=>{const a=setup(t);await settle();a.$('#show-objects').click();assert.equal(a.$('.workspace').dataset.pane,'objects');a.$('#mobile-add').click();a.field('point-name','Мобильная запись');a.save();assert.equal(a.$('#mobile-object-count').textContent,'1');a.$('#show-map').click();a.$('#map-expand').click();assert.ok(a.w.document.body.classList.contains('map-expanded'));a.w.dispatchEvent(new a.w.KeyboardEvent('keydown',{key:'Escape'}));assert.equal(a.w.document.body.classList.contains('map-expanded'),false);a.$('#mobile-menu').click();assert.ok(a.$('#tools-dialog').open);a.$('#tools-mode').click();assert.equal(a.$('#tools-dialog').open,false);assert.ok(a.$('#water-refresh').disabled);assert.equal(a.journal().points[0].name,'Мобильная запись');a.$('[data-view="tasks"]').click();assert.equal(a.w.document.body.dataset.activeView,'tasks');assert.equal(a.$('[data-view="tasks"]').getAttribute('aria-current'),'page');});
test('unsaved-change dialog retains draft on cancel and closes only after confirmation',async t=>{const a=setup(t);await settle();a.$('#add').click();a.field('point-name','Черновик');a.$('.close-dialog').click();assert.ok(a.$('#confirm-dialog').open);a.$('#confirm-cancel').click();await settle();assert.ok(a.$('#editor').open);assert.equal(a.$('#point-name').value,'Черновик');assert.equal(a.journal().points.length,0);a.$('.close-dialog').click();a.$('#confirm-accept').click();await settle();assert.equal(a.$('#editor').open,false);assert.equal(a.journal().points.length,0);});
test('late photo completion cannot attach an image to the next object',async t=>{const a=setup(t);await settle();a.$('#add').click();a.upload({type:'image/png',size:100});assert.ok(a.$('#save-point').disabled);a.$('.close-dialog').click();a.$('#confirm-accept').click();await settle();a.$('#add').click();a.images[0].onload();await settle();assert.equal(a.$('#photo-preview').children.length,0);assert.equal(a.$('#save-point').disabled,false);a.field('point-name','Следующий объект');a.save();assert.equal(a.journal().points[0].photo,'');});
test('a problem can be assigned, saved, reopened and resolved without lingering overdue count',async t=>{const a=setup(t);await settle();a.$('#add').click();a.field('point-name','Перекрытый проезд');a.field('point-type','obstacle');a.field('point-status','problem');a.field('point-owner','Патруль');a.field('point-due','2020-01-01');a.save();assert.equal(a.$('#stat-problem').textContent,'1');a.$('[data-view="tasks"]').click();assert.ok(a.$('#tasks-list').textContent.includes('Прострочено'));a.$('[data-task]').click();a.field('point-status','resolved');a.save();assert.equal(a.$('#stat-problem').textContent,'0');assert.equal(a.$('#stat-stale').textContent,'0');assert.equal(a.journal().points[0].owner,'Патруль');});
test('field mode disables network refresh and preserves records',async t=>{const a=setup(t);await settle();a.create();const before=a.calls.length;a.$('#offline-toggle').click();assert.ok(a.$('#weather-refresh').disabled);assert.ok(a.$('#water-refresh').disabled);assert.ok(a.w.document.body.classList.contains('field-mode'));a.$('#water-refresh').click();await settle();assert.equal(a.calls.length,before);assert.equal(a.journal().points.length,1);assert.equal(a.$('#field-notice').hidden,false);a.$('#offline-toggle').click();assert.equal(a.$('#water-refresh').disabled,false);});
test('pre-trip update reports forecast and satellite coverage and keeps offline copies distinct',async t=>{
  const a=setup(t);
  await settle();
  a.$('#sources-open').click();
  assert.equal(a.$('#source-panel').open,true);
  a.$('#trip-refresh').click();
  await settle();
  assert.match(a.$('#trip-weather').textContent,/До 20,0 °C сьогодні · Вітер 10,0 км\/год/);
  assert.match(a.$('#trip-fires').textContent,/У завантаженій ділянці позначок не знайдено/);
  a.$('#offline-toggle').click();
  assert.equal(a.$('#trip-refresh').disabled,true);
  assert.match(a.$('#trip-fires').textContent,/^Збережена копія/);
  a.$('#trip-route').click();
  assert.equal(a.w.location.hash,'#/route');
});
test('cached weather warns at expiry while the field session stays open',async t=>{
  const a=setup(t);
  await settle();
  const {fetchedAt}=JSON.parse(a.w.localStorage.getItem('forest-source-weather'));
  let now=Date.parse(fetchedAt)+59*60000;
  a.w.Date.now=()=>now;
  const setTimer=a.w.setTimeout.bind(a.w);
  let expiry,delay;
  a.w.setTimeout=(callback,wait,...args)=>{
    if(callback.name!=='updateSourceFreshness')return setTimer(callback,wait,...args);
    expiry=callback;delay=wait;return 0;
  };
  a.$('#offline-toggle').click();
  assert.match(a.$('#weather-data .source-time').textContent,/^Збережена копія/);
  assert.equal(a.$('#weather-data .age-warning').hidden,true);
  assert.match(a.$('#source-summary').textContent,/13,5 °C/);
  assert.equal(delay,60000);
  now+=delay;
  expiry();
  assert.equal(a.$('#weather-data .age-warning').hidden,false);
  assert.match(a.$('#source-summary').textContent,/Погода: застарілі дані/);
  assert.doesNotMatch(a.$('#source-summary').textContent,/13,5 °C/);
});
test('repeated API failures show one error rather than stacking messages',async t=>{const a=setup(t,{failWater:true});await settle();for(let i=0;i<3;i++){a.$('#water-refresh').click();await settle();}assert.equal(a.$('#water-data').querySelectorAll('.load-error').length,1);assert.equal(a.$('#water-refresh').disabled,false);});
test('journal and route exports contain actual records and escaped GPX waypoints',async t=>{const a=setup(t);await settle();a.create('Озеро <A> & B');a.$('#export').click();const backup=JSON.parse(await a.downloads.at(-1).blob.text());assert.equal(backup.points[0].name,'Озеро <A> & B');a.$('#plan').click();assert.equal(a.$('#export-route'),null);a.$('#pick-base').click();a.clickMap(50.55,30.35);assert.equal(a.journal().baseSet,true);await a.$('#plan').onclick();assert.ok(a.$('#export-route'));assert.match(a.$('#route-result').textContent,/18 хв із поверненням/);a.$('#export-route').click();const xml=await a.downloads.at(-1).blob.text();assert.ok(xml.includes('Озеро &lt;A&gt; &amp; B'));assert.ok(xml.includes('<trkpt lat="50.56" lon="30.36"/>'));assert.ok(a.downloads.at(-1).name.endsWith('.gpx'));});
test('cross-tab change prevents an open stale editor from overwriting a record',async t=>{const a=setup(t);await settle();a.create();a.$('[data-point]').click();a.field('point-note','Моя заметка');const other=a.journal();other.points[0].note='Изменено другой вкладкой';a.w.localStorage.setItem('forest-watch-v1',JSON.stringify(other));a.w.dispatchEvent(new a.w.StorageEvent('storage',{key:'forest-watch-v1',newValue:JSON.stringify(other)}));a.save();assert.ok(a.$('#form-error').textContent.includes('іншій вкладці'));assert.equal(a.journal().points[0].note,'Изменено другой вкладкой');});
test('import cancellation preserves data; confirmed import replaces journal',async t=>{const a=setup(t);await settle();a.create('Исходный объект');const backup=a.journal();backup.points[0].name='Восстановленный объект';const file={size:1000,text:async()=>JSON.stringify(backup)};const input=a.$('#import');Object.defineProperty(input,'files',{configurable:true,value:[file]});input.dispatchEvent(new a.w.Event('change'));await settle();assert.ok(a.$('#confirm-dialog').open);a.$('#confirm-cancel').click();await settle();assert.equal(a.journal().points[0].name,'Исходный объект');input.dispatchEvent(new a.w.Event('change'));await settle();a.$('#confirm-accept').click();await settle();assert.equal(a.journal().points[0].name,'Восстановленный объект');});
test('quota failure keeps the editor open and does not report a successful save',async t=>{const a=setup(t);await settle();const native=a.w.Storage.prototype.setItem;a.w.Storage.prototype.setItem=function(key,value){if(key==='forest-watch-v1')throw new a.w.DOMException('Full','QuotaExceededError');return native.call(this,key,value);};a.$('#add').click();a.field('point-name','Не сохранён');a.save();assert.ok(a.$('#editor').open);assert.equal(a.journal().points.length,0);assert.ok(a.$('#toast').textContent.includes('Не вдалося зберегти'));});
test('unreadable journal is retained for recovery before a new record is saved',async t=>{const raw='{corrupted';const a=setup(t,{seeds:{'forest-watch-v1':raw}});await settle();assert.ok(a.$('.storage-banner'));assert.equal(a.w.localStorage.getItem('forest-recovery-json'),raw);a.create();assert.equal(a.journal().points.length,1);assert.equal(a.w.localStorage.getItem('forest-recovery-json'),raw);});

test('one water body can have multiple distinct inspection access points',async t=>{const a=setup(t);await settle();a.$('#water-refresh').click();await settle();for(const [lat,lng] of [[50.555,30.355],[50.556,30.356]]){a.$('#water-data').querySelectorAll('.source-list-item')[1].click();assert.equal(a.$('#editor').open,false);a.clickMap(lat,lng);a.save();}const points=a.journal().points;assert.equal(points.length,2);assert.notEqual(points[0].id,points[1].id);assert.deepEqual(points.map(p=>p.lat),[50.555,50.556]);assert.ok(points.every(p=>p.status==='needs'&&!p.checkedAt));});
test('choosing a water access point cancels pending base selection',async t=>{const a=setup(t);await settle();a.$('#water-refresh').click();await settle();a.$('#pick-base').click();a.$('#water-data').querySelectorAll('.source-list-item')[1].click();a.clickMap(50.555,30.355);assert.ok(a.$('#editor').open);assert.equal(a.journal().baseSet,false);});
test('water checklist keeps source notes and does not duplicate or mark inspected',async t=>{const a=setup(t);await settle();a.$('#add').click();a.field('point-name','Огляд води');a.field('point-note','Джерело OSM');a.$('#water-checklist').click();a.$('#water-checklist').click();assert.equal(a.$('#point-note').value.split('Чекліст огляду води:').length,2);assert.ok(a.$('#point-note').value.startsWith('Джерело OSM'));a.save();const p=a.journal().points[0];assert.equal(p.status,'needs');assert.equal(p.checkedAt,'');assert.match(p.note,/місце розвороту/);a.$('#add').click();a.field('point-type','vegetation');assert.ok(a.$('#water-checklist').hidden);});
test('water location picking is cancelled when changing sections',async t=>{const a=setup(t);await settle();a.$('#water-refresh').click();await settle();a.$('#water-data').querySelectorAll('.source-list-item')[1].click();assert.ok(a.w.ForestMapClick);a.$('[data-view="tasks"]').click();assert.equal(a.w.ForestMapClick,null);assert.equal(a.journal().points.length,0);});

test('dense water infrastructure is grouped and never silently added to the journal',async t=>{const sitePoints=Array.from({length:80},(_,i)=>({id:'osm-node-'+(i+100),name:'Гідрант',kind:'fire_hydrant',access:'не вказано',lat:50.55+i/1000000,lng:30.35,url:'https://www.openstreetmap.org/node/'+(i+100)}));const a=setup(t,{sitePoints});await settle();assert.match(a.$('#water-sites-status').textContent,/80 місць/);assert.ok(a.markerOptions.some(options=>options?.icon?.html?.includes('inspection-cluster')));assert.equal(a.$('#water-sites-items').querySelectorAll('button').length,50);assert.equal(a.journal().points.length,0);a.$('#water-sites-visible').click();assert.match(a.$('#water-sites-status').textContent,/приховано/);assert.equal(a.journal().points.length,0);});

test('popup auto-pan does not destroy the open water preview',async t=>{const a=setup(t,{sitePoints:[{id:'osm-node-123',name:'Гідрант',kind:'fire_hydrant',access:'не вказано',lat:50.55,lng:30.35,url:'https://www.openstreetmap.org/node/123'}]});await settle();const before=a.markerOptions.length;a.triggerMap('popupopen');a.triggerMap('moveend');assert.equal(a.markerOptions.length,before);a.triggerMap('popupclose');await settle();assert.ok(a.markerOptions.length>before);assert.equal(a.journal().points.length,0);});

test('OSM water markers render beneath an overlapping journal marker',async t=>{
  const site={id:'osm-node-123',name:'Гідрант',kind:'fire_hydrant',access:'не вказано',lat:50.55,lng:30.35,url:'https://www.openstreetmap.org/node/123'};
  const point={id:site.id,name:'Перевірений гідрант',type:'water',status:'verified',priority:'medium',lat:site.lat,lng:site.lng,owner:'',checkedAt:'',due:'',note:'',photo:''};
  const journal={version:1,demo:false,baseSet:false,base:{lat:site.lat,lng:site.lng},points:[point],log:[]};
  const a=setup(t,{sitePoints:[site],seeds:{'forest-watch-v1':JSON.stringify(journal)}});
  await settle();
  const fieldPin=a.markerOptions.find(options=>options?.title?.startsWith(point.name));
  const sourcePin=a.markerOptions.find(options=>options?.title===site.name);
  assert.ok(sourcePin.zIndexOffset<(fieldPin.zIndexOffset??0));
});

test('route tab returns from start selection and cancellation without creating a record',async t=>{
  const a=setup(t);
  await settle();
  a.$('[data-view="route"]').click();
  assert.equal(a.w.location.hash,'#/route');
  assert.equal(a.$('#map-view').hidden,true);
  a.$('#pick-base').click();
  assert.equal(a.w.location.hash,'#/map');
  assert.equal(a.$('#route-pick-banner').hidden,false);
  a.$('#cancel-base').click();
  assert.equal(a.w.location.hash,'#/route');
  assert.equal(a.journal().baseSet,false);
  a.$('#pick-base').click();
  a.clickMap(50.55,30.35);
  assert.equal(a.w.location.hash,'#/route');
  assert.equal(a.$('#route-pick-banner').hidden,true);
  assert.equal(a.journal().baseSet,true);
  assert.equal(a.journal().points.length,0);
});

test('changing the time budget invalidates an in-flight route before blur',async t=>{
  const a=setup(t);
  await settle();
  a.create();
  a.$('[data-view="route"]').click();
  a.$('#pick-base').click();
  a.clickMap(50.55,30.35);
  const build=a.$('#plan').onclick();
  const budget=a.$('#budget');
  budget.focus();
  budget.value='15';
  budget.dispatchEvent(new a.w.Event('input',{bubbles:true}));
  await build;
  assert.equal(a.$('#route-result').hidden,true);
  assert.equal(a.$('#export-route'),null);
  assert.equal(a.$('#plan').disabled,false);
});

test('a completed route survives an offline rebuild attempt and Back returns from its map',async t=>{
  const a=setup(t);
  await settle();
  a.create();
  a.$('[data-view="route"]').click();
  a.$('#pick-base').click();
  a.clickMap(50.55,30.35);
  await a.$('#plan').onclick();
  a.$('#show-road').click();
  assert.equal(a.w.location.hash,'#/map');
  a.w.history.back();
  await settle();
  assert.equal(a.w.location.hash,'#/route');
  assert.equal(a.$('#route-view').hidden,false);
  const routeCalls=a.calls.filter(url=>url.startsWith('/api/road-')).length;
  a.$('#offline-toggle').click();
  a.$('#plan').click();
  assert.match(a.$('#route-result [role="alert"]').textContent,/Для нового маршруту/);
  assert.equal(a.calls.filter(url=>url.startsWith('/api/road-')).length,routeCalls);
  a.$('#export-route').click();
  assert.match(a.downloads.at(-1).name,/\.gpx$/);
  a.$('#offline-toggle').click();
  assert.equal(a.$('#route-result [role="alert"]'),null);
});

test('water presets update the layer controls and saved preferences together',async t=>{
  const a=setup(t);
  await settle();
  a.$('[data-water-preset="hydrants"]').click();
  assert.equal(a.$('#water-bodies-visible').checked,false);
  assert.equal(a.$('#water-sites-visible').checked,true);
  assert.equal(a.$('[data-water-kind="fire_hydrant"]').checked,true);
  assert.equal(a.$('[data-water-kind="water_tank"]').checked,false);
  assert.equal(a.$('[data-water-preset="hydrants"]').getAttribute('aria-pressed'),'true');
  assert.equal(a.w.localStorage.getItem('forest-water-site-water_tank'),'0');
  a.$('[data-water-preset="all"]').click();
  assert.equal(a.$('#water-bodies-visible').checked,true);
  assert.equal(a.$('[data-water-kind="water_tank"]').checked,true);
  assert.equal(a.$('[data-water-preset="all"]').getAttribute('aria-pressed'),'true');
});

test('the water access prompt can be cancelled without creating a draft',async t=>{
  const a=setup(t);
  await settle();
  a.$('#water-refresh').click();
  await settle();
  a.$('#water-data').querySelectorAll('.source-list-item')[1].click();
  assert.equal(a.$('#water-pick-banner').hidden,false);
  assert.match(a.$('#water-pick-instruction').textContent,/місце доступу/);
  a.$('#cancel-water-pick').click();
  assert.equal(a.$('#water-pick-banner').hidden,true);
  assert.equal(a.w.ForestMapClick,null);
  assert.equal(a.$('#editor').open,false);
  assert.equal(a.journal().points.length,0);
});


test('the center button chooses the current map center as the route start',async t=>{
  const a=setup(t);
  await settle();
  a.$('[data-view="route"]').click();
  a.$('#pick-base').click();
  a.$('#pick-base-center').click();
  assert.equal(a.journal().baseSet,true);
  assert.deepEqual(a.journal().base,{lat:50.55,lng:30.35});
  assert.equal(a.w.location.hash,'#/route');
});

test('only an edited draft blocks leaving the page',async t=>{
  const a=setup(t);
  await settle();
  const leave=()=>a.w.dispatchEvent(new a.w.Event('beforeunload',{cancelable:true}));
  a.$('#add').click();
  assert.equal(leave(),true);
  a.field('point-name','Незбережена водойма');
  assert.equal(leave(),false);
  a.save();
  assert.equal(leave(),true);
});
