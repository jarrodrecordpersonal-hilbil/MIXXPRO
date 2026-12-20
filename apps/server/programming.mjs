import {WORLDS, entitled} from '../../packages/domain/src/runtime.mjs';

const array = value => {
  if (Array.isArray(value)) return value;
  try { const parsed = JSON.parse(value || '[]'); return Array.isArray(parsed) ? parsed : []; }
  catch { return []; }
};

/** Read-only operator metadata. Never creates manifests, media URLs, or QR tokens. */
export function programmingLibrary(db, venue, {demo = false, now = Date.now()} = {}) {
  const rows = db.all('SELECT id,title,worlds,tags,duration,provider,status,ready,rights_confirmed,rights_until,clean,premium_only,sponsor FROM content ORDER BY created_at DESC,id');
  const content = rows.filter(row => entitled(row, venue.plan, now) && !row.sponsor && (demo || row.provider !== 'demo') && row.duration > 0)
    .map(row => ({id:row.id,title:row.title,worlds:array(row.worlds),tags:array(row.tags),duration:row.duration,clean:!!row.clean,premiumOnly:!!row.premium_only,sponsor:false}));
  return {content,availableCount:content.length,worlds:WORLDS.map(world => ({id:world.id,name:world.name,description:world.description,availableCount:content.filter(video => video.worlds.includes(world.id)).length}))};
}

export function matchingProgramVideos(content, mix) {
  return content.filter(video => Object.keys(mix?.worlds || {}).some(world => {
    const topics = mix?.subcategories?.[world] || [];
    return video.worlds.includes(world) && (!topics.length || topics.some(topic => video.tags.includes(topic)));
  }));
}

export function screenProgramming(context, tv, venue, library, stamp = Date.now()) {
  // tvRows returns a parsed mix; effective() also serves raw device rows.
  const current = context.effective({...tv,mix:tv.mix ? JSON.stringify(tv.mix) : null}, venue);
  const source = current.scheduleId ? 'schedule' : current.environmentId ? 'environment' : current.savedMixxId ? 'profile' : tv.mix ? 'screen' : 'venue';
  const sourceName = current.scheduleName || current.environmentName || current.savedMixxName || (source === 'screen' ? 'Screen selection' : 'Venue default');
  const command = context.db.get('SELECT id,kind,payload,expires_at FROM commands WHERE tv_id=? ORDER BY id DESC LIMIT 1', tv.id);
  let lastCommand = null;
  if (command) {
    const payload = context.parse(command.payload, {});
    const status = payload.result || (command.expires_at <= stamp ? 'expired' : tv.online ? 'pending' : 'offline');
    lastCommand = {id:command.id,kind:command.kind,status,detail:payload.resultDetail || ''};
  }
  return {...tv,programming:{mix:current.mix,worldNames:Object.keys(current.mix.worlds || {}).map(id => WORLDS.find(world => world.id === id)?.name || id),availableCount:matchingProgramVideos(library.content,current.mix).length,source,sourceName,scheduleId:current.scheduleId || null,savedMixxId:current.savedMixxId || null,environmentId:current.environmentId || null},lastCommand};
}
