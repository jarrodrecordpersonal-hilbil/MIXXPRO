import {randomInt} from 'node:crypto';
import {entitled} from '../../../packages/domain/src/runtime.mjs';

function executiveWatchEnabled(config,stamp){
  return /^[\w-]{22}:[0-9a-f]{128}$/.test(config.EXECUTIVE_WATCH_HASH||'') &&
    Date.parse(config.EXECUTIVE_WATCH_UNTIL)>stamp;
}

// Public availability and signed playback use the same eligibility rules.
// The picker exposes no titles, venue identifiers, URLs or credentials.
function catalog({db,config,parse},stamp){
  const eligible=[];
  const rows=db.all("SELECT provider,asset_id,resolution,worlds,status,ready,rights_confirmed,rights_until,premium_only,sponsor FROM content WHERE status='published' AND sponsor=0 AND premium_only=0 AND ready=1 AND rights_confirmed=1 AND duration>0 ORDER BY created_at DESC,id");
  for(const row of rows){
    if(!entitled(row,'free',stamp)||row.sponsor)continue;
    if(row.provider==='demo'?!config.DEMO_MODE:row.provider!=='bunny')continue;
    if(row.provider==='bunny'&&(!config.BUNNY_CDN_HOST||!config.BUNNY_TOKEN_KEY||
      !/^[a-zA-Z0-9-]+$/.test(row.asset_id)||![360,480,720,1080].includes(row.resolution)))continue;
    const worlds=parse(row.worlds,[]);
    if(Array.isArray(worlds)&&worlds.length)eligible.push({row,worlds});
  }
  return eligible;
}

export function executiveWatchConfig(context){
  const stamp=context.now();
  if(!executiveWatchEnabled(context.config,stamp))return {executiveWatch:false};
  const available=catalog(context,stamp);
  return {executiveWatch:true,executiveWatchUntil:Date.parse(context.config.EXECUTIVE_WATCH_UNTIL),executiveChannels:{
    general:available.length>0,
    cigar:available.some(c=>c.worlds.includes('cigar')),
    golf:available.some(c=>c.worlds.includes('golf'))
  }};
}

function choose(available,channel){
  const selected=[],seen=new Set();
  if(channel==='general')available.sort((a,b)=>Number(b.worlds.includes('bourbon'))-Number(a.worlds.includes('bourbon')));
  // Preserve newest-first order inside each priority. Filter before deduplication
  // because one approved media file may be catalogued in more than one world.
  for(const clip of available){
    if(channel!=='general'&&!clip.worlds.includes(channel))continue;
    const asset=clip.row.provider+':'+clip.row.asset_id;
    if(seen.has(asset))continue;
    seen.add(asset);
    selected.push(clip.row);
    if(channel==='golf'||selected.length===8)break;
  }
  return selected;
}

function playback({config,bunnyUrl},clips,stamp,displayUntil=Infinity){
  const expiresAt=Math.min(stamp+2*3600000,displayUntil,Date.parse(config.EXECUTIVE_WATCH_UNTIL),
    ...clips.map(row=>row.rights_until??Infinity));
  const items=clips.map((row,index)=>({
    cacheKey:'clip-'+index,
    url:row.provider==='demo'?(row.asset_id==='portrait'?'/demo/portrait.mp4':'/demo/sample.mp4'):
      bunnyUrl(row.asset_id,row.resolution,config,Math.floor(expiresAt/1000))
  }));
  return {expiresAt,items};
}

// A temporary browser display is independent of the venue TV registration flow.
// Keep only a receiver digest, expiry and pending channel in this process.
const screensByDb=new WeakMap();
const screenLifetime=10*60000;
function pendingScreens(db,stamp){
  let screens=screensByDb.get(db);
  if(!screens){screens=new Map();screensByDb.set(db,screens);}
  for(const [code,screen] of screens)if(screen.expiresAt<=stamp)screens.delete(code);
  return screens;
}
function findScreen(screens,screenCode){
  if(typeof screenCode==='string'&&/^\d{6}$/.test(screenCode))return screens.get(screenCode);
}

const displayLifetime=48*3600000;
function displayHash({req,hash}){
  const match=/(?:^|;\s*)mixx_display=([A-Za-z0-9_-]{43})(?:;|$)/.exec(req.headers.cookie||'');
  return match?hash(match[1]):null;
}
function displayCookie({res,config},value,maxAge){
  res.setHeader('Set-Cookie',`mixx_display=${value}; Path=/api/watch/screen; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${config.PRODUCTION?'; Secure':''}`);
}
function displayFeed(context,channel,stamp,displayUntil){
  const clips=choose(catalog(context,stamp),channel);
  if(!clips.length)context.fail(409,'This feed is no longer available.');
  return {status:'ready',channel,displayUntil,...playback(context,clips,stamp,displayUntil)};
}

