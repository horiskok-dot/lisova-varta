import {test} from 'node:test';import assert from 'node:assert/strict';import {coordinates,bounds,parseFires,parseWater,handleApi}from '../worker/api.mjs';
test('API validation errors use Ukrainian text',async()=>{const response=await handleApi(new Request('http://local/api/weather?lat=&lng=30'));assert.equal(response.status,400);assert.equal((await response.json()).error,'Некоректні координати.');});
test('API rejects missing, non-finite coordinates and oversized bounds',()=>{assert.throws(()=>coordinates(new URLSearchParams('lat=&lng=30')));assert.throws(()=>coordinates(new URLSearchParams('lat=Infinity&lng=30')));assert.deepEqual(coordinates(new URLSearchParams('lat=50.55&lng=30.35')),{lat:50.55,lng:30.35});assert.throws(()=>bounds(new URLSearchParams('south=0&west=0&north=40&east=10')));});
test('NASA CSV preserves observation UTC time and ignores malformed rows',()=>{const rows=parseFires('latitude,longitude,acq_date,acq_time,confidence,frp,satellite\n50.5,30.2,2026-10-18,215,nominal,4.1,N\ninvalid,30,2026-10-18,0100,low,0,N');assert.equal(rows.length,1);assert.equal(rows[0].observedAt,'2026-10-18T02:15:00Z');assert.equal(rows[0].frp,4.1);assert.throws(()=>parseFires('<html>Unavailable</html>'));});
test('OSM water preserves shapes and does not invent access or inspection',()=>{const points=parseWater({elements:[{type:'node',id:1,lat:50,lon:30},{type:'node',id:2,lat:50.02,lon:30.02},{type:'way',id:3,nodes:[1,2],tags:{natural:'water',name:'Озеро'},timestamp:'2026-01-01T00:00:00Z'},{type:'node',id:4,lat:51,lon:31,tags:{emergency:'fire_hydrant'}}]});assert.equal(points.length,2);assert.equal(points[0].geometryType,'way');assert.deepEqual(points[0].geometry,[[[50,30],[50.02,30.02]]]);assert.ok(Math.abs(points[0].lat-50.01)<1e-9);assert.equal(points[0].access,'не вказано');assert.equal(points[0].url,'https://www.openstreetmap.org/way/3');assert.equal(points[0].checkedAt,undefined);assert.equal(points[1].geometryType,'node');assert.equal(points[1].geometry,null);assert.equal(points[1].name,'Гідрант');});
test('dense city water search narrows the area after an OSM size rejection',async()=>{const original=globalThis.fetch,calls=[];globalThis.fetch=async url=>{calls.push(String(url));return calls.length===1?new Response('Too many nodes',{status:400}):Response.json({elements:[{type:'node',id:99,lat:50.455,lon:30.524,tags:{emergency:'fire_hydrant'}}]});};try{const r=await handleApi(new Request('http://local/api/water?lat=50.455&lng=30.524'));assert.equal(r.status,200);const data=await r.json();assert.equal(calls.length,2);assert.match(calls[0],/bbox=30.517,50.450,30.531,50.460/);assert.match(calls[1],/bbox=30.520,50.452,30.528,50.458/);assert.ok(data.bounds.north-data.bounds.south<0.01);assert.equal(data.points[0].geometryType,'node');}finally{globalThis.fetch=original;}});
test('API has no arbitrary proxy endpoint and rejects writes',async()=>{assert.equal((await handleApi(new Request('http://local/api/anything?url=https://example.org'))).status,404);assert.equal((await handleApi(new Request('http://local/api/weather',{method:'POST'}))).status,405);assert.equal((await handleApi(new Request('http://local/api/weather?lat=x&lng=30'))).status,400);});
test('NASA rejects impossible calendar dates and observation times',()=>{const rows=parseFires('latitude,longitude,acq_date,acq_time,frp\n50,30,2026-02-30,0200,2\n50,30,2026-10-18,2500,3\n50,30,2026-10-18,2360,3\n50,30,2026-10-18,1200,Infinity');assert.equal(rows.length,1);assert.equal(rows[0].frp,0);assert.deepEqual(parseFires('latitude,longitude,acq_date,acq_time\n'),[]);});
test('FIRMS uses the NOAA-20 feed and preserves its UTC timestamps and coverage',async()=>{
  const original=globalThis.fetch,calls=[];
  const lastModified='Wed, 02 Dec 2026 14:42:22 GMT';
  globalThis.fetch=async url=>{
    calls.push(String(url));
    return new Response([
      'latitude,longitude,bright_ti4,scan,track,acq_date,acq_time,satellite,confidence,version,bright_ti5,frp,daynight',
      '50.51,30.23,300.81,0.43,0.46,2026-12-02,1119,N20,nominal,2.0NRT,267.98,1.23,N',
      '44.60,20.97,300.81,0.43,0.46,2026-12-02,1121,N20,nominal,2.0NRT,267.98,1.23,N',
      ',30.23,300.81,0.43,0.46,2026-12-02,1215,N20,nominal,2.0NRT,267.98,1.23,N',
    ].join('\n'),{headers:{'Last-Modified':lastModified}});
  };
  try{
    const response=await handleApi(new Request('http://local/api/fires?south=50&west=30&north=51&east=31'));
    assert.equal(response.status,200);
    const data=await response.json();
    assert.deepEqual(calls,['https://firms.modaps.eosdis.nasa.gov/data/active_fire/viirs/csv/J1_VIIRS_C2_Europe_24h.csv']);
    assert.equal(data.sourceUrl,calls[0]);
    assert.match(data.source,/VIIRS NOAA-20/);
    assert.match(data.coverage,/NOAA-20/);
    assert.equal(data.lastModified,lastModified);
    assert.equal(data.latestObservation,'2026-12-02T11:21:00Z');
    assert.equal(data.count,1);
    assert.equal(data.points[0].satellite,'N20');
    assert.equal(data.points[0].observedAt,'2026-12-02T11:19:00Z');
  }finally{globalThis.fetch=original;}
});
