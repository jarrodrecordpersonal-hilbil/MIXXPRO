import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {createContext,runInContext} from 'node:vm';
import {THEMES,WORLDS} from '../packages/domain/src/runtime.mjs';

// Execute the real controller with synthetic network, storage and media objects.
// This verifies command receipts and UI states, not native decoding or TV playback.
const controller=readFileSync(new URL('../apps/player/public/player.mjs',import.meta.url),'utf8')
  .replace(/^import .*?;\n/gm,'').replace(/^boot\(\)\.catch\([^\n]+\);\n?$/m,'');

function node(hidden=false){
  const classes=new Set(hidden?['hidden']:[]),attributes=new Map();
  return {textContent:'',innerHTML:'',style:{setProperty(){}},
    classList:{add:(...names)=>names.forEach(name=>classes.add(name)),remove:(...names)=>names.forEach(name=>classes.delete(name)),contains:name=>classes.has(name),toggle(name,force){const on=force??!classes.has(name);on?classes.add(name):classes.delete(name);return on;}},
    addEventListener(){},removeAttribute:name=>attributes.delete(name),getAttribute:name=>attributes.get(name),setAttribute:(name,value)=>attributes.set(name,value)};
}

function playerFixture({kind='play',items=[],game=null,billboard=false,autoplayBlocked=false}={}){
  const elements=new Map(),hidden=new Set(['game-stage','billboard','game-qr-box','qr-box','enable','sound-activate']);
  const element=id=>{if(!elements.has(id))elements.set(id,node(hidden.has(id)));return elements.get(id);};
  const video=element('video');Object.assign(video,{paused:true,muted:true,volume:.7,currentTime:0,readyState:4,seeking:false,
    pause(){this.paused=true;},async play(){if(autoplayBlocked)throw Error('Browser requires a tap to play video');this.paused=false;}});
  const store={kv:new Map(),media:new Map(),events:new Map()},receipts=[],heartbeats=[];
  const manifest={id:'synthetic-manifest',expiresAt:Date.now()+60000,venueName:'Test venue',theme:'modern-luxury',mix:{worlds:{bourbon:'normal'}},items};
  const state={serverTime:Date.now(),mix:manifest.mix,theme:manifest.theme,promotions:[],game,billboard:billboard?{id:'test-billboard'}:null,
    commands:[{id:1,kind,payload:kind==='mute'?{muted:true}:kind==='volume'?{volume:42}:{}}]};
  const context=createContext({THEMES,WORLDS,console,crypto:{randomUUID},performance:{now:()=>0},Date,Map,Set,URL,AbortController,
    setTimeout,clearTimeout,setInterval(){},navigator:{},window:{addEventListener(){}},
    document:{getElementById:element,body:{style:{setProperty(){}}},hidden:false},
    mountBillboard:()=>({update(value){element('billboard').classList.toggle('hidden',!value);},clear(){element('billboard').classList.add('hidden');}}),
    get:async(s,key)=>store[s].get(key),put:async(s,value)=>store[s].set(value.key,value),all:async s=>[...store[s].values()],
    clear:async s=>store[s].clear(),remove:async(s,key)=>store[s].delete(key),cachedMedia:async()=>null,cacheAsset:async()=>{},
    drainEventOutbox:async()=>({rejected:0}),loadSavedCredential:async()=>null,
    fetch:async(path,options={})=>{
      const body=options.body?JSON.parse(options.body):null;
      let result;
      if(path==='/api/player/state')result=state;
      else if(path==='/api/player/manifest')result=manifest;
      else if(path==='/api/player/ack'){receipts.push(body);result={ok:true};}
      else if(path==='/api/player/heartbeat'){heartbeats.push(body);result={ok:true};}
      else throw Error('Unexpected synthetic request: '+path);
      return {ok:true,status:200,headers:{get:()=> 'application/json'},json:async()=>result};
    }});
  runInContext(controller,context);
  const api=runInContext("credential='synthetic-paired-device';({sync,credential:()=>credential})",context);
  return {api,element,video,receipts,heartbeats,updateState:patch=>Object.assign(state,patch)};
}

for(const kind of ['play','apply','shuffle','next'])test(`empty ${kind} reports a useful blocked receipt instead of claiming playback`,async()=>{
  const f=playerFixture({kind});await f.api.sync();
  assert.equal(f.receipts.length,1);assert.equal(f.receipts[0].status,'blocked');
  assert.match(f.receipts[0].detail,/No playable videos.*Choose content/);
  assert.ok(f.receipts[0].detail.length<=160);
  assert.equal(f.element('overlay-title').textContent,'Connected. No playable videos.');
  assert.match(f.element('overlay-body').textContent,/Selected content: Bourbon\./);
  assert.match(f.element('overlay-body').textContent,/dashboard, then press Play/);
  assert.equal(f.element('qr-box').classList.contains('hidden'),true);
  assert.equal(f.element('enable').classList.contains('hidden'),true);
  assert.equal(f.heartbeats.at(-1).playing,false);
  assert.equal(f.api.credential(),'synthetic-paired-device');
});

