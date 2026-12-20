import test from 'node:test';
import assert from 'node:assert/strict';
import {createApplication,configuration} from '../apps/server/app.mjs';
import {hash} from '../apps/server/security.mjs';
import {localTime,mapExperience} from '../apps/server/billboards.mjs';

const venueMap='https://mixxmap.com/#area=FixtureArea&place=FixtureVenue';
const challengeMap='https://mixxmap.com/#area=FixtureArea&challenge=FixtureChallenge';

async function fixture(t,{freeTvLimit='5'}={}){
 const app=createApplication({config:configuration({NODE_ENV:'test',DB_PATH:':memory:',DEMO_MODE:'true',SIGNUPS_ENABLED:'true',FREE_TV_LIMIT:freeTvLimit,APP_ORIGIN:'http://127.0.0.1',APP_SECRET:'map-continuation-disposable-fixture-2026'})});
 await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));t.after(()=>app.close());
 const origin='http://127.0.0.1:'+app.server.address().port;
 async function request(path,body,headers={}){
  const response=await fetch(origin+path,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',...headers},body:body===undefined?undefined:JSON.stringify(body),redirect:'manual'});
  return {status:response.status,body:(response.headers.get('content-type')||'').includes('json')?await response.json():await response.text(),cookie:response.headers.get('set-cookie')?.split(';')[0]};
 }
 async function signup(label){
  const signed=await request('/api/auth/signup',{name:label,venueName:label,email:label+'@example.test',password:'continuation-fixture-password',timezone:'UTC',type:'other'});assert.equal(signed.status,201);
  const session=(await request('/api/session',undefined,{Cookie:signed.cookie})).body,venue=session.venues[0].id;
  return {venue,user:session.user.id,code:app.db.get('SELECT qr_code FROM venues WHERE id=?',venue).qr_code,headers:{Cookie:signed.cookie,'X-Venue-Id':venue,'X-CSRF-Token':session.csrf}};
 }
 const a=await signup('first'),b=await signup('second'),stamp=Date.now();
 for(const [index,[id,venue,group]] of [['bar',a.venue,'Bar'],['bar-second',a.venue,'Bar'],['patio',a.venue,'Patio'],['other',b.venue,'Other']].entries()){
  app.db.run('INSERT INTO tvs(id,venue_id,name,group_name,token_hash,created_at) VALUES(?,?,?,?,?,?)',id,venue,id,group,hash('continuation-'+id),stamp+index);
 }
 app.db.run("UPDATE users SET platform_role='admin' WHERE id=?",a.user);
 const event=(await request('/api/admin/games/proof-trials-demo',{},a.headers)).body;
 const present=async(eventId=event.id,groupName='Bar',owner=a)=>{const response=await request('/api/games/'+eventId+'/present',{groupName},owner.headers);assert.equal(response.status,200);};
 await present();
 const draftBody={title:'Explore our local experience',description:'A public invitation from this venue.',qrUrl:venueMap,target:{type:'screen',tvId:'bar'},startsLocal:localTime(stamp-60000,'UTC'),endsLocal:localTime(stamp+86400000,'UTC'),expectedRevision:0};
 async function draft(extra={},owner=a){const response=await request('/api/billboards/'+crypto.randomUUID(),{...draftBody,...extra},owner.headers);assert.equal(response.status,201,JSON.stringify(response.body));return response.body.billboard;}
 async function publish(row,owner=a){const response=await request('/api/billboards/'+row.id+'/publish',{expectedRevision:row.revision,...(mapExperience(row.qrUrl)?{destinationReviewed:true,reviewedQrUrl:row.qrUrl}:{})},owner.headers);assert.equal(response.status,200,JSON.stringify(response.body));return response.body.billboard;}
 async function guest(parameters,code=event.code){const response=await request('/api/public/games/'+code+'?'+new URLSearchParams(parameters));assert.equal(response.status,200,JSON.stringify(response.body));return response.body;}
 async function state(screen='bar'){const response=await request('/api/player/state',undefined,{Authorization:'Bearer continuation-'+screen});assert.equal(response.status,200,JSON.stringify(response.body));return response.body;}
 async function profile(settings,screen='bar'){
  const saved=await request('/api/saved-mixxes',{name:'Invitation policy',mix:{mode:'single',worlds:{golf:'normal'},subcategories:{},minutes:30,seed:1},...settings},a.headers);assert.equal(saved.status,201);
  assert.equal((await request('/api/tvs/'+screen+'/profile',{savedMixxId:saved.body.id},a.headers)).status,200);
 }
 return {app,request,a,b,event,present,draftBody,draft,publish,guest,state,profile};
}

