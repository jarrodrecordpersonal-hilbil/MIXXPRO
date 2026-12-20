/** Pure view decisions for the single-screen operator console. */
export function selectScreen(tvs=[],selectedId=''){
  return tvs.find(tv=>tv.id===selectedId)||tvs.find(tv=>tv.online)||tvs[0]||null;
}
export function selectChannel(worlds=[],selectedId='',mix=null){
  if(selectedId&&worlds.some(world=>world.id===selectedId))return selectedId;
  const current=Object.keys(mix?.worlds||{});
  return worlds.find(world=>current.includes(world.id)&&world.availableCount>0)?.id||worlds.find(world=>world.availableCount>0)?.id||worlds[0]?.id||'';
}
export function channelVideos(library,channelId){
  return (library?.content||[]).filter(item=>Array.isArray(item.worlds)&&item.worlds.includes(channelId));
}
export function mixVideos(library,mix){
  return (library?.content||[]).filter(item=>Object.keys(mix?.worlds||{}).some(world=>{
    const topics=mix?.subcategories?.[world]||[];
    return item.worlds?.includes(world)&&(!topics.length||topics.some(topic=>item.tags?.includes(topic)));
  }));
}
export function screenStatus(tv){
  if(!tv)return {label:'No screen connected',tone:'neutral',detail:'Add a screen to begin.'};
  if(!tv.online)return {label:'Offline',tone:'neutral',detail:'Open the player on this screen to connect.'};
  if(tv.playing)return {label:'Playing',tone:'playing',detail:tv.current_title||'Playback reported by the screen'};
  if(tv.programming?.availableCount===0)return {label:'No content playing',tone:'neutral',detail:'No videos are available in its assigned channel.'};
  return {label:'Connected · not playing',tone:'neutral',detail:tv.current_title?`Last played: ${tv.current_title}`:'Choose a channel below, then press Play.'};
}
export function programOverride(tv){
  const p=tv?.programming;
  return p&&['schedule','environment','profile'].includes(p.source)?{source:p.source,name:p.sourceName||({schedule:'Active schedule',environment:'Assigned environment',profile:'Saved program'})[p.source]}:null;
}
export function canRefreshConsole(activeElement){
  return !activeElement?.matches?.('input,select,textarea,button,a,summary,[contenteditable="true"]');
}
/** Apply is not Play: preserve the target and wait for the content command's ack. */
export async function dispatchScreenCommand({body,send,readStatus,isCurrent=()=>true,onStatus=()=>{},wait=ms=>new Promise(resolve=>setTimeout(resolve,ms)),maxPolls=20}){
  const original={...body,ids:[...body.ids]};
  async function sendAndTrack(command){
    if(!isCurrent())return [];
    let rows=(await send(command)).commands||[];
    if(isCurrent())onStatus(rows);
    for(let n=0;n<maxPolls&&rows.some(row=>row.status==='pending');n++){
      await wait(750);if(!isCurrent())return [];
      rows=(await readStatus(rows.map(row=>row.id))).commands||[];
      if(isCurrent())onStatus(rows);
    }
    return rows;
  }
  let commands=await sendAndTrack(original),playRequested=false;
  if(original.kind==='apply'&&isCurrent()&&commands.length&&commands.every(row=>row.status==='applied')){
    playRequested=true;commands=await sendAndTrack({kind:'play',ids:[...original.ids]});
  }
  return {commands,playRequested};
}