for(const kind of ['mute','pause','volume'])test(`${kind} remains applied even when no videos are available`,async()=>{
  const f=playerFixture({kind});await f.api.sync();assert.equal(f.receipts[0].status,'applied');
  if(kind==='mute')assert.equal(f.video.muted,true);
  if(kind==='pause')assert.equal(f.element('overlay-title').textContent,'Paused from your venue remote.');
  if(kind==='volume')assert.equal(f.video.volume,.42);
});

test('a visible live event is not replaced by the empty-video message or a blocked receipt',async()=>{
  const f=playerFixture({game:{name:'Practice event',joinUrl:'/play',code:'TEST',phase:'lobby',entries:[],matchups:[],standings:[]}});
  await f.api.sync();assert.equal(f.receipts[0].status,'applied');
  assert.equal(f.element('game-stage').classList.contains('hidden'),false);
  assert.equal(f.element('overlay').classList.contains('hidden'),true);
  assert.equal(f.heartbeats.at(-1).playing,false);
});

test('ending a live event restores the empty-video message on the next state update',async()=>{
  const f=playerFixture({game:{name:'Practice event',joinUrl:'/play',code:'TEST',phase:'lobby',entries:[],matchups:[],standings:[]}});
  await f.api.sync();
  assert.equal(f.element('overlay').classList.contains('hidden'),true);
  f.updateState({game:null,commands:[]});
  await f.api.sync();
  assert.equal(f.element('game-stage').classList.contains('hidden'),true);
  assert.equal(f.element('overlay').classList.contains('hidden'),false);
  assert.equal(f.element('overlay-title').textContent,'Connected. No playable videos.');
  assert.match(f.element('overlay-body').textContent,/Selected content: Bourbon\./);
  assert.equal(f.element('enable').classList.contains('hidden'),true);
  assert.equal(f.heartbeats.at(-1).playing,false);
});

test('ending a live event and later polling preserve an explicit pause message',async()=>{
  const f=playerFixture({kind:'pause',game:{name:'Practice event',joinUrl:'/play',code:'TEST',phase:'lobby',entries:[],matchups:[],standings:[]}});
  await f.api.sync();
  f.updateState({game:null,commands:[]});
  for(let poll=0;poll<2;poll++){
    await f.api.sync();
    assert.equal(f.element('overlay').classList.contains('hidden'),false);
    assert.equal(f.element('overlay-title').textContent,'Paused from your venue remote.');
    assert.equal(f.element('enable').classList.contains('hidden'),true);
    assert.equal(f.heartbeats.at(-1).playing,false);
  }
});

const film={index:0,title:'Synthetic film',contentId:'synthetic-film',cacheKey:'fixture',url:'/fixtures/film.mp4',duration:20,playSeconds:20};
test('an old billboard node does not hide an empty queue after its video has gone',async()=>{
  const f=playerFixture({billboard:true});await f.api.sync();
  assert.equal(f.receipts[0].status,'blocked');
  assert.equal(f.element('overlay-title').textContent,'Connected. No playable videos.');
});

test('a playable film with a billboard retains normal play acknowledgement and video telemetry',async()=>{
  const f=playerFixture({items:[film],billboard:true});await f.api.sync();
  assert.equal(f.receipts[0].status,'applied');assert.equal(f.heartbeats.at(-1).playing,true);
  assert.equal(f.heartbeats.at(-1).title,'Synthetic film');
  assert.equal(f.element('overlay').classList.contains('hidden'),true);
});

test('autoplay refusal still shows the local Enable playback action and its real blocked reason',async()=>{
  const f=playerFixture({items:[film],autoplayBlocked:true});await f.api.sync();
  assert.equal(f.receipts[0].status,'blocked');assert.match(f.receipts[0].detail,/Browser requires a tap/);
  assert.equal(f.element('overlay-title').textContent,'One tap to start.');
  assert.equal(f.element('enable').classList.contains('hidden'),false);
  assert.equal(f.heartbeats.at(-1).playing,false);
  f.updateState({commands:[]});
  await f.api.sync();
  assert.equal(f.element('overlay-title').textContent,'One tap to start.');
  assert.equal(f.element('enable').classList.contains('hidden'),false);
});
