import {mapExperience,normalizeMapDestination} from '../shared/map-experience.mjs';
export {mapExperience as mapExperienceTarget};
const h=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function httpsLink(value){let url;try{url=new URL(value);}catch{return null;}return url.protocol==='https:'&&!url.username&&!url.password?url:null;}
export function destinationPreview(value){
 const raw=String(value??'').trim(),url=httpsLink(raw),canonical=normalizeMapDestination(raw),experience=mapExperience(canonical);
 const incompleteMap=!!(url&&['mixxmap.com','www.mixxmap.com'].includes(url.hostname)&&!experience);
 return {url:canonical||url?.href||'',experience,error:raw&&!url?'Use an HTTPS link without an account name or password.':incompleteMap?'Copy the complete public MIXX Map venue or challenge link, including its area and destination.':'',type:experience?.type==='map-venue'?'Venue on MIXX Map':experience?.type==='map-challenge'?'Challenge on MIXX Map':url?'Website link':'No QR link'};
}
export function targetChoice(target){
 if(target?.type==='screen'&&target.tvId)return 'screen:'+target.tvId;
 if(target?.type==='group'&&target.groupName)return 'group:'+target.groupName;
 return target?.type==='venue'?'venue':'';
}
export function targetFromChoice(choice,{screens=[],groups=[]}={}){
 if(typeof choice!=='string')return null;
 if(choice==='venue')return {type:'venue'};
 if(choice.startsWith('screen:')&&screens.some(screen=>screen.id===choice.slice(7)))return {type:'screen',tvId:choice.slice(7)};
 if(choice.startsWith('group:')&&groups.includes(choice.slice(6)))return {type:'group',groupName:choice.slice(6)};
 return null;
}
export function publicationTargetLabel(target,{screens=[],venueName='this venue'}={}){
 if(target?.type==='screen'){const screen=screens.find(screen=>screen.id===target.tvId);return screen?'Screen: '+screen.name:'Screen no longer available';}
 if(target?.type==='group')return 'TV group: '+target.groupName;
 if(target?.type==='venue')return 'All '+screens.length+' screen'+(screens.length===1?'':'s')+' at '+venueName;
 return 'Choose a publication target';
}
export function initialBillboard(billboards=[],selectedScreenId=''){
 return selectedScreenId?billboards.find(row=>row.target?.type==='screen'&&row.target.tvId===selectedScreenId)||null:billboards[0]||null;
}
export function destinationReviewMatches(savedUrl,reviewedUrl){return !!mapExperience(savedUrl)&&!!reviewedUrl&&reviewedUrl===savedUrl;}
function guestPhoneCard({venueName,title,description,destination,view}){
 const experience=destination.experience;
 if(!experience||destination.error)return `<div class="bb-phone-empty"><h3>Add a MIXX Map link.</h3><p>${h(destination.error||'Paste a complete venue or challenge link above to preview its guest cards. Other website links open their own destination.')}</p></div>`;
 const venue=h(venueName),headline=h(title.trim()||'Your headline appears here.'),message=description.trim()?`<p class="bb-phone-copy">${h(description.trim())}</p>`:'',challenge=experience.type==='map-challenge';
 if(view==='event')return `<section class="bb-phone-card bb-phone-event"><p class="bb-phone-eyebrow">OPTIONAL NEXT STOP</p><h3 class="bb-phone-title">Keep exploring</h3><p class="bb-phone-headline">${headline}</p><span class="bb-phone-cta">Explore on MIXX Map ↗</span>${message}<p class="bb-phone-note">${challenge?'Challenge':'Venue'} details open in a new tab. Your game and results stay here.</p></section>`;
 const brand='<div class="bb-phone-brand">MIXX <span>WAVE</span></div>',opening=`<section class="bb-phone-card"><p class="bb-phone-eyebrow">FROM YOUR SCREEN TO MIXX MAP</p><p class="bb-phone-venue">${venue}</p><h3 class="bb-phone-title">Keep exploring.</h3>`;
 if(view==='ended')return `${brand}${opening}<p class="bb-phone-copy">This invitation has ended. Explore places and local challenges on MIXX Map.</p><span class="bb-phone-cta">Browse MIXX Map</span><p class="bb-phone-note">Choose a place or try a practice challenge. Demo experiences are labeled on the map.</p></section>`;
 return `${brand}${opening}<p class="bb-phone-copy">Continue on MIXX Map.</p><p class="bb-phone-eyebrow">${challenge?'LOCAL CHALLENGE':'EXPLORE THIS VENUE'}</p><h4 class="bb-phone-headline">${headline}</h4><span class="bb-phone-cta">${challenge?'Open this challenge on MIXX Map':'Explore this venue on MIXX Map'}</span>${message}<p class="bb-phone-note">Opens the selected Map card. You choose whether to join a challenge.</p></section>`;
}
export function billboardPage(){return `<header class="header"><div><div class="eyebrow">MIXXWAVE / MIXX MAP</div><h1>Guest experience.</h1><p>Give guests one QR invitation to a venue or challenge in MIXX Map.</p></div><button type="button" class="btn secondary" data-action="nav" data-page="games">Open live events</button></header><section data-billboards><div class="bb-status" role="status" aria-live="polite" data-bb-status>Opening your saved experiences…</div><div data-bb-content></div></section>`;}
export function mountBillboards({root,api,selectedScreenId=''}){
 let data=null,current=null,dirty=false,busy=false,writing=false,disposed=false,needsReload=false,reviewedQrUrl='',phoneView='qr',phoneSource='draft';const controllers=new Set();
 const $=selector=>root.querySelector(selector),say=message=>{if(!disposed)$('[data-bb-status]').textContent=message;};
 async function request(path,body,method=body===undefined?'GET':'POST'){const controller=new AbortController();controllers.add(controller);const timer=setTimeout(()=>controller.abort(),15000);writing=method!=='GET';try{return await api(path,body,method,{signal:controller.signal});}finally{writing=false;clearTimeout(timer);controllers.delete(controller);}}
 function controls(){
  if(disposed||!data)return;
  for(const el of root.querySelectorAll('input,textarea,select,[data-bb-template],[data-bb-save]'))el.disabled=busy||!data.canEdit||needsReload;
  for(const el of root.querySelectorAll('[data-bb-open]'))el.disabled=busy||needsReload;
  $('[data-bb-new]').disabled=busy||needsReload||!data.canEdit;
  $('[data-bb-refresh]').disabled=busy;
  const destination=destinationPreview($('[name="qrUrl"]').value),target=targetFromChoice($('[name="target"]').value,data),reviewed=destinationReviewMatches(current?.qrUrl,reviewedQrUrl);
  $('[name="destinationReviewed"]').disabled=busy||!data.canEdit||needsReload||dirty||!current?.revision||!destination.experience;
  $('[data-bb-publish]').disabled=busy||!data.canEdit||needsReload||dirty||!current?.revision||!target||!!destination.error||!!destination.experience&&!reviewed;
  $('[data-bb-withdraw]').disabled=busy||!data.canEdit||needsReload||!['published','scheduled'].includes(current?.status);
  $('[data-bb-next]').textContent=!data.canEdit?'View only. A venue owner or manager can edit and publish.':needsReload?'Refresh saved drafts before continuing.':busy?'Updating your billboard…':!target?'Choose a screen, group or the whole venue.':destination.error||((dirty||!current?.revision)?'Save your draft first. Then review the destination and publish.':destination.experience&&!reviewed?'Open the saved Map destination, then confirm it is the right venue or challenge.':'Ready to publish to the target shown above. Connected screens update at their next check-in.');
 }
 const date=n=>new Intl.DateTimeFormat(undefined,{timeZone:data.timeZone,dateStyle:'medium',timeStyle:'short'}).format(n);
 const localDate=value=>{const parsed=new Date(value+'Z');return Number.isFinite(parsed.getTime())?new Intl.DateTimeFormat(undefined,{timeZone:'UTC',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}).format(parsed):'Choose a time';};
 function preview(){
  if(!current)return;
  const field=$('[name="qrUrl"]'),destination=destinationPreview(field.value),{url,experience}=destination;
  field.setCustomValidity(destination.error);
  const open=$('[data-bb-open-link]');open.hidden=!url||!!destination.error;if(!open.hidden)open.href=url;else open.removeAttribute('href');
  $('[data-bb-link-note]').textContent=destination.error|| (experience?'Open the prepared link below and check the destination in MIXX Map.':url?'Other website links appear beside portrait videos.':'Paste the full HTTPS address of a public venue or challenge from MIXX Map.');
  $('[data-bb-destination-type]').textContent=destination.error?'Link needs attention':destination.type;
  $('[data-bb-destination-url]').textContent=destination.error?'':url;
  $('[data-bb-review]').hidden=!experience;
  $('[name="destinationReviewed"]').checked=destinationReviewMatches(current.qrUrl,reviewedQrUrl);
  const targetField=$('[name="target"]'),target=targetFromChoice(targetField.value,data);
  targetField.setCustomValidity(target?'':'Choose an available screen, group or the whole venue.');
  $('[data-bb-target-label]').textContent=publicationTargetLabel(target,data);
  $('.bb-tv').classList.toggle('map-preview',!!experience);
  $('[data-bb-layout-copy]').textContent=experience?'Map invitation over landscape video; beside portrait video. Live events show their own join code.':'Website billboards appear beside portrait videos. Add a complete MIXX Map link for a landscape QR invitation.';
  $('[data-bb-publish]').textContent=experience?'Publish Map experience':'Publish billboard';
  $('[data-bb-preview-title]').textContent=$('[name="title"]').value||'Your headline.';
  $('[data-bb-preview-description]').textContent=$('[name="description"]').value||'Your message goes here.';
  $('[data-bb-title-count]').textContent=$('[name="title"]').value.length+' / 70';
  $('[data-bb-description-count]').textContent=$('[name="description"]').value.length+' / 160';
  $('[data-bb-preview-qr]').hidden=!$('[name="qrUrl"]').value.trim();
  $('[data-bb-draft-label]').textContent=dirty?'Unsaved changes':current.revision?'Saved draft':'New draft';
  $('[data-bb-options-summary]').textContent=localDate($('[name="startsLocal"]').value)+' → '+localDate($('[name="endsLocal"]').value);
  for(const button of root.querySelectorAll('[data-bb-template]'))button.setAttribute('aria-pressed',String(button.dataset.bbTemplate===current.templateId));
  const published=current.published;
  if(!published)phoneSource='draft';
  const fromPublished=phoneSource==='published',phoneDestination=fromPublished?destinationPreview(published.qrUrl):destination;
  const stamp=Date.now(),publicationState=!published?'none':current.status==='draft'?'withdrawn':published.endsAt<=stamp?'expired':published.startsAt>stamp?'scheduled':'published';
  $('[data-bb-phone-draft]').textContent=fromPublished?({withdrawn:'Previous publication preview',expired:'Ended publication preview',scheduled:'Scheduled publication preview',published:'Published version preview'}[publicationState]):dirty?'Unsaved draft preview':current.revision?'Saved draft preview':'New draft preview';
  $('[data-bb-phone-basis]').textContent=fromPublished?'Layout only · uses the last published version':'Layout only · uses the draft fields above';
  $('[data-bb-phone-version-note]').textContent=!published?'This invitation has not been published. Save the draft, review its destination, then publish when ready.':!fromPublished?'Edits stay in the draft until you publish. Compare the last published version to see its saved copy, target and schedule.':publicationState==='withdrawn'?'This publication is no longer active. QR page and After play show its previous layout.':publicationState==='expired'?'This publication has ended. QR page and After play show its previous layout.':publicationState==='scheduled'?'This version is scheduled for the window below. Edits above stay in the draft until you publish again.':'Showing the last published version. Edits above stay in the draft until you publish again. Screen settings and live events still control when it appears.';
  $('[data-bb-phone-target]').textContent=publicationTargetLabel(fromPublished?published.target:target,data);
  $('[data-bb-phone-window]').textContent=fromPublished?`${date(published.startsAt)} – ${date(published.endsAt)} (${data.timeZone})`:`${localDate($('[name="startsLocal"]').value)} → ${localDate($('[name="endsLocal"]').value)} (${data.timeZone})`;
  const phoneCard=$('[data-bb-phone-card]');
  phoneCard.setAttribute('aria-label',fromPublished?'Last published guest card preview':'Draft guest card preview');
  phoneCard.innerHTML=guestPhoneCard({venueName:data.venueName,title:fromPublished?published.title:$('[name="title"]').value,description:fromPublished?published.description:$('[name="description"]').value,destination:phoneDestination,view:phoneView});
  $('[data-bb-phone-summary]').textContent=!phoneDestination.experience||phoneDestination.error?(fromPublished?'This saved version has no supported Map card to preview. Choose Draft to prepare a Map invitation.':'The preview uses your draft fields. Open the destination link above to check the actual Map card.'):phoneView==='event'?'This optional card appears below a guest’s score while the screen’s published Map invitation is available.':phoneView==='ended'?'A recognized Map link offers general browsing after its published invitation expires, is withdrawn or is replaced.':'The content QR guest page shows this card when the screen has this eligible published Map invitation. The invitation’s own QR opens Map directly.';
  for(const button of root.querySelectorAll('[data-bb-phone-source]')){button.setAttribute('aria-pressed',String(button.dataset.bbPhoneSource===phoneSource));button.disabled=button.dataset.bbPhoneSource==='published'&&!published;}
  for(const button of root.querySelectorAll('[data-bb-phone-view]'))button.setAttribute('aria-pressed',String(button.dataset.bbPhoneView===phoneView));
  controls();
 }
 function list(){
  $('[data-bb-count]').textContent=data.billboards.length;
  $('[data-bb-list]').innerHTML=data.billboards.length?data.billboards.map(row=>`<button type="button" class="bb-saved ${row.id===current?.id?'selected':''}" data-bb-open="${h(row.id)}"><span><strong>${h(row.title)}</strong><small>${h(publicationTargetLabel(row.target,data))} · ${h(row.status)}${row.publishedRevision&&row.revision>row.publishedRevision?' · draft changes':''}</small></span><span aria-hidden="true">→</span></button>`).join(''):'<p class="small">Your saved billboards will appear here.</p>';
 }
 function fill(row){
  const priorId=current?.id;
  current=row||{id:crypto.randomUUID(),revision:0,title:'',description:'',qrUrl:'',templateId:'',target:selectedScreenId?{type:'screen',tvId:selectedScreenId}:null,...data.defaults,status:'draft'};dirty=false;needsReload=false;
  if(current.id!==priorId||!current.published)phoneSource='draft';
  if(current.id!==priorId||current.qrUrl!==reviewedQrUrl)reviewedQrUrl='';
  for(const name of ['title','description','qrUrl','startsLocal','endsLocal'])$(`[name="${name}"]`).value=current[name]||'';
  const choice=targetChoice(current.target),targetField=$('[name="target"]');
  if(choice&&![...targetField.options].some(option=>option.value===choice)){const option=document.createElement('option');option.value=choice;option.textContent=publicationTargetLabel(current.target,data)+' · choose an available target';targetField.append(option);}
  targetField.value=choice;
  const p=current.published;$('[data-bb-publication]').textContent=p&&['published','scheduled','expired'].includes(current.status)?`${current.status==='expired'?'Previous publication':'Published version'}: ${p.title} · ${publicationTargetLabel(p.target,data)} · ${date(p.startsAt)} – ${date(p.endsAt)} (${data.timeZone}).`:'This draft is not published.';
  const publishedLink=$('[data-bb-published-link]'),target=p&&['published','scheduled'].includes(current.status)?httpsLink(p.qrUrl):null;
  publishedLink.hidden=!target;if(target)publishedLink.href=target.href;else publishedLink.removeAttribute('href');
  list();preview();$('[data-bb-draft-label]').textContent=current.revision?'Saved draft':'New draft';
 }
 function draw(){
  $('[data-bb-content]').innerHTML=`<div class="bb-toolbar"><p class="small">${h(data.venueName)}</p><div class="actions"><button type="button" class="btn secondary small" data-bb-refresh>Refresh drafts</button><button type="button" class="btn small" data-bb-new>New billboard</button></div></div>
   <div class="bb-workspace"><section class="panel bb-editor"><div class="section-head"><div><div class="eyebrow">GUEST EXPERIENCE</div><h2>Where should guests go?</h2></div><span class="badge" data-bb-draft-label>New draft</span></div>
   <form data-bb-form><label class="field bb-target-field"><span class="label">Publication target</span><select name="target" required><option value="">Choose a screen, group or whole venue</option><optgroup label="One screen">${data.screens.map(screen=>`<option value="screen:${h(screen.id)}">Screen: ${h(screen.name)}</option>`).join('')}</optgroup>${data.groups.length?`<optgroup label="TV group">${data.groups.map(group=>`<option value="group:${h(group)}">TV group: ${h(group)}</option>`).join('')}</optgroup>`:''}<option value="venue">All ${data.screens.length} venue screen${data.screens.length===1?'':'s'}</option></select></label>
   <label class="field bb-map-link"><span class="label" id="bb-qr-label">MIXX Map link · optional</span><input aria-labelledby="bb-qr-label" aria-describedby="bb-qr-help" name="qrUrl" type="url" maxlength="1800" placeholder="Paste a public MIXX Map venue or challenge link"><small id="bb-qr-help" data-bb-link-note>Paste the full HTTPS address of a public venue or challenge from MIXX Map.</small></label><div class="bb-destination"><strong data-bb-destination-type>No QR link</strong><span data-bb-destination-url></span><a class="btn ghost small" data-bb-open-link target="_blank" rel="noopener" hidden>Open link to check</a></div>
   <label class="field"><span class="bb-field-label"><span class="label" id="bb-title-label">Headline</span><small data-bb-title-count aria-hidden="true">0 / 70</small></span><input aria-labelledby="bb-title-label" name="title" required maxlength="70" placeholder="Explore tonight’s experience."></label><label class="field"><span class="bb-field-label"><span class="label" id="bb-description-label">Message</span><small data-bb-description-count aria-hidden="true">0 / 160</small></span><textarea aria-labelledby="bb-description-label" name="description" required maxlength="160" rows="3" placeholder="Tell guests what they can discover when they scan."></textarea></label>
   <details class="bb-options" data-bb-options><summary><strong>When to show it</strong><span data-bb-options-summary></span></summary><div class="bb-options-fields"><div class="grid cols2"><label class="field"><span class="label">Starts</span><input name="startsLocal" type="datetime-local" required></label><label class="field"><span class="label">Ends</span><input name="endsLocal" type="datetime-local" required></label></div><p class="small">Times use ${h(data.timeZone.split('/').at(-1).replaceAll('_',' '))} time.</p></div></details>
   <div class="actions section"><button type="submit" class="btn secondary" data-bb-save>Save draft</button><button type="button" class="btn ghost" data-bb-see>See preview →</button></div></form></section>
   <section class="panel bb-preview-panel" tabindex="-1" aria-label="Billboard TV preview"><div class="section-head"><div><div class="eyebrow">PREVIEW & PUBLISH</div><h2>Picture it on your TV.</h2></div><small>Layout preview</small></div><div class="bb-tv"><div class="bb-short"><span>MIXXWAVE / VIDEO</span><div class="bb-glass" aria-hidden="true"></div><p>Content keeps<br>playing.</p></div><div class="bb-preview-ad"><span>${h(data.venueName)}</span><h3 data-bb-preview-title></h3><p data-bb-preview-description></p><div class="bb-preview-qr" data-bb-preview-qr hidden><b>QR</b><span>Your link<small>The scannable code appears on the player after publication.</small></span></div></div></div><p class="small bb-layout-copy" data-bb-layout-copy></p>
   <details class="bb-phone-preview"><summary>Guest phone preview</summary><div class="bb-phone-sources" role="group" aria-label="Guest phone preview version"><button type="button" data-bb-phone-source="draft" aria-pressed="true">Draft</button><button type="button" data-bb-phone-source="published" aria-pressed="false" disabled>Last published</button></div><div class="bb-phone-toolbar"><strong data-bb-phone-draft>Draft preview</strong><span data-bb-phone-basis>Layout only · uses the draft fields above</span></div><p class="bb-phone-version-note" data-bb-phone-version-note></p><div class="bb-phone-context"><p><strong>Target</strong> <span data-bb-phone-target></span></p><p><strong>Window</strong> <span data-bb-phone-window></span></p></div><div class="bb-phone-views" role="group" aria-label="Guest phone preview view"><button type="button" data-bb-phone-view="qr" aria-pressed="true">QR page</button><button type="button" data-bb-phone-view="event" aria-pressed="false">After play</button><button type="button" data-bb-phone-view="ended" aria-pressed="false">Ended link</button></div><div class="bb-phone-frame"><div class="bb-phone-screen" data-bb-phone-card aria-label="Draft guest card preview"></div></div><p class="bb-phone-summary" data-bb-phone-summary></p><p class="bb-phone-note">Preview controls only change this view. Save and publish when you’re ready.</p></details>
   <div class="bb-publish-target"><span class="label">Publish to</span><strong data-bb-target-label></strong></div><div class="bb-destination-review" data-bb-review hidden><label class="check"><input type="checkbox" name="destinationReviewed" aria-describedby="bb-review-note"><span>I opened the Map link and checked that it is the intended venue or challenge.</span></label><p class="small" id="bb-review-note">This records your review. MIXXWAVE has not verified the destination against MIXX Map’s catalogue.</p></div>
   <p class="bb-next" data-bb-next></p><div class="actions"><button type="button" class="btn" data-bb-publish>Publish billboard</button><button type="button" class="btn ghost small" data-bb-withdraw>Withdraw</button></div><p class="small bb-publication" data-bb-publication></p><a class="btn ghost small" data-bb-published-link target="_blank" rel="noopener" hidden>Open published destination</a><details class="bb-help"><summary>When will this appear?</summary><p class="small">A complete MIXX Map venue or challenge link appears over landscape video and beside portrait video. Other website billboards appear beside portrait videos. Live events show their own join code. Clean Screen hides guest experiences; the screen’s promotion and QR settings still apply. Opening Map does not record attendance, a completed challenge or a sale in MIXXWAVE.</p></details></section></div>
   <section class="bb-start"><div class="section-head"><div><h2>Message templates</h2></div><small>Optional starting points</small></div><div class="bb-templates">${data.templates.map(t=>`<button type="button" data-bb-template="${h(t.id)}" aria-pressed="false"><small>${h(t.label)}</small><strong>${h(t.name)}</strong><span>${h(t.title)}</span></button>`).join('')}</div></section>
   <details class="panel section bb-library"><summary>Your saved billboards (<span data-bb-count>${data.billboards.length}</span>)</summary><div data-bb-list></div></details>
   ${data.legacyPromotions?.length?`<details class="panel section"><summary>Earlier venue promotions</summary>${data.legacyPromotions.map(p=>`<div class="list-row"><div><strong>${h(p.title)}</strong><p class="small">${h(p.description)}</p></div><button type="button" class="btn secondary small" data-bb-legacy="${h(p.id)}" ${!data.canEdit?'disabled':''}>Stop promotion</button></div>`).join('')}</details>`:''}
   <details class="panel section"><summary>Sponsor placements</summary><p class="small section">You can publish your own promotions and MIXXWAVE house templates now. Paid sponsor placements and revenue sharing are not available yet.</p></details>`;
  fill(current?data.billboards.find(row=>row.id===current.id):initialBillboard(data.billboards,selectedScreenId));
 }
 async function reload(){data=await request('/billboards');if(disposed)return;data.screens=data.screens||[];draw();say(data.canEdit?'Drafts are up to date. Save first, then review and publish when ready.':'Your venue role can preview billboards. Ask a manager to edit or publish.');}
 async function run(action){if(busy||disposed)return;busy=true;controls();try{await action();}catch(error){if(disposed)return;needsReload=!error.status||error.status===409;if(error.status===400)$('[data-bb-options]').open=true;say(error.status?error.message:'Connection interrupted. Reload saved drafts to check whether your last action completed before trying again.');}finally{busy=false;if(!disposed)controls();}}
 function replace(row){current=row;data.billboards=[row,...data.billboards.filter(b=>b.id!==row.id)];fill(row);}
 const discard=()=>!dirty||confirm('Discard your unsaved billboard changes?');
 const beforeUnload=event=>{if(dirty||writing){event.preventDefault();event.returnValue='';}};
 window.addEventListener('beforeunload',beforeUnload);
 root.addEventListener('invalid',event=>{event.target.closest('details')?.setAttribute('open','');},true);
 const edited=event=>{
  if(event.target.name==='destinationReviewed'){reviewedQrUrl=event.target.checked&&!dirty&&current?.revision?current.qrUrl:'';preview();return;}
  if(event.target.closest('[data-bb-form]')){if(event.target.name==='qrUrl')reviewedQrUrl='';if(!dirty)say('Unsaved changes. Save your draft before publishing.');dirty=true;preview();}
 };
 root.addEventListener('input',edited);
 root.addEventListener('change',edited);
 root.addEventListener('submit',event=>{if(!event.target.matches('[data-bb-form]'))return;event.preventDefault();if(!data?.canEdit||needsReload||busy||!event.target.reportValidity())return;const values=Object.fromEntries(new FormData(event.target)),body={...values,target:targetFromChoice(values.target,data),qrUrl:destinationPreview(values.qrUrl).url,templateId:current.templateId,expectedRevision:current.revision};run(async()=>{const result=await request('/billboards/'+current.id,body);if(disposed)return;replace(result.billboard);say('Draft saved. Your published version has not changed.');});});
 root.addEventListener('click',event=>{
  const el=event.target.closest('button');if(!el||busy||el.disabled)return;
  if(['draft','published'].includes(el.dataset.bbPhoneSource)){phoneSource=el.dataset.bbPhoneSource;preview();return;}
  if(['qr','event','ended'].includes(el.dataset.bbPhoneView)){phoneView=el.dataset.bbPhoneView;preview();return;}
  if(el.hasAttribute('data-bb-see')){$('.bb-preview-panel').scrollIntoView({behavior:'smooth',block:'start'});$('.bb-preview-panel').focus({preventScroll:true});return;}
  if(el.dataset.bbLegacy){if(discard())run(async()=>{await request('/promotions/'+el.dataset.bbLegacy,{},'DELETE');if(!disposed)await reload();});return;}
  if(el.hasAttribute('data-bb-refresh')){if(discard())run(reload);return;}
  if(el.hasAttribute('data-bb-new')){if(discard())fill(null);return;}
  if(el.dataset.bbOpen){if(discard())fill(data.billboards.find(b=>b.id===el.dataset.bbOpen));return;}
  if(el.dataset.bbTemplate){const template=data.templates.find(t=>t.id===el.dataset.bbTemplate);current.templateId=template.id;$('[name="title"]').value=template.title;$('[name="description"]').value=template.description;dirty=true;preview();say('Template applied to this draft. Edit it, then save.');return;}
  if(el.hasAttribute('data-bb-publish')){const experience=mapExperience(current.qrUrl);if(experience&&!destinationReviewMatches(current.qrUrl,reviewedQrUrl)){controls();return;}if(!confirm(`Publish “${current.title}” to ${publicationTargetLabel(current.target,data)} from ${date(current.startsAt)} to ${date(current.endsAt)} (${data.timeZone})?${current.qrUrl?'\nDestination: '+current.qrUrl:''}`))return;const body={expectedRevision:current.revision,...(experience?{destinationReviewed:true,reviewedQrUrl}:{})};run(async()=>{const r=await request('/billboards/'+current.id+'/publish',body);if(disposed)return;replace(r.billboard);say('Billboard published for its scheduled window. Connected TVs update at their next check-in.');});}
  if(el.hasAttribute('data-bb-withdraw')){if(!confirm('Withdraw the published billboard? Your saved draft will remain.'))return;run(async()=>{const r=await request('/billboards/'+current.id+'/withdraw',{expectedRevision:current.revision});if(disposed)return;replace(r.billboard);say('Billboard withdrawn. Connected TVs remove it at their next check-in; disconnected displays expire it within 15 seconds.');});}
 });
 run(reload);const dispose=()=>{disposed=true;window.removeEventListener('beforeunload',beforeUnload);for(const controller of controllers)controller.abort();};dispose.canLeave=()=>{if(writing){say('Finishing your update. Please wait before leaving.');return false;}return discard();};return dispose;
}
