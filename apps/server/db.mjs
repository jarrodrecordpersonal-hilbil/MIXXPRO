import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
export function openDatabase(path){
  if(path!==':memory:')mkdirSync(dirname(path),{recursive:true,mode:0o700});
  const raw=new DatabaseSync(path);raw.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
  raw.exec(readFileSync(new URL('../../packages/db/migrations/001_pilot.sql',import.meta.url),'utf8'));
  raw.exec(readFileSync(new URL('../../packages/db/migrations/002_music_requests.sql',import.meta.url),'utf8'));
  if(!raw.prepare('SELECT version FROM migrations WHERE version=3').get()){
    raw.exec('BEGIN IMMEDIATE');
    try{raw.exec(readFileSync(new URL('../../packages/db/migrations/003_screen_activity.sql',import.meta.url),'utf8'));raw.exec('COMMIT');}
    catch(error){raw.exec('ROLLBACK');raw.close();throw error;}
  }
  if(!raw.prepare('SELECT version FROM migrations WHERE version=4').get()){
    raw.exec('BEGIN IMMEDIATE');
    try{raw.exec(readFileSync(new URL('../../packages/db/migrations/004_venue_playback_controls.sql',import.meta.url),'utf8'));raw.exec('COMMIT');}
    catch(error){raw.exec('ROLLBACK');raw.close();throw error;}
  }
  if(!raw.prepare('SELECT version FROM migrations WHERE version=5').get()){
    raw.exec('BEGIN IMMEDIATE');
    try{raw.exec(readFileSync(new URL('../../packages/db/migrations/005_curated_environments.sql',import.meta.url),'utf8'));raw.exec('COMMIT');}
    catch(error){raw.exec('ROLLBACK');raw.close();throw error;}
  }
  if(!raw.prepare('SELECT version FROM migrations WHERE version=6').get()){
    raw.exec('BEGIN IMMEDIATE');
    try{raw.exec(readFileSync(new URL('../../packages/db/migrations/006_bourbon_games.sql',import.meta.url),'utf8'));raw.exec('COMMIT');}
    catch(error){raw.exec('ROLLBACK');raw.close();throw error;}
  }
  if(!raw.prepare('SELECT version FROM migrations WHERE version=7').get()){
    raw.exec('BEGIN IMMEDIATE');
    try{raw.exec(readFileSync(new URL('../../packages/db/migrations/007_bourbon_games_live.sql',import.meta.url),'utf8'));raw.exec('COMMIT');}
    catch(error){raw.exec('ROLLBACK');raw.close();throw error;}
  }
  if(!raw.prepare('SELECT version FROM migrations WHERE version=8').get()){
    raw.exec('BEGIN IMMEDIATE');
    try{raw.exec(readFileSync(new URL('../../packages/db/migrations/008_bourbon_games_authority.sql',import.meta.url),'utf8'));raw.exec('COMMIT');}
    catch(error){raw.exec('ROLLBACK');raw.close();throw error;}
  }
  if(!raw.prepare('SELECT version FROM migrations WHERE version=9').get()){
    raw.exec('BEGIN IMMEDIATE');
    try{raw.exec(readFileSync(new URL('../../packages/db/migrations/009_bourbon_games_credentials.sql',import.meta.url),'utf8'));raw.exec('COMMIT');}
    catch(error){raw.exec('ROLLBACK');raw.close();throw error;}
  }
  if(!raw.prepare('SELECT version FROM migrations WHERE version=10').get()){
    raw.exec('BEGIN IMMEDIATE');
    try{raw.exec(readFileSync(new URL('../../packages/db/migrations/010_bourbon_games_locks.sql',import.meta.url),'utf8'));raw.exec('COMMIT');}
    catch(error){raw.exec('ROLLBACK');raw.close();throw error;}
  }
  if(!raw.prepare('SELECT version FROM migrations WHERE version=11').get()){
    raw.exec('BEGIN IMMEDIATE');
    try{raw.exec(readFileSync(new URL('../../packages/db/migrations/011_game_accounts_teams.sql',import.meta.url),'utf8'));raw.exec('COMMIT');}
    catch(error){raw.exec('ROLLBACK');raw.close();throw error;}
  }
  if(!raw.prepare('SELECT version FROM migrations WHERE version=12').get()){
    raw.exec('BEGIN IMMEDIATE');
    try{raw.exec(readFileSync(new URL('../../packages/db/migrations/012_venue_billboards.sql',import.meta.url),'utf8'));raw.exec('COMMIT');}
    catch(error){raw.exec('ROLLBACK');raw.close();throw error;}
  }
  if(!raw.prepare('SELECT version FROM migrations WHERE version=13').get()){
    raw.exec('BEGIN IMMEDIATE');
    try{raw.exec(readFileSync(new URL('../../packages/db/migrations/013_billboard_screen_target.sql',import.meta.url),'utf8'));raw.exec('COMMIT');}
    catch(error){raw.exec('ROLLBACK');raw.close();throw error;}
  }
  if(!raw.prepare('SELECT version FROM migrations WHERE version=14').get()){
    raw.exec('BEGIN IMMEDIATE');
    try{raw.exec(readFileSync(new URL('../../packages/db/migrations/014_billboard_map_fallbacks.sql',import.meta.url),'utf8'));raw.exec('COMMIT');}
    catch(error){raw.exec('ROLLBACK');raw.close();throw error;}
  }
  // Temporary presentation grants never occupy a venue seat or create a user session.
  raw.exec(`CREATE TABLE IF NOT EXISTS executive_displays(
    token_hash TEXT PRIMARY KEY NOT NULL,
    channel TEXT NOT NULL CHECK(channel IN ('general','cigar','golf')),
    expires_at INTEGER NOT NULL
  )`);
  return {raw,get:(sql,...v)=>raw.prepare(sql).get(...v),all:(sql,...v)=>raw.prepare(sql).all(...v),run:(sql,...v)=>raw.prepare(sql).run(...v),
    transaction(fn){raw.exec('BEGIN IMMEDIATE');try{const r=fn();if(r?.then)throw Error('Do not await inside a database transaction');raw.exec('COMMIT');return r;}catch(e){raw.exec('ROLLBACK');throw e;}},close:()=>raw.close()};
}
