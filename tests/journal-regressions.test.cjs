const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {test}=require('node:test');
const {JSDOM,VirtualConsole}=require('jsdom');

const web=path.resolve(__dirname,'../web');
const journalKey='forest-watch-v1';
const seed={
  version:1,base:{lat:50.55,lng:30.35},baseSet:false,log:[],
  points:[{
    id:'inspection',name:'Ставок',type:'water',status:'problem',priority:'medium',
    lat:50.55,lng:30.35,checkedAt:'2025-07-03',due:'',owner:'',note:'',photo:''
  }]
};
const tick=()=>new Promise(resolve=>setTimeout(resolve,0));

function setup(t,{native,saved=seed,raw=JSON.stringify(saved),olderRecovery}={}){
  const errors=[],virtualConsole=new VirtualConsole();
  virtualConsole.on('jsdomError',error=>errors.push(error.message));
  const {window:w}=new JSDOM(fs.readFileSync(path.join(web,'index.html'),'utf8'),{
    url:'https://field.example/',runScripts:'outside-only',virtualConsole
  });
  t.after(()=>{w.close();assert.deepEqual(errors,[]);});
  const $=selector=>w.document.querySelector(selector);
  Object.defineProperty(w.navigator,'onLine',{value:false});
  Object.defineProperties($('#map'),{clientWidth:{value:390},clientHeight:{value:450}});
  w.HTMLElement.prototype.scrollIntoView=function(){};
  w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  w.HTMLDialogElement.prototype.close=function(){this.open=false;};
  w.localStorage.setItem(journalKey,raw);
  if(olderRecovery){
    w.localStorage.setItem('forest-recovery-json',olderRecovery);
    const setItem=w.Storage.prototype.setItem;
    w.Storage.prototype.setItem=function(key,value){
      if(key==='forest-recovery-json')throw new w.DOMException('Quota exceeded','QuotaExceededError');
      setItem.call(this,key,value);
    };
  }
  if(native)w.ForestNative=native;
  w.eval(fs.readFileSync(path.join(web,'vendor/leaflet.js'),'utf8'));
  w.eval(['core.js','app.js','ui.js'].map(file=>fs.readFileSync(path.join(web,file),'utf8')).join('\n')+'\nwindow.testMap=map;');
  return {
    w,$,
    record:()=>JSON.parse(w.localStorage.getItem(journalKey)).points[0],
    edit:()=>$('[data-point="inspection"]').click(),
    closeWithEscape:()=>$('#editor').dispatchEvent(new w.Event('cancel',{cancelable:true})),
    save:()=>$('#point-form').dispatchEvent(new w.Event('submit',{cancelable:true})),
    import(data){
      const content=JSON.stringify(data),input=$('#import');
      const file={size:Buffer.byteLength(content),text:async()=>content};
      Object.defineProperty(input,'files',{configurable:true,value:[file]});
      return input.onchange({target:input});
    },
    updateFromOtherTab(){
      const next=JSON.stringify({...seed,points:[{...seed.points[0],note:'Оновлено в іншій вкладці'}]});
      w.localStorage.setItem(journalKey,next);
      return new w.StorageEvent('storage',{key:journalKey,newValue:next});
    }
  };
}

test('changing an existing status preserves the selected inspection date',t=>{
  const a=setup(t);
  a.edit();
  const status=a.$('#point-status');
  status.value='resolved';
  status.dispatchEvent(new a.w.Event('change'));
  a.save();
  assert.equal(a.record().status,'resolved');
  assert.equal(a.record().checkedAt,seed.points[0].checkedAt);
});

test('a stale editor cannot start a deletion',t=>{
  const a=setup(t);
  a.edit();
  a.w.dispatchEvent(a.updateFromOtherTab());
  a.$('#delete-point').click();
  assert.equal(a.$('#confirm-dialog').open,false);
  assert.match(a.$('#form-error').textContent,/іншій вкладці/);
  assert.equal(a.record().note,'Оновлено в іншій вкладці');
});

