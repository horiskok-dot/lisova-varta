'use strict';
const C=ForestCore,$=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];
const KEY='forest-watch-v1';let state,filter='all',query='',selected=null,route=null,pickBase=false,photo='',toastTimer,storageOK=true;
let roadRequest=null,returnToRoute=false;
let editorSession=0,editorBaseline='',editorBusy=false,editorConflict=false,photoJob=0;
let journalRevision=null,editorListPoint=null,recoveryRequired=false;
function readLocal(key){try{return localStorage.getItem(key);}catch{return null;}}
function writePreference(key,value){try{localStorage.setItem(key,value);}catch{}}
document.body.dataset.markerSize=readLocal('forest-large-markers')==='1'?'large':'normal';
const markerSize=()=>document.body.dataset.markerSize==='large'?38:30;
function fieldPin(html){
  const target=Math.max(44,markerSize()+8);
  return L.divIcon({className:'marker-wrap field-pin',html,iconSize:[target,target],iconAnchor:[target/2,target/2]});
}
function highlightPin(marker){
  const select=active=>marker.getElement?.()?.classList.toggle('pin-selected',active);
  return marker.on('popupopen',()=>select(true)).on('popupclose',()=>select(false));
}
const fieldPopupOptions={minWidth:180,maxWidth:238,autoPanPadding:[10,10]};
function coordinateAction(point){
  const row=document.createElement('div');
  row.className='marker-coordinates';
  const input=document.createElement('input');
  input.type='text';
  input.readOnly=true;
  input.value=`${point.lat.toFixed(6)}, ${point.lng.toFixed(6)}`;
  input.setAttribute('aria-label','Координати');
  const button=document.createElement('button');
  button.type='button';
  button.className='btn small';
  button.textContent='Копіювати';
  button.setAttribute('aria-label','Скопіювати координати');
  button.onclick=async()=>{
    try{
      await navigator.clipboard.writeText(input.value);
      toast('Координати скопійовано.');
    }catch{
      input.focus({preventScroll:true});
      input.select();
      toast('Координати виділено. Скопіюйте їх вручну.');
    }
  };
  row.append(input,button);
  return row;
}

