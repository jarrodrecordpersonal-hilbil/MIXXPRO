import test from 'node:test';
import assert from 'node:assert/strict';
import {continuationForGuest} from '../apps/web/public/game-continuation.mjs';

const now=1766102400000;
const options={connected:true,now,venueCode:'venue-code',tvId:'actual-screen'};
const data={event:{status:'open',phase:'lobby'},venue:{id:'venue-a',name:'Venue A'},participant:null,predictions:[],continuation:{url:'https://mixxmap.com/?source=VenueCase#area=AreaCase&place=PlaceCase',headline:'Explore our venue',description:'Enjoy the venue’s story & choose your next stop.',type:'map-venue',expiresAt:now+15000}};

test('an anonymous guest can follow the exact published Map destination while waiting',()=>{
 const before=structuredClone(data),next=continuationForGuest(data,options);
 assert.deepEqual(next,{url:data.continuation.url,headline:'Explore our venue',description:data.continuation.description,type:'map-venue'});
 assert.deepEqual(data,before,'reading a continuation does not create or modify a player');
});

test('an invitation without an optional message remains available without inventing description text',()=>{
 const legacy={...data.continuation};delete legacy.description;
 for(const continuation of [legacy,{...legacy,description:''},{...legacy,description:null}]){
  const next=continuationForGuest({...data,continuation},options);
  assert.equal(next.url,data.continuation.url);assert.equal(next.description,'');
 }
});

test('continuations appear only in the lobby or results states, never during live predictions or judging',()=>{
 for(const [status,phase] of [['open','lobby'],['live','lobby'],['live','results'],['final','complete']])assert.ok(continuationForGuest({...data,event:{status,phase}},options),phase);
 for(const phase of ['predictions','judging','unknown'])assert.equal(continuationForGuest({...data,event:{status:'live',phase}},options),null,phase);
});

test('continuation needs the actual screen and presenting venue context without any venue-only fallback',()=>{
 assert.equal(continuationForGuest(data,{...options,tvId:''}),null);
 assert.equal(continuationForGuest(data,{...options,venueCode:''}),null);
 assert.equal(continuationForGuest({...data,venue:null},options),null);
 assert.equal(continuationForGuest({...data,continuation:null},options),null);
});

test('expired or disconnected continuation data cannot keep the optional link visible',()=>{
 assert.equal(continuationForGuest(data,{...options,connected:false}),null);
 assert.ok(continuationForGuest(data,{...options,now:data.continuation.expiresAt-1}));
 assert.equal(continuationForGuest(data,{...options,now:data.continuation.expiresAt}),null);
 assert.equal(continuationForGuest(data,{...options,now:data.continuation.expiresAt+1}),null);
 for(const expiresAt of [null,undefined,'1766102415000',NaN])assert.equal(continuationForGuest({...data,continuation:{...data.continuation,expiresAt}},options),null);
});

test('continuation must remain a supported Map route of the server-declared type',()=>{
 for(const url of ['https://example.test/#area=a&place=p','https://mixxmap.com/','http://mixxmap.com/#area=a&place=p'])assert.equal(continuationForGuest({...data,continuation:{...data.continuation,url}},options),null);
 assert.equal(continuationForGuest({...data,continuation:{...data.continuation,type:'map-challenge'}},options),null);
 const challenge={...data,continuation:{...data.continuation,type:'map-challenge',url:'https://www.mixxmap.com/#area=a&challenge=c'}};
 assert.equal(continuationForGuest(challenge,options).url,challenge.continuation.url);
});

test('the optional link leaves joined players, saved predictions and results intact',()=>{
 const joined={...data,event:{status:'final',phase:'complete'},participant:{id:'player-a'},predictions:[{matchupId:'match-a',entryId:'entry-b'}],standings:[{participantId:'player-a',totalPoints:2}],account:{linked:true,userId:'account-a'}};
 const before=structuredClone(joined),next=continuationForGuest(joined,options);
 assert.equal(next.url,data.continuation.url,'no player, account or pick information is attached to Map');
 assert.deepEqual(joined,before);
 assert.deepEqual(Object.keys(next).sort(),['description','headline','type','url']);
});
