const h=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

/** Current evidence, never a guessed completion flag or browser-local checklist. */
export function setupState({tvs=[],billboards={total:0,published:0,scheduled:0}}){
 const paired=tvs.length,online=tvs.filter(tv=>tv.online).length,playing=tvs.filter(tv=>tv.online&&tv.playing).length;
 return {paired,online,playing,billboards,
  heading:!paired?'Get your first screen playing.':!online?'Your TV is paired. Let’s reconnect it.':!playing?'Your TV is connected. Start your MIXX.':!billboards.published?'Your programming is playing. Make it yours.':'Your room is up and running.'};
}


/** A setup link is a convenience, never authority to claim a TV. */
export function pairingLink(hash) {
  const match = /^#pair(?:=(\d{6}))?$/.exec(hash);
  return match ? {code: match[1] || ''} : null;
}

export function screenName(tvs) {
  const names = new Set(tvs.map(tv => tv.name.trim().toLowerCase()));
  let number = tvs.length + 1;
  while (names.has('tv ' + number)) number++;
  return 'TV ' + number;
}

export function startingChannels(library, mix, savedCount) {
  const channels = (library?.worlds || []).filter(w => w.availableCount > 0);
  const options = channels.map(w => ({id:w.id, name:w.name, count:w.availableCount}));
  if (savedCount) {
    const ids = Object.keys(mix.worlds);
    const world = ids.length === 1 && channels.find(w => w.id === ids[0]);
    const plain = world && !mix.subcategories?.[world.id]?.length;
    // Offer an unfiltered version separately only when the saved mix differs.
    if (plain) options.splice(options.findIndex(w => w.id === world.id),1);
    options.unshift({id:'', name:plain ? world.name+' · default' : 'Saved venue mix', count:savedCount});
  }
  return options;
}

function screenIllustration(){
  const lines = Array.from({length:17},(_,i) =>
    `<path d="M0 ${72+i*2} C68 ${140-i*7} 78 ${9+i*4} 143 ${65+i*2} S226 ${132-i*8} 288 ${40+i*5}" opacity="${.28+i*.035}"/>`).join('');
  return `<svg class="setup-tv" aria-hidden="true" viewBox="0 0 300 192" fill="none">
    <defs>
      <linearGradient id="wave-ribbon" x1="0" y1="0" x2="1" y2="0">
        <stop stop-color="#78edbf"/><stop offset=".58" stop-color="#1ec89c"/><stop offset="1" stop-color="#8adeff"/>
      </linearGradient>
      <clipPath id="setup-glass"><rect x="6" y="6" width="288" height="159" rx="10"/></clipPath>
    </defs>
    <path d="M128 185h44m-22-17v17" stroke="#c0ded8" stroke-width="5" stroke-linecap="round"/>
    <rect x="4" y="4" width="292" height="163" rx="12" fill="#0a191b" stroke="#c0ded8" stroke-width="4"/>
    <g clip-path="url(#setup-glass)"><g transform="translate(6 8)" stroke="url(#wave-ribbon)" stroke-width="1.4">${lines}</g></g>
    <circle cx="150" cy="85" r="27" fill="#e7fff6"/><path d="M143 73v24l19-12z" fill="#0b5543"/>
  </svg>`;
}

