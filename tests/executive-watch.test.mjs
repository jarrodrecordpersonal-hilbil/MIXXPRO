import test from 'node:test';
import assert from 'node:assert/strict';
import {createApplication,configuration} from '../apps/server/app.mjs';
import {passwordHash} from '../apps/server/security.mjs';

// All requests use loopback and an isolated in-memory database. No media URL is fetched.
const pass='FIXTURE42';
const digest=await passwordHash(pass);
async function fixture(t,overrides={}){
  const settings={
    NODE_ENV:'test',DB_PATH:':memory:',SIGNUPS_ENABLED:'false',DEMO_MODE:'false',
    APP_ORIGIN:'http://127.0.0.1',BUNNY_CDN_HOST:'media.example.test',BUNNY_TOKEN_KEY:'fixture-only-token-key',
    EXECUTIVE_WATCH_HASH:digest,EXECUTIVE_WATCH_UNTIL:new Date(Date.now()+3600000).toISOString(),
    ...overrides
  };
  const app=createApplication({config:configuration(settings)});
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
  t.after(()=>app.close());
  const base='http://127.0.0.1:'+app.server.address().port+'/api';
  const post=(path,body,headers={})=>fetch(base+'/watch/'+path,{
    method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)
  });
  const watch=(code=pass,channel,screenCode)=>post('executive',{code,channel,screenCode});
  const screen=()=>post('screen',{});
  const poll=({screenCode,receiver})=>post('screen/poll',{screenCode,receiver});
  const current=Cookie=>fetch(base+'/watch/screen/current',{headers:Cookie?{Cookie}:{}});
  const disconnect=Cookie=>post('screen/disconnect',{},{Cookie});
  async function connect(channel){
    const display=await (await screen()).json();
    const sent=await watch(pass,channel,display.screenCode);
    assert.equal(sent.status,200);
    assert.equal(sent.headers.get('set-cookie'),null);
    const delivered=await poll(display);
    assert.equal(delivered.status,200);
    const header=delivered.headers.get('set-cookie');
    assert.ok(header?.startsWith('mixx_display='));
    return {header,cookie:header.split(';')[0],feed:await delivered.json()};
  }
  async function checkConfig(enabled){
    const response=await fetch(base+'/config');
    assert.equal(response.status,200);
    const config=await response.json();
    assert.equal(config.executiveWatch,enabled);
    for(const privateValue of [pass,digest,settings.BUNNY_TOKEN_KEY]){
      assert.equal(JSON.stringify(config).includes(privateValue),false);
    }
    return config.executiveChannels;
  }
  function video(id,{worlds=['bourbon'],provider='bunny',status='published',ready=1,rights=1,until=null,premium=0,sponsor=0}={}){
    app.db.run('INSERT INTO content(id,title,worlds,duration,provider,asset_id,status,ready,rights_confirmed,rights_until,premium_only,sponsor,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
      id,'Fixture '+id,JSON.stringify(worlds),60,provider,id,status,ready,rights,until,premium,sponsor,Date.now());
  }
  return {watch,screen,poll,current,disconnect,connect,checkConfig,video,db:app.db,deadline:Date.parse(settings.EXECUTIVE_WATCH_UNTIL)};
}

function noAccountOrVenueActivity(db){
  for(const table of ['users','sessions','venues','pairings','tvs','commands']){
    assert.equal(db.get('SELECT COUNT(*) AS n FROM '+table).n,0,table);
  }
}

