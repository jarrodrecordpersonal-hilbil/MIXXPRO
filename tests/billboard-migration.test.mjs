import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openDatabase} from '../apps/server/db.mjs';
import {billboardFor,billboardView} from '../apps/server/billboards.mjs';

test('billboard upgrade preserves existing promotions and accounts without publishing drafts or creating payouts',()=>{
 const directory=mkdtempSync(join(tmpdir(),'billboard-migration-')),file=join(directory,'qa.sqlite');let db;
 try{
  const raw=new DatabaseSync(file),migrations=new URL('../packages/db/migrations/',import.meta.url);
  for(const name of readdirSync(migrations).filter(n=>/^\d+.*\.sql$/.test(n)&&Number(n.slice(0,3))<=11).sort())raw.exec(readFileSync(new URL(name,migrations),'utf8'));
  raw.exec("INSERT INTO users(id,email,password_hash,name,created_at) VALUES('user','qa@example.test','synthetic','QA',1); INSERT INTO game_profiles VALUES('user','Public QA',1); INSERT INTO venues(id,name,type,timezone,mix,qr_code,referral_code,created_at) VALUES('venue','QA','other','UTC','{}','qr','ref',1); INSERT INTO promotions VALUES('legacy','venue','event','Existing event','Existing message',1,9999999999999,1,1);");raw.close();
  for(let attempt=0;attempt<2;attempt++){
   db=openDatabase(file);assert.equal(db.get('SELECT title FROM promotions WHERE id=?','legacy').title,'Existing event');assert.equal(db.get('SELECT active FROM promotions WHERE id=?','legacy').active,1);assert.equal(db.get('SELECT display_name FROM game_profiles').display_name,'Public QA');
   assert.equal(db.get('SELECT COUNT(*) n FROM venue_billboards').n,0);assert.equal(db.get('SELECT COUNT(*) n FROM ledger').n,0);assert.equal(db.get('SELECT COUNT(*) n FROM migrations WHERE version=12').n,1);assert.deepEqual(db.all('PRAGMA foreign_key_check'),[]);db.close();db=null;
  }
 }finally{db?.close();rmSync(directory,{recursive:true,force:true});}
});

