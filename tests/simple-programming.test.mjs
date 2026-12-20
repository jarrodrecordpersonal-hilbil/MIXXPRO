import test from 'node:test';
import assert from 'node:assert/strict';
import {createApplication,configuration} from '../apps/server/app.mjs';
import {hash} from '../apps/server/security.mjs';
import {programmingLibrary} from '../apps/server/programming.mjs';

const mix=(world,topics=[])=>({mode:'single',worlds:{[world]:'normal'},subcategories:topics.length?{[world]:topics}:{},minutes:30,seed:7});

async function fixture(t,{demo=false}={}){
  const app=createApplication({config:configuration({NODE_ENV:'test',DB_PATH:':memory:',DEMO_MODE:String(demo),SIGNUPS_ENABLED:'true',APP_ORIGIN:'http://127.0.0.1',APP_SECRET:'simple-programming-local-test-secret-2026'})});
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
  t.after(()=>app.close());
  const base='http://127.0.0.1:'+app.server.address().port;
  const signup=await fetch(base+'/api/auth/signup',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'Programming tester',venueName:'Fixture venue',email:'programming@example.test',password:'programming-fixture-password-2026',type:'other',timezone:'UTC'})});
  assert.equal(signup.status,201);
  const cookie=signup.headers.get('set-cookie').split(';')[0];
  const session=await (await fetch(base+'/api/session',{headers:{Cookie:cookie}})).json();
  const venueId=session.venues[0].id,headers={Cookie:cookie,'Content-Type':'application/json','X-Venue-Id':venueId,'X-CSRF-Token':session.csrf};
  const request=async(path,body)=>{
    const response=await fetch(base+path,{method:body===undefined?'GET':'POST',headers,...(body===undefined?{}:{body:JSON.stringify(body)})});
    return {status:response.status,body:await response.json()};
  };
  const venue=async()=>{const result=await request('/api/venue');assert.equal(result.status,200);return result.body;};
  const video=(id,overrides={})=>{
    const row={id,title:'Fixture '+id,worlds:['bourbon'],tags:['Stories'],duration:60,provider:'bunny',asset_id:'fixture-private-asset-'+id,resolution:720,status:'published',ready:1,clean:1,premium_only:0,sponsor:0,rights_confirmed:1,rights_until:null,created_at:Date.now(),...overrides};
    app.db.run('INSERT INTO content(id,title,worlds,tags,duration,provider,asset_id,resolution,status,ready,clean,premium_only,sponsor,rights_confirmed,rights_until,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',row.id,row.title,JSON.stringify(row.worlds),JSON.stringify(row.tags),row.duration,row.provider,row.asset_id,row.resolution,row.status,row.ready,row.clean,row.premium_only,row.sponsor,row.rights_confirmed,row.rights_until,row.created_at);
  };
  const tv=(id,definition=null,overrides={})=>{
    const row={name:id,mix:definition?JSON.stringify(definition):null,last_seen:Date.now(),playing:0,current_title:'',rotation_seed:0,...overrides};
    app.db.run('INSERT INTO tvs(id,venue_id,name,token_hash,mix,last_seen,playing,current_title,rotation_seed,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',id,venueId,row.name,hash('local-fixture-device-'+id),row.mix,row.last_seen,row.playing,row.current_title,row.rotation_seed,Date.now());
  };
  return {app,venueId,userId:session.user.id,request,venue,video,tv};
}

test('programming library counts only eligible base videos for each plan and the demo setting',async t=>{
  const {app,video}=await fixture(t);
  const stamp=Date.now();
  video('ordinary');
  video('two-worlds',{worlds:['bourbon','golf'],tags:['Barrel picks','Courses']});
  video('not-clean',{clean:0});
  video('premium',{premium_only:1});
  video('sponsor',{sponsor:1});
  video('draft',{status:'draft'});
  video('not-ready',{ready:0});
  video('no-rights',{rights_confirmed:0});
  video('expired',{rights_until:stamp-1});
  video('expires-now',{rights_until:stamp});
  video('future-rights',{rights_until:stamp+86400000});
  video('demo',{provider:'demo'});
  video('golf-only',{worlds:['golf'],tags:['Courses']});
  const expectedFree=['future-rights','golf-only','not-clean','ordinary','two-worlds'];
  for(const plan of ['free','paid','premium']){
    const result=programmingLibrary(app.db,{plan},{now:stamp});
    const expected=plan==='premium'?['future-rights','golf-only','ordinary','premium','two-worlds']:expectedFree;
    assert.deepEqual(result.content.map(item=>item.id).sort(),expected,plan);
    assert.equal(result.availableCount,5);
    assert.equal(result.worlds.find(world=>world.id==='bourbon').availableCount,4);
    assert.equal(result.worlds.find(world=>world.id==='golf').availableCount,2);
    assert.equal(result.worlds.find(world=>world.id==='travel').availableCount,0);
    assert.ok(result.content.every(item=>item.sponsor===false));
  }
  const demo=programmingLibrary(app.db,{plan:'free'},{demo:true,now:stamp});
  assert.deepEqual(demo.content.map(item=>item.id).sort(),[...expectedFree,'demo'].sort());
  assert.equal(demo.availableCount,6);
});

