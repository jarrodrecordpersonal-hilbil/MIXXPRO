import test from 'node:test';
import assert from 'node:assert/strict';
import {mapExperienceTarget,destinationPreview,targetChoice,targetFromChoice,publicationTargetLabel,initialBillboard,destinationReviewMatches} from '../apps/web/public/billboards.mjs';
import {mapExperience} from '../apps/server/billboards.mjs';

test('the guest editor and player metadata agree on explicit public Map destinations',()=>{
 const cases=[
  'https://mixxmap.com/#area=a&place=p',
  'https://www.mixxmap.com/#area=a&challenge=c',
  'https://MIXXMAP.com:443/?source=venue#place=p&area=a',
  '',null,undefined,new URL('https://mixxmap.com/#area=a&place=p'),
  'not a URL','http://mixxmap.com/#area=a&place=p','https://mixxmap.com/',
  'https://example.test/#area=a&place=p','https://mixxmap.com/?area=a&place=p',
  'https://mixxmap.com/elsewhere#area=a&place=p','https://mixxmap.com:444/#area=a&place=p',
  'https://user:password@mixxmap.com/#area=a&place=p','https://mixxmap.com/#place=p',
  'https://mixxmap.com/#area=a&place=p&challenge=c','https://mixxmap.com/#area=a&area=b&place=p',
  'https://mixxmap.com/#area=a&place=p&place=q','https://mixxmap.com/#area=a&challenge=c&challenge=d',
  'https://mixxmap.com/#area=&place=p','https://mixxmap.com/#area=a&place=',
  'https://mixxmap.com/#area=a&place=two%20words','https://mixxmap.com/#area=a&place='+('x'.repeat(161))
 ];
 for(const value of cases)assert.deepEqual(mapExperienceTarget(value),mapExperience(value),String(value));
 assert.equal(mapExperienceTarget(cases[0]).type,'map-venue');
 assert.equal(mapExperienceTarget(cases[1]).type,'map-challenge');
});

const targets={venueName:'Pilot venue',screens:[{id:'screen-a',name:'Main bar',groupName:'Bar TVs'},{id:'screen-b',name:'Side bar',groupName:'Bar TVs'}],groups:['Bar TVs','Patio: west']};

test('publication targeting requires a real explicit choice and never turns a blank into the whole venue',()=>{
 for(const value of ['',null,undefined,'screen:missing','group:missing','all'])assert.equal(targetFromChoice(value,targets),null);
 for(const target of [{type:'screen',tvId:'screen-a'},{type:'group',groupName:'Bar TVs'},{type:'group',groupName:'Patio: west'},{type:'venue'}]){
  assert.deepEqual(targetFromChoice(targetChoice(target),targets),target);
 }
 assert.equal(publicationTargetLabel({type:'screen',tvId:'screen-a'},targets),'Screen: Main bar');
 assert.equal(publicationTargetLabel({type:'screen',tvId:'missing'},targets),'Screen no longer available');
 assert.equal(publicationTargetLabel({type:'venue'},targets),'All 2 screens at Pilot venue');
});

test('entering from a selected screen never opens or retargets an unrelated venue or group draft',()=>{
 const rows=[{id:'whole-venue',target:{type:'venue'}},{id:'other-screen',target:{type:'screen',tvId:'screen-b'}},{id:'group',target:{type:'group',groupName:'Bar TVs'}}],before=structuredClone(rows);
 assert.equal(initialBillboard(rows,'screen-a'),null,'create a new screen-specific draft when no matching draft exists');
 const own={id:'own-screen',target:{type:'screen',tvId:'screen-a'}};
 assert.equal(initialBillboard([...rows,own],'screen-a'),own);
 assert.equal(initialBillboard(rows),rows[0],'a deliberately opened generic page may show an existing explicit target');
 assert.deepEqual(rows,before,'selection never mutates another draft or its publication target');
});

test('the destination preview canonicalizes supported hex routes while preserving other destination values',()=>{
 const id='ABCDEF01-2345-ABCD-9876-ABCDEF012345',lower=id.toLowerCase();
 const input=`https://mixxmap.com/?Campaign=CaseSensitive#area=${id}&place=curated_${id}&note=KeepThisCase`;
 const preview=destinationPreview(input);
 assert.equal(preview.url,`https://mixxmap.com/?Campaign=CaseSensitive#area=${lower}&place=curated_${lower}&note=KeepThisCase`);
 assert.equal(preview.type,'Venue on MIXX Map');assert.equal(preview.experience.type,'map-venue');assert.equal(preview.error,'');
 const arbitrary='https://www.mixxmap.com/#area=AreaCase&challenge=ChallengeCase&note=PreserveCase';
 assert.equal(destinationPreview(arbitrary).url,arbitrary);
 assert.equal(destinationPreview(arbitrary).type,'Challenge on MIXX Map');
 assert.equal(destinationPreview('https://example.test/Offer?Code=CaseSensitive').url,'https://example.test/Offer?Code=CaseSensitive');
});

test('an incomplete or unsupported Map destination cannot be presented as ready to publish',()=>{
 for(const url of ['https://mixxmap.com/','https://mixxmap.com/?area=a&place=p','https://mixxmap.com/#area=a&place=p&challenge=c','http://mixxmap.com/#area=a&place=p','https://mixxmap.com/other#area=a&place=p']){
  const preview=destinationPreview(url);assert.equal(preview.experience,null);assert.ok(preview.error,url);
 }
 assert.equal(destinationPreview('').error,'','a deliberately text-only generic billboard stays supported');
});

test('operator destination review is bound to the exact saved Map URL',()=>{
 const saved='https://mixxmap.com/#area=AreaCase&place=PlaceCase';
 assert.equal(destinationReviewMatches(saved,saved),true);
 assert.equal(destinationReviewMatches(saved,''),false);
 assert.equal(destinationReviewMatches(saved,saved+'&source=changed'),false);
 assert.equal(destinationReviewMatches(saved.replace('PlaceCase','DifferentPlace'),saved),false);
 assert.equal(destinationReviewMatches('https://example.test','https://example.test'),false);
 assert.equal(destinationReviewMatches('https://mixxmap.com/','https://mixxmap.com/'),false);
});
