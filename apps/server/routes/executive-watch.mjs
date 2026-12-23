import {entitled} from '../../../packages/domain/src/runtime.mjs';

export function executiveWatchEnabled(config,stamp){
  return /^[\w-]{22}:[0-9a-f]{128}$/.test(config.EXECUTIVE_WATCH_HASH||'') &&
    Date.parse(config.EXECUTIVE_WATCH_UNTIL)>stamp;
}

// A presentation pass authorizes a bounded list of previews. There is no
// account, venue, TV, tracking link, or reusable session associated with it.
export async function executiveWatch({b,config,db,ip,rateLimit,fail,now,verifyPassword,bunnyUrl,parse,json,res}){
  const denied=()=>fail(403,'Check your executive code or ask the presenter for a new one.');
  if(!executiveWatchEnabled(config,now()))denied();
  rateLimit(db,'executive-watch:'+ip,10,15*60000);
  rateLimit(db,'executive-watch:total',60,15*60000);
  const code=typeof b.code==='string'&&b.code.length<=64?b.code.trim().toUpperCase():'';
  if(!/^[A-Z0-9]{5,32}$/.test(code)||!await verifyPassword(code,config.EXECUTIVE_WATCH_HASH))denied();
  const stamp=now();
  if(!executiveWatchEnabled(config,stamp))denied();

  // Use approved standard programming only. Never take a plan, channel,
  // asset or venue from the request. Keep the demo small and bourbon first.
  const selected=[],seen=new Set();
  const rows=db.all("SELECT provider,asset_id,resolution,worlds,status,ready,rights_confirmed,rights_until,premium_only,sponsor FROM content WHERE status='published' AND sponsor=0 AND premium_only=0 AND ready=1 AND rights_confirmed=1 AND duration>0 ORDER BY created_at DESC,id");
  for(const row of rows){
    if(!entitled(row,'free',stamp)||row.sponsor)continue;
    if(row.provider==='demo'?!config.DEMO_MODE:row.provider!=='bunny')continue;
    if(row.provider==='bunny'&&(!/^[a-zA-Z0-9-]+$/.test(row.asset_id)||![360,480,720,1080].includes(row.resolution)))continue;
    const channels=parse(row.worlds,[]);
    if(!Array.isArray(channels)||!channels.length)continue;
    const asset=row.provider+':'+row.asset_id;
    if(seen.has(asset))continue;
    seen.add(asset);
    selected.push({row,bourbon:channels.includes('bourbon')});
  }
  const clips=selected.sort((a,b)=>Number(b.bourbon)-Number(a.bourbon)).slice(0,8);
  const expiresAt=Math.min(stamp+2*3600000,Date.parse(config.EXECUTIVE_WATCH_UNTIL),
    ...clips.map(({row})=>row.rights_until??Infinity));
  const items=clips.map(({row},index)=>({
    cacheKey:'clip-'+index,
    url:row.provider==='demo'?(row.asset_id==='portrait'?'/demo/portrait.mp4':'/demo/sample.mp4'):
      bunnyUrl(row.asset_id,row.resolution,config,Math.floor(expiresAt/1000))
  }));
  return json(res,200,{expiresAt,items});
}
