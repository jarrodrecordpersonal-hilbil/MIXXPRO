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
  return {executiveWatch:true,executiveChannels:{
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

// A presentation pass authorizes a bounded preview without creating an
// account, venue, TV, tracking link, or reusable session.
export async function executiveWatch(context){
  const {b,config,db,ip,rateLimit,fail,now,verifyPassword,bunnyUrl,json,res}=context;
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
  const clips=choose(catalog(context,stamp),channel);
  const expiresAt=Math.min(stamp+2*3600000,Date.parse(config.EXECUTIVE_WATCH_UNTIL),
    ...clips.map(row=>row.rights_until??Infinity));
  const items=clips.map((row,index)=>({
    cacheKey:'clip-'+index,
    url:row.provider==='demo'?(row.asset_id==='portrait'?'/demo/portrait.mp4':'/demo/sample.mp4'):
      bunnyUrl(row.asset_id,row.resolution,config,Math.floor(expiresAt/1000))
  }));
  return json(res,200,{expiresAt,items});
}
