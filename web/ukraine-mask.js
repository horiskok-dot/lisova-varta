'use strict';

window.ForestUkraineMask = async function(map, padding = 8) {
  const response = await fetch('ukraine-boundary.json');
  if (!response.ok) throw Error('Межі України недоступні.');
  const boundary = await response.json();

  const pane = map.createPane('countryMask');
  pane.style.zIndex = '450';
  pane.style.pointerEvents = 'none';
  const outer = [[-85,-180],[-85,180],[85,180],[85,-180]];
  const rings = boundary.coordinates.map(polygon => polygon[0].map(([lon,lat]) => [lat,lon]));
  window.ForestContainsUkraine = ({lat,lng}) => rings.some(ring=>{
    let inside = false;
    for(let i=0,j=ring.length-1;i<ring.length;j=i++){
      const [a,x]=ring[i], [b,y]=ring[j];
      if((a>lat)!==(b>lat) && lng<(y-x)*(lat-a)/(b-a)+x)inside=!inside;
    }
    return inside;
  });
  L.polygon([outer,...rings], {
    pane: 'countryMask', interactive: false, stroke: false,
    fillColor: '#e8eeea', fillOpacity: 1, fillRule: 'evenodd', smoothFactor: 0
  }).addTo(map);
  const outline = L.geoJSON(boundary, {
    pane: 'countryMask', interactive: false, smoothFactor: 0, fill: false,
    color: '#506d5f', weight: 1.25
  }).addTo(map);
  map.attributionControl.addAttribution('<a href="https://data.humdata.org/dataset/cod-ab-ukr" target="_blank" rel="noopener">Межі: HDX</a>');

  const bounds = outline.getBounds();
  const refreshExtent = () => {
    const size = map.getSize();
    if (size.x <= padding*2 || size.y <= padding*2) return;
    const atOverview = map.getZoom() <= map.getMinZoom();
    // Leaflet uses the current minimum to clamp getBoundsZoom.
    map.options.minZoom = 0;
    const minimum = map.getBoundsZoom(bounds, false, L.point(padding*2,padding*2));
    map.setMinZoom(minimum);
    if (atOverview) map.fitBounds(bounds, {padding: [padding,padding], animate: false});
  };
  map.setMaxBounds(bounds.pad(.04));
  map.on('resize', refreshExtent);
  refreshExtent();
  return bounds;
};
