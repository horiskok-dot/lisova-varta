'use strict';
(()=>{
  const $=s=>document.querySelector(s),workspace=$('.workspace'),tools=$('#tools-dialog');
  const layers=$('#map-layers');
  const layerToggle=layers.querySelector('summary');
  function closeLayers(){
    layers.open=false;
    layerToggle.focus();
  }
  $('#layer-close').onclick=closeLayers;
  for(const id of ['pick-base-center','pick-water-center']){
    $('#'+id).onclick=()=>map.fire('click',{latlng:map.getCenter()});
  }
  window.ForestRevealMapPicker=banner=>{
    const shortLandscape=window.matchMedia?.('(orientation: landscape) and (min-width: 560px) and (max-width: 800px) and (max-height: 480px)').matches;
    const revealBelowHeader=shortLandscape&&!document.body.classList.contains('map-expanded');
    banner.scrollIntoView({block:revealBelowHeader?'start':'nearest'});
  };
  const editor=$('#editor');
  function guardDraft(e){
    if(!editor.open||!editorDirty()&&!editorBusy)return;
    e.preventDefault();
    e.returnValue='';
  }
  function syncDraftGuard(){
    if(editor.open&&(editorDirty()||editorBusy))window.addEventListener('beforeunload',guardDraft);
    else window.removeEventListener('beforeunload',guardDraft);
  }
  editor.addEventListener('input',syncDraftGuard);
  editor.addEventListener('change',syncDraftGuard);
  editor.addEventListener('close',syncDraftGuard);

  $('.skip-link').onclick=e=>{e.preventDefault();$('#main-content').setAttribute('tabindex','-1');$('#main-content').focus({preventScroll:true});$('#main-content').scrollIntoView({block:'start'});};
  function showPane(pane){
    layers.open=false;
    if(pane==='objects'){
      window.ForestCancelMapClick?.();
      if(pickBase)cancelBasePick();
    }
    workspace.dataset.pane=pane;
    $('#show-map').setAttribute('aria-pressed',String(pane==='map'));
    $('#show-objects').setAttribute('aria-pressed',String(pane==='objects'));
    if(pane==='map')setTimeout(()=>map.invalidateSize(),20);
  }
  document.addEventListener('pointerdown',e=>{
    if(layers.open&&!layers.contains(e.target))layers.open=false;
  });
  layers.addEventListener('focusout',e=>{
    if(layers.open&&e.relatedTarget&&!layers.contains(e.relatedTarget))layers.open=false;
  });

  const cityLabels=$('#place-labels'),largeMarkers=$('#large-markers');
  function syncCityLabels(){
    document.body.dataset.placeLabels=cityLabels.checked?'on':'off';
    window.dispatchEvent(new Event('place-labels-changed'));
  }
  cityLabels.checked=readLocal('forest-place-labels')!=='0';
  syncCityLabels();
  cityLabels.addEventListener('change',()=>{
    writePreference('forest-place-labels',cityLabels.checked?'1':'0');
    syncCityLabels();
  });
  largeMarkers.checked=document.body.dataset.markerSize==='large';
  largeMarkers.addEventListener('change',()=>{
    writePreference('forest-large-markers',largeMarkers.checked?'1':'0');
    document.body.dataset.markerSize=largeMarkers.checked?'large':'normal';
    renderMap();
    window.dispatchEvent(new Event('marker-size-changed'));
  });

  const presets=[...layers.querySelectorAll('[data-water-preset]')];
  const waterAreas=$('#water-bodies-visible'),waterSites=$('#water-sites-visible');
  const shapeTypes=[...layers.querySelectorAll('[data-water-shape]')];
  const siteTypes=[...layers.querySelectorAll('[data-water-kind]')];
  waterAreas.checked=readLocal('forest-water-bodies')!=='0';
  for(const control of shapeTypes)control.checked=readLocal('forest-water-shape-'+control.dataset.waterShape)!=='0';
  function updatePreset(){
    const allShapes=shapeTypes.every(control=>control.checked);
    const allSites=siteTypes.every(control=>control.checked);
    const onlyHydrants=siteTypes.every(control=>control.checked===(control.dataset.waterKind==='fire_hydrant'));
    const current=waterAreas.checked&&allShapes&&!waterSites.checked?'bodies':
      waterAreas.checked&&allShapes&&waterSites.checked&&allSites?'all':
      !waterAreas.checked&&waterSites.checked&&onlyHydrants?'hydrants':'';
    for(const button of presets){
      const active=button.dataset.waterPreset===current;
      button.classList.toggle('active',active);
      button.setAttribute('aria-pressed',String(active));
    }
  }
  function setWaterControl(control,key,value){
    control.checked=value;
    writePreference(key,value?'1':'0');
  }
  for(const button of presets)button.onclick=()=>{
    const preset=button.dataset.waterPreset;
    setWaterControl(waterAreas,'forest-water-bodies',preset!=='hydrants');
    setWaterControl(waterSites,'forest-water-sites',preset!=='bodies');
    if(waterAreas.checked)for(const control of shapeTypes)setWaterControl(control,'forest-water-shape-'+control.dataset.waterShape,true);
    if(waterSites.checked)for(const control of siteTypes)setWaterControl(control,'forest-water-site-'+control.dataset.waterKind,
      preset==='all'||control.dataset.waterKind==='fire_hydrant');
    window.dispatchEvent(new Event('water-filters-changed'));
  };
  window.addEventListener('water-filters-changed',updatePreset);
  updatePreset();

  $('#show-map').onclick=()=>showPane('map');$('#show-objects').onclick=()=>showPane('objects');
  document.querySelectorAll('[data-stat]').forEach(button=>button.addEventListener('click',()=>showPane('objects')));
  window.addEventListener('view-changed',e=>{showPane('map');if(e.detail!=='map')expandMap(false);});
  function updateCount(){ $('#mobile-object-count').textContent=$('#stat-total').textContent;$('#task-count').hidden=$('#task-count').textContent==='0'; }
  window.addEventListener('journal-changed',updateCount);updateCount();
  const mapBackground=document.querySelectorAll('.skip-link, .sidebar, main > :not(#map-view), #map-view > :not(.workspace)');
  function expandMap(expanded){
    document.body.classList.toggle('map-expanded',expanded);
    for(const element of mapBackground)element.inert=expanded;
    $('#map-expand').setAttribute('aria-pressed',String(expanded));
    $('#map-expand').setAttribute('aria-label',expanded?'Згорнути мапу':'Розгорнути мапу');
    $('#map-expand').innerHTML=uiIcon(expanded?'close':'expand');
    setTimeout(()=>map.invalidateSize(),20);
  }
  $('#map-expand').onclick=()=>expandMap(!document.body.classList.contains('map-expanded'));
  $('#sources-open').addEventListener('click',()=>{
    layers.open=false;
    expandMap(false);
    const sourcePanel=$('#source-panel');
    sourcePanel.open=true;
    sourcePanel.querySelector('summary').focus({preventScroll:true});
    sourcePanel.scrollIntoView({block:'start',behavior:'auto'});
  });
  $('#mobile-add').onclick=()=>$('#add').click();
  function updateTools(){
    const field=$('#offline-toggle').getAttribute('aria-pressed')==='true';
    $('#tools-mode').setAttribute('aria-pressed',String(field));
    $('#tools-mode-state').textContent=field?'Увімкнено':'Вимкнено';
    $('#tools-status').textContent=field?'Польовий режим · збережені дані':navigator.onLine?'Онлайн · джерела можна оновити':'Без мережі · журнал доступний на пристрої';
    $('#tools-install').hidden=$('#install-app').hidden;
  }
  $('#mobile-menu').onclick=()=>{updateTools();tools.showModal();};
  $('#tools-close').onclick=()=>tools.close();
  for(const [name,target]of [['mode','offline-toggle'],['export','export'],['import','import-button'],['help','help'],['install','install-app']]){
    $('#tools-'+name).onclick=()=>{tools.close();$('#'+target).click();};
  }
  window.addEventListener('keydown',e=>{
    if(document.querySelector('dialog[open]'))return;
    if(e.key==='Escape'&&layers.open){
      closeLayers();
      return;
    }
    if(e.key==='Escape'&&window.ForestMapClick){
      $('#cancel-water-pick').click();
      return;
    }
    if(e.key==='Escape'&&pickBase){
      $('#cancel-base').click();
      return;
    }
    if(e.key==='Escape'&&document.body.classList.contains('map-expanded')){expandMap(false);$('#map-expand').focus();}
    const editing=/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName);
    if(e.key==='/'&&!editing&&!e.ctrlKey&&!e.metaKey&&!e.altKey){e.preventDefault();setView('map');showPane('map');$('#location-search').focus();}
  });
})();
