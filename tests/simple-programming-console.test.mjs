import test from 'node:test';
import assert from 'node:assert/strict';
import {selectScreen,selectChannel,channelVideos,screenStatus,programOverride,canRefreshConsole,dispatchScreenCommand} from '../apps/web/public/screen-console.mjs';

test('the console chooses one connected screen and preserves an explicit selection across polling',()=>{
  const screens=[{id:'first',online:false},{id:'garage',online:true},{id:'bedroom',online:true}];
  assert.equal(selectScreen(screens).id,'garage');
  assert.equal(selectScreen(screens,'bedroom').id,'bedroom');
  const refreshed=screens.map(screen=>({...screen,online:screen.id==='garage'}));
  assert.equal(selectScreen(refreshed,'bedroom').id,'bedroom','a selected screen going offline must not silently redirect the next action');
  assert.equal(selectScreen(refreshed,'removed-screen').id,'garage');
  assert.equal(selectScreen([{id:'only',online:false}]).id,'only');
  assert.equal(selectScreen([]),null);
});

test('channel selection favors available content while retaining deliberate user choice',()=>{
  const worlds=[{id:'golf',availableCount:0},{id:'bourbon',availableCount:3},{id:'travel',availableCount:1}];
  assert.equal(selectChannel(worlds,'',{worlds:{golf:'normal'}}),'bourbon');
  assert.equal(selectChannel(worlds,'',{worlds:{travel:'normal'}}),'travel');
  assert.equal(selectChannel(worlds,'travel',{worlds:{bourbon:'normal'}}),'travel');
  assert.equal(selectChannel(worlds,'golf',{worlds:{bourbon:'normal'}}),'golf','an intentionally inspected empty channel must stay selected');
  assert.equal(selectChannel(worlds,'removed',{worlds:{travel:'normal'}}),'travel');
  assert.equal(selectChannel([]),'');
  const library={content:[{id:'b',worlds:['bourbon']},{id:'both',worlds:['bourbon','travel']},{id:'t',worlds:['travel']}]};
  assert.deepEqual(channelVideos(library,'bourbon').map(video=>video.id),['b','both']);
  assert.deepEqual(channelVideos(library,'golf'),[]);
  assert.deepEqual(channelVideos(null,'bourbon'),[]);
});

test('screen status requires a current online playback report, regardless of acknowledgments or last title',()=>{
  const connected={online:true,playing:0,current_title:'Yesterday’s video',last_ack:123,lastCommand:{status:'applied'},programming:{availableCount:3}};
  assert.equal(screenStatus(connected).label,'Connected · not playing');
  assert.match(screenStatus(connected).detail,/Last played:/);
  assert.equal(screenStatus({...connected,lastCommand:{status:'blocked'}}).label,'Connected · not playing');
  assert.equal(screenStatus({...connected,playing:1}).label,'Playing');
  assert.equal(screenStatus({...connected,online:false,playing:1}).label,'Offline','stale playing bits must never overrule a missing heartbeat');
  assert.equal(screenStatus({...connected,programming:{availableCount:0}}).label,'No content playing');
  assert.equal(screenStatus(null).label,'No screen connected');
});

test('higher-priority assignments remain visible to prevent a direct channel choice from pretending to replace them',()=>{
  for(const [source,name] of [['schedule','Happy hour'],['environment','Dining room'],['profile','Evening selection']]){
    assert.deepEqual(programOverride({programming:{source,sourceName:name}}),{source,name});
  }
  for(const source of ['screen','venue'])assert.equal(programOverride({programming:{source}}),null);
  assert.equal(programOverride(null),null);
});

test('periodic refresh pauses while keyboard and touch controls retain focus',()=>{
  // Small selector-capable elements isolate the decision without a browser or DOM package.
  const element=(tag,attributes={})=>({matches:selector=>selector.split(',').some(part=>part===tag||(part==='[contenteditable="true"]'&&attributes.contenteditable==='true'))});
  for(const tag of ['input','select','textarea','button','a','summary'])assert.equal(canRefreshConsole(element(tag)),false,tag);
  assert.equal(canRefreshConsole(element('div',{contenteditable:'true'})),false);
  for(const tag of ['body','main','section'])assert.equal(canRefreshConsole(element(tag)),true,tag);
  assert.equal(canRefreshConsole(null),true);
});

