import test from 'node:test';
import assert from 'node:assert/strict';
import {createApplication,configuration} from '../apps/server/app.mjs';
import {hash} from '../apps/server/security.mjs';
import {localTime,mapExperience} from '../apps/server/billboards.mjs';

const MAP='https://mixxmap.com/#area=FixtureArea&place=FixtureVenue';
const CHALLENGE='https://mixxmap.com/#area=FixtureArea&challenge=FixtureChallenge';
const BROWSE={type:'map-browse',url:'https://mixxmap.com/',label:'Browse MIXX Map'};

async function fixture(t,{commerceUrl='',freeTvLimit='5'}={}){
 const app=createApplication({config:configuration({NODE_ENV:'test',DB_PATH:':memory:',DEMO_MODE:'true',SIGNUPS_ENABLED:'true',FREE_TV_LIMIT:freeTvLimit,APP_ORIGIN:'http://127.0.0.1',COMMERCE_URL:commerceUrl,APP_SECRET:'public-discovery-disposable-fixture-2026'})});
 await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));t.after(()=>app.close());
 const origin='http://127.0.0.1:'+app.server.address().port;
 async function request(path,body,headers={}){
  const response=await fetch(origin+path,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',...headers},body:body===undefined?undefined:JSON.stringify(body),redirect:'manual'});
  return {status:response.status,body:(response.headers.get('content-type')||'').includes('json')?await response.json():await response.text(),cookie:response.headers.get('set-cookie')?.split(';')[0]||null};
 }
 async function signup(label){
  const signed=await request('/api/auth/signup',{name:label,venueName:label+' venue',email:label+'@example.test',password:'public-discovery-fixture-password',timezone:'UTC',type:'other'});assert.equal(signed.status,201);
  const session=(await request('/api/session',undefined,{Cookie:signed.cookie})).body,venue=session.venues[0].id;
  return {venue,code:app.db.get('SELECT qr_code FROM venues WHERE id=?',venue).qr_code,headers:{Cookie:signed.cookie,'X-Venue-Id':venue,'X-CSRF-Token':session.csrf}};
 }
 const a=await signup('alpha'),b=await signup('beta'),stamp=Date.now(),expires=stamp+3600000;
 app.db.run('INSERT INTO content(id,title,worlds,duration,provider,asset_id,created_at) VALUES(?,?,?,?,?,?,?)','fixture-film','Fixture film','["golf"]',30,'demo','sample',stamp);
 for(const [index,[id,venue]] of [['main',a.venue],['side',a.venue],['other',b.venue]].entries()){
  app.db.run('INSERT INTO tvs(id,venue_id,name,group_name,token_hash,created_at) VALUES(?,?,?,?,?,?)',id,venue,id,'Room',hash('discovery-'+id),stamp+index);
  app.db.run('INSERT INTO manifests VALUES(?,?,?,?,?)','manifest-'+id,id,'{}',expires,stamp);
  app.db.run('INSERT INTO qr_links VALUES(?,?,?,?,?,?,?)','qr-'+id,venue,id,'fixture-film',null,'manifest-'+id,expires);
 }
 const body={title:'Explore the local venue',description:'A public invitation.',qrUrl:MAP,target:{type:'screen',tvId:'main'},startsLocal:localTime(stamp-60000,'UTC'),endsLocal:localTime(stamp+86400000,'UTC'),expectedRevision:0};
 async function draft(extra={},owner=a){const result=await request('/api/billboards/'+crypto.randomUUID(),{...body,...extra},owner.headers);assert.equal(result.status,201,JSON.stringify(result.body));return result.body.billboard;}
 async function publish(row,owner=a){const result=await request('/api/billboards/'+row.id+'/publish',{expectedRevision:row.revision,...(mapExperience(row.qrUrl)?{destinationReviewed:true,reviewedQrUrl:row.qrUrl}:{})},owner.headers);assert.equal(result.status,200,JSON.stringify(result.body));return result.body.billboard;}
 async function view(code='qr-main'){const result=await request('/api/public/link/'+code);assert.equal(result.status,200,JSON.stringify(result.body));assert.equal(result.cookie,null);return result.body;}
 async function profile(settings){
  const saved=await request('/api/saved-mixxes',{name:'Discovery policy',mix:{mode:'single',worlds:{golf:'normal'},subcategories:{},minutes:30,seed:1},...settings},a.headers);assert.equal(saved.status,201);
  assert.equal((await request('/api/tvs/main/profile',{savedMixxId:saved.body.id},a.headers)).status,200);
 }
 const counts=()=>Object.fromEntries(['scans','events','orders','ledger','game_participants','game_participant_credentials','sessions','audit'].map(table=>[table,app.db.get('SELECT COUNT(*) n FROM '+table).n]));
 return {app,request,a,b,body,draft,publish,view,profile,counts};
}