test('deletion checks for a stored update while the confirmation is open',async t=>{
  const a=setup(t);
  a.edit();
  a.$('#delete-point').click();
  assert.equal(a.$('#confirm-dialog').open,true);
  a.updateFromOtherTab();
  a.$('#confirm-accept').click();
  await tick();
  assert.equal(a.$('#editor').open,true);
  assert.match(a.$('#form-error').textContent,/іншій вкладці/);
  assert.equal(a.record().note,'Оновлено в іншій вкладці');
});

test('import confirmation cannot replace records updated in another tab',async t=>{
  for(const notify of [true,false]){
    const a=setup(t);
    const importing=a.import({...seed,points:[]});
    await tick();
    assert.equal(a.$('#confirm-dialog').open,true);
    const change=a.updateFromOtherTab();
    if(notify)a.w.dispatchEvent(change);
    a.$('#confirm-accept').click();
    await importing;
    assert.match(a.$('#toast').textContent,/іншій вкладці/);
    assert.equal(a.record().note,'Оновлено в іншій вкладці');
  }
});

test('editing another field preserves imported coordinate precision',t=>{
  const lat=50.55000002,lng=30.35000002;
  const a=setup(t,{saved:{...seed,points:[{...seed.points[0],lat,lng}]}});
  a.edit();
  a.$('#point-owner').value='Патруль';
  a.save();
  assert.equal(a.record().owner,'Патруль');
  assert.equal(a.record().lat,lat);
  assert.equal(a.record().lng,lng);
});

test('quota failure preserves an unreadable journal until the current recovery file is downloaded',async t=>{
  let downloaded,failDownload=true;
  const raw='{current-corrupted-journal';
  const native={isNative:true,async saveFile(content){
    if(failDownload)throw Error('Download failed');
    downloaded=content;
  }};
  const a=setup(t,{native,raw,olderRecovery:'{older-corrupted-journal'});
  const recoveryButton=a.$('.storage-banner button');
  assert.match(a.$('.storage-banner').textContent,/перед збереженням/);
  a.$('#add').click();
  a.$('#point-name').value='Ставок';
  a.save();
  assert.equal(a.w.localStorage.getItem(journalKey),raw);
  assert.match(a.$('#form-error').textContent,/завантажте початковий журнал/);
  await recoveryButton.onclick();
  a.save();
  assert.equal(a.w.localStorage.getItem(journalKey),raw);
  failDownload=false;
  await recoveryButton.onclick();
  assert.equal(downloaded,raw);
  a.save();
  assert.equal(a.record().name,'Ставок');
});

test('closing a list-origin editor leaves the mobile list open and restores focus',t=>{
  const a=setup(t);
  a.$('#show-objects').click();
  const original=a.$('[data-point="inspection"]');
  original.focus();
  a.edit();
  assert.equal(a.$('.workspace').dataset.pane,'objects');
  assert.equal(original.isConnected,false);
  a.closeWithEscape();
  assert.equal(a.$('#editor').open,false);
  assert.equal(a.w.document.activeElement,a.$('[data-point="inspection"]'));
});

test('opening a new editor cancels pending selection of a route start',t=>{
  const a=setup(t);
  a.$('[data-view="route"]').click();
  a.$('#pick-base').click();
  assert.equal(a.$('#route-pick-banner').hidden,false);
  a.$('#mobile-add').click();
  assert.equal(a.$('#editor').open,true);
  assert.equal(a.$('#route-pick-banner').hidden,true);
  a.closeWithEscape();
  a.w.testMap.fire('click',{latlng:{lat:50.556,lng:30.349}});
  assert.equal(a.$('#editor').open,true);
  assert.equal(JSON.parse(a.w.localStorage.getItem(journalKey)).baseSet,false);
});

test('native journal export calls the file sharing bridge',async t=>{
  const downloads=[];
  const a=setup(t,{native:{isNative:true,async saveFile(content,name,type){downloads.push({content,name,type});}}});
  await a.$('#export').onclick();
  assert.equal(downloads.length,1);
  assert.match(downloads[0].name,/^forest-watch-\d{4}-\d{2}-\d{2}\.json$/);
  assert.equal(downloads[0].type,'application/json');
  assert.deepEqual(JSON.parse(downloads[0].content).points,seed.points);
});
