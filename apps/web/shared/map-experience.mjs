const HOSTS=new Set(['mixxmap.com','www.mixxmap.com']);
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const identifier=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,160}$/.test(value);

function routeFor(value){
 if(typeof value!=='string'||!value)return null;
 let url;try{url=new URL(value);}catch{return null;}
 if(url.protocol!=='https:'||!HOSTS.has(url.hostname)||url.port||url.username||url.password||url.pathname!=='/')return null;
 const route=new URLSearchParams(url.hash.slice(1)),targets=['place','challenge'].filter(key=>route.has(key));
 if(route.getAll('area').length!==1||!identifier(route.get('area'))||targets.length!==1)return null;
 const target=targets[0];if(route.getAll(target).length!==1||!identifier(route.get(target)))return null;
 return {url,route,target};
}

/** Classifies a public route; it does not look up or verify the remote destination. */
export function mapExperience(value){
 const parsed=routeFor(value);if(!parsed)return null;
 return parsed.target==='place'?{type:'map-venue',label:'Explore on MIXX MAP'}:{type:'map-challenge',label:'Open challenge in MIXX MAP'};
}

/** Only known hexadecimal route IDs are case-normalized; other URL values stay intact. */
export function normalizeMapDestination(value){
 const parsed=routeFor(value);if(!parsed)return null;
 const {url,route,target}=parsed,changed=new Map();
 for(const key of ['area',target]){
  const original=route.get(key);
  const canonical=UUID.test(original)?original.toLowerCase():key==='place'&&original.startsWith('curated_')&&UUID.test(original.slice(8))?'curated_'+original.slice(8).toLowerCase():original;
  if(canonical!==original)changed.set(key,canonical);
 }
 if(changed.size)url.hash=url.hash.slice(1).split('&').map(part=>{
  const pair=new URLSearchParams(part),key=pair.keys().next().value;
  return changed.has(key)?part.slice(0,part.indexOf('=')+1)+encodeURIComponent(changed.get(key)):part;
 }).join('&');
 return url.href;
}