test('public content and venue QR pages offer honest Map browsing without creating attribution or identity',async t=>{
 const {app,request,a,view,counts}=await fixture(t),before=counts();
 const page=await view();assert.equal(page.venueName,'alpha venue');assert.equal(page.shopReady,false);assert.equal(page.requiresAdultConfirmation,true);
 assert.ok(Number.isSafeInteger(page.serverTime));assert.deepEqual(page.discovery,BROWSE);
 assert.deepEqual((await view(a.code)).discovery,BROWSE);assert.equal((await request('/r/qr-main')).status,200);
 assert.deepEqual(counts(),before);
 assert.equal((await request('/api/public/link/missing')).status,404);
 app.db.run('UPDATE qr_links SET expires_at=? WHERE code=?',Date.now()-1,'qr-main');
 assert.equal((await request('/api/public/link/qr-main')).status,404);
});

test('public discovery uses the QR screen and published snapshot, with no inferred venue-only screen or lower-priority Map',async t=>{
 const {app,request,a,b,body,draft,publish,view,counts}=await fixture(t);
 let exact=await publish(await draft());
 assert.deepEqual((await view('qr-side')).discovery,BROWSE,'the same group does not make a screen-specific invitation shared');
 await publish(await draft({title:'Room invitation',description:'Choose an experience for this room.',target:{type:'group',groupName:'Room'}}));
 await publish(await draft({title:'Other venue invitation',description:'Explore the second venue.',target:{type:'screen',tvId:'other'}},b),b);
 const current=await view();assert.equal(current.discovery.url,MAP);assert.equal(current.discovery.headline,body.title);
 assert.equal(current.discovery.description,body.description);
 assert.equal(current.discovery.label,'Explore this venue on MIXX Map');
 assert.ok(current.discovery.expiresAt>current.serverTime&&current.discovery.expiresAt<=current.serverTime+15000);
 const side=await view('qr-side');assert.equal(side.discovery.headline,'Room invitation');assert.equal(side.discovery.description,'Choose an experience for this room.');
 const other=await view('qr-other');assert.equal(other.discovery.headline,'Other venue invitation');assert.equal(other.discovery.description,'Explore the second venue.');
 assert.deepEqual((await view(a.code)).discovery,BROWSE,'a venue QR never guesses a screen policy or destination');
 const edited=await request('/api/billboards/'+exact.id,{...body,title:'Choose your next challenge',description:'Try the new local challenge at your own pace.',qrUrl:CHALLENGE,expectedRevision:exact.revision},a.headers);assert.equal(edited.status,200);
 const beforePublish=await view();assert.equal(beforePublish.discovery.url,MAP,'saving a draft does not change the public destination');
 assert.equal(beforePublish.discovery.headline,body.title);assert.equal(beforePublish.discovery.description,body.description,'draft message edits do not appear on the public page');
 exact=await publish(edited.body.billboard);
 const published=await view();assert.equal(published.discovery.type,'map-challenge');assert.equal(published.discovery.label,'Open this challenge on MIXX Map');
 assert.equal(published.discovery.headline,'Choose your next challenge');assert.equal(published.discovery.description,'Try the new local challenge at your own pace.');
 const before=counts();await view();await view();assert.deepEqual(counts(),before,'exact Map reads also create no scan or identity records');
 const qrExpiry=Date.now()+10000;app.db.run('UPDATE qr_links SET expires_at=? WHERE code=?',qrExpiry,'qr-main');
 assert.ok((await view()).discovery.expiresAt<=qrExpiry,'the exact lease cannot outlive its QR context');
 const website=await request('/api/billboards/'+exact.id,{...body,qrUrl:'https://example.test/guest',expectedRevision:exact.revision},a.headers);assert.equal(website.status,200);
 await publish(website.body.billboard);assert.deepEqual((await view()).discovery,BROWSE,'do not substitute a lower-priority Map for the selected non-Map invitation');
});

