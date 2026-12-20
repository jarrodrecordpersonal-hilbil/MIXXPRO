import {mapExperience} from '/shared/map-experience.mjs';

const $=selector=>document.querySelector(selector);
const code=location.pathname.split('/').at(-1),form=$('#consent'),error=$('#error'),retry=$('#retry-link');
const browse={type:'map-browse',url:'https://mixxmap.com/',label:'Browse MIXX Map'};
let loading=false,leaseTimer=null;

function text(element,value){if(element.textContent!==value)element.textContent=value;}
function renderDiscovery(value,serverTime,elapsed=0){
  clearTimeout(leaseTimer);leaseTimer=null;
  const experience=mapExperience(value?.url),lifetime=Number.isFinite(value?.expiresAt)&&Number.isFinite(serverTime)?Math.max(0,Math.min(15000,value.expiresAt-serverTime)-elapsed):0;
  const exact=!!experience&&experience.type===value?.type&&lifetime>0,item=exact?value:browse;
  text($('#intro'),exact?'Continue on MIXX Map.':'Explore places and local challenges on MIXX Map.');
  text($('#discovery-mode'),exact?(item.type==='map-challenge'?'LOCAL CHALLENGE':'EXPLORE THIS VENUE'):'');
  $('#discovery-mode').hidden=!exact;
  text($('#discovery-headline'),exact?String(item.headline||''):'');
  $('#discovery-headline').hidden=!exact||!item.headline;
  const description=exact?String(item.description||'').trim():'';
  text($('#discovery-description'),description);
  $('#discovery-description').hidden=!description;
  $('#discovery-link').href=item.url;
  text($('#discovery-link'),exact?(item.type==='map-challenge'?'Open this challenge on MIXX Map':'Explore this venue on MIXX Map'):browse.label);
  text($('#discovery-note'),exact?'Opens the selected Map card. You choose whether to join a challenge.':'Choose a place or try a practice challenge. Demo experiences are labeled on the map.');
  $('#discovery-section').hidden=false;
  if(exact)leaseTimer=setTimeout(()=>renderDiscovery(browse),lifetime);
}
async function load({focusDiscovery=false}={}){
  if(loading)return;
  loading=true;
  retry.disabled=true;
  text(retry,'Checking…');
  const started=performance.now();
  const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),10000);
  try{
    const response=await fetch('/api/public/link/'+encodeURIComponent(code),{cache:'no-store',signal:controller.signal}),data=await response.json();
    if(!response.ok)throw Error(data.error||'This QR link is unavailable.');
    text($('#venue-name'),String(data.venueName||'MIXXWAVE'));
    $('#venue-name').hidden=false;
    renderDiscovery(data.discovery,data.serverTime,performance.now()-started);
    $('#shop-section').hidden=!data.shopReady;
    form.hidden=!data.shopReady;
    text(error,'');
    retry.hidden=true;
    if(focusDiscovery)$('#discovery-link').focus();
  }catch(reason){
    clearTimeout(leaseTimer);leaseTimer=null;
    $('#discovery-section').hidden=true;
    for(const selector of ['#discovery-mode','#discovery-headline','#discovery-description']){
      text($(selector),'');$(selector).hidden=true;
    }
    $('#shop-section').hidden=true;
    form.hidden=true;
    text($('#intro'),'This link could not be loaded.');
    text(error,reason.name==='AbortError'||reason instanceof TypeError?'Check your connection and try again.':reason.message||'Please try opening this link again.');
    retry.hidden=false;
  }finally{clearTimeout(timeout);loading=false;retry.disabled=false;text(retry,'Try again');}
}
retry.addEventListener('click',()=>{void load({focusDiscovery:true});});
form.addEventListener('submit',async event=>{
  event.preventDefault();
  const button=$('#continue');button.disabled=true;
  try{
    const response=await fetch('/api/public/scans',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code,age21:$('#adult').checked,consent:$('#tracking').checked})}),data=await response.json();
    if(!response.ok)throw Error(data.error);
    if(data.url)location.href=data.url;
    else text(error,'The venue shop is not available right now. You can still explore MIXX Map above.');
  }catch(reason){text(error,reason.message);}
  finally{button.disabled=false;}
});
void load();
setInterval(()=>{if(document.visibilityState==='visible'&&retry.hidden)void load();},10000);
window.addEventListener('pageshow',()=>{void load();});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')void load();});
