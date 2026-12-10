(function(root){
  'use strict';
  const TYPES={water:'Джерело води',vegetation:'Зелена зона',obstacle:'Перешкода',fuel:'Сухі рослинні рештки',hotspot:'Супутникова позначка'};
  const STATUS={needs:'Потрібно перевірити',verified:'Перевірено',problem:'Проблема',resolved:'Усунено'};
  function distance(a,b){const r=Math.PI/180;const dlat=(b.lat-a.lat)*r,dlng=(b.lng-a.lng)*r;const x=Math.sin(dlat/2)**2+Math.cos(a.lat*r)*Math.cos(b.lat*r)*Math.sin(dlng/2)**2;return 6371*2*Math.atan2(Math.sqrt(x),Math.sqrt(Math.max(0,1-x)));}
  function age(p,now=Date.now()){return p.checkedAt?Math.max(0,(now-new Date(p.checkedAt+'T00:00:00Z').getTime())/86400000):365;}
  function stale(p,now){return p.status!=='resolved'&&(p.status==='needs'||age(p,now)>14);}
  function priority(p,now){if(p.status==='resolved')return 0;return ({high:45,medium:25,low:10}[p.priority]||10)+(p.status==='problem'?40:0)+(p.type==='water'?12:0)+Math.min(30,age(p,now)*1.5);}
  const INSPECTION_MINUTES=8;
  const ROAD_CANDIDATES=23;
  function inspectionPoints(points,now){
    return points.filter(p=>p.type!=='hotspot'&&p.status!=='resolved'&&(p.status==='problem'||stale(p,now)));
  }
  function greedyPlan(points,base,budget,measure,mode,now){
    let remaining=points,current=base,elapsed=0,km=0,score=0;
    const stops=[];
    while(remaining.length){
      let best=null,bestValue=-Infinity;
      for(const p of remaining){
        const leg=measure(current,p),back=measure(p,base);
        if(!leg||!back)continue;
        const cost=leg.minutes+INSPECTION_MINUTES;
        if(elapsed+cost+back.minutes>budget+1e-9)continue;
        const value=mode==='nearest'?-leg.minutes:mode==='value'?priority(p,now):priority(p,now)/(cost+1);
        if(value>bestValue){best={p,leg,cost};bestValue=value;}
      }
      if(!best)break;
      elapsed+=best.cost;
      km+=best.leg.km;
      score+=priority(best.p,now);
      stops.push({id:best.p.id,arrival:elapsed-INSPECTION_MINUTES,score:Math.round(priority(best.p,now))});
      current=best.p;
      remaining=remaining.filter(p=>p.id!==best.p.id);
    }
    const back=stops.length?measure(current,base):{minutes:0,km:0};
    return {stops,minutes:elapsed+back.minutes,km:km+back.km,score:Math.round(score)};
  }
  function bestPlan(points,base,budget,measure,mode,now){
    if(mode==='nearest')return greedyPlan(points,base,budget,measure,mode,now);
    return ['priority','nearest','value'].map(m=>greedyPlan(points,base,budget,measure,m,now)).sort((a,b)=>b.score-a.score||a.minutes-b.minutes)[0];
  }
  function validBudget(budget){return Number.isFinite(budget)&&budget>=15&&budget<=480;}
  function plan(points,base,budget,speed,mode='priority',now=Date.now()){
    if(!base||!Number.isFinite(base.lat)||!Number.isFinite(base.lng))throw Error('Укажіть правильну початкову точку.');
    if(!validBudget(budget)||!Number.isFinite(speed)||speed<1||speed>60)throw Error('Укажіть час від 15 до 480 хвилин і швидкість від 1 до 60 км/год.');
    return bestPlan(inspectionPoints(points,now),base,budget,(a,b)=>{
      const km=distance(a,b);
      return {minutes:km/speed*60,km};
    },mode,now);
  }
  function roadPlan(points,durations,budget,now=Date.now()){
    const base={};
    const index=new Map(points.map((point,i)=>[point,i+1]));
    index.set(base,0);
    return bestPlan(points,base,budget,(from,to)=>{
      const seconds=durations[index.get(from)]?.[index.get(to)];
      return Number.isFinite(seconds)?{minutes:seconds/60,km:0}:null;
    },'priority',now);
  }
  function validDate(v){return typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;}
  function plural(n,forms){const key=new Intl.PluralRules('uk').select(n);return forms[key]||forms.other;}
  function countLabel(n,forms){return `${n.toLocaleString('uk')} ${plural(n,forms)}`;}
  function gpx(points,base,geometry){
    const xml=s=>String(s)
      .replace(/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu,'')
      .replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
    const title=geometry?'Дорожній маршрут огляду':'План перевірок — точки, а не маршрут дорогами';
    const waypoints=[...points.map((p,i)=>({...p,name:`${i+1}. ${p.name}`})),{...base,name:'Початок і повернення'}]
      .map(p=>`<wpt lat="${p.lat}" lon="${p.lng}"><name>${xml(p.name)}</name></wpt>`).join('');
    const track=geometry?`<trk><name>${title}</name><trkseg>${geometry.map(([lng,lat])=>`<trkpt lat="${lat}" lon="${lng}"/>`).join('')}</trkseg></trk>`:'';
    return '<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="ForestWatch" xmlns="http://www.topografix.com/GPX/1/1"><metadata><name>'+title+'</name></metadata>'+waypoints+track+'</gpx>';
  }
  function validate(data){
    if(!data||data.version!==1||!Array.isArray(data.points)||data.points.length>1000)throw Error('Потрібен експорт «Лісової варти» версії 1, до 1000 точок.');
    const ids=new Set();const str=(v,n)=>typeof v==='string'&&v.length<=n;const date=v=>v===''||validDate(v);
    const points=data.points.map(p=>{if(!p||!str(p.id,100)||!p.id||ids.has(p.id)||!str(p.name,100)||!p.name.trim()||!Object.hasOwn(TYPES,p.type)||!Object.hasOwn(STATUS,p.status)||!['high','medium','low'].includes(p.priority)||!Number.isFinite(p.lat)||Math.abs(p.lat)>85||!Number.isFinite(p.lng)||Math.abs(p.lng)>180||!str(p.owner,80)||!str(p.note,1500)||!date(p.checkedAt)||!date(p.due)||!(p.photo===''||(str(p.photo,450000)&&/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(p.photo))))throw Error('Файл містить некоректну точку. Імпорт скасовано.');ids.add(p.id);return Object.fromEntries(['id','name','type','status','priority','lat','lng','owner','note','checkedAt','due','photo'].map(k=>[k,p[k]]));});
    if(!data.base||!Number.isFinite(data.base.lat)||Math.abs(data.base.lat)>85||!Number.isFinite(data.base.lng)||Math.abs(data.base.lng)>180)throw Error('Некоректна початкова точка.');
    const legacyBaseChosen=data.baseSet===undefined&&(data.demo===true||Math.abs(data.base.lat-50.55)>1e-7||Math.abs(data.base.lng-30.35)>1e-7);
    return {version:1,points,base:{lat:data.base.lat,lng:data.base.lng},baseSet:data.baseSet===true||legacyBaseChosen,demo:data.demo===true,log:Array.isArray(data.log)?data.log.slice(0,200).filter(e=>e&&str(e.text,300)&&str(e.time,40)&&!isNaN(Date.parse(e.time))).map(e=>({text:e.text,time:e.time})):[]};
  }
  const api={TYPES,STATUS,distance,age,stale,priority,inspectionPoints,plan,roadPlan,validBudget,INSPECTION_MINUTES,ROAD_CANDIDATES,validDate,plural,countLabel,gpx,validate};if(typeof module!=='undefined')module.exports=api;else root.ForestCore=api;
})(typeof window!=='undefined'?window:globalThis);