test('event continuation requires the exact presenting screen and venue and follows only its published invitation',async t=>{
 const {app,request,a,b,event,present,draftBody,draft,publish,guest,state}=await fixture(t);
 let invitation=await publish(await draft());
 await publish(await draft({target:{type:'screen',tvId:'patio'},title:'Patio invitation',description:'Discover the patio experience.'}));
 await publish(await draft({target:{type:'screen',tvId:'other'},title:'Other venue invitation',description:'Explore the second venue.'},b),b);
 await present(event.id,'Other',b);
 const page=await guest({v:a.code,t:'bar'});
 assert.deepEqual(page.continuation,{url:venueMap,headline:draftBody.title,description:draftBody.description,type:'map-venue',expiresAt:page.continuation.expiresAt});
 assert.ok(page.continuation.expiresAt>page.serverTime&&page.continuation.expiresAt<=page.serverTime+15000);
 for(const parameters of [{v:a.code},{t:'bar'},{v:a.code,t:'bar-second'},{v:a.code,t:'patio'},{v:a.code,t:'other'},{v:b.code,t:'bar'},{v:a.code,t:'missing'}]){
  assert.equal((await guest(parameters)).continuation,null,JSON.stringify(parameters));
 }
 const other=await guest({v:b.code,t:'other'});assert.equal(other.continuation.headline,'Other venue invitation');assert.equal(other.continuation.description,'Explore the second venue.');
 assert.equal((await guest([['v',a.code],['t','bar'],['t','patio']])).continuation,null);
 const player=await state();
 assert.equal(new URL(player.game.joinUrl).searchParams.get('t'),'bar');
 assert.equal(new URL(player.game.joinUrl).searchParams.get('v'),a.code);
 assert.equal((await request(player.game.joinQrImage)).status,200);
 assert.equal((await request('/game-qr/'+event.code+'/'+a.code+'.svg?t=patio')).status,404);
 const edited=await request('/api/billboards/'+invitation.id,{...draftBody,title:'Saved next step',description:'Choose a local challenge after the event.',qrUrl:challengeMap,expectedRevision:invitation.revision},a.headers);
 assert.equal(edited.status,200);invitation=edited.body.billboard;
 const beforePublish=await guest({v:a.code,t:'bar'});assert.equal(beforePublish.continuation.url,venueMap,'draft editing leaves the guest destination live until publication');
 assert.equal(beforePublish.continuation.headline,draftBody.title);assert.equal(beforePublish.continuation.description,draftBody.description,'draft message edits stay private until publication');
 invitation=await publish(invitation);
 const published=await guest({v:a.code,t:'bar'});assert.equal(published.continuation.type,'map-challenge');assert.equal(published.continuation.url,challengeMap);
 assert.equal(published.continuation.headline,'Saved next step');assert.equal(published.continuation.description,'Choose a local challenge after the event.');
 assert.equal((await request('/api/games/'+event.id+'/phase',{phase:'complete',expectedRevision:0},a.headers)).status,200);
 assert.equal((await state()).game,null);
 const completed=await guest({v:a.code,t:'bar'});assert.equal(completed.continuation.url,challengeMap,'a completed event retains its explicit presenting-screen context');
 assert.equal(completed.continuation.description,'Choose a local challenge after the event.');
 assert.equal((await request('/api/games/'+event.id+'/stop-presenting',{groupName:'Bar'},a.headers)).status,200);
 assert.equal((await guest({v:a.code,t:'bar'})).continuation,null);
 for(const table of ['game_participants','scans','orders','events','ledger'])assert.equal(app.db.get('SELECT COUNT(*) n FROM '+table).n,0,'public link reads do not fabricate '+table);
});