test('screen-target upgrade preserves a live legacy publication and infers its existing group without rewriting it',()=>{
 const directory=mkdtempSync(join(tmpdir(),'billboard-screen-migration-')),file=join(directory,'qa.sqlite');let db;
 const published={title:'Existing invitation',description:'Already published.',qrUrl:'https://mixxmap.com/#area=10270CBC-6186-54BC-A225-6C98C6653404&place=curated_8FA64EF9-FDC4-5464-A5DE-02AF912FD753',groupName:'Bar',startsAt:1,endsAt:9999999999999};
 const savedJson=JSON.stringify(published);
 try{
  const raw=new DatabaseSync(file),migrations=new URL('../packages/db/migrations/',import.meta.url);
  for(const name of readdirSync(migrations).filter(n=>/^\d+.*\.sql$/.test(n)&&Number(n.slice(0,3))<=12).sort())raw.exec(readFileSync(new URL(name,migrations),'utf8'));
  raw.exec("INSERT INTO venues(id,name,type,timezone,mix,qr_code,referral_code,created_at) VALUES('venue','QA','other','UTC','{}','qr','ref',1); INSERT INTO tvs(id,venue_id,name,group_name,token_hash,created_at) VALUES('screen','venue','Main','Bar','synthetic',1); INSERT INTO promotions VALUES('live','venue','event','Existing invitation','Already published.',1,9999999999999,1,1);");
  raw.prepare('INSERT INTO venue_billboards(id,venue_id,title,description,qr_url,group_name,starts_at,ends_at,revision,published_revision,published_json,published_at,promotion_id,qr_code,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
   .run('invitation','venue',published.title,published.description,published.qrUrl,'Bar',1,published.endsAt,4,4,savedJson,2,'live','existing-code',1,2);
  raw.close();
  for(let attempt=0;attempt<2;attempt++){
   db=openDatabase(file);const row=db.get('SELECT * FROM venue_billboards WHERE id=?','invitation');
   assert.equal(row.target_tv_id,null);assert.equal(row.published_json,savedJson);assert.equal(row.qr_url,published.qrUrl);assert.equal(row.qr_code,'existing-code');
   assert.equal(row.revision,4);assert.equal(row.published_revision,4);
   const view=billboardView(db,row,'UTC',1000);assert.equal(view.status,'published');assert.deepEqual(view.target,{type:'group',groupName:'Bar'});assert.deepEqual(view.published.target,view.target);
   const settings={playbackMode:'full',showQr:true,showVenuePromotions:true};
   assert.equal(billboardFor(db,{id:'screen',venue_id:'venue',group_name:'Bar'},settings,1000).qrCode,'existing-code');
   assert.equal(billboardFor(db,{id:'other-screen',venue_id:'venue',group_name:'Patio'},settings,1000),null);
   assert.equal(db.get('SELECT COUNT(*) n FROM migrations WHERE version=13').n,1);assert.equal(db.get('SELECT COUNT(*) n FROM ledger').n,0);assert.deepEqual(db.all('PRAGMA foreign_key_check'),[]);
   db.close();db=null;
  }
 }finally{db?.close();rmSync(directory,{recursive:true,force:true});}
});

test('Map fallback upgrade adds an empty registry without rewriting accounts, live codes or missing retired history',()=>{
 const directory=mkdtempSync(join(tmpdir(),'billboard-map-fallback-migration-')),file=join(directory,'qa.sqlite');let db;
 const savedJson=JSON.stringify({title:'Published invitation',description:'Public message.',qrUrl:'https://mixxmap.com/#area=fixture-area&place=fixture-place',target:{type:'venue'},startsAt:1,endsAt:9999999999999});
 try{
  const raw=new DatabaseSync(file),migrations=new URL('../packages/db/migrations/',import.meta.url);
  for(const name of readdirSync(migrations).filter(n=>/^\d+.*\.sql$/.test(n)&&Number(n.slice(0,3))<=13).sort())raw.exec(readFileSync(new URL(name,migrations),'utf8'));
  raw.exec("INSERT INTO users(id,email,password_hash,name,created_at) VALUES('user','qa@example.test','synthetic','QA',1); INSERT INTO game_profiles VALUES('user','Public QA',1); INSERT INTO venues(id,name,type,timezone,mix,qr_code,referral_code,created_at) VALUES('venue','QA','other','UTC','{}','qr','ref',1); INSERT INTO promotions VALUES('live','venue','event','Published invitation','Public message.',1,9999999999999,1,1); INSERT INTO promotions VALUES('withdrawn','venue','event','Old invitation','Old message.',1,9999999999999,0,1);");
  const insert=raw.prepare('INSERT INTO venue_billboards(id,venue_id,title,description,qr_url,starts_at,ends_at,revision,published_revision,published_json,published_at,promotion_id,qr_code,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
  insert.run('live-row','venue','Unpublished draft','Private changes.','https://mixxmap.com/#area=fixture-area&challenge=draft',1,9999999999999,5,4,savedJson,2,'live','existing-map-code',1,3);
  insert.run('withdrawn-row','venue','Old invitation','Old message.','https://mixxmap.com/#area=fixture-area&place=fixture-place',1,9999999999999,6,4,savedJson,2,'withdrawn',null,1,3);
  const before=raw.prepare('SELECT * FROM venue_billboards ORDER BY id').all();raw.close();
  for(let attempt=0;attempt<2;attempt++){
   db=openDatabase(file);
   assert.deepEqual(db.all('SELECT * FROM venue_billboards ORDER BY id'),before,'existing publication snapshots and codes stay byte-for-byte unchanged');
   assert.equal(db.get('SELECT display_name FROM game_profiles WHERE user_id=?','user').display_name,'Public QA');
   assert.deepEqual(db.all('PRAGMA table_info(billboard_map_fallbacks)').map(column=>column.name),['code','venue_id','created_at']);
   assert.equal(db.get('SELECT COUNT(*) n FROM migrations WHERE version=14').n,1);
   assert.equal(db.get('SELECT COUNT(*) n FROM ledger').n,0);assert.deepEqual(db.all('PRAGMA foreign_key_check'),[]);
   if(attempt===0){
    assert.equal(db.get('SELECT COUNT(*) n FROM billboard_map_fallbacks').n,0,'migration does not invent missing old codes or retire current codes');
    db.run('INSERT INTO billboard_map_fallbacks(code,venue_id,created_at) VALUES(?,?,?)','remembered-fixture-code','venue',10);
   }else assert.deepEqual({...db.get('SELECT * FROM billboard_map_fallbacks')},{code:'remembered-fixture-code',venue_id:'venue',created_at:10});
   db.close();db=null;
  }
 }finally{db?.close();rmSync(directory,{recursive:true,force:true});}
});
