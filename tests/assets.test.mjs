import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {gunzipSync} from 'node:zlib';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import '../scripts/build.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const code=fs.readFileSync(path.join(root,'dist/server/index.js'),'utf8');
const worker=(await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'))).default;

test('published app serves installable PNG icons without corrupting binary data',async()=>{
  const icon=await worker.fetch(new Request('https://forest.example/icons/icon-192.png'));
  assert.equal(icon.status,200);
  assert.equal(icon.headers.get('content-type'),'image/png');
  assert.deepEqual([...new Uint8Array(await icon.arrayBuffer()).slice(0,8)],[137,80,78,71,13,10,26,10]);
  const manifest=await worker.fetch(new Request('https://forest.example/manifest.webmanifest'));
  const data=await manifest.json();
  assert.equal(data.display,'standalone');
  assert.ok(data.icons.some(i=>i.src==='icons/icon-192.png'));
});

test('Dnipro layer contains at least 100 distinct mapped areas with real OSM geometry',async()=>{
  const response=await worker.fetch(new Request('https://forest.example/dnipro-areas.json'));
  assert.equal(response.status,200);
  const data=await response.json();
  assert.equal(data.source,'OpenStreetMap');
  assert.ok(data.areas.length>=100);
  assert.equal(new Set(data.areas.map(area=>area.id)).size,data.areas.length);
  for(const area of data.areas){
    assert.match(area.id,/^osm-way-\d+$/);
    assert.match(area.url,/^https:\/\/www\.openstreetmap\.org\/way\/\d+$/);
    assert.ok(['wood','park','water'].includes(area.kind));
    assert.ok(area.geometry.length>=4);
    assert.deepEqual(area.geometry[0],area.geometry.at(-1));
  }
});

test('the national catalog serves every indexed water contour in its spatial cell',async()=>{
  const request=file=>worker.fetch(new Request('https://forest.example/water-bodies/'+file));
  const response=await request('index.json');
  assert.equal(response.status,200);
  const index=await response.json();
  assert.equal(index.source,'OpenStreetMap');
  assert.equal(index.version,2);
  assert.match(index.snapshot,/^\d{4}-\d{2}-\d{2}$/);
  assert.ok(index.count>100000);
  assert.deepEqual(index.kinds,['reservoir','riverbank','water']);
  const ids=new Set();
  let total=0;
  for(const [x,y,count,west,south,east,north] of index.cells){
    assert.ok(Number.isInteger(x)&&Number.isInteger(y)&&Number.isInteger(count)&&count>0);
    const id=x+'_'+y;
    assert.ok(!ids.has(id));
    ids.add(id);
    const part=await request(id+'.json?v='+index.snapshot);
    assert.equal(part.status,200);
    const rows=JSON.parse(gunzipSync(Buffer.from(await part.json(),'base64')));
    assert.equal(rows.length,count);
    total+=count;
    for(const [kind,name,extent,polygons] of rows){
      assert.ok(kind>=0&&kind<index.kinds.length);
      assert.equal(typeof name,'string');
      assert.equal(extent.length,4);
      assert.ok(extent[0]>=west&&extent[1]>=south&&extent[2]<=east&&extent[3]<=north);
      assert.ok(polygons.length>0&&polygons.every(rings=>
        rings.length>0&&rings.every(ring=>typeof ring==='string'&&ring.length>=8)
      ));
    }
  }
  assert.equal(total,index.count);
  for(const id of ['61_100','48_99','70_96','68_89'])assert.ok(ids.has(id),id);
});