export function venueSetup({tvs,role,venue,library,schedules}, {host, draft, savedCount, icon, allowPreview=false}) {
  const channels = startingChannels(library,venue.mix,savedCount);
  const scanned = draft.scanned && draft.code === draft.scanned;
  const selected = channels.find(c => c.id === draft.channelId) || channels[0];
  const canEdit = role !== 'viewer';
  return `<section class="screen-console screen-setup" data-screen-console data-venue-setup>
    <header class="setup-heading">
      <div><h1>Screens</h1><p>${h(venue.name)}</p></div>
      <div>${tvs.length?'<button type="button" class="btn secondary" data-action="cancel-pair">Cancel</button>':''}
        <button type="button" class="btn ghost" data-action="refresh-venue" aria-label="Refresh screens and channels" title="Refresh screens and channels">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2 6M20 4v7h-7"/></svg>
        </button></div>
    </header>
    <div class="setup-panel">
      <div class="setup-guide">
        ${allowPreview && channels.length ? `<button type="button" class="feed-launch" data-action="play-here">${screenIllustration()}<span>Play here</span></button>` : screenIllustration()}
        <div><p>${scanned?'TV code scanned':'On your TV, open'}</p>
          ${scanned?'<strong>Confirm this TV</strong>':`<a href="/player/" target="_blank" rel="noopener">${h(host)}/player/ ${icon('arrow')}</a>`}
          <small>${scanned?'Check that the six digits match your TV.':'Scan the QR code or enter the six digits below.'}</small>
        </div>
      </div>
      <div class="setup-controls">
        <h2 id="setup-title">${tvs.length?'Add a screen':'Connect your first screen'}</h2>
        ${canEdit?`<form data-form="pair" aria-labelledby="setup-title" autocomplete="off">
          <label class="setup-code"><span>TV code</span>
            <input type="text" name="code" autocomplete="off" inputmode="numeric" pattern="[0-9]{6}" title="Enter the six digits shown on the TV" required maxlength="6" value="${h(draft.code)}" placeholder="000000" enterkeyhint="done" spellcheck="false">
          </label>
          <label><span>Screen name</span>
            <input type="text" name="name" maxlength="60" required pattern=".*\\S.*" title="Enter a name for this TV" value="${h(draft.name ?? screenName(tvs))}" placeholder="Main bar">
          </label>
          ${channels.length ? `<label><span>Starting channel</span>
            <select name="channelId">${channels.map(c=>`<option value="${h(c.id)}" ${selected===c?'selected':''}>${h(c.name)} · ${c.count} video${c.count===1?'':'s'}</option>`).join('')}</select>
          </label>` : `<p class="setup-note">${library?'No videos are ready. Connect now and choose a channel later.':'Channels couldn’t load. Refresh to try again or connect now.'}</p>`}
          <details ${draft.expanded || draft.group?'open':''}><summary>Screen group (optional)</summary>
            <input type="text" name="group" aria-label="Screen group" maxlength="40" value="${h(draft.group)}" placeholder="Dining room">
          </details>
          ${schedules?.length?'<p class="setup-note">Active schedules take priority over the starting channel.</p>':''}
          <div class="form-error" role="alert"></div>
          <button type="submit" class="btn setup-submit">${icon(channels.length?'play':'tv')}${channels.length?'Connect &amp; play':'Connect screen'}</button>
        </form>`:'<p class="setup-note">View only. Ask a venue owner or manager to connect this screen.</p>'}
      </div>
    </div>
  </section>`;
}

/** Same starting choice as Connect & play. Never preview an empty channel. */
export function previewMix(venue,library,savedCount,channelId) {
  const choices=startingChannels(library,venue.mix,savedCount);
  const channel=choices.find(c=>c.id===channelId)||choices[0];
  if(!channel)return null;
  if(!channel.id)return venue.mix;
  return {mode:'single',worlds:{[channel.id]:'normal'},subcategories:{},minutes:180,seed:1};
}

// The existing admin preview returns the licensed rotation without creating
// a TV, scheduling a program, or counting any impressions or playback.
export function playHere(api,venueId,mix) {
  return playPreview(mix ? signal=>api('/admin/environments/preview',{
    name:'MIXXWAVE preview',venueId,mix,playbackMode:'full',showQr:false,showVenuePromotions:false
  },'POST',{signal}) : null);
}

// An executive can play only the feed returned for this entry.
export function playExecutiveFeed(feed) {
  return playPreview(()=>feed,true);
}

