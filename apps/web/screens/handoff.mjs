/** Read-only report selection and a bounded manual evidence handoff. */
export const MAX_HANDOFF_RECORDS = 5000;
const PAGE_SIZE = 200;
const FILTER_KEYS = ['venueId','tvId','contentId','campaignId','world','q','city','region'];
const copy = value => JSON.parse(JSON.stringify(value));

export function resolveReportStart({session,search='',storedVenueId=''}) {
  const params = new URLSearchParams(search), venues = session?.venues || [], role = session?.user?.role;
  const requestedVenue = params.has('venueId') ? params.get('venueId') : null;
  const requestedTv = params.has('tvId') ? params.get('tvId') : null;
  for (const [name,value] of [['venue',requestedVenue],['screen',requestedTv]]) {
    if (value !== null && (!value.trim() || value.length > 80)) throw Error(`This ${name} selection is incomplete. Return to Screens and choose it again.`);
  }
  const fallback = role === 'admin' ? 'network' : role === 'brand' ? 'brand' : 'venue';
  const scope = params.has('scope') ? params.get('scope') : requestedVenue !== null || requestedTv !== null ? 'venue' : fallback;
  if (!['venue','network','brand'].includes(scope) || scope === 'network' && role !== 'admin' || scope === 'brand' && role !== 'brand') {
    throw Error('This report scope is not available in your account. Return to Screens and choose a report.');
  }
  let venueId = venues.some(v => v.id === storedVenueId) ? storedVenueId : venues[0]?.id || '';
  const filters = {};
  if (scope === 'venue') {
    if (requestedVenue !== null) venueId = requestedVenue;
    if (!venueId || !venues.some(v => v.id === venueId)) throw Error('This venue is not available in your account. Return to Screens and choose a venue.');
  } else if (requestedVenue !== null) filters.venueId = requestedVenue;
  if (requestedTv !== null) {
    if (scope !== 'venue' && !filters.venueId) throw Error('Choose a venue before opening a selected-screen report.');
    filters.tvId = requestedTv;
  }
  return {scope,venueId,filters};
}

export function validateReportSelection({scope,venueId,filters={}},options) {
  const targetVenue = scope === 'venue' ? venueId : filters.venueId;
  if (targetVenue && !options.venues?.some(v => v.id === targetVenue)) throw Error('This venue is no longer available for this report. Return to Screens and choose it again.');
  if (filters.tvId && !options.tvs?.some(tv => tv.id === filters.tvId)) throw Error('This screen is not available in the selected venue. Return to Screens and choose it again.');
  return true;
}

export async function collectTradeHandoff({readReport,selection,snapshot,reference='',now=Date.now(),onProgress=()=>{}}) {
  const selected = copy(selection), initial = copy(snapshot), manualReference = String(reference || '').trim();
  if (manualReference.length > 160) throw Error('Keep the MIXX Trade reference to 160 characters or fewer.');
  const total = initial.total;
  if (!Number.isSafeInteger(total) || total < 0) throw Error('Refresh the report before downloading.');
  if (total > MAX_HANDOFF_RECORDS) throw Error(`Choose a smaller date range or screen selection. This download supports up to ${MAX_HANDOFF_RECORDS.toLocaleString('en-US')} playback records.`);
  if (!['venue','network','brand'].includes(selected.scope)) throw Error('Refresh the report before downloading.');
  for (const key of ['from','to','asOf']) if (!Number.isSafeInteger(initial[key]) || initial[key] < 0) throw Error('Refresh the report before downloading.');
  if (initial.from >= initial.to) throw Error('Choose a valid report window before downloading.');
  const selectedFilters = Object.fromEntries(FILTER_KEYS.filter(key => selected.filters?.[key]).map(key => [key,String(selected.filters[key])]));
  const parameters = {scope:selected.scope,...selectedFilters,from:String(initial.from),to:String(initial.to),asOf:String(initial.asOf),limit:String(PAGE_SIZE)};
  const records = [], identities = new Set();
  let frozenSummary = null;
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const page = await readReport('/screen-activity?' + new URLSearchParams({...parameters,offset:String(offset)}));
    if (page.scope !== selected.scope || page.from !== initial.from || page.to !== initial.to || page.asOf !== initial.asOf || page.total !== total || page.offset !== offset || page.limit !== PAGE_SIZE) {
      throw Error('The report changed while downloading. Refresh it and try again; no partial file was created.');
    }
    if (!Array.isArray(page.rows) || page.rows.length !== Math.min(PAGE_SIZE,total-offset) || Boolean(page.hasMore) !== (offset+page.rows.length < total)) {
      throw Error('The complete report could not be retrieved. Refresh and try again; no partial file was created.');
    }
    if (!page.summary || page.summary.recordedPlays !== total) throw Error('The report summary is incomplete. Refresh and try again.');
    if (frozenSummary === null) frozenSummary = copy(page.summary);
    else if (JSON.stringify(page.summary) !== JSON.stringify(frozenSummary)) throw Error('The report summary changed while downloading. Refresh and try again.');
    for (const row of page.rows) {
      const identity = JSON.stringify([row.tvId,row.playbackId,row.manifestId,row.contentId,row.campaignId]);
      if (identities.has(identity)) throw Error('The report returned a repeated playback record. Refresh and try again; no partial file was created.');
      identities.add(identity);
      const record = copy(row);
      // The handoff needs venue geography, not a street address or postal code.
      record.location = record.location ? {city:record.location.city ?? null,region:record.location.region ?? null,country:record.location.country ?? null} : null;
      records.push(record);
    }
    onProgress(records.length,total);
    if (!page.hasMore) break;
  }
  const demoRecords = records.filter(row => row.demo === true || row.demo === 1).length;
  const nonDemoRecords = records.filter(row => row.demo === false || row.demo === 0).length;
  return {
    schemaVersion:1,
    kind:'mixxwave-playback-manual-handoff',
    status:'provisional',
    createdAt:new Date(now).toISOString(),
    source:{product:'MIXXWAVE',report:'MIXX MEASURE screen activity',endpoint:'/api/screen-activity',nativeCampaignIds:'playbacks[].campaignId retains the original MIXXWAVE campaign ID.'},
    handoff:{destination:'MIXX Trade',method:'manual evidence review',automaticImport:false,tradeCampaignReference:{value:manualReference || null,source:'operator',verified:false}},
    selection:{scope:selected.scope,venueId:selected.scope === 'venue' ? selected.venueId : selectedFilters.venueId || null,tvId:selectedFilters.tvId || null,filters:selectedFilters,from:initial.from,to:initial.to,asOf:initial.asOf,timeZone:'UTC',startInclusive:true,endExclusive:true},
    completeness:{complete:true,records:records.length,maximumRecords:MAX_HANDOFF_RECORDS,allPages:true},
    summary:{...frozenSummary,demoRecords,nonDemoRecords,unknownDemoRecords:records.length-demoRecords-nonDemoRecords,demoNote:'Source demo flags are retained in every row. Sample film playback is test activity, not commercial delivery.'},
    measurement:initial.measurement || 'Device-reported playback, not human views or measured audience dwell.',
    boundaries:copy(initial.boundaries || {}),
    measurementGaps:{mapQrOpens:{value:null,status:'not_collected'},mapVisits:{value:null,status:'not_integrated'},challengeCompletions:{value:null,status:'not_integrated'},humanViews:{value:null,status:'not_measured'},attendance:{value:null,status:'not_measured'},sales:{value:null,status:'commerce_excluded'}},
    playbacks:records
  };
}

