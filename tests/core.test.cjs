const {test}=require('node:test');const assert=require('node:assert/strict');const C=require('../web/core.js');
const now=Date.parse('2026-10-18T12:00:00Z'),base={lat:50,lng:30};
const point=(id,extra={})=>({id,name:id,type:'water',status:'needs',priority:'medium',lat:50.01,lng:30,checkedAt:'',due:'',owner:'',note:'',photo:'',...extra});
test('Haversine matches known equatorial distance and symmetry',()=>{assert.ok(Math.abs(C.distance({lat:0,lng:0},{lat:0,lng:1})-111.195)<.01);assert.equal(C.distance(base,base),0);assert.equal(C.distance(base,{lat:49,lng:31}),C.distance({lat:49,lng:31},base));});
test('budget includes return; unreachable points excluded',()=>{const p=point('near'),q=point('far',{lat:51});const r=C.plan([p,q],base,40,5,'priority',now);assert.deepEqual(r.stops.map(s=>s.id),['near']);assert.ok(r.minutes<=40);assert.ok(Math.abs(r.km-2*C.distance(base,p))<1e-9);assert.equal(C.plan([p],base,15,1,'priority',now).stops.length,0);});
test('resolved and fresh verified objects excluded; old verified revisited',()=>{const r=C.plan([point('resolved',{status:'resolved'}),point('fresh',{status:'verified',checkedAt:'2026-10-17'}),point('old',{status:'verified',checkedAt:'2026-09-01'})],base,90,5,'priority',now);assert.deepEqual(r.stops.map(s=>s.id),['old']);});
test('satellite observations stay in the journal and do not become inspection stops',()=>{
  const satellite=point('nasa',{type:'hotspot',priority:'high'});
  const water=point('water');
  const journal={version:1,base,points:[satellite,water],log:[]};
  assert.equal(C.validate(journal).points.length,2);
  assert.deepEqual(C.inspectionPoints(journal.points,now).map(p=>p.id),['water']);
});
test('critical problem wins over routine check at same distance',()=>{const r=C.plan([point('routine',{priority:'low'}),point('urgent',{status:'problem',priority:'high'})],base,40,5,'priority',now);assert.equal(r.stops[0].id,'urgent');assert.equal(new Set(r.stops.map(s=>s.id)).size,r.stops.length);});
test('invalid planner settings rejected',()=>{assert.throws(()=>C.plan([],base,NaN,5));assert.throws(()=>C.plan([],base,90,0));});
test('resolved items are never overdue checks; needs checks remain actionable',()=>{assert.equal(C.stale(point('done',{status:'resolved',checkedAt:'2020-01-01'}),now),false);assert.equal(C.stale(point('check',{checkedAt:'2026-10-18'}),now),true);});
test('calendar validation rejects normalized impossible dates',()=>{assert.equal(C.validDate('2026-02-30'),false);assert.equal(C.validDate('2024-02-29'),true);assert.equal(C.validDate('2026-02-29'),false);const data={version:1,base,points:[point('a',{due:'2026-02-30'})],log:[]};assert.throws(()=>C.validate(data));});
test('Ukrainian count labels agree with singular and plural numbers',()=>{const forms={one:'об’єкт',few:'об’єкти',many:'об’єктів',other:'об’єктів'};for(const [n,label] of [[0,'0 об’єктів'],[1,'1 об’єкт'],[2,'2 об’єкти'],[5,'5 об’єктів'],[11,'11 об’єктів'],[21,'21 об’єкт'],[33743,'33 743 об’єкти']])assert.equal(C.countLabel(n,forms),label);});
test('chosen plan never scores below nearest baseline across varying budgets',()=>{const pts=Array.from({length:12},(_,i)=>point(String(i),{lat:50+Math.sin(i*2.3)*.018,lng:30+Math.cos(i*1.7)*.022,priority:['low','medium','high'][i%3],status:i%2?'needs':'problem'}));for(const budget of [15,30,45,60,90]){const result=C.plan(pts,base,budget,5,'priority',now),nearest=C.plan(pts,base,budget,5,'nearest',now);assert.ok(result.score>=nearest.score);assert.ok(result.minutes<=budget+1e-9);assert.equal(new Set(result.stops.map(p=>p.id)).size,result.stops.length);}});
test('GPX exports XML-compatible waypoints and no invented road track',()=>{
  const {JSDOM}=require('jsdom');
  const name='Озеро <A> & B 🌲';
  const xml=C.gpx([point('a',{name:'\u0001'+name+'\uD800'})],base);
  assert.ok(xml.includes('Озеро &lt;A&gt; &amp; B 🌲'));
  const dom=new JSDOM(xml,{contentType:'application/xml'});
  try{
    const {document}=dom.window;
    assert.equal(document.querySelector('wpt name').textContent,'1. '+name);
    assert.equal(document.querySelectorAll('wpt').length,2);
    assert.equal(document.querySelector('trk'),null);
  }finally{dom.window.close();}
});
test('import preserves valid points, rejects duplicates, invalid coordinates and unsafe photo',()=>{const data={version:1,base,points:[point('a')],log:[]};assert.equal(C.validate(data).points.length,1);assert.throws(()=>C.validate({...data,points:[point('a'),point('a')]}));assert.throws(()=>C.validate({...data,points:[point('a',{lat:Infinity})]}));assert.throws(()=>C.validate({...data,points:[point('a',{photo:'javascript:alert(1)'})]}));assert.throws(()=>C.validate({...data,points:[point('a',{type:'__proto__'})]}));});

test('road planner budgets the directed return leg and excludes disconnected stops',()=>{
  const near=point('near');
  const disconnected=point('disconnected',{priority:'high'});
  const slowReturn=point('slow-return',{status:'problem'});
  const result=C.roadPlan([near,disconnected,slowReturn],[
    [0,120,120,60],
    [180,0,null,120],
    [null,null,0,null],
    [1200,120,null,0]
  ],16,now);
  assert.deepEqual(result.stops.map(stop=>stop.id),['near']);
  assert.equal(result.minutes,13);
});
