'use strict';
(()=>{
  const toggle=$('#water-bodies-visible'),status=$('#water-bodies-status'),legend=$('#water-bodies-legend');
  const mapOnly=document.body.classList.contains('map-only');
  if(!status||!mapOnly&&!toggle)return;

  const preference='forest-water-bodies';
  const detailZoom=12,maxDetailCells=24,maxRequests=4,maxCachedCells=36,precision=1e6;
  const labels={water:'Водойма',pond:'Ставок',lake:'Озеро',reservoir:'Водосховище',river:'Річка',riverbank:'Річка',canal:'Канал',basin:'Водний басейн',wetland:'Водно-болотне угіддя',dock:'Док',lagoon:'Лагуна',bay:'Затока',salt_pond:'Соляний ставок'};
  const pane=map.createPane('waterBodies');
  pane.style.zIndex='390';
  const layer=L.layerGroup().addTo(map);
  const renderer=L.canvas({pane:'waterBodies',padding:.08,tolerance:4});
  const cache=new Map(),requests=new Map(),failed=new Set();
  let catalog=null,loadingIndex=false,viewport=null,wanted=new Map(),drawQueued=false,popup=null;

  const enabled=()=>mapOnly||toggle.checked;
  if(toggle)toggle.checked=readLocal(preference)!=='0';
  const choices=[...document.querySelectorAll('[data-water-shape]')];
  for(const control of choices){
    control.checked=readLocal('forest-water-shape-'+control.dataset.waterShape)!=='0';
    control.addEventListener('change',()=>{
      writePreference('forest-water-shape-'+control.dataset.waterShape,control.checked?'1':'0');
      window.dispatchEvent(new Event('water-filters-changed'));
    });
  }
  const typeVisible=kind=>mapOnly||choices.some(control=>control.checked&&control.dataset.waterShape===kind);

  function formatCount(value){return value.toLocaleString('uk');}

  function decodeIndex(data){
    if(data.version!==2||data.source!=='OpenStreetMap'||!/^\d{4}-\d{2}-\d{2}$/.test(data.snapshot)||
      !Number.isFinite(Date.parse(data.snapshot))||!Number.isSafeInteger(data.count)||data.count<1||
      !Array.isArray(data.kinds)||!data.kinds.every(kind=>typeof kind==='string')||!Array.isArray(data.cells))throw Error('Invalid water catalog');
    const keys=new Set();
    const cells=data.cells.map(cell=>{
      if(!Array.isArray(cell)||cell.length!==7||!cell.every(Number.isSafeInteger))throw Error('Invalid water cell');
      const [x,y,count,...extent]=cell,key=`${x}_${y}`;
      if(x< -360||x>=360||y< -180||y>=180||count<1||keys.has(key))throw Error('Invalid water cell');
      keys.add(key);
      return {key,x,y,count,extent};
    });
    if(cells.reduce((sum,cell)=>sum+cell.count,0)!==data.count)throw Error('Incomplete water catalog');
    return {...data,cells};
  }

  async function loadIndex(){
    if(loadingIndex)return;
    loadingIndex=true;
    status.textContent='Завантаження контурів водойм…';
    try{
      const response=await fetch('water-bodies/index.json');
      if(!response.ok)throw Error(`HTTP ${response.status}`);
      catalog=decodeIndex(await response.json());
      updateViewport();
    }catch{
      if(enabled())status.textContent='Не вдалося завантажити шар водойм.';
    }finally{
      loadingIndex=false;
    }
  }

  function decodeRing(encoded,cell){
    let lon=cell.x*precision/2,lat=cell.y*precision/2,cursor=0;
    const coords=[];
    function readDelta(){
      let digit,value=0,shift=0;
      do{
        digit=encoded.charCodeAt(cursor++)-63;
        if(!Number.isInteger(digit)||digit<0||digit>63||shift>30)throw Error('Invalid water contour');
        value+=(digit&31)*2**shift;
        shift+=5;
      }while(digit>=32);
      return value%2?-(value+1)/2:value/2;
    }
    while(cursor<encoded.length){
      lon+=readDelta();
      lat+=readDelta();
      coords.push([lat/precision,lon/precision]);
    }
    return coords;
  }

  function decodeCell(data,cell){
    if(!Array.isArray(data)||data.length!==cell.count)throw Error('Incomplete water cell');
    return data.map(row=>{
      if(!Array.isArray(row))throw Error('Invalid water geometry');
      const [kindIndex,rawName,extent,polygons]=row;
      if(!Number.isInteger(kindIndex)||kindIndex<0||kindIndex>=catalog.kinds.length||
        !Array.isArray(extent)||extent.length!==4||!Array.isArray(polygons))throw Error('Invalid water geometry');
      const rawKind=catalog.kinds[kindIndex];
      const kind=Object.hasOwn(labels,rawKind)?labels[rawKind]:labels.water;
      const name=(typeof rawName==='string'&&rawName.trim())||kind;
      return {extent,polygons,kind,name,cell,rawKind};
    });
  }

  async function inflateCell(packed){
    const bytes=Uint8Array.from(atob(packed),letter=>letter.charCodeAt(0));
    const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Response(stream).json();
  }

  function intersects([west,south,east,north],[minX,minY,maxX,maxY]){
    return west<=maxX&&east>=minX&&south<=maxY&&north>=minY;
  }

  async function loadCell(cell,controller){
    try{
      const response=await fetch(`water-bodies/${cell.key}.json?v=${catalog.snapshot}-p2`,{signal:controller.signal});
      if(!response.ok)throw Error(`HTTP ${response.status}`);
      const areas=decodeCell(await inflateCell(await response.json()),cell);
      if(!controller.signal.aborted){
        cache.set(cell.key,areas);
        for(const key of cache.keys()){
          if(cache.size<=maxCachedCells)break;
          if(!wanted.has(key))cache.delete(key);
        }
      }
    }catch{
      if(!controller.signal.aborted)failed.add(cell.key);
    }finally{
      requests.delete(cell.key);
      pump();
      if(wanted.has(cell.key))queueDraw();
    }
  }

  function pump(){
    for(const [key,cell] of wanted){
      if(requests.size>=maxRequests)break;
      if(cache.has(key)||requests.has(key)||failed.has(key))continue;
      const controller=new AbortController();
      requests.set(key,controller);
      void loadCell(cell,controller);
    }
  }

  function forwardSelection(event){
    if(mapOnly||!pickBase&&!window.ForestMapClick)return false;
    const latlng=Number.isFinite(event.originalEvent?.clientX)?map.mouseEventToLatLng(event.originalEvent):event.latlng;
    map.fire('click',{latlng});
    return true;
  }

  function selectAccess(point){
    map.closePopup();
    setView('map');
    if(map.getZoom()<16)map.setView([point.lat,point.lng],16);
    window.ForestBeginMapClick(coords=>{
      const note=`Джерело: OpenStreetMap, ${point.url}. Тип: ${point.kind}. Місце огляду вибрано на мапі. Наявність води й доступ до неї потребують перевірки.`;
      openEditor({name:point.name.slice(0,100),type:'water',status:'needs',priority:'medium',lat:coords.lat,lng:coords.lng,note});
      $('#editor-title').textContent='Огляд водойми';
      return true;
    },'Виберіть на мапі місце огляду водойми');
  }

  function openWaterPopup(area,latlng){
    const {lat,lng}=latlng;
    const point={...area,lat,lng,url:`https://www.openstreetmap.org/#map=17/${lat.toFixed(5)}/${lng.toFixed(5)}`};
    const content=document.createElement('div'),title=document.createElement('b');
    title.textContent=point.name;
    content.append(title);
    const description=document.createElement('p');
    description.textContent=`${point.kind} · OpenStreetMap. Наявність води й доступ до неї потребують перевірки.`;
    content.append(description);
    const link=document.createElement('a');
    link.href=point.url;
    link.target='_blank';
    link.rel='noopener';
    link.textContent='Відкрити в OpenStreetMap ↗';
    content.append(link,document.createElement('br'));
    const button=document.createElement('button');
    button.type='button';
    button.className='btn primary small popup-button';
    button.textContent='Вибрати місце огляду';
    button.onclick=()=>selectAccess(point);
    content.append(button);
    popup=L.popup({maxWidth:260}).setLatLng([point.lat,point.lng]).setContent(content).openOn(map);
  }

  function drawContours({extent,cells}){
    let count=0;
    const style={pane:'waterBodies',renderer,color:'#53d6f4',weight:2,opacity:.96,
      fillColor:'#168eb5',fillOpacity:.24,interactive:!mapOnly,bubblingMouseEvents:false};
    for(const cell of cells){
      const areas=cache.get(cell.key);
      if(!areas)continue;
      cache.delete(cell.key);
      cache.set(cell.key,areas);
      for(const area of areas){
        if(!typeVisible(area.rawKind)||!intersects(area.extent,extent))continue;
        const polygons=area.polygons.map(rings=>rings.map(ring=>decodeRing(ring,area.cell))
          .filter(ring=>ring.length>=4)).filter(rings=>rings.length);
        if(!polygons.length)continue;
        count++;
        L.polygon(polygons,style).on('click',event=>{
          if(!forwardSelection(event))openWaterPopup(area,event.latlng);
        }).addTo(layer);
      }
    }
    return count;
  }

  function draw(){
    drawQueued=false;
    layer.clearLayers();
    if(!enabled()||!viewport)return;
    const total=formatCount(catalog.count),snapshot=catalog.snapshot.split('-').reverse().join('.');
    const source=`${total} контурів в Україні · OpenStreetMap · ${snapshot}.`;
    if(!viewport.cells.length){status.textContent=`У цій ділянці немає контурів. ${source}`;return;}
    if(!viewport.detail){
      status.textContent=`Збільште мапу, щоб побачити контури водойм. ${source}`;
      return;
    }
    const visible=drawContours(viewport);
    const missing=viewport.cells.filter(cell=>!cache.has(cell.key));
    const pending=missing.some(cell=>!failed.has(cell.key));
    const summary=`Контурів у видимій ділянці: ${formatCount(visible)}.`;
    if(pending)status.textContent=`Завантаження контурів у видимій ділянці… ${source}`;
    else if(missing.length)status.textContent=`${visible?summary+' Частина ділянки недоступна.':'Контури для цієї ділянки недоступні.'} ${source}`;
    else status.textContent=`${summary} ${source}`;
  }

  function queueDraw(){
    if(drawQueued)return;
    drawQueued=true;
    if(window.requestAnimationFrame)window.requestAnimationFrame(draw);
    else window.setTimeout(draw,0);
  }

  function updateViewport(retry=false){
    const show=enabled()&&(mapOnly||choices.some(control=>control.checked));
    choices.forEach(control=>control.disabled=!enabled());
    if(legend)legend.hidden=!show||!catalog;
    if(!show){
      viewport=null;
      wanted=new Map();
      for(const controller of requests.values())controller.abort();
      if(popup&&map.hasLayer(popup))map.closePopup(popup);
      if(map.hasLayer(layer))map.removeLayer(layer);
      status.textContent=enabled()?'Виберіть види контурів.':'Шар водойм приховано.';
      return;
    }
    if(!map.hasLayer(layer))layer.addTo(map);
    if(!catalog){void loadIndex();return;}
    const zoom=map.getZoom(),bounds=map.getBounds();
    const extent=[bounds.getWest(),bounds.getSouth(),bounds.getEast(),bounds.getNorth()].map(n=>n*precision);
    const cells=catalog.cells.filter(cell=>intersects(cell.extent,extent));
    const detail=zoom>=detailZoom&&cells.length<=maxDetailCells;
    viewport={extent,cells,detail};
    const previous=wanted;
    wanted=new Map(detail?cells.map(cell=>[cell.key,cell]):[]);
    for(const key of failed)if(retry||!wanted.has(key)||!previous.has(key))failed.delete(key);
    for(const [key,controller] of requests)if(!wanted.has(key))controller.abort();
    layer.clearLayers();
    queueDraw();
    pump();
  }

  toggle?.addEventListener('change',()=>{
    writePreference(preference,toggle.checked?'1':'0');
    window.dispatchEvent(new Event('water-filters-changed'));
  });
  if(!mapOnly)window.addEventListener('water-filters-changed',()=>{
    if(popup&&map.hasLayer(popup))map.closePopup(popup);
    updateViewport(true);
  });
  map.on('moveend',()=>updateViewport());
  window.addEventListener('online',()=>updateViewport(true));
  updateViewport();
})();