async function playPreview(loadFeed,executive=false) {
  if(document.querySelector('dialog[open]'))return;
  const dialog=document.createElement('dialog');
  dialog.className='feed-preview';
  dialog.setAttribute('role','dialog');
  dialog.setAttribute('aria-label','MIXXWAVE feed preview');
  dialog.innerHTML=`<video controls playsinline muted preload="auto" aria-label="Channel video"></video>
    <div class="feed-brand">MIXX<span>WAVE</span><small>${executive?'Executive MVP':'Preview'}</small></div>
    <button class="feed-close" type="button" aria-label="Close preview" autofocus>×</button>
    <div class="feed-message"><span role="status">Opening your feed…</span>
      <button type="button" hidden>Play</button></div>`;
  const video=dialog.querySelector('video'),overlay=dialog.querySelector('.feed-message');
  const action=overlay.querySelector('button'),status=overlay.querySelector('span');
  const request=new AbortController();
  let timer,expiry,attempt=0;
  function stop(){
    attempt++;
    clearTimeout(timer);
    clearTimeout(expiry);
    request.abort();
    video.onended=video.onerror=video.onplaying=video.onwaiting=null;
    video.pause();
    video.removeAttribute('src');
    video.load();
  }
  dialog.querySelector('.feed-close').onclick=()=>dialog.close();
  dialog.onclose=()=>{
    stop();
    dialog.remove();
    if(!executive&&location.hash==='#watch')history.replaceState(history.state,'',location.pathname+location.search);
  };
  document.body.append(dialog);
  dialog.showModal();
  function message(label,button,handler){
    status.textContent=label;
    action.hidden=!button;
    action.textContent=button||'';
    action.onclick=handler||null;
    overlay.hidden=false;
  }
  function failed(label){
    stop();
    if(executive){
      message(label,'Back to code',()=>dialog.close());
      return;
    }
    message(label,'Try again',()=>{
      dialog.addEventListener('close',()=>playPreview(loadFeed),{once:true});
      dialog.close();
    });
  }
  if(!loadFeed){
    message('No videos are ready for this venue. Choose another venue or publish a video.');
    return;
  }
  try{
    const feed=await loadFeed(request.signal);
    if(!dialog.open)return;
    const items=feed.items.filter(item=>item.url&&!item.venueCreativeId);
    if(!items.length){message('No playable videos in this channel. Choose another channel.');return;}
    const remaining=feed.expiresAt-Date.now();
    if(remaining<=0)return failed('The preview expired.');
    expiry=setTimeout(()=>failed('The preview expired.'),remaining);
    const unavailable=new Set();
    function next(index){
      if(!dialog.open)return;
      clearTimeout(timer);
      const id=++attempt;
      let n=0;
      while(n<items.length&&unavailable.has(items[index].cacheKey)){
        index=(index+1)%items.length;n++;
      }
      if(n===items.length)return failed('The videos could not load. Check your connection.');
      const item=items[index];
      const active=()=>id===attempt&&dialog.open;
      const advance=()=>{if(active())next((index+1)%items.length);};
      const skip=()=>{if(active()){unavailable.add(item.cacheKey);advance();}};
      const guard=()=>{clearTimeout(timer);timer=setTimeout(skip,12000);};
      const play=()=>{
        if(!active())return;
        message('Opening your feed…');
        guard();
        video.play().catch(error=>{
          if(!active())return;
          if(error.name!=='NotAllowedError')return skip();
          clearTimeout(timer);
          message('Tap to start the feed.','Play',play);
        });
      };
      video.onplaying=()=>{if(active()){clearTimeout(timer);overlay.hidden=true;}};
      video.onwaiting=()=>{if(active()&&!video.paused)guard();};
      video.onerror=skip;
      video.onended=advance;
      video.src=item.url;
      play();
    }
    video.muted=true;
    next(0);
  }catch(error){
    if(dialog.open)failed(error.status===401?'Sign in again to preview this feed.':'Unable to open this feed.');
  }
}