test('event continuation uses selected invitation priority and honors screen QR, Clean Screen and promotion controls',async t=>{
 const {request,a,draft,publish,guest,profile,state}=await fixture(t),parameters={v:a.code,t:'bar'};
 await publish(await draft({target:{type:'venue'},title:'Whole venue Map'}));
 await publish(await draft({target:{type:'group',groupName:'Bar'},title:'Bar Map'}));
 let exact=await publish(await draft({title:'Exact website',qrUrl:'https://example.test/guest'}));
 assert.equal((await guest(parameters)).continuation,null,'a lower-priority Map link must not replace the selected generic invitation');
 assert.equal((await request('/api/billboards/'+exact.id+'/withdraw',{expectedRevision:exact.revision},a.headers)).status,200);
 assert.equal((await guest(parameters)).continuation.headline,'Bar Map');
 exact=await publish(await draft({title:'Exact Map',qrUrl:challengeMap}));
 assert.equal((await guest(parameters)).continuation.headline,'Exact Map');
 assert.equal((await guest({v:a.code,t:'bar-second'})).continuation.headline,'Bar Map');
 const qr=(await state()).game.joinQrImage;
 for(const settings of [{playbackMode:'full',showQr:false},{playbackMode:'clean',showQr:true},{playbackMode:'full',showQr:true,showVenuePromotions:false}]){
  await profile(settings);
  assert.equal((await guest(parameters)).continuation,null,JSON.stringify(settings));
  assert.equal((await guest({v:a.code,t:'bar-second'})).continuation.headline,'Bar Map','another screen keeps its own policy');
  if(settings.showQr===false||settings.playbackMode==='clean')assert.equal((await request(qr)).status,404);
 }
 await profile({playbackMode:'full',showQr:true,showVenuePromotions:true});
 assert.equal((await guest(parameters)).continuation.headline,'Exact Map');
});

test('scheduled, expired, and withdrawn invitations do not remain in event guest state',async t=>{
 const {app,request,a,draft,publish,guest}=await fixture(t),parameters={v:a.code,t:'bar'};
 await publish(await draft({title:'Future invitation',startsLocal:localTime(Date.now()+3600000,'UTC'),endsLocal:localTime(Date.now()+7200000,'UTC')}));
 assert.equal((await guest(parameters)).continuation,null);
 let current=await publish(await draft({title:'Current invitation'}));
 assert.equal((await guest(parameters)).continuation.headline,'Current invitation');
 app.db.run('UPDATE promotions SET ends_at=? WHERE id=(SELECT promotion_id FROM venue_billboards WHERE id=?)',Date.now()-1,current.id);
 assert.equal((await guest(parameters)).continuation,null);
 current=await publish(current);
 assert.equal((await guest(parameters)).continuation.headline,'Current invitation');
 assert.equal((await request('/api/billboards/'+current.id+'/withdraw',{expectedRevision:current.revision},a.headers)).status,200);
 assert.equal((await guest(parameters)).continuation,null);
});

test('a newer completed presentation does not invalidate the QR for an older event that the player still presents',async t=>{
 const {app,request,a,event,present,draft,publish,guest,state}=await fixture(t);
 await publish(await draft());
 const newer=(await request('/api/admin/games/whiskey-draft-demo',{},a.headers)).body;
 await present(newer.id);
 app.db.run('UPDATE event_presentations SET updated_at=? WHERE event_id=? AND venue_id=?',Date.now()+10,newer.id,a.venue);
 assert.equal((await state()).game.id,newer.id);
 assert.equal((await guest({v:a.code,t:'bar'},event.code)).continuation,null);
 assert.equal((await request('/api/games/'+newer.id+'/phase',{phase:'complete',expectedRevision:0},a.headers)).status,200);
 const resumed=await state();assert.equal(resumed.game.id,event.id);
 assert.equal((await request(resumed.game.joinQrImage)).status,200,'QR validation follows the same open/live selection as the player');
 assert.equal((await guest({v:a.code,t:'bar'},event.code)).continuation.url,venueMap);
 assert.equal((await guest({v:a.code,t:'bar'},newer.code)).continuation.url,venueMap,'the latest completed event keeps its retained context');
 assert.equal((await request('/api/games/'+newer.id+'/stop-presenting',{groupName:'Bar'},a.headers)).status,200);
 assert.equal((await guest({v:a.code,t:'bar'},newer.code)).continuation,null);
 assert.equal((await guest({v:a.code,t:'bar'},event.code)).continuation.url,venueMap);
});

test('revoked and unseated screens cannot supply an event Map continuation',async t=>{
 const {app,request,a,event,draft,publish,guest}=await fixture(t,{freeTvLimit:'1'});
 await publish(await draft({target:{type:'venue'}}));
 assert.equal((await guest({v:a.code,t:'bar'})).continuation.url,venueMap);
 assert.equal((await guest({v:a.code,t:'bar-second'})).continuation,null);
 assert.equal((await request('/game-qr/'+event.code+'/'+a.code+'.svg?t=bar-second')).status,404);
 app.db.run("UPDATE tvs SET revoked=1 WHERE id='bar'");
 assert.equal((await guest({v:a.code,t:'bar'})).continuation,null);
 assert.equal((await guest({v:a.code,t:'bar-second'})).continuation.url,venueMap,'the next nonrevoked TV receives the available seat consistently with the player API');
});
