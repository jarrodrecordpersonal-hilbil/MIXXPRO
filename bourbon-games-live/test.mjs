import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";

const tmp=mkdtempSync(path.join(os.tmpdir(),"bg-pilot-test-"));
const probe=net.createServer();
await new Promise(resolve=>probe.listen(0,"127.0.0.1",resolve));
const port=probe.address().port;
await new Promise(resolve=>probe.close(resolve));
const url="http://127.0.0.1:"+port;
const app=spawn(process.execPath,["--experimental-sqlite","bourbon-games-live/server.mjs"],{
 cwd:process.cwd(),env:{...process.env,PORT:String(port),BG_DB_PATH:path.join(tmp,"pilot.sqlite"),BG_INVITE_CODE:"test-invite-code-only",BG_ADMIN_KEY:"test-admin-key-for-testing-only",BG_STORAGE_MODE:"test",NODE_ENV:"test"},
 stdio:["ignore","pipe","pipe"]});
let stderr="",stdout="";app.stderr.on("data",x=>stderr+=x);app.stdout.on("data",x=>stdout+=x);
async function ready(){for(let i=0;i<70;i++){try{const r=await fetch(url+"/api/health");if(r.ok)return}catch{}await new Promise(resolve=>setTimeout(resolve,120))}throw Error("Server not ready: "+stdout+"\n"+stderr)}
const request=async(endpoint,{method="GET",body,cookie,adminKey}={})=>{
 const res=await fetch(url+endpoint,{method,headers:{...(cookie?{cookie}:{}),...(adminKey?{"x-bg-admin-key":adminKey}:{}),...(body?{"content-type":"application/json"}:{})},body:body?JSON.stringify(body):undefined});
 const data=await res.json();return {code:res.status,data,cookie:res.headers.get("set-cookie")?.split(";")[0]};
};
try{await ready();
await test("Shared player pilot: registration, bar, qualification, judging gate",async()=>{
 let health=await request("/api/health");
 assert.equal(health.code,200);assert.equal(health.data.prizeMode,false);
 let wrong=await request("/api/auth/register",{method:"POST",body:{invite:"wrong",email:"wrong@example.com",handle:"Someone",password:"test-passphrase-123",ageConfirmed:true}});
 assert.equal(wrong.code,403);
 async function register(email,handle){let x=await request("/api/auth/register",{method:"POST",body:{invite:"test-invite-code-only",email,handle,password:"test-passphrase-123",ageConfirmed:true}});assert.equal(x.code,200,JSON.stringify(x.data));return x.cookie}
 let a=await register("a@example.com","TestAlice");
 let b=await register("b@example.com","TestBob");
 let c=await register("c@example.com","TestCara");
 let without=await request("/api/me");assert.equal(without.code,401);
 let cat=await request("/api/catalog");assert.equal(cat.data.bottles.length,99);
 for(const ck of [a,b,c]){for(const id of ["makers","woodford"]){let x=await request("/api/bar",{method:"POST",cookie:ck,body:{bottleId:id,owned:true}});assert.equal(x.code,200)}}
 let first=await request("/api/blends",{method:"POST",cookie:a,body:{name:"Oak Harmony",bottleA:"makers",bottleB:"woodford",ratio:60}});
 assert.equal(first.code,201,JSON.stringify(first.data));const blendId=first.data.id;
 let second=await request("/api/blends",{method:"POST",cookie:a,body:{name:"Not Yet",bottleA:"makers",bottleB:"woodford",ratio:50}});
 assert.equal(second.code,403);
 let queueB=await request("/api/blends/queue",{cookie:b});
 assert.equal(queueB.code,200);assert.equal(queueB.data.blends[0].id,blendId);assert.equal(queueB.data.blends[0].ready,1);
 let self=await request("/api/blends/"+blendId+"/judgments",{method:"POST",cookie:a,body:{nose:4,palate:4,finish:4,overall:4,prepared:true}});assert.equal(self.code,403);
 let uncertified=await request("/api/blends/"+blendId+"/judgments",{method:"POST",cookie:b,body:{nose:4,palate:4,finish:4,overall:4,prepared:true}});assert.equal(uncertified.code,403);
 for(const ck of [b,c]){
 const qualify=await request("/api/judge/qualify",{method:"POST",cookie:ck,body:{answers:[1,0,2]}});assert.equal(qualify.code,200);assert.equal(qualify.data.passed,true);
 const judge=await request("/api/blends/"+blendId+"/judgments",{method:"POST",cookie:ck,body:{nose:4,palate:4,finish:3,overall:4,prepared:true}});assert.equal(judge.code,201,JSON.stringify(judge.data));assert.equal(judge.data.official,false);
 }
 const duplicate=await request("/api/blends/"+blendId+"/judgments",{method:"POST",cookie:b,body:{nose:4,palate:4,finish:3,overall:4,prepared:true}});assert.equal(duplicate.code,409);
 const mine=await request("/api/me",{cookie:a});assert.equal(mine.data.blends[0].judge_count,2);
 const unlockedB=await request("/api/blends",{method:"POST",cookie:b,body:{name:"Bob's First",bottleA:"makers",bottleB:"woodford",ratio:45}});
 assert.equal(unlockedB.code,201);
 const unlocked=await request("/api/blends",{method:"POST",cookie:a,body:{name:"Next One",bottleA:"makers",bottleB:"woodford",ratio:45}});
 assert.equal(unlocked.code,403,"Judging another creator unlocks, being judged does not");
 const u=await request("/api/me",{cookie:b});assert.equal(u.data.gate.submitted,1);
 const custom=await request("/api/catalog/custom",{method:"POST",cookie:a,body:{brand:"Local Distiller",name:"Local Distiller Single Barrel",style:"Bourbon"}});
 assert.equal(custom.code,201);assert.equal(custom.data.status,"pending");
 const customInGlobal=await request("/api/catalog");assert.equal(customInGlobal.data.bottles.length,99);
 const community=await request("/api/community");assert.equal(community.data.stats.players,3);assert.deepEqual(community.data.officialLeaders,[]);
 const logout=await request("/api/auth/logout",{method:"POST",cookie:c});assert.equal(logout.code,200);
 const after=await request("/api/me",{cookie:c});assert.equal(after.code,401);
});

await test("Admin-controlled N/A forecasts: lock, verify, score and moderate",async()=>{
 const key="test-admin-key-for-testing-only";
 const admin=async(endpoint,body)=>request(endpoint,{method:body?"POST":"GET",adminKey:key,body});
 const signup=await request("/api/auth/register",{method:"POST",body:{invite:"test-invite-code-only",email:"forecast@example.com",handle:"TestForecast",password:"test-passphrase-123",ageConfirmed:true}});
 assert.equal(signup.code,200);const cookie=signup.cookie;
 const badAdmin=await request("/api/admin/queue");assert.equal(badAdmin.code,403);
 const adminQueue=await admin("/api/admin/queue");assert.equal(adminQueue.code,200);
 const close=new Date(Date.now()+120000).toISOString();
 const create=await admin("/api/admin/forecast",{action:"create",title:"Round 1 Live Matchup",bottleA:"makers",bottleB:"woodford",closesAt:close});
 assert.equal(create.code,201,JSON.stringify(create.data));const matchId=create.data.id;
 const forecasts=await request("/api/forecasts",{cookie});assert.equal(forecasts.code,200);assert.equal(forecasts.data.matches.length,1);assert.equal(forecasts.data.marketIq,0);
 const first=await request("/api/forecasts",{method:"POST",cookie,body:{matchId,pick:"makers",confidence:4}});
 assert.equal(first.code,201);assert.equal(first.data.redeemable,false);
 const duplicate=await request("/api/forecasts",{method:"POST",cookie,body:{matchId,pick:"woodford",confidence:5}});assert.equal(duplicate.code,409);
 const earlyResolve=await admin("/api/admin/forecast",{action:"resolve",id:matchId,winner:"makers",sourceNote:"Actual independent results from final judges"});
 assert.equal(earlyResolve.code,403);
 const { DatabaseSync }=await import("node:sqlite");
 const writable=new DatabaseSync(path.join(tmp,"pilot.sqlite"));
 writable.prepare("UPDATE forecast_matches SET closes_at=? WHERE id=?").run(Date.now()-1000,matchId);
 writable.close();
 const afterClose=await request("/api/forecasts",{method:"POST",cookie,body:{matchId,pick:"woodford",confidence:3}});assert.equal(afterClose.code,403);
 const resolve=await admin("/api/admin/forecast",{action:"resolve",id:matchId,winner:"makers",sourceNote:"Published audited final judging result from independent panel"});
 assert.equal(resolve.code,200);
 const results=await request("/api/forecasts",{cookie});assert.equal(results.data.matches[0].state,"resolved");assert.equal(results.data.marketIq,4);
 const custom=await request("/api/catalog/custom",{method:"POST",cookie,body:{brand:"New Craft House",name:"New Craft House Barrel Proof",style:"Bourbon"}});
 assert.equal(custom.code,201);
 const approve=await admin("/api/admin/catalog",{id:custom.data.id,status:"approved"});assert.equal(approve.code,200);
 const catalog=await request("/api/catalog");assert.equal(catalog.data.bottles.length,100);
 const report=await request("/api/report",{method:"POST",cookie,body:{kind:"bottle",subjectId:custom.data.id,reason:"Test report for review"}});assert.equal(report.code,201);
 const queue=await admin("/api/admin/queue");assert.ok(queue.data.reports.length>=1);
 const resolveReport=await admin("/api/admin/reports",{id:queue.data.reports[0].id,status:"resolved"});assert.equal(resolveReport.code,200);
 const visible=await admin("/api/admin/queue");assert.ok(visible.data.audit.some(x=>x.action==="report_resolved"));
});

await test("Limited-use invites: atomic redemption, expiry and admin revocation",async()=>{
 const key="test-admin-key-for-testing-only";
 const admin=body=>request("/api/admin/invites",{method:"POST",adminKey:key,body});
 const issued=await admin({action:"create",label:"Reviewer A",maxUses:1,days:1});
 assert.equal(issued.code,201,JSON.stringify(issued.data));
 assert.ok(issued.data.code.startsWith("BG-"));
 const noAge=await request("/api/auth/register",{method:"POST",body:{invite:issued.data.code,email:"minor@example.com",handle:"NotAdult",password:"test-passphrase-123",ageConfirmed:false}});
 assert.equal(noAge.code,400);
 const valid=await request("/api/auth/register",{method:"POST",body:{invite:issued.data.code,email:"invite1@example.com",handle:"InviteOne",password:"test-passphrase-123",ageConfirmed:true}});
 assert.equal(valid.code,200,JSON.stringify(valid.data));
 const reUse=await request("/api/auth/register",{method:"POST",body:{invite:issued.data.code,email:"invite2@example.com",handle:"InviteTwo",password:"test-passphrase-123",ageConfirmed:true}});
 assert.equal(reUse.code,403);
 const issued2=await admin({action:"create",label:"Reviewer B",maxUses:2,days:1});
 assert.equal(issued2.code,201);
 const revoked=await admin({action:"revoke",id:issued2.data.id});assert.equal(revoked.code,200);
 const rejected=await request("/api/auth/register",{method:"POST",body:{invite:issued2.data.code,email:"invite3@example.com",handle:"InviteThree",password:"test-passphrase-123",ageConfirmed:true}});
 assert.equal(rejected.code,403);
 const q=await request("/api/admin/queue",{adminKey:key});
 assert.ok(q.data.invites.some(x=>x.id===issued.data.id&&x.used===1));
 assert.ok(q.data.invites.some(x=>x.id===issued2.data.id&&x.revoked_at));
});
}finally{app.kill();rmSync(tmp,{recursive:true,force:true})}
