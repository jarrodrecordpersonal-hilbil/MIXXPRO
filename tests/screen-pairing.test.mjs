import test from 'node:test';
import assert from 'node:assert/strict';
import {createApplication,configuration} from '../apps/server/app.mjs';
import {qrSvg} from '../apps/server/qr.mjs';

async function fixture(t,options={}){
  const config=configuration({NODE_ENV:'test',DB_PATH:':memory:',SIGNUPS_ENABLED:'true',
    APP_ORIGIN:'https://venue.example.test',DEMO_MODE:'true',FREE_TV_LIMIT:'3',...options});
  const app=createApplication({config});
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
  t.after(()=>app.close());
  const base='http://127.0.0.1:'+app.server.address().port+'/api';
  const post=(path,body,headers={})=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
  const pair=async()=>{
    const response=await post('/player/pair',{});
    assert.equal(response.status,201);
    return response.json();
  };
  const signup=await post('/auth/signup',{name:'Operator',email:'operator@example.test',password:'local-setup-fixture-2026',venueName:'Venue',type:'other',timezone:'UTC'});
  assert.equal(signup.status,201);
  const Cookie=signup.headers.get('set-cookie').split(';')[0];
  const session=await (await fetch(base+'/session',{headers:{Cookie}})).json();
  const venueId=session.venues[0].id;
  const headers={Cookie,'X-CSRF-Token':session.csrf,'X-Venue-Id':venueId};
  const claim=(device,channelId)=>post('/tvs/claim',{code:device.code,name:'Main bar',channelId},headers);
  const state=async device=>{
    const response=await fetch(base+'/player/state',{headers:{Authorization:'Bearer '+device.deviceToken}});
    assert.equal(response.status,200);
    return response.json();
  };
  return {config,db:app.db,pair,claim,state,venueId};
}

test('setup QR contains only the visible six digits on the venue sign-in URL',async t=>{
  const {config,pair}=await fixture(t);
  const device=await pair();
  assert.match(device.code,/^\d{6}$/);
  const svg=qrSvg(config.APP_ORIGIN+'/#pair='+device.code).replace('Venue QR code','Pair this screen');
  assert.equal(device.setupQr,'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg));
});

test('an origin too long for a setup QR still allows manual entry',async t=>{
  const {pair,claim}=await fixture(t,{APP_ORIGIN:'https://'+'a'.repeat(50)+'.'+'b'.repeat(50)+'.test'});
  const device=await pair();
  assert.equal(device.setupQr,'');
  assert.equal((await claim(device)).status,201);
});

test('the first player state uses the requested channel, leaving the venue, other TVs and schedules intact',async t=>{
  const {db,pair,claim,state,venueId}=await fixture(t);
  db.run('INSERT INTO content(id,title,worlds,tags,duration,provider,asset_id,status,ready,rights_confirmed,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
    'film','Fixture','["bourbon"]','[]',60,'demo','sample','published',1,1,Date.now());
  const first=await pair(),second=await pair(),third=await pair();
  assert.equal((await claim(first)).status,201);
  const original=(await state(first)).mix;
  assert.equal((await claim(second,'bourbon')).status,201);
  assert.deepEqual((await state(second)).mix,{mode:'single',worlds:{bourbon:'normal'},subcategories:{},minutes:180,seed:1});
  assert.deepEqual((await state(first)).mix,original);
  assert.equal((await claim(third,'')).status,201);
  assert.deepEqual((await state(third)).mix,original);
  assert.deepEqual(JSON.parse(db.get('SELECT mix FROM venues WHERE id=?',venueId).mix),original);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM commands').n,0);
  assert.equal((await claim(second,'bourbon')).status,400);
  assert.equal((await claim(await pair(),'bourbon')).status,409);
  const scheduled={...original,worlds:{travel:'normal'}};
  db.run('INSERT INTO schedules(id,venue_id,name,days,tv_ids,start_time,end_time,mix,theme,active,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
    'schedule',venueId,'All screens','[0,1,2,3,4,5,6]','[]','00:00','00:00',JSON.stringify(scheduled),'modern-luxury',1,Date.now());
  assert.deepEqual((await state(second)).mix,scheduled);
});

test('a channel must be playable at claim time, and a rejected selection leaves the code usable',async t=>{
  const {db,pair,claim}=await fixture(t);
  db.run('INSERT INTO content(id,title,worlds,tags,duration,provider,asset_id,status,ready,rights_confirmed,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
    'film','Fixture','["bourbon"]','[]',60,'demo','sample','published',1,0,Date.now());
  const device=await pair();
  db.run("UPDATE members SET role='viewer'");
  assert.equal((await claim(device,'bourbon')).status,403);
  db.run("UPDATE members SET role='owner'");
  for(const channel of ['bourbon','food','unknown',42])assert.equal((await claim(device,channel)).status,400);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM tvs').n,0);
  db.run('UPDATE content SET rights_confirmed=1');
  assert.equal((await claim(device,'bourbon')).status,201);
});
