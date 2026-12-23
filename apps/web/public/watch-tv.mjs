import {playExecutiveFeed} from '/venue-setup.mjs';

const find=selector=>document.querySelector(selector);
const prompt=find('.prompt'),qr=find('.qr'),digits=find('[data-screen-code]');
const notice=find('.notice'),retry=find('.notice button'),timer=find('.timer');
const expand=find('.expand');
const connected=find('.connected'),resume=find('.resume'),disconnect=find('.disconnect');
let standbyTimer,csrf='';
for(let n=0;n<22;n++){
  const line=document.createElementNS('http://www.w3.org/2000/svg','path');
  line.setAttribute('d',`M0 ${155+n*8} C400 ${400-n*7} 460 ${130+n*7} 810 ${242+n*3} S1270 ${60+n*18} 1440 ${70+n*13}`);
  line.setAttribute('opacity',.12+.025*n);
  find('#waves').append(line);
}
if(document.fullscreenEnabled){
  expand.hidden=false;
  expand.onclick=async()=>{
    try{
      if(document.fullscreenElement)await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    }catch{expand.hidden=true;}
  };
  document.addEventListener('fullscreenchange',()=>{
    expand.querySelector('span').textContent=document.fullscreenElement?'Exit full screen':'Full screen';
  });
}

async function request(path,body){
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),12000);
  try{
    const send=()=>fetch('/api/watch/screen'+path,{
      method:body?'POST':'GET',credentials:path===''?'omit':'same-origin',cache:'no-store',signal:controller.signal,
      headers:{'Content-Type':'application/json','X-CSRF-Token':csrf},body:body?JSON.stringify(body):undefined
    });
    let response=await send();
    // The display can share a browser with a signed-in operator. Keep the
    // normal same-origin protection on requests that may set a display cookie.
    if(response.status===403&&body&&path){
      const session=await fetch('/api/session',{cache:'no-store',signal:controller.signal});
      if(session.ok){
        csrf=(await session.json()).csrf;
        if(csrf)response=await send();
      }
    }
    if(!response.ok)throw new Error(String(response.status));
    return await response.json();
  }finally{clearTimeout(timeout);}
}

function announceTestCode(screenCode){
  const match=/^#test=([0-9a-f-]{36})$/i.exec(location.hash);
  if(!match||!('BroadcastChannel' in window))return;
  find('.scan').textContent='Return to the first tab and choose Start TV.';
  try{
    const channel=new BroadcastChannel('mixxwave-tv-'+match[1]);
    try{channel.postMessage(screenCode);}finally{channel.close();}
  }catch{/* The code remains visible when tab communication is unavailable. */}
}

function noticeText(message,canRetry=true){
  connected.hidden=true;
  prompt.hidden=timer.hidden=true;
  digits.textContent='';
  qr.removeAttribute('src');
  notice.hidden=false;
  notice.querySelector('p').textContent=message;
  retry.hidden=!canRetry;
}

function showQr(visible){
  qr.hidden=find('.scan').hidden=!visible;
  find('.fallback span').textContent=visible?'Or use this code at':'On your phone, enter this code at';
}
qr.onerror=()=>showQr(false);

function standby(message,until){
  clearTimeout(standbyTimer);
  prompt.hidden=timer.hidden=notice.hidden=true;
  connected.hidden=false;
  connected.querySelector('p').textContent=message;
  resume.disabled=disconnect.disabled=false;
  resume.focus();
  if(until)standbyTimer=setTimeout(()=>restore(false),Math.max(0,until-Date.now()+250));
}

function showConnected(feed){
  const end=new Date(feed.displayUntil).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
  standby(feed.channel.toUpperCase()+' is available in this browser until '+end+'.',feed.displayUntil);
}

async function playDisplay(feed){
  if(!feed.items?.length||feed.displayUntil<=Date.now())throw new Error('409');
  noticeText('Opening your channel…',false);
  await playExecutiveFeed(feed);
  const player=find('dialog.feed-preview');
  if(!player)throw new Error('409');
  // Renew the short-lived video links within the original fixed display window.
  let renew=false;
  const refresh=setTimeout(()=>{
    if(!player.open)return;
    renew=true;
    player.close();
  },Math.max(250,feed.expiresAt-Date.now()+(feed.expiresAt<feed.displayUntil?-1000:150)));
  player.addEventListener('close',()=>{
    clearTimeout(refresh);
    if(renew||Date.now()>=feed.displayUntil)restore(true);
    else showConnected(feed);
  },{once:true});
}

async function restore(autoplay=true){
  clearTimeout(standbyTimer);
  resume.disabled=disconnect.disabled=true;
  try{
    const feed=await request('/current');
    if(feed.status==='unpaired')return connect();
    if(autoplay)await playDisplay(feed);
    else showConnected(feed);
  }catch(error){
    if(error.message==='409')standby('This channel is unavailable. Try again later or disconnect.');
    else{
      noticeText('Couldn’t reconnect to MIXXWAVE. Check the network and try again.');
      retry.textContent='Try again';
    }
  }
}

disconnect.onclick=async()=>{
  clearTimeout(standbyTimer);
  resume.disabled=disconnect.disabled=true;
  try{
    await request('/disconnect',{});
    await connect();
  }catch{
    standby('Couldn’t disconnect this TV. Check the network and try again.');
  }
};
resume.onclick=()=>restore();

async function connect(){
  noticeText('Getting a screen code…',false);
  retry.textContent='New code';
  let countdown;
  try{
    const {screenCode,receiver,expiresAt,setupQr}=await request('',{});
    if(!/^\d{6}$/.test(screenCode)||!receiver||!Number.isFinite(expiresAt))throw new Error('400');
    const tick=()=>{
      const seconds=Math.max(0,Math.ceil((expiresAt-Date.now())/1000));
      timer.textContent='Code expires in '+Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
    };
    notice.hidden=true;
    prompt.hidden=timer.hidden=false;
    digits.textContent=screenCode.slice(0,3)+' '+screenCode.slice(3);
    showQr(!!setupQr);
    if(setupQr)qr.src=setupQr;
    tick();
    countdown=setInterval(tick,1000);
    announceTestCode(screenCode);
    while(Date.now()<expiresAt){
      await new Promise(resolve=>setTimeout(resolve,Math.min(3000,expiresAt-Date.now())));
      if(Date.now()>=expiresAt)break;
      const result=await request('/poll',{screenCode,receiver});
      if(result.status==='waiting')continue;
      if(result.status!=='ready'||!result.items?.length)throw new Error('409');
      await playDisplay(result);
      return;
    }
    noticeText('This screen code expired.');
  }catch(error){
    const messages={'400':'This screen code is no longer active.','403':'Executive playback is unavailable.','409':'This channel is no longer available.','429':'Please wait a few minutes before requesting another code.'};
    noticeText(messages[error.message]||'Couldn’t connect. Check the network and try again.');
  }finally{clearInterval(countdown);}
}
retry.onclick=()=>restore();
restore();
