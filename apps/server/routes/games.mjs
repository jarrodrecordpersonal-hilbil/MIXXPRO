import {scoreRows,teamRows,teamRules} from '../game-standings.mjs';
import {participantCookie,participantFor,accountParticipant,accountWrite,bindAccount,gameAccountView} from '../game-identity.mjs';
import {mapContinuationFor} from '../billboards.mjs';

function presentedScreen(context,eventId,venueId,screenId,completed=false){
 if(typeof screenId!=='string'||!screenId||screenId.length>80)return null;
 const {db,config}=context,tv=db.get('SELECT * FROM tvs WHERE id=? AND venue_id=? AND revoked=0',screenId,venueId);
 if(!tv)return null;
 // Live QR selection mirrors the player. Final guests can retain their completed context.
 const statuses=completed?"('open','live','final')":"('open','live')";
 const presentation=db.get(`SELECT p.event_id FROM event_presentations p JOIN tasting_events e ON e.id=p.event_id WHERE p.venue_id=? AND p.active=1 AND e.status IN ${statuses} AND (p.group_name='' OR p.group_name=?) ORDER BY p.updated_at DESC LIMIT 1`,venueId,tv.group_name||'');
 if(presentation?.event_id!==eventId)return null;
 const venue=context.getVenue(venueId),allowed=context.tvRows(venueId).slice(0,venue.plan==='free'?config.FREE_TV_LIMIT:venue.seats);
 if(!allowed.some(row=>row.id===tv.id))return null;
 return {tv,settings:context.effective(tv,venue)};
}