test('public discovery falls back when invitations are scheduled, expired, withdrawn or disabled by screen policy',async t=>{
 const {app,request,a,draft,publish,view,profile}=await fixture(t);
 await publish(await draft({startsLocal:localTime(Date.now()+3600000,'UTC'),endsLocal:localTime(Date.now()+7200000,'UTC')}));
 assert.deepEqual((await view()).discovery,BROWSE);
 let current=await publish(await draft());assert.equal((await view()).discovery.url,MAP);
 for(const settings of [{playbackMode:'full',showQr:false},{playbackMode:'clean',showQr:true},{playbackMode:'full',showQr:true,showVenuePromotions:false}]){
  await profile(settings);assert.deepEqual((await view()).discovery,BROWSE,JSON.stringify(settings));
 }
 await profile({playbackMode:'full',showQr:true,showVenuePromotions:true});assert.equal((await view()).discovery.url,MAP);
 app.db.run('UPDATE promotions SET ends_at=? WHERE id=(SELECT promotion_id FROM venue_billboards WHERE id=?)',Date.now()-1,current.id);
 assert.deepEqual((await view()).discovery,BROWSE);
 current=await publish(current);assert.equal((await view()).discovery.url,MAP);
 assert.equal((await request('/api/billboards/'+current.id+'/withdraw',{expectedRevision:current.revision},a.headers)).status,200);
 assert.deepEqual((await view()).discovery,BROWSE);
});

test('revoked and unseated QR screen contexts use only generic browsing',async t=>{
 const {app,draft,publish,view}=await fixture(t,{freeTvLimit:'1'});
 await publish(await draft({target:{type:'venue'}}));
 assert.equal((await view('qr-main')).discovery.url,MAP);assert.deepEqual((await view('qr-side')).discovery,BROWSE);
 app.db.run("UPDATE tvs SET revoked=1 WHERE id='main'");
 assert.deepEqual((await view('qr-main')).discovery,BROWSE);
 assert.equal((await view('qr-side')).discovery.url,MAP,'the next nonrevoked screen receives the available seat consistently with the player');
});

test('Map discovery leaves the existing commerce consent and native QR attribution intact',async t=>{
 const commerceUrl='https://shop.example.test/catalog?existing=KeepCase';
 const {app,request,a,view}=await fixture(t,{commerceUrl});
 const page=await view();assert.equal(page.shopReady,true);assert.equal(page.requiresAdultConfirmation,true);assert.deepEqual(page.discovery,BROWSE);
 for(const body of [{code:'qr-main',age21:true},{code:'qr-main',consent:true}])assert.equal((await request('/api/public/scans',body)).status,400);
 assert.equal(app.db.get('SELECT COUNT(*) n FROM scans').n,0);
 const accepted=await request('/api/public/scans',{code:'qr-main',age21:true,consent:true});assert.equal(accepted.status,200);
 const target=new URL(accepted.body.url);assert.equal(target.origin,'https://shop.example.test');assert.equal(target.searchParams.get('existing'),'KeepCase');assert.equal(target.searchParams.get('mixx_scan'),accepted.body.scanId);
 const scan=app.db.get('SELECT * FROM scans WHERE id=?',accepted.body.scanId);
 assert.equal(scan.venue_id,a.venue);assert.equal(scan.tv_id,'main');assert.equal(scan.content_id,'fixture-film');assert.equal(scan.manifest_id,'manifest-main');assert.equal(scan.campaign_id,null);
 assert.equal(app.db.get('SELECT COUNT(*) n FROM scans').n,1);assert.equal(app.db.get('SELECT COUNT(*) n FROM orders').n,0);assert.equal(app.db.get('SELECT COUNT(*) n FROM ledger').n,0);
});
