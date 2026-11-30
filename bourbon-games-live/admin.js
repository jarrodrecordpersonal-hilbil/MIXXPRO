"use strict";
const E=x=>String(x==null?"":x).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
let key="",data=null,catalog=[],busy=false;
const qs=id=>document.getElementById(id);
const show=(message,bad=false)=>{let el=qs("notice");el.textContent=message;el.className=bad?"bad":"";el.style.display="block";window.scrollTo({top:0,behavior:"smooth"})};
async function api(path,options={}){
 const r=await fetch(path,{method:options.method||"GET",credentials:"same-origin",headers:{"x-bg-admin-key":key,...(options.body?{"content-type":"application/json"}:{})},body:options.body?JSON.stringify(options.body):undefined});
 const j=await r.json();if(!r.ok)throw Error(j.error||"API request failed");return j;
}
const item=(title,sub,details,actions)=>'<div class="entry"><h3>'+E(title)+'</h3><p class="muted">'+E(sub)+'</p>'+(details?'<div class="small">'+E(details)+'</div>':'')+'<div class="row" style="margin-top:10px">'+actions+'</div></div>';
const btn=(action,label,id,value,klass="")=>'<button type="button" class="'+E(klass)+'" data-action="'+E(action)+'" data-id="'+E(id)+'" data-value="'+E(value)+'">'+E(label)+'</button>';
function paint(){
 if(!data)return;
 const p=data.pendingBottles||[],reports=data.reports||[],blends=data.blends||[],forecasts=data.activeForecasts||[],invites=data.invites||[];
 qs("invite-queue").innerHTML=invites.length?invites.map(x=>item(x.label,x.used+" / "+x.max_uses+" signups · Expires "+new Date(x.expires_at).toLocaleString(),x.revoked_at?"REVOKED":x.used>=x.max_uses?"FULL":Date.now()>x.expires_at?"EXPIRED":"ACTIVE",(!x.revoked_at&&x.used<x.max_uses&&Date.now()<x.expires_at?btn("invite-revoke","REVOKE",x.id,"revoke","alt"):""))).join(""):'<p class="muted">No limited-use invitations yet.</p>';

 qs("catalog-queue").innerHTML=p.length?p.map(x=>item(x.name,x.brand+" · "+x.style,x.id,btn("catalog","APPROVE",x.id,"approved")+btn("catalog","REJECT",x.id,"rejected","alt"))).join(""):'<p class="muted">No bottles awaiting approval.</p>';
 qs("report-queue").innerHTML=reports.filter(x=>x.status==="open").length?reports.filter(x=>x.status==="open").map(x=>item(x.kind+" · "+x.subject_id,x.reason,"Report "+x.id,btn("report","MARK RESOLVED",x.id,"resolved")+btn("report","DISMISS",x.id,"dismissed","alt"))).join(""):'<p class="muted">No unresolved reports.</p>';
 qs("blend-queue").innerHTML=blends.length?blends.map(x=>item(x.name,x.status+" · "+x.id,x.created_at,x.status==="open"?btn("blend","HIDE FROM JUDGES",x.id,"hidden","alt"):btn("blend","REOPEN",x.id,"open")+btn("blend","CLOSE",x.id,"closed","alt"))).join(""):'<p class="muted">No submitted blends.</p>';
 const options=catalog.map(x=>'<option value="'+E(x.id)+'">'+E(x.name)+'</option>').join("");
 qs("match-a").innerHTML=options;
 qs("match-b").innerHTML=options;
 if(qs("match-b").options.length>1)qs("match-b").selectedIndex=1;
 qs("forecast-queue").innerHTML=forecasts.length?forecasts.map(x=>{
 const first=catalog.find(y=>y.id===x.bottle_a)?.name||x.bottle_a,second=catalog.find(y=>y.id===x.bottle_b)?.name||x.bottle_b;
 const actions=x.state!=="open"?"":Date.now()>=x.closes_at?'<form class="forecast-resolve" data-id="'+E(x.id)+'"><label>VERIFIED WINNER<select name="winner"><option value="'+E(x.bottle_a)+'">'+E(first)+'</option><option value="'+E(x.bottle_b)+'">'+E(second)+'</option></select></label><label>PUBLIC EVIDENCE / VERIFIED RESULT NOTE<textarea name="sourceNote" minlength="12" maxlength="500" required placeholder="Provide the actual result and how it was verified"></textarea></label><button type="submit">VERIFY RESULT →</button></form>':'<p class="muted">Accepting free forecasts until the deadline.</p>';
 return item(x.title,first+" vs "+second,"State "+x.state+" · Closes "+new Date(x.closes_at).toLocaleString()+" · "+x.id,"")+
 '<div class="entry">'+actions+(x.state==="open"?btn("forecast-cancel","CANCEL MATCHUP",x.id,"cancel","alt"):'')+(x.state==="resolved"?'<p class="small">Verified: '+E(catalog.find(y=>y.id===x.verified_winner)?.name||x.verified_winner)+' | Evidence: '+E(x.source_note)+'</p>':'')+'</div>';
 }).join(""):'<p class="muted">No matchups. Create one from verified real-world matchups. No generated winners.</p>';
 qs("audit-queue").innerHTML=(data.audit||[]).length?data.audit.map(x=>'<p class="muted">'+E(new Date(x.created_at).toLocaleString())+' · '+E(x.action)+' · '+E(x.subject_id.slice(0,10))+'</p>').join(""):'<p class="muted">No moderation actions yet.</p>';
 qs("dashboard").classList.remove("hide");
}
async function reload(){const [a,b]=await Promise.all([api("/api/admin/queue"),fetch("/api/catalog").then(r=>r.json())]);data=a;catalog=b.bottles||[];paint()}
async function act(fn){if(busy)return;busy=true;try{await fn();await reload()}catch(e){show(e.message||"Operation failed",true)}finally{busy=false}}
qs("admin-login").addEventListener("submit",e=>{e.preventDefault();const v=qs("admin-key").value;key=v;act(async()=>{await reload();qs("admin-login").style.display="none";show("Administrator connected. Review all actions before applying.")})});
qs("refresh").addEventListener("click",()=>act(async()=>{show("Queue refreshed.")}));
document.body.addEventListener("click",e=>{const b=e.target.closest("[data-action]");if(!b)return;const action=b.dataset.action,id=b.dataset.id,value=b.dataset.value;
 if(action==="invite-revoke"&&confirm("Revoke this invitation code?"))act(async()=>{await api("/api/admin/invites",{method:"POST",body:{action:"revoke",id}});show("Invitation revoked.")});
 if(action==="catalog")act(async()=>{await api("/api/admin/catalog",{method:"POST",body:{id,status:value}});show("Bottle "+value+".")});
 if(action==="report")act(async()=>{await api("/api/admin/reports",{method:"POST",body:{id,status:value}});show("Report "+value+".")});
 if(action==="blend")act(async()=>{await api("/api/admin/blends",{method:"POST",body:{id,status:value,note:"Moderation review"}});show("Blend marked "+value+".")});
 if(action==="forecast-cancel"&&confirm("Cancel this open matchup? Existing forecasts will no longer appear."))act(async()=>{await api("/api/admin/forecast",{method:"POST",body:{action:"cancel",id,note:"Moderator cancellation"}});show("Matchup cancelled.")});
});
qs("forecast-create").addEventListener("submit",e=>{e.preventDefault();const v=Object.fromEntries(new FormData(e.target).entries());act(async()=>{
 const deadline=new Date(v.closesAt);if(!Number.isFinite(deadline.getTime()))throw Error("Select a valid closing date.");
 await api("/api/admin/forecast",{method:"POST",body:{action:"create",title:v.title,bottleA:v.bottleA,bottleB:v.bottleB,closesAt:deadline.toISOString()}});e.target.reset();show("Free N/A matchup published.")
})});
document.body.addEventListener("submit",e=>{if(!e.target.matches(".forecast-resolve"))return;e.preventDefault();const x=Object.fromEntries(new FormData(e.target).entries()),id=e.target.dataset.id;act(async()=>{await api("/api/admin/forecast",{method:"POST",body:{action:"resolve",id,winner:x.winner,sourceNote:x.sourceNote}});show("Verified result recorded. Market IQ may now be scored.")})});

qs("invite-create").addEventListener("submit",e=>{e.preventDefault();const fields=Object.fromEntries(new FormData(e.target).entries());act(async()=>{
 const v=await api("/api/admin/invites",{method:"POST",body:{action:"create",label:fields.label,maxUses:Number(fields.maxUses),days:Number(fields.days)}});
 qs("invite-result").classList.remove("hide");qs("invite-code").value=v.code;
 e.target.reset();show("Private invitation created. Copy it now; it will not be retrievable later.")
})});
qs("copy-invite").addEventListener("click",async()=>{const v=qs("invite-code").value;try{await navigator.clipboard.writeText(v);show("Invitation copied. Share privately.")}catch{qs("invite-code").select();show("Select and copy this invitation code manually.")}});