test('executive playback returns eligible video URLs without signing in or pairing a screen',async t=>{
  const {watch,checkConfig,db,video,deadline}=await fixture(t);
  await checkConfig(true);
  video('approved');
  video('premium',{premium:1});
  video('sponsor',{sponsor:1});
  video('draft',{status:'draft'});
  video('processing',{ready:0});
  video('unapproved',{rights:0});
  video('expired',{until:Date.now()-1000});
  video('sample',{provider:'demo'});
  const response=await watch('  '+pass.toLowerCase()+'  ');
  assert.equal(response.status,200);
  assert.equal(response.headers.get('set-cookie'),null);
  const body=await response.json();
  assert.deepEqual(Object.keys(body).sort(),['expiresAt','items']);
  assert.ok(body.expiresAt>Date.now()&&body.expiresAt<=deadline);
  assert.ok(Array.isArray(body.items)&&body.items.length>0);
  for(const item of body.items){
    assert.deepEqual(Object.keys(item).sort(),['cacheKey','url']);
    assert.equal(typeof item.cacheKey,'string');
    assert.ok(item.cacheKey.length>0);
    assert.equal(new URL(item.url).origin,'https://media.example.test');
    assert.match(new URL(item.url).pathname,/^\/approved\//);
  }
  assert.equal(db.get('SELECT COUNT(*) AS n FROM executive_displays').n,0);
  noAccountOrVenueActivity(db);
});

test('a temporary screen receives its selected channel exactly once without pairing a venue TV',async t=>{
  const {screen,watch,poll,video,db,deadline}=await fixture(t);
  video('regular');
  video('clubhouse',{worlds:['golf']});
  const created=await screen();
  assert.equal(created.status,201);
  assert.equal(created.headers.get('set-cookie'),null);
  const display=await created.json();
  const {screenCode,receiver,expiresAt,setupQr}=display;
  assert.match(screenCode,/^\d{6}$/);
  assert.ok(receiver.length>=22);
  assert.ok(expiresAt>Date.now()&&expiresAt<=Date.now()+600000);
  assert.match(setupQr,/^data:image\/svg\+xml/);
  const other=await (await screen()).json();
  assert.notEqual(screenCode,other.screenCode);
  assert.deepEqual(await (await poll(display)).json(),{status:'waiting'});
  assert.equal((await watch('INCORRECT','golf',screenCode)).status,403);
  assert.equal((await watch(pass,'cigar',screenCode)).status,409);
  const sent=await watch(pass,'golf',screenCode);
  assert.equal(sent.status,200);
  assert.equal(sent.headers.get('set-cookie'),null);
  assert.deepEqual(await sent.json(),{sent:true});
  assert.equal((await watch(pass,'general',screenCode)).status,400);
  const mismatch=await poll({screenCode,receiver:other.receiver});
  assert.equal(mismatch.status,400);
  assert.equal((await mismatch.json()).items,undefined);
  assert.deepEqual(await (await poll(other)).json(),{status:'waiting'});
  const delivered=await poll(display);
  assert.equal(delivered.status,200);
  const header=delivered.headers.get('set-cookie');
  assert.ok(header?.startsWith('mixx_display='));
  const seconds=Number(header.match(/Max-Age=(\d+)/i)?.[1]);
  assert.ok(seconds>0&&seconds<=3600);
  const feed=await delivered.json();
  assert.equal(feed.status,'ready');
  assert.equal(feed.channel,'golf');
  assert.equal(feed.displayUntil,deadline);
  assert.ok(feed.expiresAt>Date.now()&&feed.expiresAt<=deadline);
  assert.equal(feed.items.length,1);
  assert.match(new URL(feed.items[0].url).pathname,/^\/clubhouse\//);
  assert.equal((await poll(display)).status,400);
  assert.equal((await watch(pass,'general',screenCode)).status,400);
  noAccountOrVenueActivity(db);
});

test('only the receiving browser remembers its channel for a fixed 48 hours and gets fresh short-lived media',async t=>{
  const hour=3600000;
  const start=Date.now();
  let stamp=start;
  t.mock.method(Date,'now',()=>stamp);
  const {video,current,connect,db}=await fixture(t,{
    NODE_ENV:'production',APP_ORIGIN:'https://display.example.test',APP_SECRET:'isolated-production-cookie-fixture-only',
    EXECUTIVE_WATCH_UNTIL:new Date(start+72*hour).toISOString()
  });
  video('clubhouse',{worlds:['golf']});
  video('other');
  const {cookie,header,feed}=await connect('golf');
  for(const attribute of ['Path=/api/watch/screen','HttpOnly','SameSite=Strict','Secure','Max-Age=172800']){
    assert.ok(header.split(/;\s*/).includes(attribute),attribute);
  }
  assert.equal(feed.displayUntil,start+48*hour);
  assert.ok(feed.expiresAt>start&&feed.expiresAt<=start+2*hour);
  assert.deepEqual(await (await current()).json(),{status:'unpaired'});
  stamp=start+24*hour;
  const response=await current(cookie);
  assert.equal(response.status,200);
  assert.equal(response.headers.get('set-cookie'),null);
  const resumed=await response.json();
  assert.equal(resumed.status,'ready');
  assert.equal(resumed.channel,'golf');
  assert.equal(resumed.displayUntil,feed.displayUntil);
  assert.ok(resumed.expiresAt>stamp&&resumed.expiresAt<=stamp+2*hour);
  assert.equal(resumed.items.length,1);
  assert.match(new URL(resumed.items[0].url).pathname,/^\/clubhouse\//);
  stamp=feed.displayUntil-hour;
  const last=await (await current(cookie)).json();
  assert.equal(last.displayUntil,feed.displayUntil);
  assert.ok(last.expiresAt>stamp&&last.expiresAt<=feed.displayUntil);
  stamp=feed.displayUntil;
  assert.deepEqual(await (await current(cookie)).json(),{status:'unpaired'});
  noAccountOrVenueActivity(db);
});

test('reopening a display checks rights and disconnecting affects only that browser',async t=>{
  const {video,current,connect,disconnect,db}=await fixture(t);
  video('lounge',{worlds:['cigar']});
  video('clubhouse',{worlds:['golf']});
  const first=await connect('cigar');
  const second=await connect('golf');
  const removed=await disconnect(first.cookie);
  assert.deepEqual(await removed.json(),{ok:true});
  const cleared=removed.headers.get('set-cookie');
  assert.ok(cleared?.startsWith('mixx_display=')&&cleared.includes('Max-Age=0')&&cleared.includes('Path=/api/watch/screen'));
  assert.deepEqual(await (await current(first.cookie)).json(),{status:'unpaired'});
  assert.equal((await (await current(second.cookie)).json()).channel,'golf');
  db.run('UPDATE content SET rights_confirmed=0 WHERE id=?','clubhouse');
  const denied=await current(second.cookie);
  assert.equal(denied.status,409);
  assert.equal((await denied.json()).items,undefined);
  noAccountOrVenueActivity(db);
});

test('temporary displays check eligibility again before playback and expire after ten minutes',async t=>{
  const {screen,watch,poll,video,db}=await fixture(t);
  video('regular');
  video('lounge',{worlds:['cigar']});
  const display=await (await screen()).json();
  assert.equal((await watch(pass,'cigar',display.screenCode)).status,200);
  db.run('UPDATE content SET rights_confirmed=0 WHERE id=?','lounge');
  const denied=await poll(display);
  assert.equal(denied.status,409);
  assert.equal((await denied.json()).items,undefined);
  const waiting=await (await screen()).json();
  t.mock.method(Date,'now',()=>waiting.expiresAt+1);
  assert.equal((await watch(pass,'general',waiting.screenCode)).status,400);
  assert.equal((await poll(waiting)).status,400);
  noAccountOrVenueActivity(db);
});

test('general is the default, cigar returns a dedicated playlist and golf returns one film',async t=>{
  const {watch,video,checkConfig}=await fixture(t);
  assert.deepEqual(await checkConfig(true),{general:false,cigar:false,golf:false});
  video('ordinary');
  assert.deepEqual(await checkConfig(true),{general:true,cigar:false,golf:false});
  video('cigar-a',{worlds:['cigar']});
  video('cigar-b',{worlds:['cigar']});
  video('golf-a',{worlds:['golf']});
  video('golf-b',{worlds:['golf']});
  video('premium',{worlds:['golf','cigar'],premium:1});
  video('sponsor',{worlds:['golf','cigar'],sponsor:1});
  assert.deepEqual(await checkConfig(true),{general:true,cigar:true,golf:true});
  async function assets(channel){
    const response=await watch(pass,channel);
    assert.equal(response.status,200);
    return (await response.json()).items.map(item=>new URL(item.url).pathname.split('/')[1]);
  }
  for(const channel of [undefined,'general']){
    const items=await assets(channel);
    assert.ok(items.includes('ordinary'));
    assert.ok(items.every(id=>['ordinary','cigar-a','cigar-b','golf-a','golf-b'].includes(id)));
  }
  assert.deepEqual(new Set(await assets('cigar')),new Set(['cigar-a','cigar-b']));
  const golf=await assets('golf');
  assert.equal(golf.length,1);
  assert.ok(['golf-a','golf-b'].includes(golf[0]));
});

test('unavailable channels never fall back to other programming and unknown choices are rejected',async t=>{
  const {watch,video}=await fixture(t);
  video('ordinary');
  video('unapproved',{worlds:['golf'],rights:0});
  video('expired',{worlds:['cigar'],until:Date.now()-1000});
  for(const channel of ['cigar','golf']){
    const response=await watch(pass,channel);
    assert.equal(response.status,200);
    assert.deepEqual((await response.json()).items,[]);
  }
  assert.equal((await watch(pass,'unknown')).status,400);
});

test('empty programming produces an empty list, and demo playback requires demo mode',async t=>{
  const {watch,video}=await fixture(t,{DEMO_MODE:'true'});
  const empty=await watch();
  assert.equal(empty.status,200);
  assert.deepEqual((await empty.json()).items,[]);
  video('sample',{provider:'demo'});
  const demo=await watch();
  assert.equal(demo.status,200);
  assert.ok((await demo.json()).items.some(item=>item.url==='/demo/sample.mp4'));
});

test('disabled and expired watch windows offer no playback',async t=>{
  for(const options of [{EXECUTIVE_WATCH_HASH:''},{EXECUTIVE_WATCH_UNTIL:new Date(Date.now()-60000).toISOString()}]){
    const {watch,screen,poll,current,checkConfig}=await fixture(t,options);
    await checkConfig(false);
    assert.deepEqual(await (await current()).json(),{status:'unpaired'});
    assert.equal((await screen()).status,403);
    assert.equal((await poll({screenCode:'123456',receiver:'fixture'})).status,403);
    const response=await watch();
    assert.equal(response.status,403);
    assert.equal(response.headers.get('set-cookie'),null);
    assert.equal((await response.json()).items,undefined);
  }
});

test('incorrect code is rejected and the dedicated request limit is enforced',async t=>{
  const {watch,db}=await fixture(t);
  const denied=await watch('INCORRECT');
  assert.equal(denied.status,403);
  assert.equal(denied.headers.get('set-cookie'),null);
  assert.equal((await denied.json()).items,undefined);
  // Simulate an exhausted endpoint budget without sending a burst of requests.
  db.run("UPDATE rate_limits SET hits=10000 WHERE key NOT LIKE 'general:%'");
  assert.equal((await watch()).status,429);
});
