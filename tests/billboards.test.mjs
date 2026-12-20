import test from 'node:test';
import assert from 'node:assert/strict';
import {createApplication,configuration} from '../apps/server/app.mjs';
import {hash} from '../apps/server/security.mjs';
import {localTime,scheduleTime,mapExperience} from '../apps/server/billboards.mjs';
import {normalizeMapDestination} from '../apps/web/shared/map-experience.mjs';

const mapVenueUrl='https://mixxmap.com/#area=fixture-area&place=fixture-place';
const mapChallengeUrl='https://www.mixxmap.com/#area=fixture-area&challenge=fixture-challenge';

test('Map experience metadata recognizes explicit venue and challenge fragments without inventing a destination',()=>{
 assert.deepEqual(mapExperience(mapVenueUrl),{type:'map-venue',label:'Explore on MIXX MAP'});
 assert.deepEqual(mapExperience(mapChallengeUrl),{type:'map-challenge',label:'Open challenge in MIXX MAP'});
 assert.equal(mapExperience('https://MIXXMAP.com/?utm_source=fixture#place=fixture-place&area=fixture-area').type,'map-venue');
 for(const value of [undefined,null,'','not a URL','https://example.test/#area=a&place=p','http://mixxmap.com/#area=a&place=p',
  'https://mixxmap.com/','https://mixxmap.com/?area=a&place=p','https://mixxmap.com/another-page#area=a&place=p',
  'https://mixxmap.com/#place=p','https://mixxmap.com/#area=&place=p','https://mixxmap.com/#area=a&place=',
  'https://mixxmap.com/#area=a&place=p&challenge=c','https://mixxmap.com/#area=a&area=b&place=p',
  'https://mixxmap.com/#area=a&place=p&place=q','https://mixxmap.com/#area=a&challenge=c&challenge=d',
  'https://mixxmap.com/#area=a&place=two%20words'])assert.equal(mapExperience(value),null,String(value));
});

test('Map normalization changes known hexadecimal route IDs without changing case-sensitive URL values',()=>{
 const upper='https://mixxmap.com/?clientToken=AbC%2BDeF#area=10270CBC-6186-54BC-A225-6C98C6653404&place=curated_8FA64EF9-FDC4-5464-A5DE-02AF912FD753&note=Keep%2BCase';
 assert.equal(normalizeMapDestination(upper),'https://mixxmap.com/?clientToken=AbC%2BDeF#area=10270cbc-6186-54bc-a225-6c98c6653404&place=curated_8fa64ef9-fdc4-5464-a5de-02af912fd753&note=Keep%2BCase');
 assert.equal(normalizeMapDestination('https://www.mixxmap.com/#area=District-A&challenge=F480C88B-06F7-543E-B081-2CC06A2E8E4C'),'https://www.mixxmap.com/#area=District-A&challenge=f480c88b-06f7-543e-b081-2cc06a2e8e4c');
 const sensitive='https://mixxmap.com/?Campaign=SummerABC#area=AreaCase&place=PlaceCase&source=ShareABC';
 assert.equal(normalizeMapDestination(sensitive),sensitive);
 assert.equal(normalizeMapDestination('https://example.test/#area=AreaCase&place=PlaceCase'),null);
});

