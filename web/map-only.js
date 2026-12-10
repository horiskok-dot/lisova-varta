'use strict';

const $ = selector => document.querySelector(selector);
const countryBounds = L.latLngBounds([[44.35,22.1],[52.4,40.25]]);
const map = L.map('map', {
  zoomControl: false,
  zoomAnimation: false,
  zoomSnap: .25,
  zoomDelta: .75,
  maxZoom: 19,
  maxBoundsViscosity: 1
}).fitBounds(countryBounds, {padding: [20,20]});

L.control.zoom({
  zoomInTitle: 'Наблизити',
  zoomOutTitle: 'Віддалити'
}).addTo(map);

map.attributionControl.setPrefix(false);
map.setMinZoom(map.getZoom());

const streetMap = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{
  noWrap: true,
  maxZoom: 19,
  attribution: '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a>'
});

const status = $('#basemap-status');
let boundsReady = false, boundaryFailed = false, hadTile = false, hadError = false, tilesUnavailable = false;
function renderBasemapStatus(){
  const message = boundaryFailed ? 'Не вдалося завантажити межі України.'
    : !navigator.onLine ? 'Без мережі · вулична підкладка недоступна'
    : tilesUnavailable ? 'Вулична підкладка недоступна.' : '';
  status.textContent = message;
  status.hidden = !message;
}
function syncBasemap(){
  if(boundsReady && navigator.onLine){
    if(!map.hasLayer(streetMap))streetMap.addTo(map);
  }else if(map.hasLayer(streetMap)){
    map.removeLayer(streetMap);
  }
  renderBasemapStatus();
}
streetMap.on('loading',()=>{hadTile=false;hadError=false;});
streetMap.on('tileload',()=>{
  hadTile=true;
  if(tilesUnavailable){tilesUnavailable=false;renderBasemapStatus();}
});
streetMap.on('tileerror',()=>{hadError=true;});
streetMap.on('load',()=>{
  tilesUnavailable=hadError&&!hadTile;
  renderBasemapStatus();
});
window.addEventListener('online',syncBasemap);
window.addEventListener('offline',syncBasemap);
renderBasemapStatus();
window.ForestUkraineMask(map,20).then(bounds=>{
  streetMap.options.bounds = bounds;
  boundsReady = true;
  syncBasemap();
}).catch(()=>{
  boundaryFailed = true;
  renderBasemapStatus();
});

if('serviceWorker' in navigator && ['http:','https:'].includes(location.protocol)){
  navigator.serviceWorker.register('sw.js').catch(()=>{});
}