export function eventView(db,event){
 const entries=db.all('SELECT id,seed,name,story FROM tasting_entries WHERE event_id=? ORDER BY seed',event.id);
 const matchups=db.all('SELECT id,round,slot,entry_a_id AS entryAId,entry_b_id AS entryBId FROM tasting_matchups WHERE event_id=? ORDER BY round,slot',event.id);
 const judges=db.all('SELECT id,name FROM tasting_judges WHERE event_id=? ORDER BY name',event.id);
 const outcomes=db.all('SELECT o.matchup_id AS matchupId,o.winner_entry_id AS winnerEntryId,o.revision,o.published_at AS publishedAt,o.corrected_at AS correctedAt FROM tasting_outcomes o JOIN tasting_matchups m ON m.id=o.matchup_id WHERE m.event_id=?',event.id);
 return {id:event.id,code:event.code,name:event.name,status:event.status,phase:event.phase||'lobby',phaseDeadline:event.phase_deadline||null,activeMatchupId:event.active_matchup_id||null,stateRevision:event.state_revision||0,scoringVersion:event.scoring_version,teamRules:teamRules(db,event.id),entries,matchups,judges,outcomes};
}
export async function gameRoutes(context){
 const {req,res,path,method,url,b,db,config,json,audit,transaction,access,admin,id,now,token,hash,fail,text,qrSvg}=context;
 if(method==='GET'&&/^\/game-qr\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\.svg$/.test(path)){
  const [, ,code,file]=path.split('/'),venueCode=file.slice(0,-4);
  const venue=db.get("SELECT v.id,e.id AS eventId FROM venues v JOIN event_presentations p ON p.venue_id=v.id JOIN tasting_events e ON e.id=p.event_id WHERE v.qr_code=? AND e.code=? AND p.active=1 AND e.status IN ('open','live') LIMIT 1",venueCode,code);
  if(!venue)fail(404,'Event QR is not available.');
  const screenId=url.searchParams.get('t');
  if(url.searchParams.has('t')){
   const scoped=url.searchParams.getAll('t').length===1?presentedScreen(context,venue.eventId,venue.id,screenId):null;
   if(!scoped||scoped.settings.playbackMode==='clean'||scoped.settings.showQr===false)fail(404,'Event QR is not available for this screen.');
  }
  const query=new URLSearchParams({v:venueCode,...(screenId?{t:screenId}:{})});
  let svg;try{svg=qrSvg(`${config.APP_ORIGIN}/games/${code}?${query}`).replace('Venue QR code','Join Bourbon Games');}
  catch{fail(400,'The event QR address is too long. Ask your administrator to configure a shorter app address.');}
  res.writeHead(200,{'Content-Type':'image/svg+xml','Cache-Control':'no-store'});return res.end(svg);
 }
 if(method==='POST'&&path==='/api/admin/games/proof-trials-demo'){
  const user=admin(req);if(!config.DEMO_MODE)fail(403,'Proof Trials fixtures are available only in demo mode.');
  const existing=db.get("SELECT id,code FROM tasting_events WHERE code='PROOF26'");if(existing){db.run("INSERT OR IGNORE INTO game_team_rules(event_id,team_size) SELECT id,5 FROM tasting_events WHERE id=? AND phase='lobby' AND status IN ('open','live')",existing.id);return json(res,200,{ok:true,...existing});}
  const eventId=id(),created=now(),names=['Oak & Ember','River Proof','Warehouse Nine','Copper Trail'];
  transaction(()=>{db.run("INSERT INTO tasting_events(id,code,name,status,created_at,updated_at) VALUES(?,?,?,?,?,?)",eventId,'PROOF26','Proof Trials · Fictional Demo','open',created,created);
   db.run('INSERT INTO game_team_rules(event_id,team_size) VALUES(?,5)',eventId);
   const entryIds=names.map((name,i)=>{const x=id();db.run('INSERT INTO tasting_entries(id,event_id,seed,name,story) VALUES(?,?,?,?,?)',x,eventId,i+1,name,'Fictional tasting entry for product testing.');return x;});
   db.run('INSERT INTO tasting_matchups(id,event_id,round,slot,entry_a_id,entry_b_id) VALUES(?,?,?,?,?,?)',id(),eventId,1,1,entryIds[0],entryIds[1]);
   db.run('INSERT INTO tasting_matchups(id,event_id,round,slot,entry_a_id,entry_b_id) VALUES(?,?,?,?,?,?)',id(),eventId,1,2,entryIds[2],entryIds[3]);
   for(const name of ['Judge Rowan','Judge Ellis'])db.run('INSERT INTO tasting_judges(id,event_id,name) VALUES(?,?,?)',id(),eventId,name);
   db.run('INSERT INTO tasting_event_operators(event_id,user_id,created_at) VALUES(?,?,?)',eventId,user.id,created);
   const firstJudge=db.get('SELECT id FROM tasting_judges WHERE event_id=? ORDER BY name LIMIT 1',eventId);if(firstJudge)db.run('INSERT INTO tasting_judge_users(judge_id,user_id,created_at) VALUES(?,?,?)',firstJudge.id,user.id,created);
  });audit(user.id,null,'proof_trials.demo_created',{eventId});return json(res,201,{ok:true,id:eventId,code:'PROOF26'});
 }
 if(method==='POST'&&path==='/api/admin/games/whiskey-draft-demo'){
  const user=admin(req);if(!config.DEMO_MODE)fail(403,'Whiskey Draft fixtures are available only in demo mode.');
  const existing=db.get("SELECT id,code FROM tasting_events WHERE code='DRAFT26'");if(existing){db.run("INSERT OR IGNORE INTO game_team_rules(event_id,team_size) SELECT id,5 FROM tasting_events WHERE id=? AND phase='lobby' AND status IN ('open','live')",existing.id);return json(res,200,{ok:true,...existing});}
  const eventId=id(),created=now(),names=['Honey Barrel','High Rye','Charred Oak','River Proof'];
  transaction(()=>{db.run("INSERT INTO tasting_events(id,code,name,status,created_at,updated_at) VALUES(?,?,?,?,?,?)",eventId,'DRAFT26','Whiskey Draft · Opening Night','open',created,created);
   db.run('INSERT INTO game_team_rules(event_id,team_size) VALUES(?,5)',eventId);
   const entryIds=names.map((name,i)=>{const x=id();db.run('INSERT INTO tasting_entries(id,event_id,seed,name,story) VALUES(?,?,?,?,?)',x,eventId,i+1,name,'Fictional whiskey profile for product testing.');return x;});
   db.run('INSERT INTO tasting_matchups(id,event_id,round,slot,entry_a_id,entry_b_id) VALUES(?,?,?,?,?,?)',id(),eventId,1,1,entryIds[0],entryIds[1]);
   db.run('INSERT INTO tasting_matchups(id,event_id,round,slot,entry_a_id,entry_b_id) VALUES(?,?,?,?,?,?)',id(),eventId,1,2,entryIds[2],entryIds[3]);
   for(const name of ['The House','Guest Judge'])db.run('INSERT INTO tasting_judges(id,event_id,name) VALUES(?,?,?)',id(),eventId,name);
   db.run('INSERT INTO tasting_event_operators(event_id,user_id,created_at) VALUES(?,?,?)',eventId,user.id,created);
   const firstJudge=db.get('SELECT id FROM tasting_judges WHERE event_id=? ORDER BY name LIMIT 1',eventId);if(firstJudge)db.run('INSERT INTO tasting_judge_users(judge_id,user_id,created_at) VALUES(?,?,?)',firstJudge.id,user.id,created);
  });audit(user.id,null,'whiskey_draft.demo_created',{eventId});return json(res,201,{ok:true,id:eventId,code:'DRAFT26'});
 }
 if(method==='POST'&&path==='/api/admin/games/whiskey-draft'){
  const user=admin(req),eventName=text(b.name,'Event name',80),code=text(b.code,'Event code',12).toUpperCase();
  if(!/^[A-Z0-9_-]{4,12}$/.test(code))fail(400,'Event code must be 4–12 letters, numbers, dashes or underscores.');
  if(db.get('SELECT 1 FROM tasting_events WHERE code=?',code))fail(409,'That event code is already in use.');
  const entries=[b.entry1,b.entry2,b.entry3,b.entry4].map((value,i)=>text(value,`Pour ${i+1}`,50));
  const judges=[b.judge1,b.judge2].filter(value=>typeof value==='string'&&value.trim()).map((value,i)=>text(value,`Judge ${i+1}`,50));
  if(new Set(entries.map(value=>value.toLocaleLowerCase())).size!==entries.length)fail(400,'Each pour needs a different name.');
  if(!judges.length)fail(400,'Add at least one judge.');
  if(new Set(judges.map(value=>value.toLocaleLowerCase())).size!==judges.length)fail(400,'Each judge needs a different name.');
  const eventId=id(),created=now();
  transaction(()=>{
   db.run('INSERT INTO tasting_events(id,code,name,status,created_at,updated_at) VALUES(?,?,?,?,?,?)',eventId,code,eventName,'open',created,created);
   db.run('INSERT INTO game_team_rules(event_id,team_size) VALUES(?,5)',eventId);
   const entryIds=entries.map((name,i)=>{const entryId=id();db.run('INSERT INTO tasting_entries(id,event_id,seed,name,story) VALUES(?,?,?,?,?)',entryId,eventId,i+1,name,'Whiskey Draft entry.');return entryId;});
   db.run('INSERT INTO tasting_matchups(id,event_id,round,slot,entry_a_id,entry_b_id) VALUES(?,?,?,?,?,?)',id(),eventId,1,1,entryIds[0],entryIds[1]);
   db.run('INSERT INTO tasting_matchups(id,event_id,round,slot,entry_a_id,entry_b_id) VALUES(?,?,?,?,?,?)',id(),eventId,1,2,entryIds[2],entryIds[3]);
   for(const name of judges){const judgeId=id();db.run('INSERT INTO tasting_judges(id,event_id,name) VALUES(?,?,?)',judgeId,eventId,name);db.run('INSERT INTO tasting_judge_users(judge_id,user_id,created_at) VALUES(?,?,?)',judgeId,user.id,created);}
   db.run('INSERT INTO tasting_event_operators(event_id,user_id,created_at) VALUES(?,?,?)',eventId,user.id,created);
  });
  audit(user.id,null,'whiskey_draft.created',{eventId,code,entryCount:entries.length,judgeCount:judges.length});
  return json(res,201,{ok:true,id:eventId,code});
 }
 if(method==='POST'&&path.startsWith('/api/public/games/')&&path.endsWith('/link-device')){
  const code=path.split('/')[4],event=db.get("SELECT * FROM tasting_events WHERE code=? AND status!='draft'",code);if(!event)fail(404,'Event not found.');
  const raw=participantCookie(req);const participant=participantFor(context,event.id);if(!participant)fail(401,'Join the event first.');
  if(accountParticipant(context,event.id))fail(409,'Sign in to your account on the other device to restore this player.');
  const link=token(9).toUpperCase(),expires=now()+10*60000;transaction(()=>{db.run('DELETE FROM game_identity_links WHERE participant_id=? AND used_at IS NULL',participant.id);db.run('INSERT INTO game_identity_links(code_hash,participant_id,expires_at) VALUES(?,?,?)',hash(link),participant.id,expires);});return json(res,201,{code:link,expiresAt:expires});
 }
 if(method==='POST'&&path.startsWith('/api/public/games/')&&path.endsWith('/resume')){
  const code=path.split('/')[4],event=db.get("SELECT * FROM tasting_events WHERE code=? AND status!='draft'",code);if(!event)fail(404,'Event not found.');
  const link=text(b.code,'Resume code',20).toUpperCase(),row=db.get('SELECT l.*,p.event_id,p.display_name FROM game_identity_links l JOIN game_participants p ON p.id=l.participant_id WHERE l.code_hash=? AND l.expires_at>? AND l.used_at IS NULL',hash(link),now());if(!row||row.event_id!==event.id)fail(400,'Resume code is invalid or expired.');
  if(db.get('SELECT 1 FROM game_account_participants WHERE participant_id=?',row.participant_id))fail(403,'Sign in to the saved account to restore this player.');
  let raw=participantCookie(req),credentialHash=raw?hash(raw):null;
  if(!raw){raw=token(32);credentialHash=hash(raw);}
  transaction(()=>{
   const fresh=db.get('SELECT used_at,expires_at FROM game_identity_links WHERE code_hash=?',hash(link));if(!fresh||fresh.used_at!==null||fresh.expires_at<=now())fail(400,'Resume code is invalid or expired.');
   const existing=db.get('SELECT participant_id,revoked_at FROM game_participant_credentials WHERE event_id=? AND credential_hash=?',event.id,credentialHash);
   if(existing?.revoked_at!=null)fail(401,'This device no longer has access to this event.');
   if(existing&&existing.participant_id!==row.participant_id)fail(409,'This device already has a different participant in this event.');
   if(!existing)db.run('INSERT INTO game_participant_credentials(event_id,credential_hash,participant_id,created_at) VALUES(?,?,?,?)',event.id,credentialHash,row.participant_id,now());
   db.run('UPDATE game_identity_links SET used_at=? WHERE code_hash=? AND used_at IS NULL',now(),hash(link));db.run('UPDATE game_participants SET last_seen=? WHERE id=?',now(),row.participant_id);
  });
  res.setHeader('Set-Cookie','mixx_game='+raw+'; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000'+(config.PRODUCTION?'; Secure':''));return json(res,200,{participant:{id:row.participant_id,name:row.display_name},event:eventView(db,event)});
 }
 if(method==='POST'&&path.startsWith('/api/games/')&&path.endsWith('/phase')){
  const {venue,user}=access(req,true),eventId=path.split('/')[3],event=db.get('SELECT * FROM tasting_events WHERE id=?',eventId);if(!event)fail(404,'Event not found.');
  if(!db.get('SELECT 1 FROM tasting_event_operators WHERE event_id=? AND user_id=?',eventId,user.id))fail(403,'Event operator access required.');
  const phase=['lobby','predictions','judging','results','complete'].includes(b.phase)?b.phase:null;if(!phase)fail(400,'Choose a valid event phase.');if(!Number.isInteger(b.expectedRevision)||b.expectedRevision!==event.state_revision)fail(409,'Event state changed. Refresh before controlling it.');
  let matchupId=null,matchup=null;if(b.matchupId){matchup=db.get('SELECT * FROM tasting_matchups WHERE id=? AND event_id=?',text(b.matchupId,'Matchup',80),eventId);if(!matchup)fail(404,'Matchup not found.');matchupId=matchup.id;}
  const allowed={open:['lobby','predictions'],lobby:['predictions','complete'],predictions:['judging','complete'],judging:['results','complete'],results:['predictions','complete'],complete:[]},current=event.status==='final'?'complete':event.phase||'lobby';if(!allowed[current]?.includes(phase))fail(409,'That event phase transition is not allowed.');if(phase==='predictions'&&!matchupId)fail(400,'Choose the active matchup for predictions.');if(phase==='predictions'&&(matchup.predictions_locked_at||db.get('SELECT 1 FROM tasting_outcomes WHERE matchup_id=?',matchupId)))fail(409,'That matchup is permanently locked for predictions.');if(['judging','results'].includes(phase)&&event.active_matchup_id&&matchupId!==event.active_matchup_id)fail(409,'Continue with the active matchup.');
  const seconds=b.seconds===undefined?null:Math.max(5,Math.min(3600,Number(b.seconds)||0)),deadline=seconds===null?null:now()+seconds*1000,status=phase==='complete'?'final':'live',stamp=now();transaction(()=>{if(['predictions','complete'].includes(phase))db.run('UPDATE game_team_rules SET locked_at=COALESCE(locked_at,?) WHERE event_id=?',stamp,eventId);if(current==='predictions'&&event.active_matchup_id)db.run('UPDATE tasting_matchups SET predictions_locked_at=COALESCE(predictions_locked_at,?) WHERE id=?',stamp,event.active_matchup_id);const result=db.run('UPDATE tasting_events SET phase=?,phase_deadline=?,active_matchup_id=?,status=?,state_revision=state_revision+1,updated_at=? WHERE id=? AND state_revision=?',phase,deadline,matchupId,status,stamp,eventId,b.expectedRevision);if(result.changes!==1)fail(409,'Event state changed. Refresh before controlling it.');});audit(user.id,venue.id,'game.phase.changed',{eventId,phase,matchupId,deadline,revision:event.state_revision+1});return json(res,200,{ok:true,event:eventView(db,db.get('SELECT * FROM tasting_events WHERE id=?',eventId))});
 }
 if(method==='POST'&&path.startsWith('/api/games/')&&path.endsWith('/judge-submit')){
  const {venue,user}=access(req,true),eventId=path.split('/')[3];
  const matchup=db.get('SELECT * FROM tasting_matchups WHERE id=? AND event_id=?',text(b.matchupId,'Matchup',80),eventId);if(!matchup)fail(404,'Matchup not found.');const judgeId=text(b.judgeId,'Judge',80);if(!db.get('SELECT j.id FROM tasting_judges j JOIN tasting_judge_users ju ON ju.judge_id=j.id WHERE j.id=? AND j.event_id=? AND ju.user_id=?',judgeId,eventId,user.id))fail(403,'Assigned judge access required.');const winner=text(b.winnerEntryId,'Winner',80);if(![matchup.entry_a_id,matchup.entry_b_id].includes(winner))fail(400,'Winner must be in the matchup.');
  const event=db.get('SELECT * FROM tasting_events WHERE id=?',eventId);if(event.status!=='live'||event.phase!=='judging'||event.active_matchup_id!==matchup.id||(event.phase_deadline&&event.phase_deadline<=now())||db.get('SELECT 1 FROM tasting_outcomes WHERE matchup_id=?',matchup.id))fail(409,'Judge submissions are closed for this matchup.');
  db.run('INSERT INTO tasting_judge_submissions(matchup_id,judge_id,winner_entry_id,submitted_at) VALUES(?,?,?,?) ON CONFLICT(matchup_id,judge_id) DO UPDATE SET winner_entry_id=excluded.winner_entry_id,submitted_at=excluded.submitted_at',matchup.id,judgeId,winner,now());audit(user.id,venue.id,'game.judge.submitted',{eventId,matchupId:matchup.id,judgeId});return json(res,200,{ok:true});
 }
 if(method==='GET'&&path.startsWith('/api/public/games/')){
  const code=path.split('/')[4],event=db.get("SELECT * FROM tasting_events WHERE code=? AND status!='draft'",code);if(!event)fail(404,'Event not found.');
  const raw=participantCookie(req),participant=participantFor(context,event.id);
  const predictions=participant?db.all('SELECT p.matchup_id AS matchupId,p.prediction_kind AS kind,p.judge_id AS judgeId,p.entry_id AS entryId,p.submitted_at AS submittedAt FROM game_predictions p JOIN tasting_matchups m ON m.id=p.matchup_id WHERE p.participant_id=? AND m.event_id=? ORDER BY p.matchup_id,p.prediction_kind,p.judge_id',participant.id,event.id):[];
  const venueCode=url.searchParams.get('v'),venue=venueCode?db.get('SELECT v.id,v.name FROM venues v JOIN event_presentations p ON p.venue_id=v.id WHERE v.qr_code=? AND p.event_id=? AND p.active=1 LIMIT 1',venueCode,event.id):null;
  const screen=venue&&url.searchParams.getAll('v').length===1&&url.searchParams.getAll('t').length===1?presentedScreen(context,event.id,venue.id,url.searchParams.get('t'),event.status==='final'):null,stamp=now();
  const continuation=screen?mapContinuationFor(db,screen.tv,screen.settings,stamp):null;
  const standings=scoreRows(db,event.id),user=context.readSession(req),myTeam=user?db.get('SELECT m.venue_id AS venueId,v.name FROM game_team_memberships m JOIN venues v ON v.id=m.venue_id WHERE m.user_id=? AND m.event_id=?',user.id,event.id):null;
  return json(res,200,{event:eventView(db,event),participant,predictions,venue,continuation,serverTime:stamp,standings,teams:teamRows(db,event.id,standings),myTeam:myTeam||null,account:gameAccountView(context,event.id),scoring:{bracket:'1 point for each published matchup winner predicted correctly.',judge:'1 point for each named judge choice predicted correctly, after the matchup result is published.'}});
 }
 if(method==='POST'&&path.startsWith('/api/public/games/')&&path.endsWith('/join')){
  const code=path.split('/')[4],event=db.get("SELECT * FROM tasting_events WHERE code=? AND status IN ('open','live')",code);if(!event)fail(404,'This event is not open.');
  const linkedVenue=b.venueCode?db.get('SELECT v.id,v.name FROM venues v JOIN event_presentations p ON p.venue_id=v.id WHERE v.qr_code=? AND p.event_id=? AND p.active=1 LIMIT 1',text(b.venueCode,'Venue code',40),event.id):null;
  if(b.venueCode&&!linkedVenue)fail(409,'This venue is no longer presenting the event. Open the guest page without the venue link to join from home.');
  const signed=context.readSession(req),profile=signed?db.get('SELECT display_name FROM game_profiles WHERE user_id=?',signed.id):null;
  const displayName=profile?.display_name||text(b.name,'Display name',40),kind=linkedVenue||b.locationKind==='venue'?'venue':'home',roomKey=linkedVenue?'event-qr':kind==='venue'?text(b.roomKey||'','Room',40,true):'home';
  let raw=participantCookie(req);if(!raw){raw=token(32);res.setHeader('Set-Cookie',`mixx_game=${raw}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${config.PRODUCTION?'; Secure':''}`);}
  const identity=hash(raw),created=now();let participant=participantFor(context,event.id);
  if(db.get('SELECT 1 FROM game_participant_credentials WHERE event_id=? AND credential_hash=? AND revoked_at IS NOT NULL',event.id,identity))fail(401,'This device no longer has access to this event.');
  if(profile){if(!config.GAME_ACCOUNTS_ENABLED)fail(403,'Player accounts are not enabled for this pilot.');accountWrite(context);participant=transaction(()=>bindAccount(context,event,signed));}
  else if(!participant){if(db.get('SELECT 1 FROM game_participant_credentials c JOIN game_account_participants a ON a.participant_id=c.participant_id WHERE c.event_id=? AND c.credential_hash=?',event.id,identity))fail(401,'Sign in to restore the account saved on this browser.');const participantId=id();transaction(()=>{db.run('INSERT INTO game_participants(id,event_id,identity_hash,display_name,created_at,last_seen) VALUES(?,?,?,?,?,?)',participantId,event.id,identity,displayName,created,created);db.run('INSERT INTO game_participant_credentials(event_id,credential_hash,participant_id,created_at) VALUES(?,?,?,?)',event.id,identity,participantId,created);});participant=db.get('SELECT * FROM game_participants WHERE id=?',participantId);}else db.run('UPDATE game_participants SET display_name=?,last_seen=? WHERE id=?',displayName,created,participant.id);
  const venueId=linkedVenue?.id||(kind==='venue'&&typeof b.venueId==='string'?b.venueId:null);db.run('INSERT INTO game_participation(participant_id,location_kind,venue_id,room_key,last_seen) VALUES(?,?,?,?,?) ON CONFLICT(participant_id,location_kind,room_key) DO UPDATE SET last_seen=excluded.last_seen',participant.id,kind,venueId,roomKey,created);
  return json(res,200,{participant:{id:participant.id,name:displayName},event:eventView(db,event)});
 }
 if(method==='POST'&&path.startsWith('/api/public/games/')&&path.endsWith('/predict')){
  const code=path.split('/')[4],event=db.get("SELECT * FROM tasting_events WHERE code=? AND status='live'",code);if(!event||event.phase!=='predictions'||!event.active_matchup_id||(event.phase_deadline&&event.phase_deadline<=now()))fail(409,'Predictions are closed.');
  const raw=participantCookie(req);const participant=participantFor(context,event.id);if(!participant)fail(401,'Join the event first.');
  if(accountParticipant(context,event.id))accountWrite(context);
  const matchup=db.get('SELECT * FROM tasting_matchups WHERE id=? AND event_id=?',text(b.matchupId,'Matchup',80),event.id);if(!matchup)fail(404,'Matchup not found.');if(matchup.id!==event.active_matchup_id)fail(409,'That matchup is not open for predictions.');if(matchup.predictions_locked_at||db.get('SELECT 1 FROM tasting_outcomes WHERE matchup_id=?',matchup.id))fail(409,'Predictions are permanently locked for that matchup.');
  const entryId=text(b.entryId,'Entry',80);if(![matchup.entry_a_id,matchup.entry_b_id].includes(entryId))fail(400,'Choose an entry in this matchup.');
  const kind=b.kind==='judge'?'judge':'bracket';let judgeId='';if(kind==='judge'){judgeId=text(b.judgeId,'Judge',80);if(!db.get('SELECT id FROM tasting_judges WHERE id=? AND event_id=?',judgeId,event.id))fail(404,'Judge not found.');}
  db.run('INSERT INTO game_predictions(participant_id,matchup_id,prediction_kind,judge_id,entry_id,submitted_at) VALUES(?,?,?,?,?,?) ON CONFLICT(participant_id,matchup_id,prediction_kind,judge_id) DO UPDATE SET entry_id=excluded.entry_id,submitted_at=excluded.submitted_at',participant.id,matchup.id,kind,judgeId,entryId,now());return json(res,200,{ok:true});
 }
 if(method==='POST'&&path.startsWith('/api/games/')&&path.endsWith('/present')){
  const {venue,user}=access(req,true),eventId=path.split('/')[3],event=db.get("SELECT * FROM tasting_events WHERE id=? AND status IN ('open','live')",eventId);if(!event)fail(404,'Event not found.');
  const groupName=text(b.groupName||'','TV group',40,true);if(groupName&&!db.get('SELECT id FROM tvs WHERE venue_id=? AND group_name=? AND revoked=0',venue.id,groupName))fail(404,'TV group not found.');
  db.run('INSERT INTO event_presentations(event_id,venue_id,group_name,active,created_at,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(event_id,venue_id,group_name) DO UPDATE SET active=1,updated_at=excluded.updated_at',event.id,venue.id,groupName,1,now(),now());audit(user.id,venue.id,'game.presented',{eventId,groupName});return json(res,200,{ok:true});
 }
 if(method==='POST'&&path.startsWith('/api/admin/games/')&&path.endsWith('/publish-outcome')){
  const user=admin(req),eventId=path.split('/')[4],matchup=db.get('SELECT * FROM tasting_matchups WHERE id=? AND event_id=?',text(b.matchupId,'Matchup',80),eventId);if(!matchup)fail(404,'Matchup not found.');const winner=text(b.winnerEntryId,'Winner',80);if(![matchup.entry_a_id,matchup.entry_b_id].includes(winner))fail(400,'Winner must be in the matchup.');
  const prior=db.get('SELECT * FROM tasting_outcomes WHERE matchup_id=?',matchup.id),event=db.get('SELECT * FROM tasting_events WHERE id=?',eventId),stamp=now();
  if(!Number.isInteger(b.expectedRevision)||b.expectedRevision!==(prior?.revision||0))fail(409,'Result changed. Refresh and review the winner before publishing.');
  if(!prior&&(event.status!=='live'||!['judging','results'].includes(event.phase)||event.active_matchup_id!==matchup.id))fail(409,'Publish only the active matchup after predictions close.');
  db.run('INSERT INTO tasting_outcomes(matchup_id,winner_entry_id,revision,published_at,corrected_at) VALUES(?,?,?,?,?) ON CONFLICT(matchup_id) DO UPDATE SET winner_entry_id=excluded.winner_entry_id,revision=tasting_outcomes.revision+1,corrected_at=excluded.published_at',matchup.id,winner,prior?prior.revision+1:1,stamp,prior?stamp:null);audit(user.id,null,'game.outcome.published',{eventId,matchupId:matchup.id,corrected:!!prior});return json(res,200,{ok:true,standings:scoreRows(db,eventId),teams:teamRows(db,eventId)});
 }
}
