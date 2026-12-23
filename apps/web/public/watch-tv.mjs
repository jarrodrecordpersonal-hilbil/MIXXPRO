import {playExecutiveFeed} from '/venue-setup.mjs';

const find=selector=>document.querySelector(selector);
const prompt=find('.prompt'),qr=find('.qr'),digits=find('[data-screen-code]');
const notice=find('.notice'),retry=find('.notice button'),timer=find('.timer');
const expand=find('.expand');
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

async function post(path,body){
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),12000);
  try{
    const response=await fetch('/api/watch/screen'+path,{
      method:'POST',credentials:'omit',cache:'no-store',signal:controller.signal,
      headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
    });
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

async function connect(){
  noticeText('Getting a screen code…',false);
  let countdown;
  try{
    const {screenCode,receiver,expiresAt,setupQr}=await post('',{});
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
      const result=await post('/poll',{screenCode,receiver});
      if(result.status==='waiting')continue;
      if(result.status!=='ready'||!result.items?.length)throw new Error('409');
      noticeText('Opening your channel…',false);
      await playExecutiveFeed(result);
      const player=find('dialog.feed-preview');
      if(!player)throw new Error('409');
      player.addEventListener('close',connect,{once:true});
      return;
    }
    noticeText('This screen code expired.');
  }catch(error){
    const messages={'400':'This screen code is no longer active.','403':'Executive playback is unavailable.','409':'This channel is no longer available.','429':'Please wait a few minutes before requesting another code.'};
    noticeText(messages[error.message]||'Couldn’t connect. Check the network and try again.');
  }finally{clearInterval(countdown);}
}
retry.onclick=connect;
connect();
