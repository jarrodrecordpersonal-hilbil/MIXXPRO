import {fail} from '../../packages/domain/src/runtime.mjs';
import {mapExperience,normalizeMapDestination} from '../web/shared/map-experience.mjs';
export {mapExperience} from '../web/shared/map-experience.mjs';

export const BILLBOARD_TEMPLATES=Object.freeze([
 {id:'store-pick',name:'The store selection',label:'Editable template',kind:'barrel-pick',title:'Meet your next store pick.',description:'Selected by our team. Ask us for the story behind this week’s selection.'},
 {id:'tasting',name:'Join the tasting',label:'Editable template',kind:'event',title:'A night for discovery.',description:'Join our next tasting. Ask in store for the date and details.'},
 {id:'mixxwave',name:'Discover your MIXX',label:'MIXXWAVE house message',kind:'event',title:'Find your kind of MIXX.',description:'Great stories. Fresh discoveries. Right here on MIXXWAVE.'},
]);

export function localTime(stamp,timeZone){
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(stamp).map(p=>[p.type,p.value]));
 return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}
export function scheduleTime(value,timeZone){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value))fail(400,'Choose a complete date and time.');
 const guess=Date.parse(value+'Z');
 if(!Number.isFinite(guess)||guess<0||guess>=Date.UTC(2100,0,1)||new Date(guess).toISOString().slice(0,16)!==value)fail(400,'Choose a valid date and time before 2100.');
 // Named-zone wall time must resolve to exactly one instant, including DST edges.
 const offsets=new Set([-36,-12,0,12,36].map(h=>{const t=guess+h*3600000;return Date.parse(localTime(t,timeZone)+'Z')-t;}));
 const matches=[...offsets].map(offset=>guess-offset).filter(t=>localTime(t,timeZone)===value);
 if(matches.length!==1)fail(400,matches.length?'That time occurs twice when the clocks change. Choose a time before or after that hour.':'That time does not exist when the clocks change. Choose another time.');
 return matches[0];
}
export function destination(value,text,{published=false}={}){
 const raw=text(value??'','QR destination',1800,true);if(!raw)return '';
 let url;try{url=new URL(raw);}catch{fail(400,'Enter a complete HTTPS QR destination.');}
 if(url.protocol!=='https:'||url.username||url.password)fail(400,'Use an HTTPS destination without a username or password.');
 // A stored publication remains authoritative until an explicit save/publish.
 if(!published&&['mixxmap.com','www.mixxmap.com'].includes(url.hostname)){
  const canonical=normalizeMapDestination(url.href);
  if(!canonical)fail(400,'Use a complete public MIXX Map venue or challenge link, including its area and one destination.');
  return canonical;
 }
 return url.href;
}
export function draftTarget(row){
 return row.target_tv_id?{type:'screen',tvId:row.target_tv_id}:row.group_name?{type:'group',groupName:row.group_name}:{type:'venue'};
}
function publishedTarget(published){
 if(!published.target)return published.groupName?{type:'group',groupName:published.groupName}:{type:'venue'};
 const target=published.target;
 if(target.type==='screen'&&typeof target.tvId==='string'&&target.tvId)return {type:'screen',tvId:target.tvId};
 if(target.type==='group'&&typeof target.groupName==='string'&&target.groupName)return {type:'group',groupName:target.groupName};
 return target.type==='venue'?{type:'venue'}:null;
}
export function billboardView(db,row,timeZone,stamp){
 const p=row.promotion_id?db.get('SELECT active,starts_at,ends_at FROM promotions WHERE id=? AND venue_id=?',row.promotion_id,row.venue_id):null;
 const published=row.published_json?JSON.parse(row.published_json):null;
 const status=!p||!p.active?'draft':p.ends_at<=stamp?'expired':p.starts_at>stamp?'scheduled':'published';
 return {id:row.id,title:row.title,description:row.description,qrUrl:row.qr_url,templateId:row.template_id,groupName:row.group_name,target:draftTarget(row),startsLocal:localTime(row.starts_at,timeZone),endsLocal:localTime(row.ends_at,timeZone),startsAt:row.starts_at,endsAt:row.ends_at,revision:row.revision,publishedRevision:row.published_revision,status,published:published?{...published,target:publishedTarget(published)}:null,updatedAt:row.updated_at};
}
function selectedPublication(db,tv,settings,stamp){
 if(settings.playbackMode==='clean'||settings.showVenuePromotions===false)return null;
 const rows=db.all('SELECT b.*,p.title AS live_title,p.description AS live_description,p.starts_at AS live_start,p.ends_at AS live_end FROM venue_billboards b JOIN promotions p ON p.id=b.promotion_id AND p.venue_id=b.venue_id WHERE b.venue_id=? AND p.active=1 AND p.starts_at<=? AND p.ends_at>? ORDER BY b.published_at DESC,b.id',tv.venue_id,stamp,stamp);
 const eligible=rows.map(row=>{const published=JSON.parse(row.published_json);return {row,published,target:publishedTarget(published)};})
  .filter(({target:t})=>t&&(t.type==='screen'?t.tvId===tv.id:t.type==='group'?t.groupName===(tv.group_name||''):t.type==='venue'));
 const priority={screen:2,group:1,venue:0};eligible.sort((a,b)=>priority[b.target.type]-priority[a.target.type]);
 return eligible[0]||null;
}
export function billboardFor(db,tv,settings,stamp){
 const selected=selectedPublication(db,tv,settings,stamp);if(!selected)return null;
 const {row,published}=selected;
 return {id:row.id,revision:row.published_revision,title:row.live_title,description:row.live_description,startsAt:row.live_start,endsAt:row.live_end,expiresAt:Math.min(row.live_end,stamp+15000),qrCode:settings.showQr!==false&&published.qrUrl?row.qr_code:null,experience:mapExperience(published.qrUrl)};
}
export function mapContinuationFor(db,tv,settings,stamp){
 if(settings.showQr===false)return null;
 const selected=selectedPublication(db,tv,settings,stamp);if(!selected)return null;
 const experience=mapExperience(selected.published.qrUrl);if(!experience)return null;
 return {url:selected.published.qrUrl,headline:selected.row.live_title,description:selected.row.live_description,type:experience.type,expiresAt:Math.min(selected.row.live_end,stamp+15000)};
}
