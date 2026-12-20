import {mapExperience,normalizeMapDestination} from '../shared/map-experience.mjs';

/** An optional link from current guest state; it does not join or identify anyone in Map. */
export function continuationForGuest(data,{connected=false,now=Date.now(),venueCode='',tvId=''}={}){
 const event=data?.event,continuation=data?.continuation;
 if(!connected||!venueCode||!tvId||!data?.venue||!event||!continuation)return null;
 if(event.status!=='final'&&!['lobby','results','complete'].includes(event.phase))return null;
 if(!Number.isFinite(continuation.expiresAt)||continuation.expiresAt<=now)return null;
 if(!normalizeMapDestination(continuation.url)||mapExperience(continuation.url)?.type!==continuation.type)return null;
 return {url:continuation.url,headline:String(continuation.headline||''),description:String(continuation.description||''),type:continuation.type};
}
