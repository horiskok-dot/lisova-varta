'use strict';
const liveLayers={water:L.layerGroup().addTo(map),fires:L.layerGroup().addTo(map)};
const requests=new Map();
let waterData=null,fireData=null,weatherData=null;
const sourceHour=3600000;
const sourceMaxAge={weather:sourceHour,water:7*24*sourceHour,fires:6*sourceHour};
const savedSources=new Set();
let freshnessTimer,fireObservations=[];
const stamp=s=>Number.isFinite(Date.parse(s))?new Intl.DateTimeFormat('uk',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',timeZone:'Europe/Kyiv'}).format(new Date(s)):'невідомо';
const num=(v,d=0)=>Number.isFinite(v)?new Intl.NumberFormat('uk',{maximumFractionDigits:d,minimumFractionDigits:d}).format(v):'—';
const sourceButtons={weather:'#weather-refresh',water:'#water-refresh',fires:'#fires-refresh',places:'#find-area'};
const buttonLabels={weather:'Оновити',water:'Знайти на мапі',fires:'Завантажити',places:'Знайти'};
const onlineAllowed=()=>navigator.onLine&&!fieldMode;
const sourcePanel=$('#source-panel');
sourcePanel.open=readLocal('forest-sources-open')==='1';
sourcePanel.addEventListener('toggle',()=>{writePreference('forest-sources-open',sourcePanel.open?'1':'0');$('.live-pill').textContent=sourcePanel.open?'Згорнути ↑':'Переглянути ↓';});

async function getJson(url,parent,timeout=18000){
  const controller=new AbortController(),abort=()=>controller.abort();
  if(parent.aborted)throw new DOMException('Скасовано','AbortError');
  parent.addEventListener('abort',abort,{once:true});
  const timer=setTimeout(abort,timeout);
  try{const r=await fetch(url,{signal:controller.signal,cache:'no-cache'});let data;try{data=await r.json();}catch{throw Error('Сервіс повернув неочікувану відповідь. Спробуйте пізніше.');}if(!r.ok)throw Error(r.status===429?'Перевищено ліміт запитів до джерела. Зачекайте хвилину.':data.error||data.reason||'Джерело недоступне (HTTP '+r.status+').');return data;}
  finally{clearTimeout(timer);parent.removeEventListener('abort',abort);}
}
async function api(name,params,signal){
  if(!onlineAllowed())throw Error('Вимкніть польовий режим або під’єднайтеся до мережі, щоб оновити дані.');
  if(window.ForestNative?.isNative)return window.ForestNative.api(name,params,signal);
  if(name==='weather'){
    try{
      const q=new URLSearchParams({latitude:params.lat,longitude:params.lng,current:'temperature_2m,relative_humidity_2m,wind_speed_10m,wind_direction_10m',daily:'temperature_2m_max,precipitation_sum,wind_speed_10m_max',timezone:'Europe/Kyiv',forecast_days:'3'});
      const d=await getJson('https://api.open-meteo.com/v1/forecast?'+q,signal,12000);
      if(!Number.isFinite(d.current?.temperature_2m)||!Array.isArray(d.daily?.time))throw Error('Неповні дані про погоду.');
      return {source:'Open-Meteo',sourceUrl:'https://open-meteo.com/',fetchedAt:new Date().toISOString(),location:{lat:Number(params.lat),lng:Number(params.lng)},timezone:d.timezone,current:d.current,daily:d.daily};
    }catch(e){if(signal.aborted)throw e;}
  }
  if(name==='places'){
    try{const d=await getJson('https://geocoding-api.open-meteo.com/v1/search?'+new URLSearchParams({name:params.q,count:'100',countryCode:'UA',language:'uk',format:'json'}),signal,12000);return {results:(d.results||[]).map(p=>({name:p.name,region:p.admin1||'',country:p.country||'',lat:p.latitude,lng:p.longitude}))};}
    catch(e){if(signal.aborted)throw e;}
  }
  return getJson('/api/'+name+'?'+new URLSearchParams(params),signal,28000);
}
function saveSource(name,data){try{localStorage.setItem('forest-source-'+name,JSON.stringify(data));}catch{toast('Дані отримано, але не вдалося зберегти офлайн-копію: пам’ять заповнена.');}}
function readSource(name){try{return JSON.parse(readLocal('forest-source-'+name)||'null');}catch{return null;}}
const sourceTimeMarkup='<p class="source-time"></p><p class="source-error age-warning" hidden>Копія застаріла. Оновіть джерело перед використанням.</p>';
function loadError(name,error){const el=$('#'+name+'-data');el.querySelectorAll('.load-error').forEach(e=>e.remove());const p=document.createElement('p');p.className='source-error load-error';p.textContent='Не оновлено: '+error.message;el.prepend(p);}
function sourceOutsideArea(name,data,center){
  if(name==='weather')return C.distance(center,data.location)>2;
  const {south,north,west,east}=data.bounds;
  return center.lat<south||center.lat>north||center.lng<west||center.lng>east;
}
function setSourceCopy(name,saved){
  if(saved)savedSources.add(name);
  else savedSources.delete(name);
}
function fireQuery(bounds){
  const entries=['South','West','North','East'].map(edge=>Number(bounds['get'+edge]().toFixed(3)));
  const [south,west,north,east]=entries;
  if(south< -85||north>85||west< -180||east>180||south>=north||west>=east||north-south>10||east-west>15)return null;
  return {south,west,north,east};
}
const tripAreaReady=()=>map.getZoom()>=10&&fireQuery(map.getBounds())!==null;
const writeText=(selector,text)=>{
  const node=$(selector);
  if(node.textContent!==text)node.textContent=text;
};
function tripSignal(name,data,{ready,stale,outside,cached,feedStale}){
  if(!ready)return 'Виберіть ділянку на мапі.';
  if(requests.has(name)&&!data)return 'Завантаження…';
  const errored=$('#'+name+'-data .load-error');
  if(!data)return errored?'Джерело тимчасово недоступне.':!onlineAllowed()?'Збережених даних немає.':'Дані ще не завантажено.';
  if(outside)return 'Є дані для іншої ділянки.';
  if(stale||name==='fires'&&feedStale)return 'Дані застаріли. Оновіть джерело за наявності зв’язку.';
  const prefix=cached?'Збережена копія · ':'';
  const suffix=errored?' · Не вдалося оновити.':'';
  if(name==='weather'){
    const {current,daily}=data;
    const high=daily.temperature_2m_max?.[daily.time.indexOf(today())];
    const temperature=Number.isFinite(high)?`До ${num(high,1)} °C сьогодні`:`${num(current.temperature_2m,1)} °C за моделлю`;
    const wind=Number.isFinite(current.wind_speed_10m)?` · Вітер ${num(current.wind_speed_10m,1)} км/год`:'';
    return prefix+temperature+wind+suffix;
  }
  if(!Number.isFinite(Date.parse(data.latestObservation)))return prefix+'Свіжість супутникового набору невідома.'+suffix;
  const count=C.countLabel(data.count,{one:'позначка',few:'позначки',many:'позначок',other:'позначок'});
  return prefix+(data.count?`${count} у завантаженій ділянці.`:'У завантаженій ділянці позначок не знайдено.')+suffix;
}
function updateSourceFreshness(){
  clearTimeout(freshnessTimer);
  const now=Date.now(),center=map.getCenter(),copiesOnly=!onlineAllowed(),summary=[];
  const ready=tripAreaReady();
  const pending=requests.has('weather')||requests.has('fires');
  const button=$('#trip-refresh');
  button.disabled=!ready||copiesOnly;
  button.setAttribute('aria-disabled',String(button.disabled||pending));
  button.setAttribute('aria-busy',String(pending));
  writeText('#trip-area',ready
    ?(copiesOnly?'Польовий перегляд · збережені дані для ділянки мапи.':'Прогноз для центру мапи · аномалії в завантажених межах.')
    :'Виберіть населений пункт або наблизьте ділянку на мапі.');
  let next=Infinity;
  function expired(stamp,maxAge){
    const deadline=Date.parse(stamp)+maxAge;
    if(deadline>now)next=Math.min(next,deadline);
    return now>=deadline;
  }
  const feedStale=fireData&&expired(fireData.latestObservation,36*sourceHour);
  for(const [name,label,data]of [['weather','Погода',weatherData],['water','OSM',waterData],['fires','NASA',fireData]]){
    const cached=copiesOnly||savedSources.has(name);
    const stale=data?expired(data.fetchedAt,sourceMaxAge[name]):false;
    const outside=data?sourceOutsideArea(name,data,center):false;
    if(name!=='water')writeText('#trip-'+name,tripSignal(name,data,{ready,stale,outside,cached,feedStale}));
    if(!data)continue;
    const card=$('#'+name+'-data'),time=card.querySelector('.source-time');
    if(!time)continue;
    const text=`${cached?'Збережена копія':'Отримано'}: ${stamp(data.fetchedAt)} · Київ`;
    if(time.textContent!==text)time.textContent=text;
    card.querySelector('.age-warning').hidden=!stale;
    if(stale||name==='fires'&&feedStale){summary.push(`${label}: застарілі дані`);continue;}
    if(outside){summary.push(`${label}: інша ділянка`);continue;}
    if(name==='weather')summary.push(num(data.current.temperature_2m,1)+' °C');
    if(name==='water')summary.push('OSM: '+C.countLabel(data.points.length,{one:'об’єкт',few:'об’єкти',many:'об’єктів',other:'об’єктів'}));
    if(name==='fires')summary.push(Number.isFinite(Date.parse(data.latestObservation))
      ?'NASA: '+C.countLabel(data.count,{one:'позначка',few:'позначки',many:'позначок',other:'позначок'})
      :'NASA: свіжість невідома');
  }
  const feedNotice=$('#fires-data .feed-age-warning');
  if(feedNotice)feedNotice.hidden=!feedStale;
  for(const {observedAt,symbol,notice}of fireObservations){
    const old=expired(observedAt,24*sourceHour);
    symbol.classList.toggle('old-observation',old);
    notice.hidden=!old;
  }
  const text=!ready?'Виберіть ділянку, щоб переглянути умови.':summary.length
    ?(copiesOnly?'Збережені дані · ':'')+summary.join(' · ')
    :copiesOnly?'Збережених даних немає':'Погода · вода OSM · супутникові позначки NASA';
  if($('#source-summary').textContent!==text)$('#source-summary').textContent=text;
  if(Number.isFinite(next))freshnessTimer=setTimeout(updateSourceFreshness,Math.min(next-now,2147483647));
}
function updateAreaNotices(){
  const c=map.getCenter();
  for(const [name,data]of [['weather',weatherData],['water',waterData],['fires',fireData]]){
    const el=$('#'+name+'-data');el.querySelectorAll('.area-warning').forEach(e=>e.remove());if(!data)continue;
    if(sourceOutsideArea(name,data,c)){const p=document.createElement('p');p.className='different-source-area area-warning';p.textContent='Мапу переміщено. Ці дані стосуються раніше завантаженої ділянки.';el.prepend(p);}
  }
}
function networkSources(){
  const allowed=onlineAllowed();
  if(!allowed)for(const controller of requests.values())controller.abort();
  for(const [name,id]of Object.entries(sourceButtons)){
    const areaReady=name==='water'?map.getZoom()>=11:name!=='fires'||fireQuery(map.getBounds())!==null;
    $(id).disabled=!allowed||requests.has(name)||!areaReady;
    $(id).title=!allowed?'Щоб оновити, під’єднайтеся до мережі':!areaReady?'Спочатку виберіть населений пункт або збільште мапу':'Оновити дані';
  }
  $('#area-search').disabled=!allowed;$('#field-notice').hidden=allowed;updateSourceFreshness();
}
async function load(name,fn){
  if(!onlineAllowed()){toast('Щоб оновити дані, під’єднайтеся до мережі. Збережені дані доступні нижче.');return;}
  if(requests.has(name))return;
  const controller=new AbortController();requests.set(name,controller);
  const button=$(sourceButtons[name]);button.disabled=true;button.textContent='Завантаження…';button.setAttribute('aria-busy','true');
  const el=$('#'+name+'-data');el?.querySelectorAll('.load-error').forEach(e=>e.remove());
  updateSourceFreshness();
  try{await fn(controller.signal);}catch(e){if(!controller.signal.aborted){const error=e.name==='AbortError'?Error('Джерело не відповіло вчасно. Спробуйте пізніше.'):e;if(el)loadError(name,error);else $('#area-result').textContent=error.message;}}
  finally{requests.delete(name);button.textContent=buttonLabels[name];button.removeAttribute('aria-busy');networkSources();updateAreaNotices();}
}
function renderWeather(data,cached=false){
  const c=data.current,d=data.daily;
  if(!Number.isFinite(c?.temperature_2m)||!Array.isArray(d?.time)||!data.location||!Number.isFinite(Date.parse(data.fetchedAt)))throw Error('Неповні дані про погоду.');
  weatherData=data;
  $('#weather-data').innerHTML=`<div class="weather-current"><strong>${num(c.temperature_2m,1)}<small> °C</small></strong><span>Вологість ${num(c.relative_humidity_2m)}%<br>Вітер ${num(c.wind_speed_10m,1)} км/год · ${num(c.wind_direction_10m)}°</span></div><div class="weather-days">${d.time.slice(0,3).map((day,i)=>`<div><span>${esc(dateLabel(day))}</span><b>${num(d.temperature_2m_max?.[i],1)}°</b><small>${num(d.precipitation_sum?.[i],1)} мм опадів</small></div>`).join('')}</div><p class="source-note">Модель станом на ${esc(String(c.time).replace('T',' '))}, Київ.<br>Центр: ${num(data.location.lat,3)}, ${num(data.location.lng,3)}. Це розрахунок моделі, а не вимірювання на місці.</p>${sourceTimeMarkup}`;
  setSourceCopy('weather',cached);updateSourceFreshness();updateAreaNotices();
}
async function refreshWeather(){return load('weather',async signal=>{const c=map.getCenter(),data=await api('weather',{lat:c.lat.toFixed(3),lng:c.lng.toFixed(3)},signal);renderWeather(data);saveSource('weather',data);});}
function isWaterNode(p){return p.geometryType==='node'||p.id?.startsWith('osm-node-');}
const waterPickBanner=$('#water-pick-banner'),cancelWaterButton=$('#cancel-water-pick');
window.ForestCancelMapClick=()=>{
  window.ForestMapClick=null;
  waterPickBanner.hidden=true;
  document.body.classList.remove('water-picking');
};
window.ForestBeginMapClick=(handler,hint)=>{
  window.ForestCancelMapClick();
  cancelBasePick();
  map.closePopup?.();
  window.ForestMapClick=handler;
  $('#water-pick-instruction').textContent=hint;
  waterPickBanner.hidden=false;
  document.body.classList.add('water-picking');
  if(window.ForestRevealMapPicker)window.ForestRevealMapPicker(waterPickBanner);
  else waterPickBanner.scrollIntoView({block:'nearest'});
  cancelWaterButton.focus({preventScroll:true});
};
cancelWaterButton.onclick=()=>{
  window.ForestCancelMapClick();
  $('#map').focus({preventScroll:true});
};
window.addEventListener('view-changed',e=>{if(e.detail!=='map')window.ForestCancelMapClick();});
function waterDraft(p,coords){
  const locatedByUser=!isWaterNode(p);
  const note=`Джерело: OpenStreetMap, ${p.url}. Тип: ${p.kind}. Доступ: ${p.access}. ${locatedByUser?'Можливе місце доступу користувач позначив на мапі.':'Координати об’єкта взято з OSM.'} Наявність води, місце забору та під’їзд не перевірено.`;
  const point={id:locatedByUser?'':p.id,name:p.name,type:'water',status:'needs',priority:'medium',lat:coords.lat,lng:coords.lng,owner:'',note:note.slice(0,1500),checkedAt:'',due:'',photo:''};
  openEditor(point);$('#editor-title').textContent=locatedByUser?'Додати місце доступу для перевірки':'Додати об’єкт OSM для перевірки';
}
function addWater(p){
  window.ForestCancelMapClick();
  const existing=isWaterNode(p)&&state.points.find(v=>v.id===p.id);if(existing){focusPoint(existing.id);return;}
  if(isWaterNode(p)){waterDraft(p,{lat:p.lat,lng:p.lng});return;}
  if(!Array.isArray(p.geometry)||!p.geometry.length){toast('У збереженої водойми немає контуру. Оновіть дані OSM, перш ніж вибирати місце доступу.');return;}
  setView('map');map.fitBounds(L.latLngBounds(p.geometry.flat()),{padding:[45,45],maxZoom:16});
  window.ForestBeginMapClick(coords=>{window.ForestCancelMapClick();waterDraft(p,coords);return true;},'Виберіть на мапі місце доступу до водойми');

}
const waterInfrastructure={
  fire_hydrant:{label:'Гідрант',plural:'Гідранти',symbol:'Г'},
  water_tank:{label:'Резервуар',plural:'Резервуари',symbol:'Р'},
  suction_point:{label:'Місце забору води',plural:'Місця забору води',symbol:'З'}
};
// Keep journal pins tappable when water infrastructure overlaps them.
const waterSourcePinOffset=-50;
function waterInfrastructureVisible(kind){
  return Object.hasOwn(waterInfrastructure,kind)&&readLocal('forest-water-sites')!=='0'&&
    readLocal('forest-water-site-'+kind)!=='0';
}
function waterAreaVisible(kind){
  const group=kind==='reservoir'?'reservoir':['river','riverbank','canal'].includes(kind)?'riverbank':'water';
  return readLocal('forest-water-bodies')!=='0'&&readLocal('forest-water-shape-'+group)!=='0';
}
function infrastructureMarker(point, saved=false){
  const type=waterInfrastructure[point.kind],size=markerSize();
  const title=`${type.label}${point.name===type.label?'':' · '+point.name}`;
  const marker=highlightPin(L.marker([point.lat,point.lng],{
    title,alt:title,zIndexOffset:waterSourcePinOffset,
    icon:fieldPin(`<span class="inspection-marker inspection-${point.kind}">${type.symbol}${saved?'<i class="inspection-saved" aria-hidden="true"></i>':''}</span>`)
  }));
  if(map.getZoom()>=16)marker.bindTooltip?.(type.label,{
    permanent:true,direction:'right',offset:L.point(size/2+2,0),className:'inspection-label'
  });
  return marker;
}
function infrastructurePopup(point,saved){
  const box=document.createElement('div');
  box.className='marker-popup';
  const kind=waterInfrastructure[point.kind].label;
  const name=point.name||kind;
  box.innerHTML=`
    <h3>${esc(name)}</h3>
    <div class="marker-popup-meta"><span>${esc(kind)} · OpenStreetMap</span>
      ${saved?badge(saved):'<span class="badge needs">Потрібно перевірити</span>'}
    </div>
    <p>Доступ у OSM: ${esc(point.access||'не вказано')}</p>
    <p class="marker-source-date">Оновлення OSM: ${esc(stamp(point.lastEdited))}</p>
    <a href="${esc(point.url)}" target="_blank" rel="noopener">Джерело в OSM ↗</a>
    <div class="marker-popup-actions">
      <button class="btn small primary" type="button">${saved?'Відкрити запис':'Додати для перевірки'}</button>
    </div>`;
  box.querySelector('.marker-popup-actions').before(coordinateAction(point));
  box.querySelector('button.primary').onclick=()=>addWater(point);
  return box;
}
function renderWater(data,cached=false){
  if(!Array.isArray(data.points)||!data.bounds||!Number.isFinite(Date.parse(data.fetchedAt)))throw Error('Неповні дані OSM.');
  waterData=data;const listWasOpen=$('#water-data details')?.open;
  liveLayers.water.clearLayers();
  const kindLabel={water:'Водойма',pond:'Ставок',lake:'Озеро',reservoir:'Водосховище',fire_hydrant:'Гідрант',water_tank:'Резервуар',suction_point:'Місце забору'};
  const legacyAreas=data.points.some(p=>!isWaterNode(p)&&(!Array.isArray(p.geometry)||!p.geometry.length));
  for(const p of data.points){
    if(isWaterNode(p)&&state.points.some(v=>v.id===p.id))continue;
    const node=isWaterNode(p),shape=Array.isArray(p.geometry)&&p.geometry.length?p.geometry:null;
    if(node&&(!waterInfrastructureVisible(p.kind)||window.ForestNationalWaterSites?.has(p.id)))continue;
    if(!node&&(!shape||!waterAreaVisible(p.kind)))continue;
    if(node){
      infrastructureMarker(p).addTo(liveLayers.water).bindPopup(infrastructurePopup(p),fieldPopupOptions);
      continue;
    }
    const div=document.createElement('div');div.innerHTML=`<b>${esc(p.name)}</b><br>${esc(kindLabel[p.kind]||'Водний об’єкт')} · OSM<br>Контур об’єкта OSM; місце доступу не вказано.<br>Під’їзд і наявність води не перевірено.<br>Зміни на мапі: ${esc(stamp(p.lastEdited))}<br><a href="${esc(p.url)}" target="_blank" rel="noopener">Відкрити об’єкт в OSM ↗</a><br><button class="btn primary small popup-button">Вказати місце доступу</button>`;
    div.querySelector('button').onclick=()=>addWater(p);
    const ring=shape.length===1?shape[0]:null,closed=ring?.length>=4&&ring[0][0]===ring.at(-1)[0]&&ring[0][1]===ring.at(-1)[1];
    const options={color:'#277993',weight:2,opacity:.9,fillColor:'#4cabc5',fillOpacity:.2,bubblingMouseEvents:false};
    (closed?L.polygon(ring,options):L.polyline(shape,options)).addTo(liveLayers.water).bindPopup(div);
  }
  $('#water-data').innerHTML=`<p class="source-number"><b>${data.points.length}</b> ${C.plural(data.points.length,{one:'водний об’єкт',few:'водні об’єкти',many:'водних об’єктів',other:'водних об’єктів'})} на завантаженій ділянці</p><p class="source-note">Блакитні лінії — контури водойм; точкові об’єкти підписано за типом. Видимість налаштовується в меню «Шари». Для водойми вкажіть місце доступу на мапі. Наявність води та під’їзд не перевірено.${legacyAreas?' У збереженій копії немає контурів: оновіть дані OSM.':''}${data.truncated?' Показано перші 200 об’єктів; збільште потрібну ділянку.':''}</p>${sourceTimeMarkup}`;
  const list=document.createElement('details'),summary=document.createElement('summary');summary.textContent='Список об’єктів';list.append(summary);list.open=!!listWasOpen;
  for(const p of data.points){const b=document.createElement('button');b.className='source-list-item';b.textContent=p.name+(state.points.some(v=>v.id===p.id)?' → Відкрити запис':isWaterNode(p)?' → Додати для перевірки':' → Вказати місце доступу');b.disabled=!isWaterNode(p)&&(!Array.isArray(p.geometry)||!p.geometry.length);b.onclick=()=>addWater(p);list.append(b);}
  $('#water-data').append(list);toggleLayer('water');setSourceCopy('water',cached);updateSourceFreshness();updateAreaNotices();
}
function renderFires(data,cached=false){
  if(!Array.isArray(data.points)||!data.bounds||!Number.isInteger(data.count)||!Number.isFinite(Date.parse(data.fetchedAt)))throw Error('Неповні дані NASA.');
  const sensor=String(data.source??'').match(/VIIRS (?:NOAA-20|S-NPP)/)?.[0]||'VIIRS';
  fireData=data;fireObservations=[];liveLayers.fires.clearLayers();L.rectangle([[data.bounds.south,data.bounds.west],[data.bounds.north,data.bounds.east]],{color:'#b34228',weight:1,dashArray:'4 8',fill:false,interactive:false}).addTo(liveLayers.fires);
  for(const p of data.points){
    const symbol=document.createElement('span');symbol.className='source-map-marker fire';symbol.textContent='✧';
    const dot=L.marker([p.lat,p.lng],{title:'Теплова аномалія NASA',alt:'Теплова аномалія NASA',icon:L.divIcon({className:'marker-wrap',html:symbol,iconSize:[26,26],iconAnchor:[13,13]})}).addTo(liveLayers.fires);
    const div=document.createElement('div');div.innerHTML=`<b>Супутникова теплова аномалія</b><br>${esc(stamp(p.observedAt))} · Київ<span class="observation-age" hidden><br>Спостереження старше 24 годин.</span><br>${esc(sensor)} · рівень впевненості: ${esc(({nominal:'звичайний',high:'високий',low:'низький'})[p.confidence]||p.confidence)}<br>FRP: ${num(p.frp,1)} МВт<br>Теплове джерело потребує підтвердження.<br><button type="button" class="btn small popup-button">Зберегти спостереження</button>`;
    fireObservations.push({observedAt:p.observedAt,symbol,notice:div.querySelector('.observation-age')});
    div.querySelector('button').onclick=()=>{openEditor({lat:p.lat,lng:p.lng,name:'Супутникова теплова аномалія',type:'hotspot',status:'needs',priority:'medium',note:`NASA FIRMS, ${sensor}. Спостереження: ${p.observedAt}. Рівень впевненості: ${p.confidence}, FRP ${p.frp} МВт. Теплове джерело потребує підтвердження. Джерело: ${data.sourceUrl}`});};
    dot.bindPopup(div);
  }
  $('#fires-data').innerHTML=`<p class="source-number"><b>${data.count}</b> ${C.plural(data.count,{one:'супутникова позначка',few:'супутникові позначки',many:'супутникових позначок',other:'супутникових позначок'})} у завантажених межах${data.truncated?' (показано перші 1500)':''}</p><p class="source-note">${data.count?'Помаранчевий контур — завантажена ділянка, маркери — спостереження.':'Відсутність позначок не виключає пожежі: супутники спостерігають ділянки з інтервалами.'}<br>Європа · ${esc(sensor)}. Останнє спостереження в європейському наборі (час Києва): ${esc(stamp(data.latestObservation))}.</p><p class="source-error feed-age-warning" hidden>Набір містить застарілі спостереження. Не вважайте його поточною обстановкою.</p>${sourceTimeMarkup}`;
  toggleLayer('fires');setSourceCopy('fires',cached);updateSourceFreshness();updateAreaNotices();
}
function toggleLayer(name){const enabled=$('#'+name+'-visible').checked;writePreference('forest-layer-'+name,enabled?'1':'0');if(enabled&&!map.hasLayer(liveLayers[name]))liveLayers[name].addTo(map);else if(!enabled&&map.hasLayer(liveLayers[name]))map.removeLayer(liveLayers[name]);}
$('#weather-refresh').onclick=refreshWeather;
for(const name of ['water','fires']){$('#'+name+'-visible').checked=readLocal('forest-layer-'+name)!=='0';$('#'+name+'-visible').onchange=()=>toggleLayer(name);}
$('#water-refresh').onclick=()=>{if(map.getZoom()<11){toast('Виберіть місто або збільште потрібну ділянку до рівня вулиць.');return;}return load('water',async signal=>{const c=map.getCenter(),data=await api('water',{lat:c.lat.toFixed(3),lng:c.lng.toFixed(3)},signal);renderWater(data);saveSource('water',data);toast('Об’єкти OSM завантажено. Виберіть маркер або запис у списку.');});};
function refreshFires(){
  const params=fireQuery(map.getBounds());
  if(!params)return;
  return load('fires',async signal=>{
    const data=await api('fires',params,signal);
    renderFires(data);
    saveSource('fires',data);
  });
}
$('#fires-refresh').onclick=refreshFires;
$('#trip-refresh').onclick=e=>{
  if(e.currentTarget.getAttribute('aria-disabled')==='true')return;
  void refreshWeather();
  void refreshFires();
};
$('#trip-water').onclick=()=>{
  const search=$('#search');
  search.value='';
  query='';
  setFilter('water');
  $('#show-objects').click();
  search.focus({preventScroll:true});
  search.scrollIntoView({block:'center'});
};
$('#trip-route').onclick=()=>openRoutePlanner({pushHistory:true});
$('#find-area').onclick=()=>load('places',async signal=>{const el=$('#area-result'),q=$('#area-search').value.trim();el.textContent='';if(q.length<2||q.length>100)throw Error('Введіть назву довжиною від 2 до 100 символів.');const data=await api('places',{q},signal);if(!data.results.length){el.textContent='Нічого не знайдено. Спробуйте іншу назву.';return;}for(const p of data.results){if(!Number.isFinite(p.lat)||!Number.isFinite(p.lng))continue;const b=document.createElement('button');b.className='btn small';b.textContent=[p.name,p.region,p.country].filter(Boolean).join(', ');b.onclick=()=>{map.setView([p.lat,p.lng],13);el.textContent=[p.name,p.country].filter(Boolean).join(', ');refreshWeather();};el.append(b);}});
$('#area-search').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();$('#find-area').click();}};
for(const [name,renderer]of [['weather',renderWeather],['water',renderWater],['fires',renderFires]]){const data=readSource(name);if(data){try{renderer(data,true);}catch{}}}
const oldBackup=readLocal('forest-watch-before-live');if(oldBackup){const b=document.createElement('button');b.className='btn';b.textContent='Завантажити журнал перед оновленням';b.onclick=()=>downloadFile(oldBackup,'forest-watch-before-live.json','application/json');$('#help-dialog .help-content').append(b);}
map.on('moveend',()=>{updateAreaNotices();networkSources();});
for(const event of ['journal-changed','water-filters-changed','water-catalog-changed','marker-size-changed']){
  window.addEventListener(event,()=>{if(waterData)renderWater(waterData,savedSources.has('water'));});
}
for(const event of ['field-mode-changed','online','offline'])window.addEventListener(event,networkSources);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)updateSourceFreshness();});
networkSources();if(onlineAllowed())refreshWeather();
