'use strict';
const PLACE_BOUNDS=[[44.2,21.9],[52.5,40.3]],placeLayer=L.layerGroup().addTo(map),placeName=p=>p[2]||p[1],placeNorm=s=>String(s||'').toLocaleLowerCase('uk').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[’'`]/g,'').trim();
let uaPlaces=[],placeSearchTimer,placeActive=-1;
let placeCatalogStatus=$('#location-status').textContent;
let placeCatalogFailed=false;
function clearPlaces(){
  clearTimeout(placeSearchTimer);
  placeActive=-1;
  $('#location-results').replaceChildren();
  $('#location-search').setAttribute('aria-expanded','false');
  $('#location-search').removeAttribute('aria-activedescendant');
}
function activatePlace(index){const items=[...$('#location-results').children];if(!items.length)return;placeActive=(index+items.length)%items.length;items.forEach((item,i)=>{item.classList.toggle('active',i===placeActive);item.setAttribute('aria-selected',String(i===placeActive));});$('#location-search').setAttribute('aria-activedescendant',items[placeActive].id);items[placeActive].scrollIntoView({block:'nearest'});}
function searchPlaces(raw){
  const q=placeNorm(raw),results=$('#location-results'),search=$('#location-search');
  clearPlaces();
  if(q.length<2){$('#location-status').textContent=placeCatalogStatus;return;}
  if(!uaPlaces.length){
    $('#location-status').textContent=placeCatalogFailed?placeCatalogStatus:'Завантаження каталогу… Пошук продовжиться автоматично.';
    return;
  }
  const found=[];
  for(const p of uaPlaces){const names=[p[1],p[2],...p[3].split('|')].map(placeNorm),region=placeNorm(p[4]);let score=0;
    if(names.includes(q))score=0;else if(names.some(v=>v.startsWith(q)))score=1;else if(names.some(v=>v.includes(q)))score=2;else if(region.includes(q))score=3;else continue;
    found.push({p,score});}
  found.sort((a,b)=>a.score-b.score||b.p[8]-a.p[8]);
  const options=found.slice(0,12).map(({p})=>{
    const name=placeName(p),region=p[4]||'Україна';
    const detail=region+(p[1]&&p[1]!==name?' · '+p[1]:'');
    return {p,name,region,detail};
  });
  for(const {p,name,region,detail} of options){
    const duplicate=options.some(other=>other.p!==p&&other.name===name&&other.detail===detail);
    const coordinates=duplicate?` · ${p[5].toFixed(4)}, ${p[6].toFixed(4)}`:'';
    const item=document.createElement('button');
    item.type='button';
    item.tabIndex=-1;
    item.className='location-result';
    item.id='place-option-'+p[0];
    item.setAttribute('role','option');
    item.setAttribute('aria-selected','false');
    item.innerHTML=`<strong>${esc(name)}</strong><span>${esc(detail+coordinates)}</span>`;
    item.onclick=()=>{
      map.setView([p[5],p[6]],13);
      search.value=name;
      $('#map-region-title').textContent=name;
      if(document.activeElement===item)search.focus({preventScroll:true});
      clearPlaces();
      $('#location-status').textContent=`${name}, ${region} · GeoNames`;
      window.dispatchEvent(new CustomEvent('forest:place-selected',{detail:{id:p[0]}}));
      refreshWeather();
    };
    results.append(item);
  }
  search.setAttribute('aria-expanded',String(found.length>0));
  $('#location-status').textContent=found.length?`Знайдено: ${Math.min(found.length,12)} із ${found.length}. Виберіть місце.`:'За цим запитом нічого не знайдено. Спробуйте українську назву або латиницю.';
}
function drawPlaces(){
  placeLayer.clearLayers();
  const show=document.body.dataset.placeLabels!=='off';
  $('#place-count').hidden=!show;
  const legend=$('.map-orient');
  if(legend)legend.hidden=!show;
  if(!uaPlaces.length||!show)return;
  const z=map.getZoom();
  if(z>=9){$('#place-count').textContent='Населені пункти — у пошуку вище';return;}
  const b=map.getBounds(),isVisible=p=>b.contains([p[5],p[6]]);
  let items=uaPlaces.filter(p=>isVisible(p)&&(p[7]==='PPLC'||p[7]==='PPLA'||(z>=7&&(p[7]==='PPLA2'||p[7]==='PPLA3'))));
  items.sort((a,b)=>b[8]-a[8]);if(items.length>4000)items=items.slice(0,4000);
  for(const p of items)L.circleMarker([p[5],p[6]],{radius:p[7]==='PPLC'||p[7]==='PPLA'?4:2.5,color:'#f9fff8',weight:1,fillColor:'#245844',fillOpacity:.92,interactive:true,bubblingMouseEvents:false}).bindPopup(`<b>${esc(placeName(p))}</b><br>${esc(p[4]||'Україна')}<br>Орієнтир населеного пункту · GeoNames<br><button class="btn primary small place-focus">Збільшити мапу</button>`).on('popupopen',e=>e.popup.getElement().querySelector('.place-focus').onclick=()=>map.setView([p[5],p[6]],13)).addTo(placeLayer);
  $('#place-count').textContent=C.countLabel(items.length,{one:'міський орієнтир',few:'міські орієнтири',many:'міських орієнтирів',other:'міських орієнтирів'})+' · GeoNames';
}
$('#location-search').addEventListener('input',e=>{
  clearPlaces();
  $('#location-status').textContent=placeCatalogStatus;
  const value=e.target.value;
  if(placeNorm(value).length>=2)placeSearchTimer=setTimeout(()=>searchPlaces(value),100);
});
$('#location-search').addEventListener('keydown',e=>{
  const results=$('#location-results');
  if(e.key==='Tab'){
    clearPlaces();
    return;
  }
  if(e.key==='Escape'){
    if(results.children.length){e.stopPropagation();e.preventDefault();}
    clearPlaces();
    return;
  }
  if(!['ArrowDown','ArrowUp','Enter'].includes(e.key))return;
  e.preventDefault();
  if(!results.children.length)searchPlaces(e.target.value);
  if(e.key==='Enter')results.children[Math.max(0,placeActive)]?.click();
  else activatePlace(placeActive<0?(e.key==='ArrowDown'?0:results.children.length-1):placeActive+(e.key==='ArrowDown'?1:-1));
});
$('.location-toolbar').addEventListener('focusout',()=>setTimeout(()=>{if(!$('.location-toolbar').contains(document.activeElement))clearPlaces();},100));
document.addEventListener('pointerdown',e=>{if(!$('.location-toolbar').contains(e.target))clearPlaces();});
$('#ukraine-view').onclick=()=>{map.fitBounds(L.latLngBounds(PLACE_BOUNDS),{padding:[8,8]});$('#location-search').value='';$('#map-region-title').textContent='Уся Україна';clearPlaces();$('#location-status').textContent=`Уся Україна · ${C.countLabel(uaPlaces.length,{one:'населений пункт',few:'населені пункти',many:'населених пунктів',other:'населених пунктів'})} у пошуку.`;};
map.on('moveend',drawPlaces);
window.addEventListener('place-labels-changed',drawPlaces);
fetch('ua-places.json').then(r=>{
  if(!r.ok)throw Error('HTTP '+r.status);
  return r.json();
}).then(d=>{
  if(d.source!=='GeoNames'||!Array.isArray(d.places))throw Error('Неправильний формат списку');
  uaPlaces=d.places;
  placeCatalogStatus=`${C.countLabel(uaPlaces.length,{one:'населений пункт',few:'населені пункти',many:'населених пунктів',other:'населених пунктів'})} · GeoNames`;
  $('#location-status').textContent=placeCatalogStatus;
  drawPlaces();
  if(placeNorm($('#location-search').value).length>=2)searchPlaces($('#location-search').value);
}).catch(()=>{
  placeCatalogFailed=true;
  placeCatalogStatus='Не вдалося завантажити список населених пунктів. Перевірте інтернет і оновіть сторінку.';
  $('#location-status').textContent=placeCatalogStatus;
});
