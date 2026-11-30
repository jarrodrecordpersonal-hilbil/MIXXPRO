import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes, scryptSync, timingSafeEqual, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

const here=path.dirname(fileURLToPath(import.meta.url));
const port=Number(process.env.PORT||10000);
const dbPath=process.env.BG_DB_PATH||"/tmp/bourbon-games-pilot.sqlite";
const invite=process.env.BG_INVITE_CODE||"";
const allowedHost=(process.env.BG_ORIGIN||"").replace(/\/$/,"");
const secure=process.env.NODE_ENV==="production";
if(!invite||invite.length<12){console.error("BG_INVITE_CODE must contain at least 12 characters");process.exit(1)}
fs.mkdirSync(path.dirname(dbPath),{recursive:true});
const db=new DatabaseSync(dbPath);
db.exec("PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000");
db.exec(`
CREATE TABLE IF NOT EXISTS users (
 id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, handle TEXT UNIQUE NOT NULL,
 salt TEXT NOT NULL, pw_hash TEXT NOT NULL, judge_certified INTEGER NOT NULL DEFAULT 0,
 declared_21 INTEGER NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (
 token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS catalog (
 id TEXT PRIMARY KEY, brand TEXT NOT NULL, name TEXT NOT NULL, style TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'approved', submitter_id TEXT REFERENCES users(id),
 created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS bar (
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 bottle_id TEXT NOT NULL REFERENCES catalog(id), PRIMARY KEY(user_id,bottle_id));
CREATE TABLE IF NOT EXISTS blends (
 id TEXT PRIMARY KEY, author_id TEXT NOT NULL REFERENCES users(id),
 name TEXT NOT NULL, bottle_a TEXT NOT NULL REFERENCES catalog(id),
 bottle_b TEXT NOT NULL REFERENCES catalog(id), ratio INTEGER NOT NULL,
 status TEXT NOT NULL DEFAULT 'open', created_at TEXT NOT NULL,
 CHECK (bottle_a<>bottle_b), CHECK(ratio BETWEEN 5 AND 95));
CREATE TABLE IF NOT EXISTS judgments (
 id TEXT PRIMARY KEY, blend_id TEXT NOT NULL REFERENCES blends(id),
 judge_id TEXT NOT NULL REFERENCES users(id),
 nose INTEGER NOT NULL, palate INTEGER NOT NULL, finish INTEGER NOT NULL,
 overall INTEGER NOT NULL, prepared INTEGER NOT NULL, created_at TEXT NOT NULL,
 UNIQUE(blend_id,judge_id));
CREATE TABLE IF NOT EXISTS moderation (
 id TEXT PRIMARY KEY, reporter_id TEXT NOT NULL REFERENCES users(id),
 kind TEXT NOT NULL, subject_id TEXT NOT NULL, reason TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS pilot_invites (
 id TEXT PRIMARY KEY,code_hash TEXT NOT NULL UNIQUE,label TEXT NOT NULL,
 max_uses INTEGER NOT NULL,used INTEGER NOT NULL DEFAULT 0,
 expires_at INTEGER NOT NULL,revoked_at INTEGER,created_at TEXT NOT NULL,
 CHECK(max_uses BETWEEN 1 AND 20));
CREATE TABLE IF NOT EXISTS admin_audit (id TEXT PRIMARY KEY,action TEXT NOT NULL,subject_id TEXT NOT NULL,detail TEXT NOT NULL,created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS forecast_matches (id TEXT PRIMARY KEY,bottle_a TEXT NOT NULL REFERENCES catalog(id),bottle_b TEXT NOT NULL REFERENCES catalog(id),title TEXT NOT NULL,closes_at INTEGER NOT NULL,state TEXT NOT NULL DEFAULT 'open',verified_winner TEXT,source_note TEXT,created_at TEXT NOT NULL,CHECK(bottle_a<>bottle_b),CHECK(state IN ('open','resolved','cancelled')));
CREATE TABLE IF NOT EXISTS forecasts (id TEXT PRIMARY KEY,match_id TEXT NOT NULL REFERENCES forecast_matches(id),user_id TEXT NOT NULL REFERENCES users(id),picked_bottle TEXT NOT NULL REFERENCES catalog(id),confidence INTEGER NOT NULL,created_at TEXT NOT NULL,UNIQUE(match_id,user_id),CHECK(confidence BETWEEN 1 AND 5));
CREATE INDEX IF NOT EXISTS forecasts_user ON forecasts(user_id);
CREATE INDEX IF NOT EXISTS sessions_expires ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS blends_by_author ON blends(author_id);
CREATE INDEX IF NOT EXISTS judgments_by_judge ON judgments(judge_id);
`);
if(!db.prepare("PRAGMA table_info(moderation)").all().some(x=>x.name==="status"))db.exec("ALTER TABLE moderation ADD COLUMN status TEXT NOT NULL DEFAULT 'open'");
const catalog=JSON.parse(fs.readFileSync(path.join(here,"catalog.json"),"utf8"));
const seed=db.prepare("INSERT OR IGNORE INTO catalog(id,brand,name,style,created_at) VALUES(?,?,?,?,?)");
for(const b of catalog)seed.run(b.id,b.brand||b.name,b.name,b.style||"Other",new Date().toISOString());
const stmt={
 userByEmail:db.prepare("SELECT * FROM users WHERE email=?"),
 userById:db.prepare("SELECT id,email,handle,judge_certified,declared_21 FROM users WHERE id=?"),
 session:db.prepare("SELECT user_id FROM sessions WHERE token_hash=? AND expires_at>?"),
 activeCatalog:db.prepare("SELECT id,brand,name,style FROM catalog WHERE status='approved' ORDER BY brand,name"),
 myCatalog:db.prepare("SELECT id,brand,name,style,status FROM catalog WHERE submitter_id=? AND status<>'approved' ORDER BY created_at DESC"),
 bar:db.prepare("SELECT c.id,c.name,c.brand,c.style,c.status FROM bar b JOIN catalog c ON b.bottle_id=c.id WHERE b.user_id=? ORDER BY c.brand,c.name"),
 owned:db.prepare("SELECT 1 FROM bar WHERE user_id=? AND bottle_id=?"),
 eligible:db.prepare("SELECT id,status FROM catalog WHERE id=?"),
 countBlends:db.prepare("SELECT COUNT(*) n FROM blends WHERE author_id=?"),
 countJudgments:db.prepare("SELECT COUNT(*) n FROM judgments WHERE judge_id=?"),
 nextQueue:db.prepare(`SELECT b.id,b.name,b.bottle_a,b.bottle_b,b.ratio,b.created_at,
 c1.name a_name,c2.name b_name,
 CASE WHEN ba.bottle_id IS NOT NULL AND bb.bottle_id IS NOT NULL THEN 1 ELSE 0 END ready
 FROM blends b
 JOIN catalog c1 ON c1.id=b.bottle_a JOIN catalog c2 ON c2.id=b.bottle_b
 LEFT JOIN bar ba ON ba.user_id=? AND ba.bottle_id=b.bottle_a
 LEFT JOIN bar bb ON bb.user_id=? AND bb.bottle_id=b.bottle_b
 WHERE b.author_id<>? AND b.status='open'
 AND NOT EXISTS(SELECT 1 FROM judgments j WHERE j.blend_id=b.id AND j.judge_id=?)
 ORDER BY ready DESC,b.created_at ASC LIMIT 200`),
 myBlends:db.prepare("SELECT b.*,COUNT(j.id) judge_count,ROUND(AVG(j.overall),2) avg_overall FROM blends b LEFT JOIN judgments j ON j.blend_id=b.id WHERE b.author_id=? GROUP BY b.id ORDER BY b.created_at DESC"),
 myJudgments:db.prepare("SELECT COUNT(DISTINCT blend_id) n FROM judgments WHERE judge_id=?"),
 blendById:db.prepare("SELECT * FROM blends WHERE id=?"),
 hasJudgment:db.prepare("SELECT id FROM judgments WHERE blend_id=? AND judge_id=?"),
 publicStats:db.prepare("SELECT (SELECT COUNT(*) FROM users) players,(SELECT COUNT(*) FROM blends) blends,(SELECT COUNT(*) FROM judgments) judgments")
};
const id=()=>randomBytes(16).toString("hex");
const now=()=>new Date().toISOString();
const json=(res,status,obj,headers={})=>{res.writeHead(status,{"content-type":"application/json; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff",...headers});res.end(JSON.stringify(obj))};
const error=(res,status,message)=>json(res,status,{error:message});
const hashPw=(password,salt)=>scryptSync(password,salt,64).toString("hex");
const hashToken=t=>createHash("sha256").update(t).digest("hex");
const sessionToken=req=>(req.headers.cookie||"").split(";").map(s=>s.trim()).find(s=>s.startsWith("bg_session="))?.slice(11)||"";
const currentUser=req=>{const t=sessionToken(req);if(!/^[a-f0-9]{64}$/.test(t))return null;const s=stmt.session.get(hashToken(t),Date.now());return s?stmt.userById.get(s.user_id):null};
const remoteRate=new Map();
function rate(req,res){const ip=(req.socket.remoteAddress||"unknown").slice(0,60),time=Date.now(),x=remoteRate.get(ip)||{window:time,n:0};if(time-x.window>60000){x.window=time;x.n=0}x.n++;remoteRate.set(ip,x);if(x.n>100){error(res,429,"Too many requests");return false}return true}
const readBody=async req=>{let chunks=[],size=0;for await(const chunk of req){size+=chunk.length;if(size>20000)throw Object.assign(new Error("Request too large"),{status:413});chunks.push(chunk)}try{return JSON.parse(Buffer.concat(chunks).toString("utf8"))}catch{throw Object.assign(new Error("Invalid JSON"),{status:400})}};
function sendSession(res,user){const token=randomBytes(32).toString("hex");const expires=Date.now()+7*86400000;db.prepare("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)").run(hashToken(token),user.id,expires);return json(res,200,{user:{id:user.id,email:user.email,handle:user.handle,judgeCertified:!!user.judge_certified},storage:process.env.BG_STORAGE_MODE||"ephemeral"}, {"set-cookie":`bg_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800${secure?"; Secure":""}`})}
function requireUser(req,res){const u=currentUser(req);if(!u)error(res,401,"Sign in required");return u}
const replyState=(res,u)=>{
 const owned=stmt.bar.all(u.id);
 const blends=stmt.myBlends.all(u.id);
 const total=blends.length,judged=stmt.myJudgments.get(u.id).n,needed=Math.max(0,total*2-judged);
 json(res,200,{user:{id:u.id,email:u.email,handle:u.handle,judgeCertified:!!u.judge_certified},
 bar:owned,blends,judgmentCount:judged,gate:{firstFree:total===0,canSubmit:total===0||needed===0,needed,submitted:total},
 stats:stmt.publicStats.get(),storage:process.env.BG_STORAGE_MODE||"ephemeral"});
};
function checkOrigin(req,res){if(!["POST","PUT","DELETE","PATCH"].includes(req.method))return true;const origin=req.headers.origin; if(!origin)return true;let requestOrigin="";try{requestOrigin=new URL(origin).origin}catch{error(res,403,"Invalid request origin");return false}const expected=allowedHost||`${req.headers["x-forwarded-proto"]||"https"}://${req.headers.host}`;if(requestOrigin!==expected){error(res,403,"Cross-origin request blocked");return false}return true}
function admin(req){const key=process.env.BG_ADMIN_KEY||"";const provided=String(req.headers["x-bg-admin-key"]||"");return key.length>=24&&provided.length===key.length&&timingSafeEqual(Buffer.from(provided),Buffer.from(key))}
const headers={"content-security-policy":"default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'","referrer-policy":"no-referrer","x-frame-options":"DENY"};
const server=http.createServer(async(req,res)=>{
 try{
 const url=new URL(req.url,"http://localhost");
 if(!rate(req,res)||!checkOrigin(req,res))return;
 if(req.method==="GET"&&url.pathname==="/api/health")return json(res,200,{ok:true,version:"pilot-v1",storage:process.env.BG_STORAGE_MODE||"ephemeral",dbConfigured:!!db,prizeMode:false});
 if(req.method==="GET"&&url.pathname==="/api/catalog"){const u=currentUser(req);return json(res,200,{bottles:stmt.activeCatalog.all(),pending:u?stmt.myCatalog.all(u.id):[]})}
 if(req.method==="POST"&&url.pathname==="/api/auth/register"){
 const b=await readBody(req),email=String(b.email||"").trim().toLowerCase(),handle=String(b.handle||"").trim(),pw=String(b.password||"");
 const supplied=String(b.invite||"").trim(),bootstrap=supplied===invite,inv=bootstrap?null:db.prepare("SELECT id,max_uses,used,expires_at,revoked_at FROM pilot_invites WHERE code_hash=?").get(hashToken(supplied));
 if(!bootstrap&&(!inv||inv.revoked_at!==null||inv.used>=inv.max_uses||Date.now()>=inv.expires_at))return error(res,403,"Invitation invalid, expired or already used");
 if(b.ageConfirmed!==true)return error(res,400,"Adults 21+ only: age declaration required");
 if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)||email.length>160)return error(res,400,"Valid email required");
 if(!/^[a-zA-Z0-9_ -]{3,24}$/.test(handle))return error(res,400,"Handle must be 3-24 letters, numbers, spaces, _ or -");
 if(pw.length<12||pw.length>128)return error(res,400,"Password must contain 12-128 characters");
 const salt=randomBytes(16).toString("hex"),u={id:id(),email,handle};
 const hashed=hashPw(pw,salt);db.exec("BEGIN IMMEDIATE");
 try{
 if(!bootstrap){const valid=db.prepare("SELECT id FROM pilot_invites WHERE id=? AND revoked_at IS NULL AND expires_at>? AND used<max_uses").get(inv.id,Date.now());if(!valid){db.exec("ROLLBACK");return error(res,403,"Invitation no longer available")}}
 db.prepare("INSERT INTO users(id,email,handle,salt,pw_hash,declared_21,created_at) VALUES(?,?,?,?,?,?,?)").run(u.id,email,handle,salt,hashed,1,now());
 if(!bootstrap)db.prepare("UPDATE pilot_invites SET used=used+1 WHERE id=?").run(inv.id);
 db.exec("COMMIT")
 }catch(e){db.exec("ROLLBACK");if(String(e.message).includes("UNIQUE"))return error(res,409,"Email or handle already registered");throw e}
 return sendSession(res,{...u,judge_certified:0})
 }
 if(req.method==="POST"&&url.pathname==="/api/auth/login"){
 const b=await readBody(req),u=stmt.userByEmail.get(String(b.email||"").trim().toLowerCase());
 const input=hashPw(String(b.password||""),"00".repeat(16)),stored=u?.pw_hash||input;
 const match=u&&timingSafeEqual(Buffer.from(hashPw(String(b.password||""),u.salt),"hex"),Buffer.from(stored,"hex"));
 if(!match)return error(res,401,"Email or password incorrect");
 return sendSession(res,u)
 }
 if(req.method==="POST"&&url.pathname==="/api/auth/logout"){const t=sessionToken(req);if(t)db.prepare("DELETE FROM sessions WHERE token_hash=?").run(hashToken(t));return json(res,200,{ok:true},{"set-cookie":"bg_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0"})}
 if(req.method==="GET"&&url.pathname==="/api/me"){const u=requireUser(req,res);if(!u)return;return replyState(res,u)}
 if(req.method==="GET"&&url.pathname==="/api/me/export"){
 const u=requireUser(req,res);if(!u)return;
 return json(res,200,{
 format:"bourbon-games-pilot-v1",generatedAt:now(),warning:"Personal backup only. Not a verified result and not an importable competition record.",
 profile:{id:u.id,email:u.email,handle:u.handle,judgeQualified:!!u.judge_certified},
 bottles:stmt.bar.all(u.id),
 customBottles:db.prepare("SELECT id,name,brand,style,status FROM catalog WHERE submitter_id=?").all(u.id),
 blends:db.prepare("SELECT * FROM blends WHERE author_id=?").all(u.id),
 myJudgments:db.prepare("SELECT * FROM judgments WHERE judge_id=?").all(u.id),
 forecasts:db.prepare("SELECT * FROM forecasts WHERE user_id=?").all(u.id)
 })
 }

 if(req.method==="POST"&&url.pathname==="/api/bar"){
 const u=requireUser(req,res);if(!u)return;const b=await readBody(req),bottle=stmt.eligible.get(String(b.bottleId||""));
 if(!bottle||(bottle.status!=="approved"&&db.prepare("SELECT submitter_id FROM catalog WHERE id=?").get(bottle.id)?.submitter_id!==u.id))return error(res,404,"Bottle not found");
 if(b.owned===true)db.prepare("INSERT OR IGNORE INTO bar(user_id,bottle_id) VALUES(?,?)").run(u.id,bottle.id);
 else if(b.owned===false)db.prepare("DELETE FROM bar WHERE user_id=? AND bottle_id=?").run(u.id,bottle.id);
 else return error(res,400,"owned must be true or false");
 return replyState(res,u)
 }
 if(req.method==="POST"&&url.pathname==="/api/catalog/custom"){
 const u=requireUser(req,res);if(!u)return;const b=await readBody(req),brand=String(b.brand||"").trim(),name=String(b.name||"").trim(),style=String(b.style||"Other").trim();
 if(brand.length<2||brand.length>60||name.length<3||name.length>110||style.length>30)return error(res,400,"Enter valid brand, bottle and type");
 const dup=db.prepare("SELECT id FROM catalog WHERE lower(name)=lower(?)").get(name);
 if(dup)return error(res,409,"Bottle already exists in catalog. Search to add it.");
 const bottleId=id();
 db.prepare("INSERT INTO catalog(id,brand,name,style,status,submitter_id,created_at) VALUES(?,?,?,?,?,?,?)").run(bottleId,brand,name,style,"pending",u.id,now());
 db.prepare("INSERT INTO bar(user_id,bottle_id) VALUES(?,?)").run(u.id,bottleId);
 return json(res,201,{id:bottleId,status:"pending",note:"Added to your bar; shared submissions require catalog review"})
 }
 if(req.method==="POST"&&url.pathname==="/api/judge/qualify"){
 const u=requireUser(req,res);if(!u)return;const b=await readBody(req);
 if(!Array.isArray(b.answers)||b.answers.length!==3||b.answers.some(x=>!Number.isInteger(x)||x<0||x>2))return error(res,400,"Complete all three questions");
 const score=[1,0,2].filter((n,i)=>b.answers[i]===n).length;
 if(score>=2)db.prepare("UPDATE users SET judge_certified=1 WHERE id=?").run(u.id);
 return json(res,200,{passed:score>=2,correct:score,required:2});
 }
 if(req.method==="POST"&&url.pathname==="/api/blends"){
 const u=requireUser(req,res);if(!u)return;const b=await readBody(req);
 const name=String(b.name||"").trim(),a=String(b.bottleA||""),c=String(b.bottleB||""),ratio=Number(b.ratio);
 if(name.length<3||name.length>50||a===c||!Number.isInteger(ratio)||ratio<5||ratio>95)return error(res,400,"Valid name, distinct bottles and 5-95% ratio required");
 const ownA=stmt.owned.get(u.id,a),ownB=stmt.owned.get(u.id,c),ca=stmt.eligible.get(a),cb=stmt.eligible.get(c);
 if(!ownA||!ownB||ca?.status!=="approved"||cb?.status!=="approved")return error(res,400,"Both approved bottles must be in your bar");
 db.exec("BEGIN IMMEDIATE");
 try{
 const count=stmt.countBlends.get(u.id).n,judged=stmt.myJudgments.get(u.id).n;
 if(count>0&&judged<count*2){db.exec("ROLLBACK");return error(res,403,"Judge two different blends from others for each subsequent submission")}
 const blendId=id();db.prepare("INSERT INTO blends(id,author_id,name,bottle_a,bottle_b,ratio,created_at) VALUES(?,?,?,?,?,?,?)").run(blendId,u.id,name,a,c,ratio,now());db.exec("COMMIT");
 return json(res,201,{id:blendId,name,status:"open",official:false})
 }catch(e){db.exec("ROLLBACK");throw e}
 }
 if(req.method==="GET"&&url.pathname==="/api/blends/queue"){
 const u=requireUser(req,res);if(!u)return;
 return json(res,200,{judgingEnabled:!!u.judge_certified,blends:stmt.nextQueue.all(u.id,u.id,u.id,u.id).map(x=>({...x,eligible:!!x.ready,verified:false}))})
 }
 const judgmentMatch=url.pathname.match(/^\/api\/blends\/([a-f0-9]{32})\/judgments$/);
 if(req.method==="POST"&&judgmentMatch){
 const u=requireUser(req,res);if(!u)return;if(!u.judge_certified)return error(res,403,"Complete judge training first");
 const b=await readBody(req),blend=stmt.blendById.get(judgmentMatch[1]);
 if(!blend||blend.status!=="open")return error(res,404,"Blend not available");
 if(blend.author_id===u.id)return error(res,403,"Self-judging is not allowed");
 if(stmt.hasJudgment.get(blend.id,u.id))return error(res,409,"Already judged this blend");
 if(!stmt.owned.get(u.id,blend.bottle_a)||!stmt.owned.get(u.id,blend.bottle_b))return error(res,403,"Both ingredients must be in your bar");
 if(b.prepared!==true||!["nose","palate","finish","overall"].every(k=>Number.isInteger(b[k])&&b[k]>=1&&b[k]<=5))return error(res,400,"Confirm prepared blend and score every dimension 1-5");
 try{db.prepare("INSERT INTO judgments(id,blend_id,judge_id,nose,palate,finish,overall,prepared,created_at) VALUES(?,?,?,?,?,?,?,?,?)").run(id(),blend.id,u.id,b.nose,b.palate,b.finish,b.overall,1,now())}catch{return error(res,409,"This blend has already been judged")}
 return json(res,201,{saved:true,official:false,note:"Peer feedback recorded; not an official championship score"})
 }
 
 if(req.method==="GET"&&url.pathname==="/api/forecasts"){
 const u=requireUser(req,res);if(!u)return;
 const matches=db.prepare(`SELECT m.id,m.title,m.bottle_a,m.bottle_b,m.closes_at,m.state,m.verified_winner,m.source_note,ca.name a_name,cb.name b_name,f.picked_bottle,f.confidence FROM forecast_matches m JOIN catalog ca ON ca.id=m.bottle_a JOIN catalog cb ON cb.id=m.bottle_b LEFT JOIN forecasts f ON f.match_id=m.id AND f.user_id=? WHERE m.state<>'cancelled' ORDER BY m.closes_at DESC LIMIT 100`).all(u.id);
 const points=matches.reduce((total,x)=>total+(x.state==="resolved"&&x.verified_winner===x.picked_bottle?x.confidence:0),0);
 return json(res,200,{matches,marketIq:points,rules:"Free N/A forecasts. One locked choice per matchup. No stakes, money, cash-out, or prize conversion. Only manually verified results score."})
 }
 if(req.method==="POST"&&url.pathname==="/api/forecasts"){
 const u=requireUser(req,res);if(!u)return;const b=await readBody(req),matchId=String(b.matchId||""),pick=String(b.pick||""),confidence=Number(b.confidence);
 if(!Number.isInteger(confidence)||confidence<1||confidence>5)return error(res,400,"Confidence must be between 1 and 5");
 db.exec("BEGIN IMMEDIATE");
 try{
 const m=db.prepare("SELECT * FROM forecast_matches WHERE id=?").get(matchId);
 if(!m||m.state!=="open"||Date.now()>=m.closes_at||![m.bottle_a,m.bottle_b].includes(pick)){db.exec("ROLLBACK");return error(res,403,"Matchup closed or choice invalid")}
 if(db.prepare("SELECT 1 FROM forecasts WHERE match_id=? AND user_id=?").get(matchId,u.id)){db.exec("ROLLBACK");return error(res,409,"Your choice was already locked")}
 db.prepare("INSERT INTO forecasts(id,match_id,user_id,picked_bottle,confidence,created_at) VALUES(?,?,?,?,?,?)").run(id(),matchId,u.id,pick,confidence,now());db.exec("COMMIT");return json(res,201,{locked:true,redeemable:false,officialPrize:false})
 }catch(e){db.exec("ROLLBACK");throw e}
 }
 if(req.method==="GET"&&url.pathname==="/api/community")return json(res,200,{stats:stmt.publicStats.get(),officialLeaders:[],note:"No verified season winners or prize standings"});
 if(req.method==="POST"&&url.pathname==="/api/report"){
 const u=requireUser(req,res);if(!u)return;const b=await readBody(req),kind=String(b.kind||""),subjectId=String(b.subjectId||""),reason=String(b.reason||"").trim();
 if(!["blend","bottle","user"].includes(kind)||subjectId.length>100||reason.length<10||reason.length>400)return error(res,400,"Report must identify an item and provide 10-400 characters");
 db.prepare("INSERT INTO moderation(id,reporter_id,kind,subject_id,reason,created_at) VALUES(?,?,?,?,?,?)").run(id(),u.id,kind,subjectId,reason,now());return json(res,201,{saved:true})
 }
 if(url.pathname.startsWith("/api/admin/")){
 if(!admin(req))return error(res,403,"Admin access required");
 if(req.method==="GET"&&url.pathname==="/api/admin/queue"){
 return json(res,200,{pendingBottles:db.prepare("SELECT id,name,brand,style,created_at FROM catalog WHERE status='pending'").all(),reports:db.prepare("SELECT * FROM moderation ORDER BY created_at DESC LIMIT 100").all(),blends:db.prepare("SELECT id,name,status,created_at FROM blends ORDER BY created_at DESC LIMIT 50").all(),activeForecasts:db.prepare("SELECT id,title,state,closes_at,verified_winner,source_note,bottle_a,bottle_b FROM forecast_matches ORDER BY created_at DESC LIMIT 100").all(),audit:db.prepare("SELECT action,subject_id,created_at FROM admin_audit ORDER BY created_at DESC LIMIT 30").all(),invites:db.prepare("SELECT id,label,max_uses,used,expires_at,revoked_at,created_at FROM pilot_invites ORDER BY created_at DESC LIMIT 100").all()})
 }
 if(req.method==="POST"&&url.pathname==="/api/admin/catalog"){
 const b=await readBody(req),status=String(b.status||"");
 if(!["approved","rejected"].includes(status))return error(res,400,"Invalid status");
 const bottleId=String(b.id||""),result=db.prepare("UPDATE catalog SET status=? WHERE id=? AND status='pending'").run(status,bottleId);if(!result.changes)return error(res,404,"Pending bottle not found");
 db.prepare("INSERT INTO admin_audit(id,action,subject_id,detail,created_at) VALUES(?,?,?,?,?)").run(id(),"catalog_"+status,bottleId,"custom catalog entry moderation",now());return json(res,200,{ok:true})
 }
 if(req.method==="POST"&&url.pathname==="/api/admin/blends"){
 const o=await readBody(req),blendId=String(o.id||""),status=String(o.status||"");
 if(!["open","hidden","closed"].includes(status))return error(res,400,"Invalid blend status");
 const upd=db.prepare("UPDATE blends SET status=? WHERE id=?").run(status,blendId);if(!upd.changes)return error(res,404,"Blend not found");
 db.prepare("INSERT INTO admin_audit(id,action,subject_id,detail,created_at) VALUES(?,?,?,?,?)").run(id(),"blend_"+status,blendId,String(o.note||"").slice(0,160),now());return json(res,200,{ok:true})
 }
 if(req.method==="POST"&&url.pathname==="/api/admin/reports"){
 const o=await readBody(req),reportId=String(o.id||""),status=String(o.status||"");
 if(!["open","resolved","dismissed"].includes(status))return error(res,400,"Invalid report status");
 const upd=db.prepare("UPDATE moderation SET status=? WHERE id=?").run(status,reportId);if(!upd.changes)return error(res,404,"Report not found");
 db.prepare("INSERT INTO admin_audit(id,action,subject_id,detail,created_at) VALUES(?,?,?,?,?)").run(id(),"report_"+status,reportId,"moderation decision",now());return json(res,200,{ok:true})
 }
 if(req.method==="POST"&&url.pathname==="/api/admin/invites"){
 const b=await readBody(req),action=String(b.action||"");
 if(action==="create"){
 const label=String(b.label||"").trim(),uses=Number(b.maxUses),days=Number(b.days);
 if(label.length<3||label.length>60||!Number.isInteger(uses)||uses<1||uses>20||!Number.isInteger(days)||days<1||days>30)return error(res,400,"Label, 1-20 uses, and 1-30 days required");
 const code="BG-"+randomBytes(12).toString("hex").toUpperCase(),inviteId=id();
 db.prepare("INSERT INTO pilot_invites(id,code_hash,label,max_uses,used,expires_at,created_at) VALUES(?,?,?,?,?,?,?)").run(inviteId,hashToken(code),label,uses,0,Date.now()+days*86400000,now());
 db.prepare("INSERT INTO admin_audit(id,action,subject_id,detail,created_at) VALUES(?,?,?,?,?)").run(id(),"invite_created",inviteId,label,now());
 return json(res,201,{id:inviteId,code,uses,expiresInDays:days,note:"Shown only once. Share privately."})
 }
 if(action==="revoke"){
 const inviteId=String(b.id||"");
 const upd=db.prepare("UPDATE pilot_invites SET revoked_at=? WHERE id=? AND revoked_at IS NULL").run(Date.now(),inviteId);
 if(!upd.changes)return error(res,404,"Active invitation not found");
 db.prepare("INSERT INTO admin_audit(id,action,subject_id,detail,created_at) VALUES(?,?,?,?,?)").run(id(),"invite_revoked",inviteId,"admin revoked invitation",now());
 return json(res,200,{revoked:true})
 }
 return error(res,400,"Invalid invitation action");
 }
 if(req.method==="POST"&&url.pathname==="/api/admin/forecast"){
 const o=await readBody(req),action=String(o.action||"");
 if(action==="create"){
 const a=String(o.bottleA||""),b=String(o.bottleB||""),title=String(o.title||"").trim(),deadline=Date.parse(String(o.closesAt||"")),aa=stmt.eligible.get(a),bb=stmt.eligible.get(b);
 if(!aa||!bb||aa.status!=="approved"||bb.status!=="approved"||a===b)return error(res,400,"Choose two distinct approved bottles");
 if(title.length<5||title.length>95||!Number.isFinite(deadline)||deadline<Date.now()+60000||deadline>Date.now()+366*86400000)return error(res,400,"Title or deadline invalid");
 const matchId=id();db.prepare("INSERT INTO forecast_matches(id,bottle_a,bottle_b,title,closes_at,created_at) VALUES(?,?,?,?,?,?)").run(matchId,a,b,title,deadline,now());
 db.prepare("INSERT INTO admin_audit(id,action,subject_id,detail,created_at) VALUES(?,?,?,?,?)").run(id(),"forecast_created",matchId,title,now());return json(res,201,{id:matchId,created:true})
 }
 if(action==="resolve"){
 const matchId=String(o.id||""),winner=String(o.winner||""),note=String(o.sourceNote||"").trim(),match=db.prepare("SELECT * FROM forecast_matches WHERE id=?").get(matchId);
 if(!match||match.state!=="open"||Date.now()<match.closes_at)return error(res,403,"Matchup must be closed and unresolved");
 if(![match.bottle_a,match.bottle_b].includes(winner)||note.length<12||note.length>500)return error(res,400,"Provide the verified winning bottle and evidence");
 db.prepare("UPDATE forecast_matches SET state='resolved',verified_winner=?,source_note=? WHERE id=?").run(winner,note,matchId);
 db.prepare("INSERT INTO admin_audit(id,action,subject_id,detail,created_at) VALUES(?,?,?,?,?)").run(id(),"forecast_resolved",matchId,note,now());return json(res,200,{verified:true})
 }
 if(action==="cancel"){
 const matchId=String(o.id||""),upd=db.prepare("UPDATE forecast_matches SET state='cancelled' WHERE id=? AND state='open'").run(matchId);
 if(!upd.changes)return error(res,404,"Open matchup not found");
 db.prepare("INSERT INTO admin_audit(id,action,subject_id,detail,created_at) VALUES(?,?,?,?,?)").run(id(),"forecast_cancelled",matchId,String(o.note||"").slice(0,160),now());return json(res,200,{cancelled:true})
 }
 return error(res,400,"Invalid admin action")
 }
 }
 if(req.method==="GET"&&url.pathname==="/admin"){res.writeHead(200,{"content-type":"text/html; charset=utf-8","cache-control":"no-cache",...headers});return fs.createReadStream(path.join(here,"admin.html")).pipe(res)}
 if(req.method==="GET"&&url.pathname==="/admin.js"){res.writeHead(200,{"content-type":"text/javascript; charset=utf-8","cache-control":"no-cache",...headers});return fs.createReadStream(path.join(here,"admin.js")).pipe(res)}
 if(req.method==="GET"&&(url.pathname==="/"||url.pathname==="/index.html")){
 res.writeHead(200,{"content-type":"text/html; charset=utf-8","cache-control":"no-cache",...headers});return fs.createReadStream(path.join(here,"index.html")).pipe(res)
 }
 if(req.method==="GET"&&url.pathname==="/app.js"){res.writeHead(200,{"content-type":"text/javascript; charset=utf-8","cache-control":"no-cache",...headers});return fs.createReadStream(path.join(here,"app.js")).pipe(res)}
 if(req.method==="GET"&&url.pathname==="/favicon.ico"){res.writeHead(204);return res.end()}
 return error(res,404,"Not found");
 }catch(e){console.error("Request error:",e.message);return error(res,e.status||500,e.status?e.message:"Request failed")}
});
server.listen(port,"0.0.0.0",()=>console.log(JSON.stringify({service:"bourbon-games-pilot",port,storage:process.env.BG_STORAGE_MODE||"ephemeral",accounts:"invite-only",prizes:false})));
