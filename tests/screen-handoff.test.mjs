import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveReportStart,validateReportSelection,collectTradeHandoff,MAX_HANDOFF_RECORDS} from '../apps/web/screens/handoff.mjs';

const session={user:{role:'admin'},venues:[{id:'venue-a',name:'Venue A'},{id:'venue-b',name:'Venue B'}]};
const selection={scope:'venue',venueId:'venue-a',filters:{tvId:'screen-a',world:'bourbon',q:'Sample',city:'Springfield',region:'IL',offset:'50',limit:'50'}};
const snapshot={scope:'venue',from:1766016000000,to:1766102400000,asOf:1766102405000,total:0,measurement:'Device-reported playback, not human views or measured audience dwell.',boundaries:{location:'Venue-provided, not GPS.'}};
function source(total){
 const rows=Array.from({length:total},(_,i)=>({tvId:'screen-a',venueId:'venue-a',playbackId:'playback-'+i,manifestId:'manifest-'+i,contentId:'content-'+i,campaignId:i%2?'native-campaign':null,demo:[1,0,null][i%3],title:'Sample '+i,reportedSeconds:i+0.5,location:{address:'123 Example St',postalCode:'00000',city:'Springfield',region:'IL',country:'US'}}));
 const summary={recordedPlays:total,reportedSeconds:rows.reduce((n,r)=>n+r.reportedSeconds,0),screens:total?1:0,venues:total?1:0,events:total*2};
 const calls=[];
 const readReport=async path=>{
  const q=new URL(path,'https://fixture.test').searchParams,offset=Number(q.get('offset')),limit=Number(q.get('limit'));
  calls.push(q);
  return {...snapshot,total,scope:q.get('scope'),from:Number(q.get('from')),to:Number(q.get('to')),asOf:Number(q.get('asOf')),offset,limit,hasMore:offset+limit<total,rows:rows.slice(offset,offset+limit),summary};
 };
 return {rows,summary,calls,readReport,snapshot:{...snapshot,total}};
}

test('selected-screen links keep an administrator in the explicitly authorized venue',()=>{
 assert.deepEqual(resolveReportStart({session,search:'?scope=venue&venueId=venue-b&tvId=screen-b',storedVenueId:'venue-a'}),{scope:'venue',venueId:'venue-b',filters:{tvId:'screen-b'}});
 assert.equal(resolveReportStart({session}).scope,'network','an unscoped network report remains available');
 assert.deepEqual(resolveReportStart({session,search:'?venueId=venue-a&tvId=screen-a'}),{scope:'venue',venueId:'venue-a',filters:{tvId:'screen-a'}});
 assert.equal(resolveReportStart({session:{...session,user:{role:'brand'}}}).scope,'brand');
});

test('invalid URL selections fail without falling back to network or another venue',()=>{
 for(const search of ['?scope=venue&venueId=missing','?scope=venue&venueId=','?scope=venue&tvId=','?scope=unknown','?scope=brand','?scope=network&tvId=screen-a']){
  assert.throws(()=>resolveReportStart({session,search}),Error,search);
 }
 assert.throws(()=>resolveReportStart({session:{...session,user:{role:'venue'}},search:'?scope=network'}),/scope is not available/);
 assert.throws(()=>resolveReportStart({session:{user:{role:'venue'},venues:[]},search:'?scope=venue'}),/venue is not available/);
});

test('selected-screen validation checks the server-provided venue and screen choices',()=>{
 const options={venues:[{id:'venue-a'}],tvs:[{id:'screen-a',revoked:1}]};
 assert.equal(validateReportSelection(selection,options),true,'disconnected screens keep valid historical reports');
 assert.throws(()=>validateReportSelection({...selection,venueId:'venue-b'},options),/venue is no longer available/);
 assert.throws(()=>validateReportSelection({...selection,filters:{tvId:'screen-b'}},options),/screen is not available/);
});