/** A human-readable companion to the complete export, without inventing missing history. */
export function tradeSummaryText(handoff,{venueName='',screenName='',timeZone='UTC'}={}) {
  if (!handoff?.completeness?.complete || !handoff.completeness.allPages || !Array.isArray(handoff.playbacks) || handoff.completeness.records !== handoff.playbacks.length) {
    throw Error('Prepare the complete playback export before copying its summary.');
  }
  const clean = value => String(value ?? '').replace(/\s+/g,' ').trim();
  const count = value => Number.isFinite(value) && value >= 0 ? value.toLocaleString('en-US',{maximumFractionDigits:3}) : 'not reported';
  const {selection,summary}=handoff;
  const utc = stamp => new Date(stamp).toISOString();
  let formatter;
  try { formatter = new Intl.DateTimeFormat('en-US',{timeZone,dateStyle:'medium',timeStyle:'long'}); }
  catch { timeZone='UTC';formatter = new Intl.DateTimeFormat('en-US',{timeZone,dateStyle:'medium',timeStyle:'long'}); }
  const venue = selection.venueId ? `${clean(venueName)||'Selected venue'} [${clean(selection.venueId)}]` : `${count(summary.venues)} reporting venues`;
  const screen = selection.tvId ? `${clean(screenName)||'Selected screen'} [${clean(selection.tvId)}]` : `${count(summary.screens)} reporting screens`;
  const reference = handoff.handoff?.tradeCampaignReference?.value;
  return [
    'MIXXWAVE · PROVISIONAL PLAYBACK EVIDENCE',
    `Venue: ${venue} · Screen: ${screen}`,
    `Window UTC: ${utc(selection.from)} to ${utc(selection.to)} (end exclusive). Snapshot: ${utc(selection.asOf)}.`,
    `Display time (${timeZone}): ${formatter.format(selection.from)} to ${formatter.format(selection.to)} (end exclusive).`,
    `Player reports: ${count(summary.recordedPlays)} records; with progress: ${count(summary.playsWithProgress)}; reported ended: ${count(summary.ended)}; reported seconds: ${count(summary.reportedSeconds)}.`,
    `Source flags: ${count(summary.demoRecords)} demo/sample; ${count(summary.nonDemoRecords)} marked non-demo; ${count(summary.unknownDemoRecords)} unknown. Demo/sample activity is not commercial delivery.`,
    `Trade reference (operator-entered, unverified): ${clean(reference)||'Not supplied'}. All ${handoff.completeness.records.toLocaleString('en-US')} records included in the JSON export.`,
    'Device-reported media progress only; does not verify physical TV display, human views, QR scans, visits, challenge completion or sales. Invitation history and offline-gap duration are not established by this export.'
  ].join('\n');
}
