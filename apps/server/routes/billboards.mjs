import {BILLBOARD_TEMPLATES,localTime,scheduleTime,destination,mapExperience,draftTarget,billboardView} from '../billboards.mjs';

function discoveryFallback(venueName,escape){
 return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>Keep exploring · MIXXWAVE</title>
<link rel="stylesheet" href="/style.css">
<link rel="icon" href="/icon.svg">
</head>
<body>
<main class="public-page">
 <div class="wordmark"><img src="/icon.svg" alt="">MIXX<span>WAVE</span></div>
 <section class="panel public-discovery" aria-labelledby="page-title">
  <div class="eyebrow">FROM YOUR SCREEN TO MIXX MAP</div>
  <p id="venue-name" class="public-venue">${escape(venueName)}</p>
  <h1 id="page-title">Keep exploring.</h1>
  <p id="intro">This invitation has ended. Explore places and local challenges on MIXX Map.</p>
  <a class="btn" id="discovery-link" href="https://mixxmap.com/" referrerpolicy="no-referrer">Browse MIXX Map</a>
  <p id="discovery-note" class="small">Choose a place or try a practice challenge. Demo experiences are labeled on the map.</p>
 </section>
</main>
</body>
</html>`;
}

export async function billboardRoutes(c){
 const {req,res,path,method,b,db,config,access,json,fail,text,id,token,now,transaction,audit,rateLimit,ip,qrSvg,escape}=c;
 if(method==='GET'&&/^\/b\/[A-Za-z0-9_-]+$/.test(path)){
  rateLimit(db,'billboard-qr:'+ip,120,60000);
  const code=path.split('/').at(-1),stamp=now();
  const row=db.get('SELECT b.published_json,p.active,p.starts_at,p.ends_at,v.name AS venue_name FROM venue_billboards b JOIN promotions p ON p.id=b.promotion_id AND p.venue_id=b.venue_id JOIN venues v ON v.id=b.venue_id WHERE b.qr_code=?',code);
  let venueName;
  if(row){
   const published=JSON.parse(row.published_json);
   if(row.active&&row.starts_at<=stamp&&row.ends_at>stamp){
    const target=destination(published.qrUrl,text,{published:true});if(!target)fail(404,'This promotion has no destination.');
    res.writeHead(302,{Location:target,'Cache-Control':'no-store'});return res.end();
   }
   if(mapExperience(published.qrUrl)&&(!row.active||row.ends_at<=stamp))venueName=row.venue_name;
  }else venueName=db.get('SELECT v.name FROM billboard_map_fallbacks f JOIN venues v ON v.id=f.venue_id WHERE f.code=?',code)?.name;
  if(venueName===undefined)fail(404,'This venue promotion is no longer available.');
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
  return res.end(discoveryFallback(venueName,escape));
 }
 const match=/^\/api\/billboards(?:\/([a-f0-9-]{36})(?:\/(publish|withdraw))?)?$/.exec(path);if(!match)return;
 const {venue,user,role}=access(req,method!=='GET'),stamp=now();
 const groups=()=>[...new Set(c.tvRows(venue.id).map(t=>t.group_name).filter(Boolean))].sort();
 const view=row=>billboardView(db,row,venue.timezone,now());
 if(method==='GET'&&!match[1])return json(res,200,{canEdit:role!=='viewer',venueName:venue.name,timeZone:venue.timezone,groups:groups(),screens:c.tvRows(venue.id).map(tv=>({id:tv.id,name:tv.name,groupName:tv.group_name||''})),templates:BILLBOARD_TEMPLATES,defaults:{startsLocal:localTime(Math.ceil(stamp/60000)*60000,venue.timezone),endsLocal:localTime(Math.ceil(stamp/60000)*60000+7*86400000,venue.timezone)},legacyPromotions:db.all('SELECT p.* FROM promotions p LEFT JOIN venue_billboards b ON b.promotion_id=p.id WHERE p.venue_id=? AND p.active=1 AND b.id IS NULL ORDER BY p.created_at DESC',venue.id),billboards:db.all('SELECT * FROM venue_billboards WHERE venue_id=? ORDER BY updated_at DESC,id',venue.id).map(view)});
 if(method!=='POST'||!match[1])return;
 rateLimit(db,'billboard-write:'+user.id,60,60000);
 const billboardId=match[1];
 if(!Number.isInteger(b.expectedRevision)||b.expectedRevision<0)fail(400,'Refresh the billboard before saving.');
 const validateGroup=value=>{const group=text(value??'','TV group',40,true);if(group&&!groups().includes(group))fail(400,'Choose a current TV group from this venue.');return group;};
 const validateTarget=value=>{
  if(!value||typeof value!=='object'||Array.isArray(value)||!['screen','group','venue'].includes(value.type))fail(400,'Choose a screen, TV group, or the whole venue explicitly.');
  if(value.type==='screen'){
   const tvId=text(value.tvId,'Screen',80);
   if(!db.get('SELECT id FROM tvs WHERE id=? AND venue_id=? AND revoked=0',tvId,venue.id))fail(400,'Choose a current screen from this venue.');
   return {type:'screen',tvId};
  }
  if(value.type==='group'){
   const groupName=validateGroup(value.groupName);if(!groupName)fail(400,'Choose a current TV group from this venue.');
   return {type:'group',groupName};
  }
  return {type:'venue'};
 };
 const row=transaction(()=>{
  const existing=db.get('SELECT * FROM venue_billboards WHERE id=?',billboardId);
  if(existing&&existing.venue_id!==venue.id)fail(404,'Billboard not found.');
  if((existing?.revision||0)!==b.expectedRevision)fail(409,'This billboard changed. Refresh and review the current draft before trying again.');
  if(!match[2]){
   if(!existing&&db.get('SELECT COUNT(*) n FROM venue_billboards WHERE venue_id=?',venue.id).n>=100)fail(409,'This venue has reached its pilot limit of 100 billboards.');
   const title=text(b.title,'Headline',70),description=text(b.description,'Message',160),qrUrl=destination(b.qrUrl,text),templateId=text(b.templateId??'','Template',40,true),target=validateTarget(b.target),group=target.type==='group'?target.groupName:'',targetTvId=target.type==='screen'?target.tvId:null;
   if(templateId&&!BILLBOARD_TEMPLATES.some(t=>t.id===templateId))fail(400,'Choose a MIXXWAVE template or create your own ad.');
   const start=scheduleTime(b.startsLocal,venue.timezone),end=scheduleTime(b.endsLocal,venue.timezone);if(end<=start)fail(400,'End time must follow start time.');
   if(existing)db.run('UPDATE venue_billboards SET title=?,description=?,qr_url=?,template_id=?,group_name=?,target_tv_id=?,starts_at=?,ends_at=?,revision=revision+1,updated_at=? WHERE id=? AND venue_id=?',title,description,qrUrl,templateId,group,targetTvId,start,end,stamp,billboardId,venue.id);
   else db.run('INSERT INTO venue_billboards(id,venue_id,title,description,qr_url,template_id,group_name,target_tv_id,starts_at,ends_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',billboardId,venue.id,title,description,qrUrl,templateId,group,targetTvId,start,end,stamp,stamp);
   audit(user.id,venue.id,'billboard.draft_saved',{billboardId,target});
  }else{
   if(!existing)fail(404,'Billboard not found.');
   const rememberMapCode=()=>{
    if(existing.qr_code&&existing.published_json&&mapExperience(JSON.parse(existing.published_json).qrUrl))
     db.run('INSERT INTO billboard_map_fallbacks(code,venue_id,created_at) VALUES(?,?,?) ON CONFLICT(code) DO NOTHING',existing.qr_code,existing.venue_id,stamp);
   };
   if(match[2]==='withdraw'){
    rememberMapCode();
    if(existing.promotion_id)db.run('UPDATE promotions SET active=0 WHERE id=? AND venue_id=?',existing.promotion_id,venue.id);
    db.run('UPDATE venue_billboards SET revision=revision+1,qr_code=NULL,updated_at=? WHERE id=?',stamp,billboardId);
    audit(user.id,venue.id,'billboard.withdrawn',{billboardId});
   }else{
    const target=validateTarget(draftTarget(existing)),qrUrl=destination(existing.qr_url,text),experience=mapExperience(qrUrl);
    if(qrUrl!==existing.qr_url)fail(400,'Save the destination again, then review the saved link before publishing.');
    if(experience&&(b.destinationReviewed!==true||b.reviewedQrUrl!==qrUrl))fail(400,'Open and review the saved Map destination, then confirm that exact link before publishing.');
    if(existing.ends_at<=stamp)fail(400,'Choose a future end time before publishing.');
    const promotionId=existing.promotion_id||id(),revision=existing.revision+1;
    let qrCode=null;
    if(existing.qr_url){do{qrCode=token(9);}while(db.get('SELECT code FROM billboard_map_fallbacks WHERE code=?',qrCode)||db.get('SELECT id FROM venue_billboards WHERE qr_code=?',qrCode));}
    if(qrCode){try{qrSvg(`${config.APP_ORIGIN}/b/${qrCode}`);}catch{fail(400,'The app address is too long for a billboard QR. Ask your administrator to configure a shorter address.');}}
    const published={title:existing.title,description:existing.description,qrUrl,groupName:existing.group_name,target,startsAt:existing.starts_at,endsAt:existing.ends_at,...(experience?{destinationReview:{source:'operator',reviewedAt:stamp}}:{})};
    const kind=BILLBOARD_TEMPLATES.find(t=>t.id===existing.template_id)?.kind||'event';
    rememberMapCode();
    db.run('INSERT INTO promotions(id,venue_id,kind,title,description,starts_at,ends_at,active,created_at) VALUES(?,?,?,?,?,?,?,1,?) ON CONFLICT(id) DO UPDATE SET kind=excluded.kind,title=excluded.title,description=excluded.description,starts_at=excluded.starts_at,ends_at=excluded.ends_at,active=1',promotionId,venue.id,kind,existing.title,existing.description,existing.starts_at,existing.ends_at,stamp);
    db.run('UPDATE venue_billboards SET promotion_id=?,published_json=?,published_revision=?,published_at=?,qr_code=?,revision=?,updated_at=? WHERE id=?',promotionId,JSON.stringify(published),revision,stamp,qrCode,revision,stamp,billboardId);
    audit(user.id,venue.id,'billboard.published',{billboardId,revision,groupName:existing.group_name,target,destinationReviewed:!!experience});
   }
  }
  return db.get('SELECT * FROM venue_billboards WHERE id=?',billboardId);
 });
 return json(res,b.expectedRevision===0?201:200,{billboard:view(row)});
}