test('Play changes a channel, waits for acknowledgment, then explicitly resumes only the selected screen',async()=>{
  const trace=[],feedback=[],body={kind:'apply',ids:['garage'],mix:{mode:'single',worlds:{bourbon:'normal'},minutes:30,seed:1,subcategories:{}}};
  let nextId=1;
  const result=await dispatchScreenCommand({
    body,
    send:async command=>{
      trace.push({send:structuredClone(command)});
      body.ids[0]='bedroom'; // A later selection must not change the retained target.
      return {commands:[{id:nextId++,tvId:'garage',status:'pending'}]};
    },
    readStatus:async ids=>{trace.push({read:ids});return {commands:ids.map(id=>({id,tvId:'garage',status:'applied'}))};},
    onStatus:rows=>feedback.push(rows[0].status),
    wait:async()=>{trace.push({wait:true});}
  });
  assert.deepEqual(trace,[
    {send:{...body,ids:['garage']}},{wait:true},{read:[1]},
    {send:{kind:'play',ids:['garage']}},{wait:true},{read:[2]}
  ]);
  assert.deepEqual(feedback,['pending','applied','pending','applied']);
  assert.equal(result.playRequested,true);
  assert.deepEqual(result.commands,[{id:2,tvId:'garage',status:'applied'}]);
});

test('a blocked, offline, absent, or still-pending channel change never starts playback',async()=>{
  for(const state of ['blocked','offline','absent','pending']){
    const sent=[];let reads=0;
    const commands=state==='absent'?[]:[{id:1,tvId:'garage',status:state}];
    const result=await dispatchScreenCommand({
      body:{kind:'apply',ids:['garage']},
      send:async body=>{sent.push(body.kind);return {commands};},
      readStatus:async()=>{reads++;return {commands};},
      wait:async()=>{},maxPolls:2
    });
    assert.deepEqual(sent,['apply'],state);
    assert.equal(result.playRequested,false,state);
    assert.equal(reads,state==='pending'?2:0,state);
  }
});

test('leaving the screen before or during acknowledgment cancels the subsequent Play command',async()=>{
  let sends=0;
  const never=await dispatchScreenCommand({body:{kind:'play',ids:['garage']},send:async()=>{sends++;return {commands:[]};},readStatus:async()=>({commands:[]}),isCurrent:()=>false});
  assert.equal(sends,0);assert.equal(never.playRequested,false);
  let current=true,reads=0;
  const changed=await dispatchScreenCommand({
    body:{kind:'apply',ids:['garage']},isCurrent:()=>current,
    send:async()=>{sends++;return {commands:[{id:1,status:'pending'}]};},
    wait:async()=>{current=false;},
    readStatus:async()=>{reads++;return {commands:[{id:1,status:'applied'}]};}
  });
  assert.equal(sends,1);assert.equal(reads,0);assert.equal(changed.playRequested,false);
});

test('a command-status failure does not turn an unconfirmed channel change into Play',async()=>{
  const sent=[];
  await assert.rejects(dispatchScreenCommand({
    body:{kind:'apply',ids:['garage']},
    send:async body=>{sent.push(body.kind);return {commands:[{id:1,status:'pending'}]};},
    readStatus:async()=>{throw new Error('Status unavailable');},wait:async()=>{}
  }),/Status unavailable/);
  assert.deepEqual(sent,['apply']);
});

test('direct remote commands send once, and blocked playback remains visibly blocked',async()=>{
  for(const kind of ['play','pause','next','mute']){
    const sent=[];
    const result=await dispatchScreenCommand({
      body:{kind,ids:['garage'],...(kind==='mute'?{muted:true}:{})},
      send:async body=>{sent.push(body);return {commands:[{id:1,status:kind==='play'?'blocked':'applied',detail:kind==='play'?'Tap the screen to allow playback':''}]};},
      readStatus:async()=>{assert.fail('A completed command needs no poll');}
    });
    assert.equal(sent.length,1);assert.equal(sent[0].kind,kind);assert.deepEqual(sent[0].ids,['garage']);
    assert.equal(result.commands[0].status,kind==='play'?'blocked':'applied');
  }
});