test('Trade handoff gathers every page at the same scope, window and asOf, preserving original facts',async()=>{
 const fixture=source(405),before=structuredClone(fixture.rows),progress=[];
 const result=await collectTradeHandoff({selection,snapshot:fixture.snapshot,reference:'  TRADE-PROGRAM-42  ',readReport:fixture.readReport,now:1766102500000,onProgress:(done,total)=>progress.push([done,total])});
 assert.deepEqual(fixture.calls.map(q=>Number(q.get('offset'))),[0,200,400]);
 for(const q of fixture.calls){
  assert.equal(q.get('limit'),'200');assert.equal(q.get('scope'),'venue');
  for(const key of ['from','to','asOf'])assert.equal(q.get(key),String(snapshot[key]));
  for(const key of ['tvId','world','q','city','region'])assert.equal(q.get(key),selection.filters[key]);
 }
 assert.deepEqual(progress,[[200,405],[400,405],[405,405]]);
 assert.equal(result.kind,'mixxwave-playback-manual-handoff');assert.equal(result.status,'provisional');
 assert.deepEqual(result.completeness,{complete:true,records:405,maximumRecords:5000,allPages:true});
 assert.equal(result.selection.venueId,'venue-a');assert.equal(result.selection.tvId,'screen-a');
 assert.equal(result.selection.filters.offset,undefined);assert.equal(result.selection.timeZone,'UTC');
 assert.equal(result.handoff.automaticImport,false);
 assert.deepEqual(result.handoff.tradeCampaignReference,{value:'TRADE-PROGRAM-42',source:'operator',verified:false});
 assert.deepEqual(result.playbacks.map(r=>r.campaignId),before.map(r=>r.campaignId));
 assert.deepEqual(result.playbacks.map(r=>r.demo),before.map(r=>r.demo));
 assert.deepEqual(result.playbacks.map(r=>r.reportedSeconds),before.map(r=>r.reportedSeconds));
 assert.equal(result.summary.demoRecords,135);assert.equal(result.summary.nonDemoRecords,135);assert.equal(result.summary.unknownDemoRecords,135);
 assert.match(result.summary.demoNote,/not commercial delivery/);
 assert.deepEqual(result.playbacks[0].location,{city:'Springfield',region:'IL',country:'US'});
 assert.deepEqual(fixture.rows,before,'export minimization never changes source records');
 assert.deepEqual(result.measurementGaps,{mapQrOpens:{value:null,status:'not_collected'},mapVisits:{value:null,status:'not_integrated'},challengeCompletions:{value:null,status:'not_integrated'},humanViews:{value:null,status:'not_measured'},attendance:{value:null,status:'not_measured'},sales:{value:null,status:'commerce_excluded'}});
});

test('empty playback windows export an honest complete result with a null manual reference',async()=>{
 const fixture=source(0),result=await collectTradeHandoff({selection,snapshot:fixture.snapshot,readReport:fixture.readReport});
 assert.equal(fixture.calls.length,1);assert.deepEqual(result.playbacks,[]);
 assert.equal(result.completeness.complete,true);assert.equal(result.completeness.records,0);
 assert.equal(result.handoff.tradeCampaignReference.value,null);
 assert.equal(result.measurementGaps.mapQrOpens.value,null,'unknown outcomes never become measured zeros');
});

test('oversized or invalid requests are rejected before collecting data',async()=>{
 let calls=0;const readReport=async()=>{calls++;throw Error('must not request');};
 await assert.rejects(collectTradeHandoff({selection,snapshot:{...snapshot,total:MAX_HANDOFF_RECORDS+1},readReport}),/smaller date range/);
 await assert.rejects(collectTradeHandoff({selection,snapshot:{...snapshot,from:snapshot.to},readReport}),/valid report window/);
 await assert.rejects(collectTradeHandoff({selection,snapshot:{...snapshot,asOf:NaN},readReport}),/Refresh the report/);
 await assert.rejects(collectTradeHandoff({selection,snapshot,reference:'x'.repeat(161),readReport}),/160 characters/);
 assert.equal(calls,0);
});

test('drifting, truncated and repeated playback pages never produce a partial handoff',async()=>{
 for(const defect of ['asOf','total','rows','summary','duplicate']){
  const fixture=source(205);
  const readReport=async path=>{
   const page=await fixture.readReport(path);
   if(page.offset===200){
    if(defect==='asOf')page.asOf++;
    if(defect==='total')page.total++;
    if(defect==='rows')page.rows.pop();
    if(defect==='summary')page.summary={...page.summary,reportedSeconds:page.summary.reportedSeconds+1};
    if(defect==='duplicate')page.rows[0]=fixture.rows[0];
   }
   return page;
  };
  await assert.rejects(collectTradeHandoff({selection,snapshot:fixture.snapshot,readReport}),/report|playback/,defect);
  assert.equal(fixture.calls.length,2);
 }
});

test('a failed later page cannot return the first page as a complete download',async()=>{
 const fixture=source(201);
 await assert.rejects(collectTradeHandoff({selection,snapshot:fixture.snapshot,readReport:async path=>{
  if(new URL(path,'https://fixture.test').searchParams.get('offset')==='200')throw Error('Connection interrupted');
  return fixture.readReport(path);
 }}),/Connection interrupted/);
});

test('a running handoff captures selection and manual metadata before asynchronous pages',async()=>{
 const fixture=source(201),liveSelection=structuredClone(selection),liveSnapshot=structuredClone(fixture.snapshot);
 const result=await collectTradeHandoff({selection:liveSelection,snapshot:liveSnapshot,readReport:async path=>{
  liveSelection.venueId='other';liveSelection.filters.tvId='other';liveSnapshot.asOf++;
  return fixture.readReport(path);
 }});
 assert.equal(result.selection.venueId,'venue-a');assert.equal(result.selection.tvId,'screen-a');
 assert.equal(result.selection.asOf,snapshot.asOf);
 for(const q of fixture.calls)assert.equal(q.get('tvId'),'screen-a');
});
