const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {JSDOM}=require('jsdom');

test('place search entered before the catalog arrives resumes automatically',async()=>{
  const dom=new JSDOM('<div class="location-toolbar"><input id="location-search"><div id="location-results"></div><p id="location-status"></p></div><span id="place-count"></span><span id="map-region-title"></span><button id="ukraine-view"></button>',{runScripts:'outside-only'}),w=dom.window;
  try{
    w.$=s=>w.document.querySelector(s);w.esc=s=>String(s);w.C={countLabel:n=>String(n)};
    w.map={getZoom:()=>13,on(){}};w.L={layerGroup:()=>({addTo(){return this;},clearLayers(){}})};
    let deliver;w.fetch=()=>new Promise(resolve=>{deliver=resolve;});
    w.eval(fs.readFileSync(require('node:path').join(__dirname,'../web/country.js'),'utf8'));
    w.$('#location-search').value='Львів';w.$('#location-search').dispatchEvent(new w.KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));
    assert.match(w.$('#location-status').textContent,/продовжиться автоматично/);
    deliver({ok:true,json:async()=>({source:'GeoNames',places:[[702550,'Lviv','Львів','','Львівська область',49.84,24.02,'PPLA',700000]]})});
    for(let i=0;i<4;i++)await new Promise(r=>setTimeout(r,0));
    assert.equal(w.$('#location-results').children.length,1);assert.equal(w.$('#location-results button').id,'place-option-702550');
  }finally{dom.window.close();}
});

test('place search keeps keyboard focus and distinguishes identical results',async()=>{
  const dom=new JSDOM('<div class="location-toolbar"><input id="location-search"><div id="location-results"></div><p id="location-status"></p></div><span id="place-count"></span><span id="map-region-title"></span><button id="ukraine-view"></button>',{runScripts:'outside-only'});
  const w=dom.window;
  try{
    w.$=selector=>w.document.querySelector(selector);
    w.esc=String;
    w.C={countLabel:n=>String(n)};
    let selectedLocation;
    w.map={getZoom:()=>13,on(){},setView(location){selectedLocation=location;}};
    w.L={layerGroup:()=>({addTo(){return this;},clearLayers(){}})};
    w.refreshWeather=()=>{};
    w.HTMLElement.prototype.scrollIntoView=()=>{};
    const places=[
      [702550,'Lviv','Львів','','Львівська область',49.84,24.02,'PPLA',700000],
      [703448,'Kyiv','Київ','','Київ',50.45,30.52,'PPLC',2800000],
      [713549,'Oleksiivka','Олексіївка','','Харківська область',49.9211,35.3384,'PPL',0],
      [713553,'Oleksiivka','Олексіївка','','Харківська область',49.39838,36.28664,'PPLA3',1820]
    ];
    w.fetch=async()=>({ok:true,json:async()=>({source:'GeoNames',places})});
    w.eval(fs.readFileSync(require('node:path').join(__dirname,'../web/country.js'),'utf8'));
    await new Promise(resolve=>setTimeout(resolve,0));

    const input=w.$('#location-search');
    const type=value=>{
      input.value=value;
      input.dispatchEvent(new w.Event('input',{bubbles:true}));
    };
    const press=key=>input.dispatchEvent(new w.KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
    input.focus();
    type('Львів');
    press('ArrowDown');
    assert.equal(input.getAttribute('aria-activedescendant'),'place-option-702550');

    type('Київ');
    assert.equal(input.getAttribute('aria-activedescendant'),null);
    assert.equal(input.getAttribute('aria-expanded'),'false');
    press('Enter');
    assert.equal(w.$('#map-region-title').textContent,'Київ');
    assert.equal(w.document.activeElement,input);

    type('Олексіївка');
    press('ArrowDown');
    const [first,second]=w.$('#location-results').children;
    assert.equal(first.tabIndex,-1);
    assert.equal(second.tabIndex,-1);
    assert.match(first.textContent,/49\.3984, 36\.2866/);
    assert.match(second.textContent,/49\.9211, 35\.3384/);
    press('Escape');
    assert.equal(input.getAttribute('aria-expanded'),'false');
    assert.equal(w.document.activeElement,input);

    press('ArrowDown');
    press('Tab');
    assert.equal(input.getAttribute('aria-expanded'),'false');

    press('ArrowDown');
    const option=w.$('#location-results').children[1];
    option.focus();
    option.click();
    assert.deepEqual(Array.from(selectedLocation),[49.9211,35.3384]);
    assert.equal(w.document.activeElement,input);

    type('');
    assert.equal(w.$('#location-results').children.length,0);
    assert.equal(w.$('#location-status').textContent,'4 · GeoNames');
  }finally{w.close();}
});
