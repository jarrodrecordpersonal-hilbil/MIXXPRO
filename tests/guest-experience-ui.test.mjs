import test from 'node:test';
import assert from 'node:assert/strict';
import {mapExperienceTarget} from '../apps/web/public/billboards.mjs';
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