async function fixture(t){
 const app=createApplication({config:configuration({NODE_ENV:'test',DB_PATH:':memory:',DEMO_MODE:'true',SIGNUPS_ENABLED:'true',APP_ORIGIN:'http://127.0.0.1',APP_SECRET:'billboard-disposable-fixture-secret-2026'})});
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));t.after(()=>app.close());const base='http://127.0.0.1:'+app.server.address().port;
 async function request(path,body,headers={},method=body===undefined?'GET':'POST'){
  const r=await fetch(base+path,{method,headers:{'Content-Type':'application/json',...headers},body:body===undefined?undefined:JSON.stringify(body),redirect:'manual'});
  return {status:r.status,body:(r.headers.get('content-type')||'').includes('json')?await r.json():await r.text(),cookie:r.headers.get('set-cookie')?.split(';')[0],location:r.headers.get('location'),type:r.headers.get('content-type'),cache:r.headers.get('cache-control')};
 }
 async function signup(email){const r=await request('/api/auth/signup',{name:'Owner',venueName:email,email,password:'billboard-fixture-password',timezone:'America/Chicago',type:'other'});assert.equal(r.status,201);const s=(await request('/api/session',undefined,{Cookie:r.cookie})).body;return {user:s.user.id,venue:s.venues[0].id,headers:{Cookie:r.cookie,'X-CSRF-Token':s.csrf,'X-Venue-Id':s.venues[0].id}};}
 const a=await signup('a@example.test'),b=await signup('b@example.test');
 for(const [id,venue,group] of [['bar',a.venue,'Bar'],['patio',a.venue,'Patio'],['other',b.venue,'Other']])app.db.run('INSERT INTO tvs(id,venue_id,name,group_name,token_hash,created_at) VALUES(?,?,?,?,?,?)',id,venue,id,group,hash('billboard-'+id),Date.now());
 const body={title:'A new discovery',description:'Ask our team for the story.',qrUrl:'https://example.test/event?detail='+('x'.repeat(200)),templateId:'tasting',target:{type:'group',groupName:'Bar'},startsLocal:localTime(Date.now()-60000,'America/Chicago'),endsLocal:localTime(Date.now()+86400000,'America/Chicago'),expectedRevision:0};
 const create=async(extra={},owner=a)=>{const id=crypto.randomUUID(),r=await request('/api/billboards/'+id,{...body,...extra},owner.headers);assert.equal(r.status,201,JSON.stringify(r.body));return r.body.billboard;};
 const publish=async(row,owner=a)=>{const r=await request('/api/billboards/'+row.id+'/publish',{expectedRevision:row.revision,...(mapExperience(row.qrUrl)?{destinationReviewed:true,reviewedQrUrl:row.qrUrl}:{})},owner.headers);assert.equal(r.status,200,JSON.stringify(r.body));return r.body.billboard;};
 const state=async(id='bar')=>{const r=await request('/api/player/state',undefined,{Authorization:'Bearer billboard-'+id});assert.equal(r.status,200);return r.body;};
 return {app,request,a,b,body,create,publish,state,base};
}