test('venue programming respects topic filters, parsed screen overrides, and empty channels',async t=>{
  const {app,venueId,video,tv,venue}=await fixture(t);
  video('story');
  video('barrel',{tags:['Barrel picks']});
  video('multi-world',{worlds:['bourbon','golf'],tags:['Stories','Courses']});
  app.db.run('UPDATE venues SET mix=? WHERE id=?',JSON.stringify(mix('golf')),venueId);
  tv('topic-screen',mix('bourbon',['Stories']),{rotation_seed:2});
  tv('empty-screen',mix('travel'));
  tv('venue-default');
  tv('blend-screen',{mode:'blend',worlds:{bourbon:'normal',golf:'normal'},subcategories:{bourbon:['Stories'],golf:['Courses']},minutes:30,seed:7});
  const data=await venue(),screens=Object.fromEntries(data.tvs.map(screen=>[screen.id,screen]));
  assert.equal(data.library.availableCount,3);
  assert.equal(screens['topic-screen'].programming.source,'screen');
  assert.deepEqual(screens['topic-screen'].programming.mix,{...mix('bourbon',['Stories']),seed:9});
  assert.deepEqual(screens['topic-screen'].programming.worldNames,['Bourbon']);
  assert.equal(screens['topic-screen'].programming.availableCount,2);
  assert.equal(screens['empty-screen'].programming.availableCount,0);
  assert.equal(screens['venue-default'].programming.source,'venue');
  assert.equal(screens['venue-default'].programming.availableCount,1);
  assert.equal(screens['blend-screen'].programming.availableCount,2,'one video matching two worlds is counted once');
});

test('effective source metadata follows schedule, published environment, profile, screen, and venue precedence',async t=>{
  const {app,venueId,video,tv,venue}=await fixture(t);
  for(const world of ['bourbon','golf','travel','food','cocktails'])video(world,{worlds:[world],tags:[]});
  app.db.run('UPDATE venues SET mix=? WHERE id=?',JSON.stringify(mix('golf')),venueId);
  tv('precedence',mix('bourbon'));
  const current=async()=>{const data=await venue();return data.tvs.find(screen=>screen.id==='precedence').programming;};
  const expect=async(source,name,world)=>{
    const value=await current();assert.equal(value.source,source);assert.equal(value.sourceName,name);assert.deepEqual(value.mix.worlds,{[world]:'normal'});assert.equal(value.availableCount,1);return value;
  };
  await expect('screen','Screen selection','bourbon');
  const stamp=Date.now();
  app.db.run('INSERT INTO saved_mixxes(id,venue_id,name,mix,created_at,updated_at) VALUES(?,?,?,?,?,?)','profile',venueId,'Travel profile',JSON.stringify(mix('travel')),stamp,stamp);
  app.db.run('INSERT INTO tv_profiles(tv_id,saved_mixx_id,updated_at) VALUES(?,?,?)','precedence','profile',stamp);
  assert.equal((await expect('profile','Travel profile','travel')).savedMixxId,'profile');
  app.db.run('INSERT INTO curated_environments(id,name,mix,status,created_at,updated_at) VALUES(?,?,?,?,?,?)','environment','Food environment',JSON.stringify(mix('food')),'draft',stamp,stamp);
  app.db.run('INSERT INTO tv_environments(tv_id,environment_id,updated_at) VALUES(?,?,?)','precedence','environment',stamp);
  await expect('profile','Travel profile','travel');
  app.db.run("UPDATE curated_environments SET status='published' WHERE id='environment'");
  assert.equal((await expect('environment','Food environment','food')).environmentId,'environment');
  const minutes=new Date().getUTCHours()*60+new Date().getUTCMinutes();
  const time=value=>`${String(Math.floor((value+1440)%1440/60)).padStart(2,'0')}:${String((value+1440)%60).padStart(2,'0')}`;
  app.db.run('INSERT INTO schedules(id,venue_id,name,days,tv_ids,start_time,end_time,mix,theme,active,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)','schedule',venueId,'Cocktail schedule','[0,1,2,3,4,5,6]','["precedence"]',time(minutes-30),time(minutes+30),JSON.stringify(mix('cocktails')),'modern-luxury',1,stamp);
  assert.equal((await expect('schedule','Cocktail schedule','cocktails')).scheduleId,'schedule');
  app.db.run("UPDATE schedules SET active=0 WHERE id='schedule'");
  await expect('environment','Food environment','food');
  app.db.run("UPDATE curated_environments SET status='withdrawn' WHERE id='environment'");
  await expect('profile','Travel profile','travel');
  app.db.run("DELETE FROM tv_profiles WHERE tv_id='precedence'");
  await expect('screen','Screen selection','bourbon');
  app.db.run("UPDATE tvs SET mix=NULL WHERE id='precedence'");
  await expect('venue','Venue default','golf');
});