// Refresh only the authorized channel. A refresh never extends the original grant.
export function currentWatchScreen(context){
  const {db,config,now,json,res}=context;
  const stamp=now(),key=displayHash(context);
  const grant=key&&executiveWatchEnabled(config,stamp)&&
    db.get('SELECT channel,expires_at FROM executive_displays WHERE token_hash=? AND expires_at>?',key,stamp);
  if(!grant)return json(res,200,{status:'unpaired'});
  const displayUntil=Math.min(grant.expires_at,Date.parse(config.EXECUTIVE_WATCH_UNTIL));
  return json(res,200,displayFeed(context,grant.channel,stamp,displayUntil));
}

export function disconnectWatchScreen(context){
  const key=displayHash(context);
  if(key)context.db.run('DELETE FROM executive_displays WHERE token_hash=?',key);
  displayCookie(context,'',0);
  return context.json(context.res,200,{ok:true});
}

export function openWatchScreen({config,db,ip,rateLimit,fail,now,token,hash,qrSvg,json,res}){
  const stamp=now();
  if(!executiveWatchEnabled(config,stamp))fail(403,'Executive playback is unavailable.');
  rateLimit(db,'watch-screen:'+ip,30,screenLifetime);
  const screens=pendingScreens(db,stamp);
  if(screens.size>=128)fail(429,'Too many displays are waiting. Please try again later.');
  let screenCode;
  do{screenCode=String(randomInt(1000000)).padStart(6,'0');}while(screens.has(screenCode));
  const receiver=token(32);
  const expiresAt=Math.min(stamp+screenLifetime,Date.parse(config.EXECUTIVE_WATCH_UNTIL));
  let setupQr='';
  try{
    const svg=qrSvg(`${config.APP_ORIGIN.replace(/\/$/,'')}/#watch=${screenCode}`).replace('Venue QR code','Send a presentation to this screen');
    setupQr='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);
  }catch{/* Manual entry still works if the address is too long for a QR code. */}
  screens.set(screenCode,{receiverHash:hash(receiver),expiresAt,channel:null});
  return json(res,201,{screenCode,receiver,expiresAt,setupQr});
}

export function pollWatchScreen(context){
  const {b,config,db,now,hash,equal,fail,json,res}=context;
  const stamp=now();
  if(!executiveWatchEnabled(config,stamp))fail(403,'Executive playback is unavailable.');
  const screens=pendingScreens(db,stamp);
  const screen=findScreen(screens,b.screenCode);
  if(!screen||typeof b.receiver!=='string'||b.receiver.length!==43||!equal(screen.receiverHash,hash(b.receiver))){
    fail(400,'Open the display again for a new code.');
  }
  if(!screen.channel)return json(res,200,{status:'waiting'});
  // Check rights again at delivery. The presenter never receives playback URLs.
  screens.delete(b.screenCode);
  const displayUntil=Math.min(stamp+displayLifetime,Date.parse(config.EXECUTIVE_WATCH_UNTIL));
  const feed=displayFeed(context,screen.channel,stamp,displayUntil);
  const previous=displayHash(context),value=context.token(32);
  context.transaction(()=>{
    db.run('DELETE FROM executive_displays WHERE expires_at<=? OR token_hash=?',stamp,previous);
    db.run('INSERT INTO executive_displays(token_hash,channel,expires_at) VALUES(?,?,?)',hash(value),screen.channel,displayUntil);
  });
  displayCookie(context,value,Math.floor((displayUntil-stamp)/1000));
  return json(res,200,feed);
}

// A presentation pass authorizes a bounded preview without creating an
// account, venue, TV, tracking link, or reusable session.
export async function executiveWatch(context){
  const {b,config,db,ip,rateLimit,fail,now,verifyPassword,json,res}=context;
  const denied=()=>fail(403,'Check your executive code or ask the presenter for a new one.');
  if(!executiveWatchEnabled(config,now()))denied();
  rateLimit(db,'executive-watch:'+ip,10,15*60000);
  rateLimit(db,'executive-watch:total',60,15*60000);
  const code=typeof b.code==='string'&&b.code.length<=64?b.code.trim().toUpperCase():'';
  if(!/^[A-Z0-9]{5,32}$/.test(code)||!await verifyPassword(code,config.EXECUTIVE_WATCH_HASH))denied();
  const stamp=now();
  if(!executiveWatchEnabled(config,stamp))denied();
  const {channel='general'}=b;
  if(!['general','cigar','golf'].includes(channel))fail(400,'Pick a feed.');
  if(Object.hasOwn(b,'screenCode')){
    const screen=findScreen(pendingScreens(db,stamp),b.screenCode);
    if(!screen||screen.channel)fail(400,'Enter the current six-digit code on the display.');
    if(!choose(catalog(context,stamp),channel).length)fail(409,'This feed is unavailable. Choose another feed.');
    screen.channel=channel;
    return json(res,200,{sent:true});
  }
  return json(res,200,playback(context,choose(catalog(context,stamp),channel),stamp));
}