let fieldMode=readLocal('forest-field-mode')==='1';
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Kyiv',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const daysAgo=n=>{const d=new Date();d.setDate(d.getDate()-n);return d.toISOString().slice(0,10);};
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const dateLabel=s=>s?new Intl.DateTimeFormat('uk',{day:'numeric',month:'short'}).format(new Date(s+'T12:00:00')):'не перевіряли';
function emptyJournal(){return {version:1,demo:false,base:{lat:50.55,lng:30.35},baseSet:false,points:[],log:[]};}
function toast(message){clearTimeout(toastTimer);$('#toast').textContent=message;$('#toast').hidden=false;toastTimer=setTimeout(()=>$('#toast').hidden=true,5500);}
async function downloadFile(content,name,type){
  try{
    if(window.ForestNative?.isNative)await window.ForestNative.saveFile(content,name,type);
    else{
      const url=URL.createObjectURL(new Blob([content],{type}));
      const link=document.createElement('a');
      link.href=url;
      link.download=name;
      link.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
    }
    return true;
  }catch(error){
    toast('Не вдалося зберегти файл: '+error.message);
    return false;
  }
}
let confirmResolver=null;
function askConfirm(message,accept='Продовжити'){if(confirmResolver)return Promise.resolve(false);$('#confirm-message').textContent=message;$('#confirm-accept').textContent=accept;$('#confirm-dialog').showModal();$('#confirm-cancel').focus();return new Promise(resolve=>{confirmResolver=resolve;});}
function settleConfirm(value){const resolve=confirmResolver;confirmResolver=null;$('#confirm-dialog').close();resolve?.(value);}
$('#confirm-cancel').onclick=()=>settleConfirm(false);$('#confirm-accept').onclick=()=>settleConfirm(true);$('#confirm-dialog').addEventListener('cancel',e=>{e.preventDefault();settleConfirm(false);});
function storeJournal(journal){
  const revision=JSON.stringify(journal);
  localStorage.setItem(KEY,revision);
  journalRevision=revision;
}
try{
  journalRevision=localStorage.getItem(KEY);
  state=journalRevision?C.validate(JSON.parse(journalRevision)):emptyJournal();
  if(!journalRevision)storeJournal(state);
}catch(e){
  const raw=journalRevision;
  state=emptyJournal();
  storageOK=false;
  const warning=document.createElement('div'),message=document.createElement('span');
  warning.className='storage-banner';
  message.textContent='Не вдалося прочитати журнал. ';
  warning.append(message);
  if(raw){
    writePreference('forest-recovery-json',raw);
    recoveryRequired=readLocal('forest-recovery-json')!==raw;
    message.textContent+=recoveryRequired?'Завантажте початкові дані перед збереженням нового журналу. ':'Початкові дані збережено для відновлення. ';
    const button=document.createElement('button');
    button.className='btn small';
    button.textContent='Завантажити початковий журнал';
    button.onclick=async()=>{
      if(await downloadFile(raw,'forest-recovery.json','application/json')&&recoveryRequired){
        recoveryRequired=false;
        message.textContent='Початковий журнал передано для збереження. Можна створити або імпортувати новий журнал. ';
      }
    };
    warning.append(button);
  }
  $('.heading').after(warning);
  setTimeout(()=>toast('Не вдалося прочитати журнал: '+e.message),500);
}
if(state.demo){try{const original=JSON.stringify(state);const remaining=state.points.filter(p=>!(/^d[1-8]$/.test(p.id)&&p.note.startsWith('Навчальний об’єкт:')&&!p.photo));if(remaining.length<state.points.length){localStorage.setItem('forest-watch-before-live',original);const next={...state,points:remaining,demo:remaining.some(p=>/^d[1-8]$/.test(p.id)),log:[{text:'Початкові навчальні точки прибрано. Старий журнал збережено в резервній копії.',time:new Date().toISOString()},...state.log]};storeJournal(next);state=next;}}catch{setTimeout(()=>toast('Не вдалося прибрати старі навчальні точки. Експортуйте журнал і звільніть пам’ять браузера.'),500);}}
function commit(next,message,expectedRevision=journalRevision){
  try{
    if(recoveryRequired){
      const text='Спочатку завантажте початковий журнал за кнопкою у попередженні.';
      if($('#editor').open)$('#form-error').textContent=text;
      else toast(text);
      return false;
    }
    if(journalRevision!==expectedRevision||localStorage.getItem(KEY)!==expectedRevision){
      toast('Журнал змінився в іншій вкладці. Перевірте записи й повторіть дію.');
      return false;
    }
    storeJournal(next);
    state=next;
    storageOK=true;
    resetRoadPlan();
    render();
    window.dispatchEvent(new Event('journal-changed'));
    if(message)toast(message);
    return true;
  }catch{
    toast('Не вдалося зберегти: пам’ять браузера недоступна або заповнена. Експортуйте журнал і зменште фото.');
    return false;
  }
}
function withLog(next,text){next.log=[{text,time:new Date().toISOString()},...next.log].slice(0,200);return next;}
const uiIcon=name=>`<svg class="ui-icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const symbol=p=>uiIcon(p.type==='water'?'water':p.type==='obstacle'?'alert':p.type==='hotspot'?'flame':'tree');
const pointClass=p=>p.status==='problem'?'problem':p.status==='needs'||C.stale(p)?'needs':'';
function badge(p){return `<span class="badge ${p.status==='problem'?'problem':p.status==='needs'?'needs':''}">${C.STATUS[p.status]}</span>`;}
const UKRAINE_BOUNDS=L.latLngBounds([[44.2,21.9],[52.5,40.3]]);
const map=L.map('map',{zoomControl:false,zoomAnimation:false,zoomSnap:.25,maxBoundsViscosity:1}).fitBounds(UKRAINE_BOUNDS,{padding:[8,8]});
if(L.control?.zoom)L.control.zoom({zoomInTitle:'Наблизити',zoomOutTitle:'Віддалити'}).addTo(map);
const grid=L.layerGroup().addTo(map),markers=L.layerGroup().addTo(map),routeLayer=L.layerGroup().addTo(map);
const locationLayer=L.layerGroup().addTo(map);
const streetTiles=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>'});
const satelliteTiles=L.tileLayer('https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?blankTile=false',{maxZoom:19,maxNativeZoom:17,attribution:'Imagery &copy; Esri, Vantor, Earthstar Geographics, and the GIS User Community'});
let activeTiles=readLocal('forest-map-style')==='street'?streetTiles:satelliteTiles,tileFailures=0;
streetTiles.on('tileerror',()=>{
  if(activeTiles===streetTiles&&++tileFailures===4)toast('Вулична підкладка недоступна. Перевірте з’єднання з інтернетом.');
});
satelliteTiles.on('tileerror',()=>queueMicrotask(()=>{
  if(activeTiles!==satelliteTiles||!map.hasLayer(satelliteTiles)||fieldMode)return;
  setMapStyle('street',false);
  toast('Супутникові знімки тут недоступні. Показуємо вуличну мапу.');
}));
function setMapStyle(style,save=true){
  activeTiles=style==='street'?streetTiles:satelliteTiles;
  if(save)writePreference('forest-map-style',style);
  tileFailures=0;
  for(const layer of [streetTiles,satelliteTiles])if(map.hasLayer(layer))map.removeLayer(layer);
  if(navigator.onLine&&!fieldMode)activeTiles.addTo(map);
  for(const name of ['street','satellite']){
    const button=$('#map-'+name),active=name===style;
    button.classList.toggle('active',active);
    button.setAttribute('aria-pressed',String(active));
  }
  drawGrid();
}
$('#map-street').onclick=()=>setMapStyle('street');$('#map-satellite').onclick=()=>setMapStyle('satellite');setMapStyle(readLocal('forest-map-style')==='street'?'street':'satellite');
function gridStep(span){const raw=Math.max(span/8,.00001),base=10**Math.floor(Math.log10(raw));return [1,2,5,10].find(v=>v*base>=raw)*base;}
function drawGrid(){grid.clearLayers();const b=map.getBounds(),latStep=gridStep(b.getNorth()-b.getSouth()),lngStep=gridStep(b.getEast()-b.getWest());let n=0;for(let lat=Math.ceil(b.getSouth()/latStep)*latStep;lat<b.getNorth()&&n<24;lat+=latStep,n++){L.polyline([[lat,b.getWest()],[lat,b.getEast()]],{color:'#8d9e88',weight:.6,opacity:.25,interactive:false,keyboard:false}).addTo(grid);if(!map.hasLayer(activeTiles))L.marker([lat,b.getWest()+lngStep*.04],{icon:L.divIcon({className:'grid-label',html:lat.toFixed(3)+'°',iconSize:[60,12],iconAnchor:[0,6]}),interactive:false,keyboard:false}).addTo(grid);}n=0;for(let lng=Math.ceil(b.getWest()/lngStep)*lngStep;lng<b.getEast()&&n<24;lng+=lngStep,n++)L.polyline([[b.getSouth(),lng],[b.getNorth(),lng]],{color:'#8d9e88',weight:.6,opacity:.25,interactive:false,keyboard:false}).addTo(grid);}
map.on('moveend',drawGrid);drawGrid();
function cancelBasePick(){
  const returnToPlanner=returnToRoute;
  pickBase=false;
  returnToRoute=false;
  $('#route-pick-banner').hidden=true;
  document.body.classList.remove('route-picking');
  return returnToPlanner;
}
function canUseMapPoint(coords){
  if(!window.ForestContainsUkraine||window.ForestContainsUkraine(coords))return true;
  toast('Виберіть точку всередині контуру України.');
  return false;
}
function saveRouteStart(coords){
  const {lat,lng}=coords;
  if(state.baseSet&&state.base.lat===lat&&state.base.lng===lng)return true;
  return commit(withLog({...state,base:{lat,lng},baseSet:true},'Початкову точку змінено.'),'Початкову точку оновлено');
}
let mapAddTimer;
function cancelPendingMapAdd(){
  clearTimeout(mapAddTimer);
}
map.on('dblclick movestart',cancelPendingMapAdd);
map.on('click',e=>{
  cancelPendingMapAdd();
  if(!canUseMapPoint(e.latlng))return;
  if(pickBase){
    const returnToPlanner=cancelBasePick();
    const saved=saveRouteStart(e.latlng);
    if(saved&&returnToPlanner)openRoutePlanner();
    return;
  }
  if(window.ForestMapClick?.(e.latlng))return;
  if(!e.originalEvent){openEditor(null,e.latlng);return;}
  if(e.originalEvent.detail>1)return;
  mapAddTimer=setTimeout(()=>{
    if(document.body.dataset.activeView==='map'&&!$('#editor').open)openEditor(null,e.latlng);
  },300);
});
function matches(p){return (!query||[p.name,p.owner,p.note].some(v=>v.toLowerCase().includes(query)))&&(filter==='all'||filter==='water'&&p.type==='water'||filter==='problem'&&p.status==='problem'||filter==='stale'&&C.stale(p));}
function focusPoint(id,{fromList=false}={}){
  const point=state.points.find(p=>p.id===id);
  if(!point)return;
  selected=id;
  if(!fromList)navigateView('map');
  map.setView([point.lat,point.lng],Math.max(map.getZoom(),14));
  renderList();
  openEditor(point,null,fromList?id:null);
}
function renderList(){const pts=state.points.filter(matches).sort((a,b)=>C.priority(b)-C.priority(a));$('#list-count').textContent=pts.length;$('#object-list').innerHTML=pts.length?pts.map(p=>`<button class="object-card ${selected===p.id?'selected':''}" data-point="${esc(p.id)}"><span class="type-symbol ${p.status==='problem'?'problem':''}">${symbol(p)}</span><span class="object-info"><strong>${esc(p.name)}</strong><span class="object-meta"><span>${esc(C.TYPES[p.type])}</span>${badge(p)}</span><span class="object-meta"><span>${p.checkedAt?'Перевірка: '+dateLabel(p.checkedAt):'Ще не перевіряли'}</span><span>${p.priority==='high'?'↑ Високий':''}</span></span></span></button>`).join(''):state.points.length?'<div class="empty">За цим запитом об’єктів немає. Змініть фільтр або назву.</div>':`<div class="empty object-empty"><span class="empty-mark">${uiIcon('map')}</span><strong>Журнал ще порожній</strong><p>Знайдіть населений пункт, а потім натисніть на мапу, щоб додати першу точку.</p><button class="btn primary" id="empty-search">${uiIcon('search')} Знайти місце</button></div>`;$$('[data-point]').forEach(b=>b.onclick=()=>focusPoint(b.dataset.point,{fromList:true}));const searchButton=$('#empty-search');
  if(searchButton)searchButton.onclick=()=>{
    setView('map');
    $('#location-search').focus();
  };}
function pointPopup(point){
  const popup=document.createElement('div');
  popup.className='marker-popup';
  popup.innerHTML=`
    <h3>${esc(point.name)}</h3>
    <div class="marker-popup-meta"><span>${esc(C.TYPES[point.type])}</span>${badge(point)}</div>
    <p>${point.checkedAt?'Перевірка: '+esc(dateLabel(point.checkedAt)):'Ще не перевіряли'}</p>
    <div class="marker-popup-actions">
      <button type="button" class="btn small primary" data-marker-open>Відкрити запис</button>
      <button type="button" class="btn small" data-marker-start>Почати маршрут звідси</button>
    </div>`;
  popup.querySelector('.marker-popup-actions').before(coordinateAction(point));
  popup.querySelector('[data-marker-open]').onclick=()=>focusPoint(point.id);
  popup.querySelector('[data-marker-start]').onclick=()=>{
    if(!canUseMapPoint(point)||!saveRouteStart(point))return;
    map.closePopup?.();
    openRoutePlanner({pushHistory:true});
  };
  return popup;
}
function renderMap(){
  markers.clearLayers();
  const makeIcon=(html,cls='')=>fieldPin(`<span class="map-marker ${cls}">${html}</span>`);
  if(state.baseSet){
    const title='Початкова точка';
    highlightPin(L.marker(state.base,{icon:makeIcon('⌂','base'),title,alt:title}))
      .addTo(markers).bindPopup('Початок і повернення з маршруту огляду');
  }
  for(const point of state.points.filter(matches)){
    const title=`${point.name} · ${C.STATUS[point.status]}`;
    highlightPin(L.marker([point.lat,point.lng],{icon:makeIcon(symbol(point),pointClass(point)),title,alt:title}))
      .addTo(markers).bindPopup(pointPopup(point),fieldPopupOptions);
  }
  renderRoute();
}
function renderRoute(){
  routeLayer.clearLayers();
  if(!route)return;
  const path=route.geometry.map(([lng,lat])=>[lat,lng]);
  L.polyline(path,{color:'#fff',weight:8,opacity:.95,interactive:false}).addTo(routeLayer);
  L.polyline(path,{color:'#176348',weight:5,opacity:.95,interactive:false}).addTo(routeLayer);
  route.points.forEach((point,i)=>{
    L.marker([point.lat,point.lng],{interactive:false,icon:L.divIcon({
      className:'marker-wrap',html:`<span class="map-marker base">${i+1}</span>`,iconSize:[markerSize(),markerSize()],iconAnchor:[markerSize()/2,markerSize()/2]
    })}).addTo(routeLayer);
  });
}
function render(){const pts=state.points;$('#stat-total').textContent=pts.length;$('#stat-water').textContent=pts.filter(p=>p.type==='water').length;$('#stat-problem').textContent=pts.filter(p=>p.status==='problem').length;$('#stat-stale').textContent=pts.filter(p=>C.stale(p)).length;$('#task-count').textContent=pts.filter(p=>p.status==='problem').length;$('#demo-strip').hidden=!state.demo;$('#base-label').textContent=!state.baseSet?'Початкову точку не вибрано':state.demo&&Math.abs(state.base.lat-50.537)<.00001?'Початок і повернення: навчальна база':`Початок: ${state.base.lat.toFixed(4)}, ${state.base.lng.toFixed(4)}`;$('#pick-base').textContent=state.baseSet?'Змінити на мапі':'Вибрати на мапі';$('#route-result').hidden=!route;renderList();renderMap();renderTasks();renderLog();}
function renderTasks(){const pts=state.points.filter(p=>p.status==='problem'||p.status==='resolved').sort((a,b)=>(a.status==='resolved')-(b.status==='resolved')||C.priority(b)-C.priority(a));$('#tasks-list').innerHTML=pts.length?pts.map(p=>`<article class="task-card">${badge(p)}<h3>${esc(p.name)}</h3><p>${esc(p.note)||'Опис не додано.'}</p><p>Відповідальний: <b>${esc(p.owner)||'не призначено'}</b><br>Термін: ${p.due?dateLabel(p.due):'не задано'}${p.due&&p.due<today()&&p.status==='problem'?' · <span style="color:var(--danger)">Прострочено</span>':''}</p><button class="btn" data-task="${esc(p.id)}">${p.status==='resolved'?'Переглянути результат':'Відкрити й оновити'} →</button></article>`).join(''):'<div class="empty">Відкритих проблем поки немає. Створіть запис зі статусом «Виявлено проблему».</div>';$$('[data-task]').forEach(b=>b.onclick=()=>openEditor(state.points.find(p=>p.id===b.dataset.task)));}
function renderLog(){$('#log-list').innerHTML=state.log.length?state.log.map(e=>`<div class="log-entry"><time>${esc(new Intl.DateTimeFormat('uk',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',timeZone:'Europe/Kyiv'}).format(new Date(e.time)))}</time><span>${esc(e.text)}</span></div>`).join(''):'<div class="empty">Тут з’являться додавання, перевірки та зміни об’єктів.</div>';}
const viewCopy={
  map:['Мапа перевірок','Підготовка до екстремальної спеки й лісових пожеж. Плануйте огляд води, під’їздів та лісових ділянок.'],
  route:['Маршрут огляду','Дорогами й стежками, з поверненням до початкової точки.'],
  tasks:['Проблеми та усунення','Відповідальні, терміни та результати робіт на території.'],
  log:['Історія перевірок','Історія змін вашого польового журналу.']
};
function setView(view){
  if(!Object.hasOwn(viewCopy,view))view='map';
  if(view!=='map'){
    cancelPendingMapAdd();
    if(pickBase)cancelBasePick();
  }
  document.body.dataset.activeView=view;
  for(const name of Object.keys(viewCopy))$('#'+name+'-view').hidden=name!==view;
  $$('.nav').forEach(button=>{
    const active=button.dataset.view===view;
    button.classList.toggle('active',active);
    if(active)button.setAttribute('aria-current','page');
    else button.removeAttribute('aria-current');
  });
  const [title,subtitle]=viewCopy[view];
  $('#page-title').textContent=title;
  $('#page-subtitle').textContent=subtitle;
  if(location.hash!=='#/'+view)history.replaceState(null,'','#/'+view);
  window.dispatchEvent(new CustomEvent('view-changed',{detail:view}));
  if(view==='map')setTimeout(()=>map.invalidateSize(),30);
}
function openRoutePlanner({pushHistory=false}={}){
  if(pushHistory)navigateView('route');
  else setView('route');
  if(window.scrollY)window.scrollTo({top:0});
  $('#pick-base').focus({preventScroll:true});
}
function navigateView(view){
  if(view!==document.body.dataset.activeView){
    if(window.scrollY)window.scrollTo({top:0});
    history.pushState(null,'','#/'+view);
  }
  setView(view);
}
$$('.nav').forEach(button=>button.onclick=()=>navigateView(button.dataset.view));
window.addEventListener('hashchange',()=>setView(location.hash.replace(/^#\/?/,'')));
function setFilter(value){
  filter=value;
  for(const button of $$('[data-filter], [data-stat]')){
    const active=(button.dataset.filter ?? button.dataset.stat)===filter;
    button.classList.toggle('active',active);
    button.setAttribute('aria-pressed',String(active));
  }
  renderList();
  renderMap();
}
$$('[data-filter]').forEach(b=>b.onclick=()=>setFilter(b.dataset.filter));$$('[data-stat]').forEach(b=>b.onclick=()=>{setView('map');setFilter(b.dataset.stat);});$('#search').oninput=e=>{query=e.target.value.trim().toLowerCase();renderList();renderMap();};
function fit(){map.invalidateSize();map.fitBounds(UKRAINE_BOUNDS,{padding:[8,8]});$('#map-region-title').textContent='Уся Україна';}
const locateButton=$('#locate');
function requestPosition(){
  if(window.ForestNative?.isNative)return window.ForestNative.locate();
  return new Promise((resolve,reject)=>{
    if(!navigator.geolocation){reject(Error('Geolocation unavailable'));return;}
    navigator.geolocation.getCurrentPosition(resolve,reject,{timeout:10000,maximumAge:30000});
  });
}
locateButton.onclick=async()=>{
  if(locateButton.disabled)return;
  locateButton.disabled=true;
  locateButton.setAttribute('aria-busy','true');
  try{
    const {latitude:lat,longitude:lng,accuracy}=(await requestPosition()).coords;
    if(!Number.isFinite(lat)||!Number.isFinite(lng))throw Error('Invalid coordinates');
    if(window.ForestContainsUkraine&&!window.ForestContainsUkraine({lat,lng})){
      toast('Ваше місцезнаходження за межами мапи України.');
      return;
    }
    const coords=[lat,lng],title='Моє місце';
    locationLayer.clearLayers();
    if(Number.isFinite(accuracy)&&accuracy>0&&accuracy<=5000){
      L.circle(coords,{radius:accuracy,color:'#197dc5',weight:1.5,fillOpacity:.15,interactive:false})
        .addTo(locationLayer);
    }
    const details=Number.isFinite(accuracy)&&accuracy>0?`Точність: близько ${Math.round(accuracy).toLocaleString('uk')} м.`:'Точність невідома.';
    L.marker(coords,{title,alt:title,icon:fieldPin('<span class="my-location-pin"></span>')})
      .addTo(locationLayer).bindPopup(`<b>${title}</b><p>${details}</p>`);
    map.setView(coords,Number.isFinite(accuracy)&&accuracy>1000?13:16);
    toast(`Ваше місце показано на мапі. ${details}`);
  }catch{
    toast('Не вдалося визначити місцезнаходження. Дозвольте геолокацію або виберіть місце на мапі.');
  }finally{
    locateButton.disabled=false;
    locateButton.removeAttribute('aria-busy');
  }
};
function editorSnapshot(){return JSON.stringify([...$('#point-form').elements].filter(e=>e.id&&e.type!=='file'&&e.tagName!=='BUTTON').map(e=>[e.id,e.value]).concat([['photo',photo]]));}
function editorDirty(){return $('#editor').open&&editorSnapshot()!==editorBaseline;}
function finishEditor(){
  const listPoint=editorListPoint;
  editorListPoint=null;
  editorSession++;
  editorBusy=false;
  $('#editor').close();
  if(listPoint){
    const button=$$('#object-list [data-point]').find(candidate=>candidate.dataset.point===listPoint);
    (button||$('#search')).focus({preventScroll:true});
  }
}
function hasEditorConflict(){
  if(!editorConflict&&readLocal(KEY)===journalRevision)return false;
  $('#form-error').textContent='Цей журнал змінився в іншій вкладці. Скопіюйте свої нотатки та відкрийте картку знову.';
  return true;
}
async function closeEditor(){
  if((editorDirty()||editorBusy)&&!await askConfirm('Закрити картку без збереження змін?','Закрити без збереження'))return;
  finishEditor();
}
function openEditor(p=null,coords=null,listPoint=null){window.ForestCancelMapClick?.();if(pickBase)cancelBasePick();editorListPoint=listPoint;editorSession++;editorBusy=false;editorConflict=false;$('#save-point').disabled=false;$('#point-form').reset();$('#form-error').textContent='';$('#point-id').value=p?.id||'';$('#editor-title').textContent=p&&state.points.some(v=>v.id===p.id)?'Картка об’єкта':'Новий об’єкт';const pos=coords||map.getCenter();for(const [field,key]of [['name','name'],['type','type'],['status','status'],['priority','priority'],['owner','owner'],['date','checkedAt'],['due','due'],['note','note']])$('#point-'+field).value=p?.[key]??({type:'water',status:'needs',priority:'medium'}[key]||'');$('#point-lat').value=p?.lat??pos.lat.toFixed(6);$('#point-lng').value=p?.lng??pos.lng.toFixed(6);$('#point-date').max=today();$('#delete-point').hidden=!p||!state.points.some(v=>v.id===p.id);photo=p?.photo||'';renderPhoto();editorBaseline=editorSnapshot();$('#editor').showModal();}
function renderPhoto(){$('#photo-preview').replaceChildren();if(photo){const img=document.createElement('img');img.src=photo;img.alt='Фото об’єкта';$('#photo-preview').append(img);}$('#remove-photo').hidden=!photo;}
$('#remove-photo').onclick=()=>{photoJob++;editorBusy=false;$('#save-point').disabled=false;photo='';$('#point-photo').value='';renderPhoto();};
$('#point-photo').onchange=async e=>{const file=e.target.files[0];if(!file)return;const session=editorSession,job=++photoJob;editorBusy=true;$('#save-point').disabled=true;$('#form-error').textContent='';try{if(!file.type.startsWith('image/')||file.size>15*1024*1024)throw Error('Виберіть зображення розміром до 15 МБ.');const url=URL.createObjectURL(file);try{const img=new Image();await new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=()=>reject(Error('Не вдалося прочитати зображення. Використовуйте JPEG, PNG або WebP.'));img.src=url;});const scale=Math.min(1,900/Math.max(img.width,img.height));const canvas=document.createElement('canvas');canvas.width=Math.round(img.width*scale);canvas.height=Math.round(img.height*scale);canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height);const encoded=canvas.toDataURL('image/jpeg',.65);if(encoded.length>450000)throw Error('Фото завелике після стиснення. Виберіть простіше зображення.');if(session===editorSession&&job===photoJob&&$('#editor').open){photo=encoded;renderPhoto();}}finally{URL.revokeObjectURL(url);}}catch(err){if(session===editorSession&&job===photoJob)$('#form-error').textContent=err.message;}finally{if(session===editorSession&&job===photoJob){editorBusy=false;$('#save-point').disabled=false;}}};
$('#point-status').onchange=e=>{if(['verified','problem','resolved'].includes(e.target.value)&&!$('#point-date').value)$('#point-date').value=today();};
$('#point-form').onsubmit=e=>{e.preventDefault();if(editorBusy||hasEditorConflict())return;const id=$('#point-id').value||crypto.randomUUID();const p={id,name:$('#point-name').value.trim(),type:$('#point-type').value,status:$('#point-status').value,priority:$('#point-priority').value,lat:Number($('#point-lat').value),lng:Number($('#point-lng').value),owner:$('#point-owner').value.trim(),checkedAt:$('#point-date').value,due:$('#point-due').value,note:$('#point-note').value.trim(),photo};try{if(['verified','problem','resolved'].includes(p.status)&&!p.checkedAt)throw Error('Укажіть фактичну дату перевірки.');if(p.checkedAt>today())throw Error('Дата перевірки не може бути в майбутньому.');const exists=state.points.some(v=>v.id===id);const next=C.validate({...state,points:exists?state.points.map(v=>v.id===id?p:v):[...state.points,p]});if(commit(withLog(next,`${exists?'Оновлено':'Додано'} об’єкт «${p.name}»: ${C.STATUS[p.status]}.`),'Запис збережено на пристрої')){finishEditor();selected=id;}}catch(err){$('#form-error').textContent=err.message;}};
$('#delete-point').onclick=async()=>{
  const point=state.points.find(p=>p.id===$('#point-id').value);
  if(!point||hasEditorConflict())return;
  const session=editorSession;
  if(!await askConfirm(`Видалити об’єкт «${point.name}»?`,'Видалити'))return;
  if(session!==editorSession||hasEditorConflict())return;
  const next={...state,points:state.points.filter(p=>p.id!==point.id)};
  if(commit(withLog(next,`Видалено об’єкт «${point.name}».`),'Об’єкт видалено'))finishEditor();
};
$$('.close-dialog').forEach(b=>b.onclick=closeEditor);$('#editor').addEventListener('cancel',e=>{e.preventDefault();closeEditor();});window.addEventListener('beforeunload',e=>{if(editorDirty()||editorBusy){e.preventDefault();e.returnValue='';}});$('#add').onclick=()=>openEditor();$('#help').onclick=()=>$('#help-dialog').showModal();$('#close-help').onclick=()=>$('#help-dialog').close();
$('#pick-base').onclick=()=>{
  const fromPlanner=document.body.dataset.activeView==='route';
  window.ForestCancelMapClick?.();
  cancelBasePick();
  setView('map');
  map.closePopup?.();
  pickBase=true;
  returnToRoute=fromPlanner;
  $('#route-pick-banner').hidden=false;
  document.body.classList.add('route-picking');
  const banner=$('#route-pick-banner');
  if(window.ForestRevealMapPicker)window.ForestRevealMapPicker(banner);
  else banner.scrollIntoView({block:'nearest'});
  $('#cancel-base').focus({preventScroll:true});
};
$('#cancel-base').onclick=()=>{
  if(cancelBasePick())openRoutePlanner();
};
const roadPanel=$('#route-result'),planButton=$('#plan');
function resetRoadPlan(){
  roadRequest?.abort();
  roadRequest=null;
  route=null;
  planButton.disabled=false;
  roadPanel.hidden=true;
}
function roadMessage(message,isError=false){
  const status=document.createElement('p');
  status.className=isError?'source-error':'route-detail';
  status.setAttribute('role',isError?'alert':'status');
  status.textContent=message;
  if(route){
    roadPanel.querySelector('.road-feedback')?.remove();
    status.classList.add('road-feedback');
    roadPanel.prepend(status);
  }else roadPanel.replaceChildren(status);
  roadPanel.hidden=false;
}
function fitRoadRoute(){
  if(!route)return;
  const bounds=L.latLngBounds(route.geometry.map(([lng,lat])=>[lat,lng]));
  map.fitBounds(bounds,{padding:[40,40],maxZoom:17});
}
function showRoadRoute(limited){
  const count=C.countLabel(route.points.length,{one:'точка перевірки',few:'точки перевірки',many:'точок перевірки',other:'точок перевірки'});
  roadPanel.innerHTML=`<div class="route-summary"><b>${count}</b><span>≈ ${Math.ceil(route.minutes)} хв із поверненням</span>
    <span>${(route.distance/1000).toLocaleString('uk',{maximumFractionDigits:2})} км</span>
    <button class="btn small" id="show-road">Показати на мапі</button>
    <button class="btn small route-export" id="export-route">↓ Маршрут GPX</button></div>
    <div class="route-list">${route.points.map((point,i)=>
      `<button class="route-stop" data-stop="${esc(point.id)}"><b>${i+1}</b>${esc(point.name)} · ≈ ${Math.ceil(route.arrivals[i])} хв</button>`).join('')}</div>
    <div class="route-detail">Час включає огляд та повернення. Стан дороги й доступ до місця перевірте на місці.
    ${limited?` Перевірено до ${C.ROAD_CANDIDATES} найближчих кандидатів.`:''}
    <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a> ·
    <a href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noopener">Виправити мапу</a></div>`;
  $('#show-road').onclick=()=>{
    navigateView('map');
    requestAnimationFrame(()=>{
      map.invalidateSize();
      fitRoadRoute();
      $('#map').scrollIntoView({block:'center'});
    });
  };
  $('#export-route').onclick=()=>downloadFile(C.gpx(route.points,state.base,route.geometry),'forest-route-'+today()+'.gpx','application/gpx+xml');
  $$('[data-stop]').forEach(button=>button.onclick=()=>focusPoint(button.dataset.stop));
  renderRoute();
  if(document.body.dataset.activeView==='map')fitRoadRoute();
}
const routeCoordinates=points=>points.map(point=>point.lng.toFixed(6)+','+point.lat.toFixed(6)).join(';');
planButton.onclick=async()=>{
  const budget=Number($('#budget').value),mode=$('#travel-mode').value;
  if(!state.baseSet)return roadMessage('Спочатку виберіть початкову точку на мапі.',true);
  if(!Number.isInteger(budget)||!C.validBudget(budget))return roadMessage('Укажіть цілу кількість хвилин від 15 до 480.',true);
  if(fieldMode||!navigator.onLine)return roadMessage('Для нового маршруту під’єднайтеся до мережі та вимкніть польовий режим.',true);
  resetRoadPlan();
  renderRoute();
  const now=Date.now(),base=state.base;
  const eligible=C.inspectionPoints(state.points,now)
    .map(point=>({point,km:C.distance(base,point)}))
    .sort((a,b)=>a.km-b.km);
  if(!eligible.length)return roadMessage('Додайте джерело води, перешкоду або іншу точку для огляду.');
  const limited=eligible.length>C.ROAD_CANDIDATES;
  const points=eligible.slice(0,C.ROAD_CANDIDATES).map(({point})=>point);
  const request=new AbortController();
  roadRequest=request;
  planButton.disabled=true;
  roadMessage('Розраховуємо час і шлях за даними OpenStreetMap…');
  try{
    const table=await api('road-table',{mode,pts:routeCoordinates([base,...points])},request.signal);
    if(roadRequest!==request)return;
    if(!table.close[0])throw Error('Початкова точка далі ніж 200 м від доступного шляху. Перемістіть її ближче до дороги.');
    const selection=C.roadPlan(points,table.durations,budget,now);
    if(!selection.stops.length)return roadMessage('У межах цього часу немає доступних точок із поверненням. Збільште час або виберіть точки ближче до дороги.');
    const byId=new Map(points.map(point=>[point.id,point]));
    const ordered=selection.stops.map(stop=>byId.get(stop.id));
    const path=await api('road-route',{mode,pts:routeCoordinates([base,...ordered,base])},request.signal);
    if(roadRequest!==request)return;
    let minutes=0;
    const arrivals=path.legSeconds.slice(0,-1).map(seconds=>{
      minutes+=seconds/60;
      const arrival=minutes;
      minutes+=C.INSPECTION_MINUTES;
      return arrival;
    });
    minutes+=path.legSeconds.at(-1)/60;
    if(minutes>budget+1e-9)return roadMessage('Уточнений шлях перевищує заданий час. Збільште час і повторіть розрахунок.');
    route={...path,points:ordered,minutes,arrivals};
    showRoadRoute(limited);
  }catch(error){
    if(roadRequest===request)roadMessage(error.message,true);
  }finally{
    if(roadRequest===request){roadRequest=null;planButton.disabled=false;}
  }
};
function invalidateRoadPlan(){resetRoadPlan();renderRoute();}
$('#budget').addEventListener('input',invalidateRoadPlan);
$('#travel-mode').addEventListener('change',invalidateRoadPlan);

$('#export').onclick=async()=>{
  const content=JSON.stringify({...state,exportedAt:new Date().toISOString()},null,2);
  if(await downloadFile(content,`forest-watch-${today()}.json`,'application/json')){
    toast('Журнал експортовано разом із фото. Збережіть файл як резервну копію.');
  }
};
$('#import-button').onclick=()=>$('#import').click();
$('#import').onchange=async e=>{
  const file=e.target.files[0];
  if(!file)return;
  try{
    if(file.size>8*1024*1024)throw Error('Файл завеликий: максимум 8 МБ.');
    const next=C.validate(JSON.parse(await file.text()));
    const revision=journalRevision;
    if(await askConfirm(`Замінити поточний журнал (${state.points.length} об’єктів) імпортованим (${next.points.length})? Спочатку експортуйте поточний журнал, якщо він вам потрібен.`,'Імпортувати')){
      if(commit(withLog(next,'Журнал імпортовано з файлу.'),'Журнал імпортовано',revision))fit();
    }
  }catch(err){
    toast('Імпорт скасовано: '+err.message);
  }finally{
    e.target.value='';
  }
};
$('#clear-demo').onclick=async()=>{
  const revision=journalRevision;
  if(await askConfirm('Очистити поточний журнал і почати власний? Експортуйте його, якщо хочете зберегти.','Очистити журнал')){
    const next={version:1,points:[],base:state.base,baseSet:false,demo:false,log:[{text:'Створено особистий журнал.',time:new Date().toISOString()}]};
    if(commit(next,'Ваш журнал готовий. Додайте перший об’єкт на мапі.',revision))setFilter('all');
  }
};
$('#load-demo').onclick=()=>$('#help-dialog').showModal();
function network(){const online=navigator.onLine&&!fieldMode;if(!online&&roadRequest){resetRoadPlan();roadMessage('Розрахунок зупинено. Для нового маршруту потрібне підключення до мережі.',true);}if(online)roadPanel.querySelector('.road-feedback')?.remove();$('#connection').textContent=fieldMode?'○ Польовий режим':online?'● Онлайн':'○ Без мережі';$('#offline-toggle').setAttribute('aria-pressed',String(fieldMode));$('#offline-toggle').textContent=fieldMode?'Увімкнути мережу':'Польовий режим';document.body.classList.toggle('field-mode',!online);if(online&&!map.hasLayer(activeTiles)){tileFailures=0;activeTiles.addTo(map);}if(!online&&map.hasLayer(activeTiles))map.removeLayer(activeTiles);drawGrid();}window.addEventListener('online',network);window.addEventListener('offline',network);
$('#offline-toggle').onclick=()=>{
  fieldMode=!fieldMode;
  writePreference('forest-field-mode',fieldMode?'1':'0');
  network();
  window.dispatchEvent(new Event('field-mode-changed'));
  if(fieldMode)toast('Польовий режим: журнал і збережені джерела доступні без підкладки.');
  else toast(navigator.onLine?'Мережу ввімкнено. Джерела можна оновити.':'Польовий режим вимкнено. Підключення до мережі відсутнє.');
};
window.addEventListener('storage',e=>{if(e.key===KEY&&e.newValue){try{state=C.validate(JSON.parse(e.newValue));journalRevision=e.newValue;resetRoadPlan();if($('#editor').open)editorConflict=true;render();window.dispatchEvent(new Event('journal-changed'));toast('Журнал оновлено в іншій вкладці.');}catch{toast('Не вдалося прочитати зміни з іншої вкладки.');}}});
render();setView(location.hash.replace(/^#\/?/,'')||'map');network();fit();
window.ForestUkraineMask?.(map).catch(()=>{});
if(!window.ForestNative?.isNative&&['https:','http:'].includes(location.protocol)&&'serviceWorker'in navigator){
  navigator.serviceWorker.register('sw.js').catch(()=>toast('Автономне завантаження недоступне. Журнал збережено, але не закривайте сторінку без мережі.'));
}