function assertMapFallback(response,venue='a@example.test'){
 assert.equal(response.status,200);
 assert.match(response.type,/^text\/html/);assert.equal(response.cache,'no-store');assert.equal(response.cookie,undefined);assert.equal(response.location,null);
 assert.match(response.body,/<h1 id="page-title">Keep exploring\.<\/h1>/);
 assert.ok(response.body.includes('<p id="venue-name" class="public-venue">'+venue+'</p>'));
 assert.match(response.body,/<a class="btn" id="discovery-link" href="https:\/\/mixxmap\.com\/" referrerpolicy="no-referrer">Browse MIXX Map<\/a>/);
 assert.doesNotMatch(response.body,/<script\b|<form\b|target=|LOCAL CHALLENGE|EXPLORE THIS VENUE|#area=|discovery-headline|discovery-description/);
 return response;
}

test('billboards save drafts separately, publish real scheduled state, rotate QR destinations and withdraw without earning money',async t=>{
 const {app,request,a,body,create,publish,state}=await fixture(t);let row=await create();
 assert.equal((await state()).billboard,null);assert.equal(app.db.get('SELECT COUNT(*) n FROM promotions').n,0);
 row=await publish(row);assert.equal(row.status,'published');assert.equal(row.revision,2);assert.equal(row.publishedRevision,2);
 const live=(await state()).billboard;assert.equal(live.title,body.title);assert.ok(live.qrImage.startsWith('data:image/svg+xml'));assert.ok(live.expiresAt<=Date.now()+15000);
 assert.equal((await state('patio')).billboard,null);assert.deepEqual((await state('patio')).promotions,[],'billboards cannot leak through the legacy promotion feed');assert.equal((await state('other')).billboard,null);
 const code=app.db.get('SELECT qr_code FROM venue_billboards WHERE id=?',row.id).qr_code;
 const link=await request('/b/'+code);assert.equal(link.status,302);assert.equal(link.location,body.qrUrl);
 const edited=await request('/api/billboards/'+row.id,{...body,title:'Saved but not published',qrUrl:'https://example.test/next',expectedRevision:row.revision},a.headers);assert.equal(edited.status,200);row=edited.body.billboard;
 assert.equal((await state()).billboard.title,body.title);assert.equal((await request('/b/'+code)).location,body.qrUrl);
 assert.equal((await request('/api/billboards/'+row.id+'/publish',{expectedRevision:2},a.headers)).status,409);
 row=await publish(row);assert.equal((await state()).billboard.title,'Saved but not published');assert.equal((await request('/b/'+code)).status,404);
 const currentCode=app.db.get('SELECT qr_code FROM venue_billboards WHERE id=?',row.id).qr_code;
 assert.equal((await request('/b/'+currentCode)).location,'https://example.test/next');
 assert.equal((await request('/api/billboards/'+row.id+'/withdraw',{expectedRevision:row.revision},a.headers)).status,200);
 assert.equal((await state()).billboard,null);assert.equal((await request('/b/'+currentCode)).status,404);
 assert.equal(app.db.get('SELECT COUNT(*) n FROM promotions').n,1,'updates reuse the existing promotion');
 for(const table of ['scans','ledger','orders','events'])assert.equal(app.db.get('SELECT COUNT(*) n FROM '+table).n,0,'no fabricated '+table);
});

test('player Map metadata and short QR redirects follow the published snapshot through draft changes',async t=>{
 const {app,request,a,body,create,publish,state}=await fixture(t);
 let row=await create({qrUrl:mapVenueUrl});
 assert.equal((await state()).billboard,null);
 row=await publish(row);
 const oldCode=app.db.get('SELECT qr_code FROM venue_billboards WHERE id=?',row.id).qr_code;
 const live=(await state()).billboard;
 assert.deepEqual(live.experience,{type:'map-venue',label:'Explore on MIXX MAP'});
 assert.ok(live.qrImage.startsWith('data:image/svg+xml'));
 assert.equal((await request('/b/'+oldCode)).location,mapVenueUrl);
 assert.equal((await state('patio')).billboard,null);
 const edited=await request('/api/billboards/'+row.id,{...body,qrUrl:mapChallengeUrl,expectedRevision:row.revision},a.headers);
 assert.equal(edited.status,200);row=edited.body.billboard;
 assert.equal((await state()).billboard.experience.type,'map-venue','a saved draft cannot relabel the live destination');
 assert.equal((await request('/b/'+oldCode)).location,mapVenueUrl);
 row=await publish(row);
 assert.deepEqual((await state()).billboard.experience,{type:'map-challenge',label:'Open challenge in MIXX MAP'});
 assertMapFallback(await request('/b/'+oldCode));
 const newCode=app.db.get('SELECT qr_code FROM venue_billboards WHERE id=?',row.id).qr_code;
 assert.equal((await request('/b/'+newCode)).location,mapChallengeUrl,'the Map fragment remains intact on the short-link redirect');
 for(const table of ['scans','events','orders','ledger'])assert.equal(app.db.get('SELECT COUNT(*) n FROM '+table).n,0,'Map link reads do not fabricate '+table);
});

test('screen targets remain exact within a group and draft target changes do not retarget a publication',async t=>{
 const {app,request,a,body,create,publish,state}=await fixture(t);
 app.db.run('INSERT INTO tvs(id,venue_id,name,group_name,token_hash,created_at) VALUES(?,?,?,?,?,?)','bar-side',a.venue,'Other Bar TV','Bar',hash('billboard-bar-side'),Date.now());
 const choices=(await request('/api/billboards',undefined,a.headers)).body;
 assert.deepEqual(choices.screens.map(s=>s.id).sort(),['bar','bar-side','patio']);
 assert.ok(choices.screens.every(s=>typeof s.name==='string'&&typeof s.groupName==='string'));
 await publish(await create({title:'Venue invitation',target:{type:'venue'}}));
 await publish(await create({title:'Group invitation'}));
 let row=await publish(await create({title:'One screen invitation',target:{type:'screen',tvId:'bar'},qrUrl:mapVenueUrl}));
 assert.deepEqual(row.target,{type:'screen',tvId:'bar'});assert.deepEqual(row.published.target,row.target);
 assert.equal((await state()).billboard.title,'One screen invitation');
 assert.equal((await state('bar-side')).billboard.title,'Group invitation');
 assert.equal((await state('patio')).billboard.title,'Venue invitation');
 assert.equal((await state('other')).billboard,null);
 app.db.run("UPDATE tvs SET group_name='Moved' WHERE id='bar'");
 assert.equal((await state()).billboard.title,'One screen invitation','a screen invitation follows the actual TV, not its group name');
 app.db.run("UPDATE tvs SET group_name='Bar' WHERE id='bar'");
 const code=app.db.get('SELECT qr_code FROM venue_billboards WHERE id=?',row.id).qr_code;
 const edited=await request('/api/billboards/'+row.id,{...body,title:'Patio draft',target:{type:'screen',tvId:'patio'},qrUrl:mapChallengeUrl,expectedRevision:row.revision},a.headers);
 assert.equal(edited.status,200);row=edited.body.billboard;
 assert.deepEqual(row.target,{type:'screen',tvId:'patio'});assert.deepEqual(row.published.target,{type:'screen',tvId:'bar'});
 assert.equal((await state()).billboard.title,'One screen invitation');
 assert.equal((await state('patio')).billboard.title,'Venue invitation');
 assert.equal((await request('/b/'+code)).location,mapVenueUrl);
 row=await publish(row);
 assert.equal((await state()).billboard.title,'Group invitation');
 assert.equal((await state('patio')).billboard.title,'Patio draft');
 assertMapFallback(await request('/b/'+code));
 app.db.run("UPDATE tvs SET revoked=1 WHERE id='patio'");
 assert.equal((await request('/api/billboards/'+row.id+'/publish',{expectedRevision:row.revision,destinationReviewed:true,reviewedQrUrl:row.qrUrl},a.headers)).status,400);
});

test('invitation saves require an explicit target in this venue instead of silently selecting every screen',async t=>{
 const {app,request,a,body}=await fixture(t);
 for(const target of [undefined,{}, {type:'screen',tvId:'other'}, {type:'screen',tvId:'missing'}, {type:'group',groupName:''}]){
  const response=await request('/api/billboards/'+crypto.randomUUID(),{...body,target},a.headers);
  assert.equal(response.status,400,JSON.stringify(target));
 }
 app.db.run("UPDATE tvs SET revoked=1 WHERE id='bar'");
 assert.equal((await request('/api/billboards/'+crypto.randomUUID(),{...body,target:{type:'screen',tvId:'bar'}},a.headers)).status,400);
 assert.equal(app.db.get('SELECT COUNT(*) n FROM venue_billboards').n,0);
});

test('Map publication requires operator review of the exact saved canonical destination and a URL edit invalidates it',async t=>{
 const {app,request,a,body,create,state}=await fixture(t);
 const upper='https://mixxmap.com/#area=10270CBC-6186-54BC-A225-6C98C6653404&place=curated_8FA64EF9-FDC4-5464-A5DE-02AF912FD753';
 let row=await create({qrUrl:upper});const canonical=normalizeMapDestination(upper);
 assert.equal(row.qrUrl,canonical);
 const publishPath='/api/billboards/'+row.id+'/publish';
 for(const confirmation of [{},{destinationReviewed:true},{reviewedQrUrl:canonical},{destinationReviewed:false,reviewedQrUrl:canonical},{destinationReviewed:true,reviewedQrUrl:upper}]){
  assert.equal((await request(publishPath,{expectedRevision:row.revision,...confirmation},a.headers)).status,400);
 }
 assert.equal(app.db.get('SELECT COUNT(*) n FROM promotions').n,0);
 const approved=await request(publishPath,{expectedRevision:row.revision,destinationReviewed:true,reviewedQrUrl:canonical},a.headers);
 assert.equal(approved.status,200);row=approved.body.billboard;
 assert.equal(row.published.destinationReview.source,'operator');assert.ok(Number.isSafeInteger(row.published.destinationReview.reviewedAt));
 assert.equal(row.published.qrUrl,canonical);
 const edited=await request('/api/billboards/'+row.id,{...body,qrUrl:mapChallengeUrl,expectedRevision:row.revision},a.headers);
 assert.equal(edited.status,200);row=edited.body.billboard;
 assert.equal((await request(publishPath,{expectedRevision:row.revision,destinationReviewed:true,reviewedQrUrl:canonical},a.headers)).status,400);
 assert.equal((await state()).billboard.experience.type,'map-venue');
 assert.equal((await request(publishPath,{expectedRevision:row.revision,destinationReviewed:true,reviewedQrUrl:row.qrUrl},a.headers)).status,200);
 assert.equal((await state()).billboard.experience.type,'map-challenge');
});

test('malformed Map routes are rejected on save while existing published URLs stay unchanged until republished',async t=>{
 const {app,request,a,body,create,publish,state}=await fixture(t);
 for(const qrUrl of ['https://mixxmap.com/','https://mixxmap.com/?area=a&place=p','https://mixxmap.com/other#area=a&place=p','https://mixxmap.com:8443/#area=a&place=p','https://mixxmap.com/#area=a&place=p&challenge=c','https://mixxmap.com/#area=a&area=b&place=p','https://mixxmap.com/#area=a&place=two%20words']){
  assert.equal((await request('/api/billboards/'+crypto.randomUUID(),{...body,qrUrl},a.headers)).status,400,qrUrl);
 }
 let row=await publish(await create());
 const original='https://mixxmap.com/#area=10270CBC-6186-54BC-A225-6C98C6653404&place=curated_8FA64EF9-FDC4-5464-A5DE-02AF912FD753';
 const legacy={title:row.title,description:row.description,qrUrl:original,groupName:'Bar',startsAt:row.startsAt,endsAt:row.endsAt};
 app.db.run('UPDATE venue_billboards SET qr_url=?,published_json=? WHERE id=?',original,JSON.stringify(legacy),row.id);
 const code=app.db.get('SELECT qr_code FROM venue_billboards WHERE id=?',row.id).qr_code;
 assert.equal((await request('/b/'+code)).location,original);
 assert.equal((await state()).billboard.experience.type,'map-venue');
 assert.equal((await state('patio')).billboard,null);
 const existing=(await request('/api/billboards',undefined,a.headers)).body.billboards[0];
 assert.deepEqual(existing.target,{type:'group',groupName:'Bar'});assert.deepEqual(existing.published.target,existing.target);
 const saved=await request('/api/billboards/'+row.id,{...body,qrUrl:original,target:{type:'screen',tvId:'patio'},expectedRevision:row.revision},a.headers);
 assert.equal(saved.status,200);assert.equal(saved.body.billboard.qrUrl,normalizeMapDestination(original));
 assert.equal((await request('/b/'+code)).location,original,'saving a canonical draft does not rewrite the published redirect');
 assert.equal((await state()).billboard.experience.type,'map-venue');assert.equal((await state('patio')).billboard,null);
});

test('draft, publish and withdrawal enforce venue ownership, roles, CSRF, revision and valid group selection',async t=>{
 const {app,request,a,b,body,create}=await fixture(t),row=await create(),path='/api/billboards/'+row.id;
 assert.equal((await request('/api/billboards')).status,401);
 for(const suffix of ['', '/publish','/withdraw'])assert.equal((await request(path+suffix,{...body,expectedRevision:row.revision},b.headers)).status,404);
 assert.equal((await request(path,{...body,expectedRevision:row.revision},{...a.headers,'X-CSRF-Token':''})).status,403);
 assert.equal((await request('/api/billboards/'+crypto.randomUUID(),{...body,target:{type:'group',groupName:'Other'}},a.headers)).status,400);
 app.db.run("INSERT INTO members VALUES(?,?,'viewer')",a.venue,b.user);const viewer={...b.headers,'X-Venue-Id':a.venue};
 assert.equal((await request('/api/billboards',undefined,viewer)).body.canEdit,false);
 assert.equal((await request(path+'/publish',{expectedRevision:row.revision},viewer)).status,403);
 app.db.run("UPDATE members SET role='manager' WHERE venue_id=? AND user_id=?",a.venue,b.user);
 assert.equal((await request(path+'/publish',{expectedRevision:row.revision},viewer)).status,200);
 assert.equal((await request(path,{...body,expectedRevision:row.revision},a.headers)).status,409);
 assert.equal((await request(path+'/withdraw',{expectedRevision:row.revision},a.headers)).status,409);
 const promotion=app.db.get('SELECT promotion_id FROM venue_billboards WHERE id=?',row.id).promotion_id;
 assert.equal((await request('/api/promotions/'+promotion,{},a.headers,'DELETE')).status,409,'legacy stop cannot bypass billboard revision checks');
 app.db.run("UPDATE tvs SET revoked=1 WHERE id='bar'");assert.equal((await request('/api/player/state',undefined,{Authorization:'Bearer billboard-bar'})).status,401);
});

test('player eligibility honors time windows, group priority, Clean Screen, QR-off and promotion preferences',async t=>{
 const {app,request,a,create,publish,state}=await fixture(t);
 const group=await publish(await create({title:'Group selection',qrUrl:mapVenueUrl}));
 await publish(await create({title:'Whole venue',target:{type:'venue'}}));
 assert.equal((await state()).billboard.title,'Group selection');assert.equal((await state()).billboard.experience.type,'map-venue');assert.equal((await state('patio')).billboard.title,'Whole venue');
 const future=await publish(await create({title:'Future',startsLocal:localTime(Date.now()+3600000,'America/Chicago'),endsLocal:localTime(Date.now()+7200000,'America/Chicago')}));assert.equal(future.status,'scheduled');assert.equal((await state()).billboard.title,'Group selection');
 let profile=await request('/api/saved-mixxes',{name:'Billboard policy',mix:{mode:'single',worlds:{golf:'normal'},subcategories:{},minutes:180,seed:1},playbackMode:'no-ads',showQr:false},a.headers);assert.equal(profile.status,201);
 await request('/api/tvs/bar/profile',{savedMixxId:profile.body.id},a.headers);
 assert.equal((await state()).billboard.title,'Group selection','No Ads retains own venue promotions');assert.equal((await state()).billboard.qrImage,undefined);assert.equal((await state()).billboard.experience.type,'map-venue','classification never overrides QR-off settings');
 app.db.run("UPDATE saved_mixxes SET show_venue_promotions=0 WHERE id=?",profile.body.id);assert.equal((await state()).billboard,null);
 app.db.run("UPDATE saved_mixxes SET show_venue_promotions=1,show_qr=1,playback_mode='clean' WHERE id=?",profile.body.id);assert.equal((await state()).billboard,null);
 app.db.run("UPDATE saved_mixxes SET playback_mode='full' WHERE id=?",profile.body.id);
 const oldCode=app.db.get('SELECT qr_code FROM venue_billboards WHERE id=?',group.id).qr_code;
 app.db.run('UPDATE promotions SET ends_at=? WHERE id=(SELECT promotion_id FROM venue_billboards WHERE id=?)',Date.now()-1,group.id);
 assert.equal((await state()).billboard.title,'Whole venue');assert.equal((await state()).billboard.experience,null);assertMapFallback(await request('/b/'+oldCode));
 app.db.run("UPDATE tvs SET group_name='Changed' WHERE id='bar'");assert.equal((await state()).billboard.title,'Whole venue');
 assert.equal((await request('/api/billboards/'+group.id+'/publish',{expectedRevision:group.revision},a.headers)).status,400,'removed TV group must be reviewed');
});

test('publication and audit commit together; concurrent stale publications have one winner',async t=>{
 const {app,request,a,create}=await fixture(t),row=await create(),path='/api/billboards/'+row.id+'/publish';
 app.db.raw.exec("CREATE TRIGGER reject_billboard_publish BEFORE INSERT ON audit WHEN NEW.action='billboard.published' BEGIN SELECT RAISE(ABORT,'billboard rollback probe'); END;");
 assert.equal((await request(path,{expectedRevision:1},a.headers)).status,500);
 assert.equal(app.db.get('SELECT COUNT(*) n FROM promotions').n,0);assert.equal(app.db.get('SELECT revision FROM venue_billboards WHERE id=?',row.id).revision,1);
 app.db.raw.exec('DROP TRIGGER reject_billboard_publish');
 const results=await Promise.all([request(path,{expectedRevision:1},a.headers),request(path,{expectedRevision:1},a.headers)]);assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
 assert.equal(app.db.get('SELECT COUNT(*) n FROM promotions').n,1);assert.equal(app.db.get("SELECT COUNT(*) n FROM audit WHERE action='billboard.published'").n,1);
});

test('named venue time zones reject ambiguous/missing wall times and preserve valid schedule instants',()=>{
 assert.equal(scheduleTime('2026-07-01T12:00','America/Chicago'),Date.parse('2026-07-01T17:00:00Z'));
 assert.equal(scheduleTime('2026-12-01T12:00','America/Chicago'),Date.parse('2026-12-01T18:00:00Z'));
 assert.equal(scheduleTime('2026-07-01T12:00','Asia/Kathmandu'),Date.parse('2026-07-01T06:15:00Z'));
 for(const value of ['2026-03-08T02:30','2026-11-01T01:30','2026-02-30T12:00','2026-01-01T24:30'])assert.throws(()=>scheduleTime(value,'America/Chicago'),e=>e.status===400);
});

test('invalid destinations/schedules cannot publish and only declared billboard assets are public',async t=>{
 const {request,a,body,create,publish}=await fixture(t);
 for(const qrUrl of ['javascript:alert(1)','data:text/html,x','http://example.test','https://user:secret@example.test'])assert.equal((await request('/api/billboards/'+crypto.randomUUID(),{...body,qrUrl},a.headers)).status,400);
 const expired=await create({startsLocal:'2020-01-01T12:00',endsLocal:'2020-01-02T12:00'});assert.equal((await request('/api/billboards/'+expired.id+'/publish',{expectedRevision:1},a.headers)).status,400);
 const blank=await publish(await create({qrUrl:''}));assert.equal(blank.published.qrUrl,'');
 for(const path of ['/billboards.mjs','/player/billboards.mjs']){const r=await request(path);assert.equal(r.status,200);assert.match(r.type,/javascript/);}
 for(const path of ['/billboards.css','/player/billboards.css']){const r=await request(path);assert.equal(r.status,200);assert.match(r.type,/text\/css/);}
 assert.equal((await request('/apps/server/billboards.mjs')).status,404);
});


test('game presentation suppresses a published billboard only on the selected TVs and stopping restores it',async t=>{
 const {app,request,a,create,publish,state}=await fixture(t);await publish(await create({target:{type:'venue'},qrUrl:mapVenueUrl}));
 app.db.run("UPDATE users SET platform_role='admin' WHERE id=?",a.user);
 const game=await request('/api/admin/games/proof-trials-demo',{},a.headers);assert.equal(game.status,201);
 assert.equal((await request('/api/games/'+game.body.id+'/present',{groupName:'Bar'},a.headers)).status,200);
 const presented=await state();assert.equal(presented.game.id,game.body.id);assert.equal(presented.billboard,null);
 assert.equal((await state('patio')).billboard.title,'A new discovery');
 assert.equal((await request('/api/games/'+game.body.id+'/stop-presenting',{groupName:'Bar'},a.headers)).status,200);
 assert.equal((await state()).game,null);assert.equal((await state()).billboard.title,'A new discovery');assert.equal((await state()).billboard.experience.type,'map-venue');
});

test('the same published Map code moves from a direct redirect to generic discovery at its exact expiry',async t=>{
 const {app,request,a,create,publish}=await fixture(t);
 const venue='Room & <Tonight> "Special"';
 app.db.run('UPDATE venues SET name=? WHERE id=?',venue,a.venue);
 const row=await publish(await create({title:'Only tonight headline',description:'Only tonight message.',qrUrl:mapVenueUrl}));
 const code=app.db.get('SELECT qr_code FROM venue_billboards WHERE id=?',row.id).qr_code;
 t.mock.timers.enable({apis:['Date'],now:Date.now()});
 t.mock.timers.setTime(row.endsAt-1);
 const active=await request('/b/'+code);assert.equal(active.status,302);assert.equal(active.location,mapVenueUrl);assert.equal(active.cache,'no-store');
 t.mock.timers.setTime(row.endsAt);
 for(let attempt=0;attempt<2;attempt++){
  const fallback=assertMapFallback(await request('/b/'+code),'Room &amp; &lt;Tonight&gt; &quot;Special&quot;');
  assert.ok(!fallback.body.includes(row.title));assert.ok(!fallback.body.includes(row.description));assert.ok(!fallback.body.includes(mapVenueUrl));
 }
 assert.equal(app.db.get('SELECT COUNT(*) n FROM billboard_map_fallbacks').n,0,'reading an expired current publication does not create history');
 for(const table of ['scans','orders','ledger','events','qr_links'])assert.equal(app.db.get('SELECT COUNT(*) n FROM '+table).n,0,'Map fallback reads do not create '+table);
});

test('withdrawal and replacement remember only the published Map code and never retarget a retired invitation',async t=>{
 const {app,request,a,b,body,create,publish}=await fixture(t);
 let row=await publish(await create({title:'Original invitation',description:'Original published message.',qrUrl:mapVenueUrl}));
 const original=app.db.get('SELECT qr_code FROM venue_billboards WHERE id=?',row.id).qr_code;
 const edited=await request('/api/billboards/'+row.id,{...body,title:'Unpublished replacement',description:'Private draft message.',qrUrl:'https://example.test/next',expectedRevision:row.revision},a.headers);
 assert.equal(edited.status,200);row=edited.body.billboard;
 assert.equal(app.db.get('SELECT COUNT(*) n FROM billboard_map_fallbacks').n,0,'saving a draft does not retire its current publication');
 assert.equal((await request('/b/'+original)).location,mapVenueUrl);
 const withdrawn=await request('/api/billboards/'+row.id+'/withdraw',{expectedRevision:row.revision},a.headers);
 assert.equal(withdrawn.status,200);row=withdrawn.body.billboard;
 assert.equal(app.db.get('SELECT qr_code FROM venue_billboards WHERE id=?',row.id).qr_code,null);
 const remembered=app.db.get('SELECT * FROM billboard_map_fallbacks WHERE code=?',original);
 assert.equal(remembered.venue_id,a.venue);assert.ok(Number.isSafeInteger(remembered.created_at));
 assert.deepEqual(Object.keys(remembered).sort(),['code','created_at','venue_id']);
 const fallback=assertMapFallback(await request('/b/'+original));
 for(const copy of ['Original invitation','Original published message.','Unpublished replacement','Private draft message.'])assert.ok(!fallback.body.includes(copy));
 row=await publish(row);
 const external=app.db.get('SELECT qr_code FROM venue_billboards WHERE id=?',row.id).qr_code;
 assert.equal((await request('/b/'+external)).location,'https://example.test/next');assertMapFallback(await request('/b/'+original));
 const other=await publish(await create({title:'Other room',qrUrl:mapChallengeUrl,target:{type:'venue'}},b),b);
 const otherCode=app.db.get('SELECT qr_code FROM venue_billboards WHERE id=?',other.id).qr_code;
 assert.equal((await request('/b/'+otherCode)).location,mapChallengeUrl);
 assertMapFallback(await request('/b/'+original));
 assert.equal((await request('/api/public/link/'+original)).status,404,'retired Map codes are not commerce QR context');
 assert.equal((await request('/api/public/scans',{code:original,age21:true,consent:true})).status,404);
 assert.equal(app.db.get('SELECT COUNT(*) n FROM billboard_map_fallbacks').n,1);
 for(const table of ['scans','orders','ledger','events','qr_links'])assert.equal(app.db.get('SELECT COUNT(*) n FROM '+table).n,0,'retired Map links do not create '+table);
});

test('scheduled, unknown, draft-only and inactive non-Map codes retain their unavailable contract',async t=>{
 const {app,request,a,body,create,publish}=await fixture(t);
 const draft=await create({qrUrl:mapVenueUrl});assert.equal(app.db.get('SELECT qr_code FROM venue_billboards WHERE id=?',draft.id).qr_code,null);
 for(const path of ['/b/unknown-fixture-code','/b/'+draft.id,'/b/bad%20code','/b/'])assert.equal((await request(path)).status,404,path);
 const future=await publish(await create({qrUrl:mapVenueUrl,startsLocal:localTime(Date.now()+3600000,'America/Chicago'),endsLocal:localTime(Date.now()+7200000,'America/Chicago')}));
 const futureCode=app.db.get('SELECT qr_code FROM venue_billboards WHERE id=?',future.id).qr_code;
 assert.equal((await request('/b/'+futureCode)).status,404,'future publication does not expose its venue or copy early');
 let external=await publish(await create());
 const externalCode=app.db.get('SELECT qr_code FROM venue_billboards WHERE id=?',external.id).qr_code;
 const edited=await request('/api/billboards/'+external.id,{...body,qrUrl:mapChallengeUrl,expectedRevision:external.revision},a.headers);
 assert.equal(edited.status,200);external=edited.body.billboard;
 assert.equal((await request('/api/billboards/'+external.id+'/withdraw',{expectedRevision:external.revision},a.headers)).status,200);
 assert.equal((await request('/b/'+externalCode)).status,404,'a Map draft cannot turn a previously published external link into discovery');
 const expired=await publish(await create());
 const expiredCode=app.db.get('SELECT qr_code FROM venue_billboards WHERE id=?',expired.id).qr_code;
 app.db.run('UPDATE promotions SET ends_at=? WHERE id=(SELECT promotion_id FROM venue_billboards WHERE id=?)',Date.now()-1,expired.id);
 assert.equal((await request('/b/'+expiredCode)).status,404);
 assert.equal(app.db.get('SELECT COUNT(*) n FROM billboard_map_fallbacks').n,0);
});

test('retiring a Map code rolls back with a failed withdrawal or replacement audit',async t=>{
 const {app,request,a,create,publish}=await fixture(t);
 const row=await publish(await create({qrUrl:mapVenueUrl}));
 const before=app.db.get('SELECT qr_code,revision FROM venue_billboards WHERE id=?',row.id);
 app.db.raw.exec("CREATE TRIGGER reject_map_retirement BEFORE INSERT ON audit WHEN NEW.action IN ('billboard.published','billboard.withdrawn') BEGIN SELECT RAISE(ABORT,'Map retirement rollback fixture'); END;");
 for(const action of ['withdraw','publish']){
  const result=await request('/api/billboards/'+row.id+'/'+action,{expectedRevision:row.revision,destinationReviewed:true,reviewedQrUrl:row.qrUrl},a.headers);
  assert.equal(result.status,500);
  assert.equal(app.db.get('SELECT COUNT(*) n FROM billboard_map_fallbacks').n,0);
  assert.deepEqual(app.db.get('SELECT qr_code,revision FROM venue_billboards WHERE id=?',row.id),before);
  assert.equal((await request('/b/'+before.qr_code)).location,mapVenueUrl);
 }
 app.db.raw.exec('DROP TRIGGER reject_map_retirement');
 await publish(row);
 assertMapFallback(await request('/b/'+before.qr_code));
 assert.equal(app.db.get('SELECT COUNT(*) n FROM billboard_map_fallbacks').n,1);
});
