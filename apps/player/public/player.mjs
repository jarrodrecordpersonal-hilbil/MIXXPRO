import {mountBillboard} from './billboards.mjs';
const h=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
import {THEMES,WORLDS} from '/shared/domain.mjs';
import {get,put,all,clear,remove,cachedMedia,cacheAsset} from './offline.mjs';
import {drainEventOutbox} from './event-outbox.mjs';
import {loadSavedCredential} from './startup.mjs';
const $=id=>document.getElementById(id),video=$('video');
let source='unknown',sequence=0,eventWriteQueue=Promise.resolve();
let credential=null,manifest=null,pending=null,index=0,current=null,playbackId=null,desired=true,online=false,busy=false,flushing=false,prefetching=false,objectUrl=null,qrObject=null,lastPosition=0,lastTick=performance.now(),offset=0,signature='',lastRefresh=0,lastCommand=0,pendingAck=null,promotions=[],lastPromotion=0,cacheMessage='',waitingForMedia=false,seatBlocked=false,audioVolume=70,audioMuted=true,lastAudibleVolume=70;
const clock=()=>Date.now()+offset;
const billboard=mountBillboard({video,stage:$('stage'),clock,context:()=>({eligible:!!current&&!current.campaignId&&!current.venueCreativeId,expiresAt:manifest?.expiresAt||0,venueName:manifest?.venueName,blocked:seatBlocked||!$('game-stage').classList.contains('hidden')||!$('overlay').classList.contains('hidden')})});
const show=(title,body,button=false)=>{$('overlay-title').textContent=title;$('overlay-body').textContent=body;$('overlay').classList.remove('hidden');$('enable').classList.toggle('hidden',!button);};
function status(message){$('player-status').textContent=message;}
function soundActivation(show=true){$('sound-activate').classList.toggle('hidden',!show);}
const EMPTY_CONTENT_DETAIL='No playable videos match this selection. Choose content in your MIXXWAVE dashboard, then press Play.';
function presentationVisible(){return !$('game-stage').classList.contains('hidden')||!!(current&&!current.campaignId&&!current.venueCreativeId&&!$('billboard').classList.contains('hidden'));}
function selectedContentName(){return manifest?.environmentName||manifest?.savedMixxName||Object.keys(manifest?.mix?.worlds||{}).map(id=>WORLDS.find(world=>world.id===id)?.name||id).join(' + ');}
function showEmptyContent(){const selected=selectedContentName();show('Connected. No playable videos.',`${selected?'Selected content: '+selected+'. ':''}Choose content in your MIXXWAVE dashboard, then press Play.`);}
function emptyContentResult(kind){
  if(!['play','apply','shuffle','next','refresh'].includes(kind)||!manifest||manifest.items.length||presentationVisible())return null;
  return {status:'blocked',detail:EMPTY_CONTENT_DETAIL};
}
async function persistAudio(){await Promise.all([put('kv',{key:'volume',value:audioVolume}).catch(()=>{}),put('kv',{key:'muted',value:audioMuted}).catch(()=>{}),put('kv',{key:'lastAudibleVolume',value:lastAudibleVolume}).catch(()=>{})]);}
async function applyAudio(command){
  if(command.kind==='volume'){
    const value=Math.max(0,Math.min(100,Number(command.payload?.volume)));
    if(!Number.isFinite(value))throw Error('Invalid player volume.');
    audioVolume=value;if(value>0)lastAudibleVolume=value;video.volume=value/100;await persistAudio();return {status:'applied',detail:`Player Volume ${value}%`};
  }
  if(command.kind==='mute'){
    const next=!!command.payload?.muted;if(next){if(video.volume>0)lastAudibleVolume=Math.round(video.volume*100)||lastAudibleVolume;audioMuted=true;video.muted=true;soundActivation(false);await persistAudio();return {status:'applied',detail:'Player muted'};}
    audioMuted=false;video.volume=audioVolume/100;video.muted=false;
    try{if(desired&&video.paused&&current)await video.play();if(video.muted)throw Error('Browser kept playback muted.');soundActivation(false);await persistAudio();return {status:'applied',detail:`Player unmuted at ${Math.round(video.volume*100)}%`};}
    catch{audioMuted=true;video.muted=true;soundActivation(true);await persistAudio();return {status:'blocked',detail:'Browser requires a tap on the player to enable sound'};}
  }
  return null;
}
async function request(path,body,secret=credential){const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);let response;try{response=await fetch('/api/player'+path,{method:body!==undefined?'POST':'GET',headers:{Authorization:`Bearer ${secret||''}`,...(body!==undefined?{'Content-Type':'application/json'}:{})},body:body!==undefined?JSON.stringify(body):undefined,cache:'no-store',signal:controller.signal});}catch(error){if(error?.name==='AbortError')throw new Error('Player request timed out.');throw error;}finally{clearTimeout(timer);}const type=response.headers.get('content-type')||'';let data={};if(type.includes('application/json'))data=await response.json();else{await response.text();if(!response.ok){const e=new Error(`Player request returned ${response.status}.`);e.status=response.status;throw e;}throw new Error('Player API returned an unexpected response.');}if(!response.ok){const e=new Error(data.error||'Player request failed');e.status=response.status;throw e;}return data;}
function event(kind,seconds=0){if(!current||!manifest||!playbackId)return Promise.resolve();const e={key:crypto.randomUUID(),id:null,manifestId:manifest.id,contentId:current.contentId,campaignId:current.campaignId,playbackId,kind,seconds,occurredAt:clock(),source,sequence:++sequence,itemIndex:current.index};e.id=e.key;const write=eventWriteQueue.then(async()=>{if((await all('events')).length>=6000){status('Telemetry queue full · reconnect required');return;}await put('events',e);void flush();});eventWriteQueue=write.catch(()=>{});return write;}
async function flush(){if(flushing||!credential)return;flushing=true;try{const result=await drainEventOutbox({readEvents:()=>all('events'),sendEvents:events=>request('/events',{events}),deleteEvent:key=>remove('events',key),active:()=>!!credential});if(result.rejected)status(`${result.rejected} old or invalid playback events discarded`);}catch{}finally{flushing=false;}}
function reportProgress(final=false){const elapsed=(performance.now()-lastTick)/1000,position=video.currentTime,progress=Math.max(0,position-lastPosition);lastTick=performance.now();lastPosition=position;if(current&&(final||!video.paused)&&!video.seeking&&video.readyState>=2&&!document.hidden&&progress>0)return event('tick',Math.max(0,Math.min(elapsed,progress,30)));return Promise.resolve();}
async function tick(){const observed=playbackId;await reportProgress();if(observed===playbackId&&current&&video.currentTime>=current.playSeconds-.05&&!video.paused)await next('complete');}
async function applyQr(){
  if(qrObject)URL.revokeObjectURL(qrObject);qrObject=null;
  const visible=manifest.playbackMode!=='clean'&&manifest.showQr!==false&&!!current.qrImage;
  $('qr-box').classList.toggle('hidden',!visible);
  if(!visible){$('qr').removeAttribute('src');return;}
  const qr=await get('kv','qr:'+current.qrImage);
  qrObject=qr?.blob?URL.createObjectURL(qr.blob):null;
  $('qr').src=qrObject||current.qrImage;
}
async function applyTheme(){const theme=THEMES.find(t=>t.id===manifest?.theme)||THEMES[0];document.body.style.setProperty('--tv-bg',theme.bg);document.body.style.setProperty('--tv-accent',theme.id==='custom'?manifest.accent:theme.color);$('player-top').textContent=`MIXXWAVE · ${manifest.venueName}`;}
async function refresh(force=false){const fresh=await request('/manifest');lastRefresh=Date.now();if(force||!manifest||!current){if(current){await reportProgress();await event('skip');}manifest=fresh;pending=null;index=0;await put('kv',{key:'manifest',value:manifest});await applyTheme();await play();}else if(fresh.id!==manifest.id)pending=fresh;void prefetch(fresh);}
async function prefetch(target){if(prefetching)return;prefetching=true;try{const unique=[...new Map(target.items.map(i=>[i.cacheKey,i])).values()];for(const item of unique){if(target.expiresAt<=clock())break;try{await cacheAsset(item,target.expiresAt,current?.cacheKey);cacheMessage='';}catch(e){cacheMessage=e.message;break;}}}finally{prefetching=false;}}
async function play(){if(seatBlocked){video.pause();return;}if(!manifest||manifest.expiresAt<=clock()){video.pause();show('Reconnect to refresh your MIXX.','This downloaded programming window has expired.');return;}if(!manifest.items.length){current=null;playbackId=null;waitingForMedia=false;video.pause();soundActivation(false);$('qr-box').classList.add('hidden');if(presentationVisible())$('overlay').classList.add('hidden');else showEmptyContent();return;}current=manifest.items[index%manifest.items.length];playbackId=crypto.randomUUID();sequence=0;source='unknown';const media=await cachedMedia(current.cacheKey,clock());if(objectUrl)URL.revokeObjectURL(objectUrl);objectUrl=null;waitingForMedia=false;if(media){source='cache';objectUrl=URL.createObjectURL(media.blob);video.src=objectUrl;}else if(online){source='network';video.src=current.url;}else{waitingForMedia=true;show('This film has not downloaded yet.','Reconnect to download your next videos.');return;}await applyQr();$('overlay').classList.add('hidden');lastPosition=0;lastTick=performance.now();if(current.demo)status('SAMPLE FILM · test content, not a broadcast');if(desired){try{await video.play();await event('start');soundActivation(false);}catch{if(!video.muted)soundActivation(true);show('One tap to start.','This browser needs permission to play video.',true);}}}
let advancing=false;async function next(reason='skip'){if(advancing)return;advancing=true;try{await reportProgress(reason==='complete');await event(reason);if(pending){manifest=pending;pending=null;index=(index+1)%Math.max(1,manifest.items.length);await put('kv',{key:'manifest',value:manifest});await applyTheme();}else index=(index+1)%Math.max(1,manifest?.items.length||1);await play();}finally{advancing=false;}}
async function revoked(message){billboard.clear();renderGame(null);video.pause();credential=null;manifest=null;current=null;pending=null;await clear('media');await clear('kv');await clear('events');show('TV connection needs attention.',message);$('qr-box').classList.add('hidden');}
let lastGame=null,gameConnected=false;
function gameClock(){const remaining=lastGame?.phaseDeadline?Math.max(0,Math.ceil((lastGame.phaseDeadline-clock())/1000)):null;$('game-countdown').textContent=gameConnected&&remaining!==null?String(remaining):'';}
function gameDisconnected(){if(!lastGame)return;gameConnected=false;$('game-connection').textContent='TV reconnecting · showing the last event update';$('game-qr-box').classList.add('hidden');gameClock();}
function renderGame(game){
 const stage=$('game-stage');if(!stage)return;const wasVisible=!stage.classList.contains('hidden');lastGame=game;
 $('stage').classList.toggle('has-live-event',!!game);
 if(!game){
  stage.classList.add('hidden');$('game-qr-box').classList.add('hidden');$('game-qr').removeAttribute('src');
  // Ending a presentation must reveal its empty queue immediately. An existing
  // pause or browser-permission message stays in place during ordinary polling.
  if(wasVisible&&manifest&&!manifest.items.length&&$('overlay').classList.contains('hidden'))showEmptyContent();
  return;
 }
 gameConnected=true;stage.classList.remove('hidden');$('game-connection').textContent='Live event';$('game-name').textContent=game.name;$('game-join').textContent=`Play on your phone · Code ${game.code}`;$('game-phase').textContent=String(game.phase||'lobby').toUpperCase();gameClock();
 $('game-qr-box').classList.toggle('hidden',!game.joinQrImage);if(game.joinQrImage){if($('game-qr').getAttribute('src')!==game.joinQrImage)$('game-qr').src=game.joinQrImage;}else $('game-qr').removeAttribute('src');
 const names=new Map(game.entries.map(e=>[e.id,h(e.name)])),visible=game.activeMatchupId?game.matchups.filter(m=>m.id===game.activeMatchupId):game.matchups;$('game-matchups').innerHTML=visible.map(m=>`<div class="game-matchup"><small>ROUND ${h(m.round)} / MATCH ${h(m.slot)}</small><h2>${names.get(m.entryAId)||'TBD'} <em>vs</em> ${names.get(m.entryBId)||'TBD'}</h2><p>${m.winnerEntryId?'Published winner: '+(names.get(m.winnerEntryId)||''):(game.phase==='predictions'?'Make your picks on your phone':game.phase==='judging'?'The judges are deciding':'Waiting for the host')}</p></div>`).join('');
 $('game-team-leaders').textContent=game.teamRules?(game.teams?.length?'STORE TEAMS · '+game.teams.slice(0,5).map(t=>`${t.rank===null?'':t.rank+'. '}${t.name} ${t.points} pts (${t.memberCount}/${t.capacity}${t.status==='incomplete'?' · unranked':''})`).join(' · '):`STORE TEAMS · ${game.teamRules.size} players per store · ${game.teamRules.locked?'Rosters locked':'Join before predictions open'}`):'';
 $('game-leaders').textContent=game.standings.length?'LEADERBOARD · '+game.standings.slice(0,5).map((x,i)=>`${i+1}. ${x.name} ${x.points} pt`).join(' · '):'Trust your taste. Join the field.';
}
$('game-qr').addEventListener('error',()=>{$('game-qr-box').classList.add('hidden');$('game-qr').removeAttribute('src');});
window.addEventListener('offline',gameDisconnected);setInterval(gameClock,250);
async function sendCommandReceipt(receipt){await request('/ack',{id:receipt.id,status:receipt.status,detail:receipt.detail});await remove('kv','pendingAck');pendingAck=null;}
async function sync(){if(busy||!credential)return;busy=true;try{const state=await request('/state');seatBlocked=false;online=true;offset=state.serverTime-Date.now();await put('kv',{key:'clock',value:offset});promotions=state.promotions;renderGame(state.game);billboard.update(state.billboard||null);const newSignature=JSON.stringify([state.mix,state.theme,state.accent,state.playbackMode,state.showQr,state.showVenuePromotions,state.blockedBrands,state.savedMixxId,state.environmentId,state.environmentVersion]);if(!manifest||newSignature!==signature){signature=newSignature;await refresh(true);}else if(Date.now()-lastRefresh>120000)await refresh(false);if(waitingForMedia)await play();const rememberedAck=pendingAck?.id;if(pendingAck)await sendCommandReceipt(pendingAck);for(const command of state.commands){if(command.id===rememberedAck)continue;if(command.id<=lastCommand){await request('/ack',{id:command.id,status:'blocked',detail:'Stale command ignored after a newer command'});continue;}let result={status:'applied',detail:''};try{if(command.kind==='pause'){desired=false;await reportProgress();video.pause();await event('pause');show('Paused from your venue remote.','Press Play in MIXXWAVE to resume.');}if(command.kind==='play'){desired=true;if(!current)await refresh(true);else{await video.play();$('overlay').classList.add('hidden');}}if(command.kind==='next')await next();if(['shuffle','apply','refresh'].includes(command.kind))await refresh(true);if(['volume','mute'].includes(command.kind))result=await applyAudio(command)||result;result=emptyContentResult(command.kind)||result;}catch(error){result={status:'blocked',detail:String(error?.message||'Player could not apply the command').slice(0,160)};}pendingAck={id:command.id,status:result.status,detail:result.detail,desired};await put('kv',{key:'pendingAck',value:pendingAck});lastCommand=command.id;await put('kv',{key:'lastCommand',value:lastCommand});await put('kv',{key:'desired',value:desired});await sendCommandReceipt(pendingAck);}const media=(await all('media')).filter(m=>m.expiresAt>clock());await request('/heartbeat',{cacheSeconds:Math.floor(media.reduce((n,m)=>n+m.duration,0)),cacheBytes:media.reduce((n,m)=>n+m.bytes,0),playing:!video.paused&&!!current,title:current?.title||''});await flush();if(!current?.demo)status(manifest&&!manifest.items.length&&!presentationVisible()?'Connected · no playable videos':cacheMessage||`Connected · ${Math.floor(media.reduce((n,m)=>n+m.duration,0)/60)} min downloaded`);}catch(e){billboard.clear();online=false;gameDisconnected();if(e.status===401)await revoked(e.message);else if(e.status===403){seatBlocked=true;video.pause();show('This TV needs an available seat.',e.message);}else status('Offline · using downloaded content');}finally{busy=false;}}
function hidePairQr(){
  $('pair-scan').hidden=true;
  $('pair-qr').removeAttribute('src');
}
function resetPair(message){
  hidePairQr();
  $('pair-options').hidden=true;
  $('pair-code').textContent='······';
  $('pair-status').textContent=message;
  $('pair-help').textContent='';
}
function showPair(p){
  $('pair-host').textContent=location.host;
  $('pair-code').textContent=String(p.code).padStart(6,'0');
  $('pair-status').textContent='';
  $('pair-help').textContent=`Code expires at ${new Date(p.expiresAt).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})}`;
  $('pair-options').hidden=false;
  if(p.setupQr?.startsWith('data:image/svg+xml')){
    $('pair-qr').onerror=hidePairQr;
    $('pair-qr').src=p.setupQr;
    $('pair-scan').hidden=false;
  }
}
async function pair(){
  $('pair').classList.remove('hidden');
  $('stage').classList.add('hidden');
  resetPair('Preparing a pairing code…');
  const p=await request('/pair',{},'');
  showPair(p);
  // Keep polling even after the displayed code expires. A claim may already be in flight.
  const expires=setTimeout(()=>resetPair('Refreshing the pairing code…'),Math.max(0,p.expiresAt-Date.now()));
  try{
    while(true){
      await new Promise(resolve=>setTimeout(resolve,3000));
      let state;
      try{state=await request('/pair/'+p.id,undefined,p.pollToken);}
      catch(error){
        if(error.status===410||error.status===401)break;
        resetPair('Connection lost. Retrying…');
        continue;
      }
      if(state.status==='paired'){
        resetPair('Opening your screen…');
        credential=p.deviceToken;
        await put('kv',{key:'credential',value:credential}).catch(()=>{});
        return run();
      }
      if($('pair-options').hidden&&Date.now()<p.expiresAt)showPair(p);
    }
  }finally{clearTimeout(expires);}
  return pair();
}
async function run(){$('pair').classList.add('hidden');$('stage').classList.remove('hidden');manifest=(await get('kv','manifest'))?.value||null;offset=(await get('kv','clock'))?.value||0;pendingAck=(await get('kv','pendingAck'))?.value||null;lastCommand=Math.max((await get('kv','lastCommand'))?.value||0,pendingAck?.id||0);desired=pendingAck?.desired??(await get('kv','desired'))?.value??true;audioVolume=Math.max(0,Math.min(100,(await get('kv','volume'))?.value??70));audioMuted=(await get('kv','muted'))?.value??true;lastAudibleVolume=Math.max(1,Math.min(100,(await get('kv','lastAudibleVolume'))?.value??(audioVolume||70)));video.volume=audioVolume/100;video.muted=audioMuted;soundActivation(false);if(manifest){await applyTheme();await play();}await sync();setInterval(sync,5000);setInterval(()=>tick().catch(console.error),5000);}
video.addEventListener('ended',()=>next('complete').catch(console.error));video.addEventListener('error',()=>{event('error').catch(console.error);setTimeout(()=>next().catch(console.error),5000);});$('enable').onclick=async()=>{try{desired=true;await video.play();$('overlay').classList.add('hidden');}catch{show('Playback is unavailable in this browser.','Use a supported browser on an HDMI-connected device.');}};$('fullscreen').onclick=()=>document.documentElement.requestFullscreen?.().catch(()=>{});$('sound-activate').onclick=async()=>{try{audioMuted=false;video.volume=audioVolume/100;video.muted=false;desired=true;await video.play();if(video.muted)throw Error('Browser kept playback muted.');soundActivation(false);$('overlay').classList.add('hidden');await persistAudio();}catch{audioMuted=true;video.muted=true;soundActivation(true);await persistAudio();}};window.addEventListener('online',()=>void sync());
async function boot(){if('serviceWorker'in navigator)navigator.serviceWorker.register('/player/sw.js?v=10',{scope:'/player/'}).catch(console.warn);navigator.storage?.persist?.().catch(()=>{});credential=await loadSavedCredential(()=>get('kv','credential'),{onRetry:()=>{$('pair-status').textContent='TV storage is busy. Retrying automatically…';}});if(credential)await run();else await pair();}
boot().catch(e=>{$('pair-code').textContent='------';$('pair-status').textContent='Player setup failed.';$('pair-help').textContent=e.message+' Reload the page to try again.';});