test('latest command result and actual playback remain separate facts',async t=>{
  const {app,video,tv,venue}=await fixture(t);
  video('playable');
  tv('screen',mix('bourbon'),{current_title:'An earlier title'});
  const screen=async()=>{const data=await venue();return data.tvs[0];};
  assert.equal((await screen()).lastCommand,null);
  const stamp=Date.now();
  const command=(payload,expires=stamp+300000)=>app.db.run('INSERT INTO commands(tv_id,kind,payload,created_at,expires_at) VALUES(?,?,?,?,?)','screen','play',JSON.stringify(payload),stamp,expires);
  command({result:'blocked',resultDetail:'Tap the player to enable playback',privateFixture:'fixture-private-command-data'});
  let state=await screen();
  assert.deepEqual(state.lastCommand,{id:1,kind:'play',status:'blocked',detail:'Tap the player to enable playback'});
  assert.equal(state.playing,0);
  command({result:'applied'});
  state=await screen();
  assert.equal(state.lastCommand.status,'applied');
  assert.equal(state.playing,0,'a command acknowledgment does not establish video playback');
  app.db.run("UPDATE tvs SET playing=1,current_title='Fixture now playing' WHERE id='screen'");
  state=await screen();assert.equal(state.playing,1);assert.equal(state.current_title,'Fixture now playing');
  command({});state=await screen();assert.equal(state.lastCommand.status,'pending');
  app.db.run("UPDATE tvs SET last_seen=? WHERE id='screen'",stamp-60000);
  state=await screen();assert.equal(state.online,false);assert.equal(state.lastCommand.status,'offline');
  command({},stamp-1);state=await screen();assert.equal(state.lastCommand.status,'expired');
});

test('reading programming metadata creates no delivery artifacts and returns only its safe metadata shape',async t=>{
  const {app,video,tv,venue}=await fixture(t);
  video('playable');tv('screen',mix('bourbon'));
  const stamp=Date.now();
  app.db.run('INSERT INTO commands(tv_id,kind,payload,created_at,expires_at) VALUES(?,?,?,?,?)','screen','play',JSON.stringify({result:'applied',privateFixture:'fixture-private-command-data',url:'https://example.test/private-fixture-media'}),stamp,stamp+300000);
  const counts=()=>Object.fromEntries(['manifests','qr_links','commands','audit'].map(table=>[table,app.db.get(`SELECT COUNT(*) n FROM ${table}`).n]));
  const before=counts();
  for(let index=0;index<3;index++){
    const data=await venue(),screen=data.tvs[0];
    assert.deepEqual(Object.keys(data.library.content[0]).sort(),['clean','duration','id','premiumOnly','sponsor','tags','title','worlds']);
    assert.deepEqual(Object.keys(screen.programming).sort(),['availableCount','environmentId','mix','savedMixxId','scheduleId','source','sourceName','worldNames']);
    assert.deepEqual(Object.keys(screen.lastCommand).sort(),['detail','id','kind','status']);
    const added=JSON.stringify({library:data.library,programming:screen.programming,lastCommand:screen.lastCommand});
    assert.doesNotMatch(added,/fixture-private|asset_id|token_hash|qrUrl|qrImage|https:\/\/example\.test/);
    assert.equal('token_hash' in screen,false);
    assert.deepEqual(counts(),before);
  }
});

test('single-screen apply remains explicit and the venue viewer remains read-only',async t=>{
  const {app,venueId,userId,video,tv,venue,request}=await fixture(t);
  video('playable');tv('selected',mix('golf'));tv('untouched',mix('travel'));
  const apply=await request('/api/commands',{kind:'apply',ids:['selected'],mix:mix('bourbon')});
  assert.equal(apply.status,200);assert.equal(apply.body.queued,1);
  let data=await venue();
  assert.equal(data.tvs.find(screen=>screen.id==='selected').programming.availableCount,1);
  assert.deepEqual(data.tvs.find(screen=>screen.id==='untouched').programming.mix.worlds,{travel:'normal'});
  assert.equal(app.db.get("SELECT COUNT(*) n FROM commands WHERE tv_id='untouched'").n,0);
  app.db.run("UPDATE members SET role='viewer' WHERE venue_id=? AND user_id=?",venueId,userId);
  data=await venue();assert.equal(data.role,'viewer');assert.equal(data.library.availableCount,1);
  const commandsBefore=app.db.get('SELECT COUNT(*) n FROM commands').n;
  const denied=await request('/api/commands',{kind:'play',ids:['selected']});
  assert.equal(denied.status,403);
  assert.equal(app.db.get('SELECT COUNT(*) n FROM commands').n,commandsBefore);
});
