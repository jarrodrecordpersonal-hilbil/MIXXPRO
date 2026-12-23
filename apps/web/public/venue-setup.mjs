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

export function venueSetup({tvs,role,venue,library,schedules}, {host, draft, savedCount, icon}) {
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
        ${screenIllustration()}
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
