"""Native UI acceptance against the existing isolated native-browser fixture."""
from pathlib import Path
import colorsys
import json
import re
import time
from urllib.parse import parse_qs, urlencode, urlsplit
from playwright.sync_api import expect


def console_checks(owner, page, player, other_player, base, headers, output, passed, nav, wait):
    """Exercise the new everyday console against two genuinely playing test TVs."""
    original_viewport = page.viewport_size
    nav(page, 'home')
    venue = owner.request.get(base + '/api/venue', headers=headers).json()
    main_tv = next(tv for tv in venue['tvs'] if tv['name'] == 'Main Bar')
    other_tv = next(tv for tv in venue['tvs'] if tv['name'] == 'Patio')
    assert main_tv['id'] != other_tv['id']
    page.locator(f'[data-action="screen-select"][data-id="{main_tv["id"]}"]').click()
    page.locator('[data-action="screen-channel"][data-id="bourbon"]').click()
    expect(page.locator('[data-action="screen-channel"][data-id="bourbon"]')).to_have_attribute('aria-pressed', 'true')
    play = page.locator('[data-action="screen-play"]')
    expect(play).to_contain_text('Bourbon')
    expect(play).to_contain_text('Main Bar')
    expect(play).to_be_enabled()
    expect(page.locator('.console-ecosystem [data-page="commerce"]')).to_have_text('Guest experience')
    activity_link=page.locator('[data-selected-screen-activity]')
    expect(activity_link).to_have_text('Screen activity')
    selected_query=parse_qs(urlsplit(activity_link.get_attribute('href')).query)
    assert selected_query=={'scope':['venue'],'venueId':[headers['X-Venue-Id']],'tvId':[main_tv['id']]},selected_query

    def assert_reachable_primary():
        # is_visible alone accepts elements below the fold or covered by another UI.
        geometry = play.evaluate("""el => {
            const r = el.getBoundingClientRect();
            const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
            return {top:r.top, bottom:r.bottom, left:r.left, right:r.right,
                width:r.width, height:r.height, viewportWidth:innerWidth,
                viewportHeight:innerHeight, uncovered:!!hit && (el === hit || el.contains(hit))};
        }""")
        assert geometry['top'] >= 0 and geometry['bottom'] <= geometry['viewportHeight'], geometry
        assert geometry['left'] >= 0 and geometry['right'] <= geometry['viewportWidth'], geometry
        assert geometry['width'] >= 44 and geometry['height'] >= 44 and geometry['uncovered'], geometry

    try:
        for width, height in [(375, 667), (390, 844), (430, 932)]:
            page.set_viewport_size({'width': width, 'height': height})
            page.evaluate('window.scrollTo(0, 0)')
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), width
            assert_reachable_primary()
            page.screenshot(path=str(output / f'console-play-{width}.png'), full_page=True)
            page.evaluate('window.scrollTo(0, document.documentElement.scrollHeight)')
            assert_reachable_primary()

        # Check the rendered interface, excluding intentionally retained video artwork.
        palette = page.evaluate("""() => ({
            body:getComputedStyle(document.body).backgroundColor,
            play:getComputedStyle(document.querySelector('[data-action="screen-play"]')).backgroundColor,
            selected:getComputedStyle(document.querySelector('.channel-option.selected')).borderTopColor,
            wordmark:getComputedStyle(document.querySelector('.simple-wordmark span')).color
        })""")
        for name, color in palette.items():
            channels = [float(value) / 255 for value in re.findall(r'[\d.]+', color)[:3]]
            assert len(channels) == 3, (name, color)
            hue, saturation, value = colorsys.rgb_to_hsv(*channels)
            assert not (25 <= hue * 360 <= 65 and saturation > .18 and value > .2), (name, color)
        body = [float(value) for value in re.findall(r'[\d.]+', palette['body'])[:3]]
        assert min(body) >= 230 and max(body) - min(body) <= 20, palette
        passed('Primary Play stays reachable above the fold and after scrolling at 375, 390 and 430px, with a neutral light interface and no gold console accents')

        # Make paused-state recovery observable. A queued apply is not proof that
        # video resumed, and commands must target only the chosen screen.
        commands = []
        def record_command(request):
            if request.url.endswith('/api/commands') and request.method == 'POST':
                commands.append(request.post_data_json)
        page.on('request', record_command)
        try:
            page.locator('[data-action="screen-command"][data-kind="pause"]').click()
            wait(player, "document.getElementById('video').paused", timeout=12000)
            expect(play).to_be_enabled(timeout=15000)
            assert not other_player.locator('#video').evaluate('(video) => video.paused')
            play.click()
            wait(player, "!document.getElementById('video').paused && document.getElementById('video').currentTime > .2", timeout=25000)
            expect(play).to_be_enabled(timeout=15000)
            assert not other_player.locator('#video').evaluate('(video) => video.paused')
            assert [command['kind'] for command in commands] == ['pause', 'apply', 'play'], commands
            assert all(command['ids'] == [main_tv['id']] for command in commands), commands
            assert commands[1]['mix']['worlds'] == {'bourbon': 'normal'}, commands
            expect(page.locator(f'[data-action="screen-select"][data-id="{main_tv["id"]}"]')).to_have_attribute('aria-pressed', 'true')
            passed('The phone console pauses and resumes real Main Bar playback, applies the chosen channel before Play, and leaves Patio playing')
        finally:
            page.remove_listener('request', record_command)
    finally:
        page.set_viewport_size(original_viewport)


def screen_checks(owner, page, player, base, headers, output, passed):
    # Enter through the operator's selected screen, including for an admin. A
    # screen-specific report must not silently widen to the whole network.
    venue=owner.request.get(base+'/api/venue',headers=headers).json()
    selected_tv=next(tv for tv in venue['tvs'] if tv['name']=='Main Bar')
    other_tv=next(tv for tv in venue['tvs'] if tv['name']=='Patio')
    page.goto(base)
    expect(page.get_by_role('heading',name='Screens',exact=True)).to_be_visible()
    link=page.locator('[data-selected-screen-activity]')
    for tv in [other_tv,selected_tv]:
        page.locator(f'[data-action="screen-select"][data-id="{tv["id"]}"]').click()
        destination=urlsplit(link.get_attribute('href'))
        assert destination.path=='/screens'
        assert parse_qs(destination.query)=={'scope':['venue'],'venueId':[headers['X-Venue-Id']],'tvId':[tv['id']]}
    report_queries=[]
    def observe_scope(request):
        url=urlsplit(request.url)
        if url.path in ['/api/screen-activity','/api/screen-activity/options']:
            report_queries.append(parse_qs(url.query))
    page.on('request',observe_scope)
    link.click()
    expect(page).to_have_title('MIXX MEASURE · Screen activity')
    expect(page.get_by_role('link', name='MIXX MEASURE', exact=True)).to_be_visible()
    expect(page.get_by_role('heading', name='Every screen has a story.')).to_be_visible()
    expect(page.get_by_role('button', name='Whole network', exact=True)).to_be_visible()
    expect(page.locator('[data-scope="venue"]')).to_have_class(re.compile(r'\bactive\b'))
    expect(page.locator('[data-scope="network"]')).not_to_have_class(re.compile(r'\bactive\b'))
    expect(page.locator('#filters [name="tvId"]')).to_have_value(selected_tv['id'])
    page.remove_listener('request',observe_scope)
    assert report_queries and all(query.get('scope')==['venue'] and query.get('tvId')==[selected_tv['id']] for query in report_queries),report_queries
    passed('The selected-screen activity link follows screen selection and opens a venue-scoped report, even for a network administrator')
    page.get_by_role('button', name='Edit venue location', exact=True).click()
    form = page.locator('#location-form')
    form.locator('[name="address"]').fill('100 Demo Clubhouse Road')
    form.locator('[name="city"]').fill('Springfield')
    form.locator('[name="region"]').fill('Missouri')
    form.locator('[name="postalCode"]').fill('65801')
    form.locator('[name="country"]').fill('US')
    form.get_by_role('button', name='Save venue location').click()
    expect(page.locator('#location-dialog')).not_to_be_visible()
    # Ask the real player to obtain the newly located manifest now, not in two minutes.
    r=owner.request.post(base+'/api/commands',headers=headers,data={'ids':'all','kind':'apply','theme':'speakeasy'})
    assert r.status==200,r.text()
    deadline=time.monotonic()+25
    while time.monotonic()<deadline:
        r=owner.request.get(base+'/api/screen-activity?'+urlencode({'scope':'venue','tvId':selected_tv['id'],'city':'Springfield'}),headers=headers)
        assert r.status==200,r.text()
        if any(row['tvName']=='Main Bar' and row['reportedSeconds']>0 for row in r.json()['rows']):
            break
        page.wait_for_timeout(1000)
    else:
        raise AssertionError('No located Main Bar playback progress received from the player')
    page.locator('#filters [name="city"]').fill('Springfield')
    page.get_by_role('button',name='Show activity',exact=True).click()
    expect(page.locator('tbody tr').first).to_contain_text('Springfield')
    # Both TVs report progress. Their heartbeat order does not determine whether
    # Main Bar appears correctly in this location-filtered report.
    expect(page.locator('tbody tr').filter(has_text='Main Bar').first).to_contain_text('Springfield')
    expect(page.locator('tbody tr').filter(has_text='Patio')).to_have_count(0)
    with page.expect_download() as download_info:
        page.get_by_role('button',name='Export this page · CSV').click()
    assert download_info.value.suggested_filename.startswith('MIXX MEASURE-screen-activity-page-')
    path=download_info.value.path()
    csv=Path(path).read_text()
    assert 'Reported seconds' in csv and 'Springfield' in csv and 'Main Bar' in csv
    assert '100 Demo Clubhouse Road' not in csv
    page.screenshot(path=str(output/'mixx-measure-desktop.png'),full_page=True)
    passed('Native MIXX MEASURE UI saves venue location, filters actual playback, and exports a labelled CSV page')

    handoff_panel=page.locator('[data-trade-handoff]')
    handoff_panel.locator('summary').click()
    handoff_panel.locator('[name="tradeReference"]').fill('  TRADE-MVP-QA  ')
    with page.expect_download() as trade_download:
        page.get_by_role('button',name='Download for MIXX Trade',exact=True).click()
    assert trade_download.value.suggested_filename.endswith('.json')
    handoff_path=output/'mixx-trade-handoff.json'
    trade_download.value.save_as(str(handoff_path))
    handoff=json.loads(handoff_path.read_text())
    assert handoff['schemaVersion']==1 and handoff['kind']=='mixxwave-playback-manual-handoff'
    assert handoff['status']=='provisional'
    assert handoff['handoff']['automaticImport'] is False
    assert handoff['handoff']['tradeCampaignReference']=={'value':'TRADE-MVP-QA','source':'operator','verified':False}
    selection=handoff['selection']
    assert selection['scope']=='venue' and selection['venueId']==headers['X-Venue-Id'] and selection['tvId']==selected_tv['id']
    assert selection['filters']['city']=='Springfield' and selection['timeZone']=='UTC'
    assert selection['startInclusive'] is True and selection['endExclusive'] is True
    expected_rows=[]
    offset=0
    while True:
        query={**selection['filters'],'scope':'venue','from':selection['from'],'to':selection['to'],'asOf':selection['asOf'],'limit':200,'offset':offset}
        response=owner.request.get(base+'/api/screen-activity?'+urlencode(query),headers=headers)
        assert response.status==200,response.text()
        snapshot=response.json()
        expected_rows.extend(snapshot['rows'])
        if not snapshot['hasMore']:break
        offset+=snapshot['limit']
    assert handoff['completeness']['complete'] is True and handoff['completeness']['allPages'] is True
    assert handoff['completeness']['records']==len(handoff['playbacks'])==len(expected_rows)==snapshot['total']>0
    fields=['tvId','playbackId','manifestId','contentId','campaignId','demo','reportedSeconds']
    assert [[row[key] for key in fields] for row in handoff['playbacks']]==[[row[key] for key in fields] for row in expected_rows]
    assert all(row['tvId']==selected_tv['id'] and row['venueId']==headers['X-Venue-Id'] for row in handoff['playbacks'])
    assert handoff['summary']['demoRecords']==sum(row['demo'] in [True,1] for row in expected_rows)>0
    for row in handoff['playbacks']:
        if row['location'] is not None:
            assert set(row['location'])=={'city','region','country'}
    expected_gaps={'mapQrOpens':'not_collected','mapVisits':'not_integrated','challengeCompletions':'not_integrated','humanViews':'not_measured','attendance':'not_measured','sales':'commerce_excluded'}
    assert handoff['measurementGaps']=={key:{'value':None,'status':status} for key,status in expected_gaps.items()}
    expect(page.locator('[data-handoff-status]')).to_contain_text('Nothing was sent to MIXX Trade.')
    page.screenshot(path=str(output/'mixx-trade-handoff-desktop.png'),full_page=True)
    passed('The manual Trade download contains the complete scoped playback snapshot, preserves source campaign and demo flags, and marks the operator reference and unmeasured outcomes honestly')
    page.locator('[data-action="trade-summary"]').click()
    expect(page.locator('[data-handoff-status]')).to_contain_text(re.compile(r'Summary (copied|is ready)'))
    summary_box=page.locator('[data-handoff-summary]')
    expect(summary_box).to_be_visible()
    expect(summary_box).to_have_attribute('readonly','')
    summary_text=summary_box.input_value()
    assert 'PROVISIONAL PLAYBACK EVIDENCE' in summary_text
    assert f'Player reports: {len(expected_rows):,} records' in summary_text
    assert f'All {len(expected_rows):,} records included in the JSON export.' in summary_text
    for key,label in [('demoRecords','demo/sample'),('nonDemoRecords','marked non-demo'),('unknownDemoRecords','unknown')]:
        assert f'{handoff["summary"][key]:,} {label}' in summary_text
    assert 'Trade reference (operator-entered, unverified): TRADE-MVP-QA.' in summary_text
    assert 'Window UTC:' in summary_text and 'end exclusive' in summary_text
    display_zone=page.evaluate('Intl.DateTimeFormat().resolvedOptions().timeZone')
    assert f'Display time ({display_zone}):' in summary_text
    assert 'Main Bar' in summary_text and 'does not verify physical TV display' in summary_text
    (output/'mixx-trade-summary.txt').write_text(summary_text)
    page.screenshot(path=str(output/'mixx-trade-summary-desktop.png'),full_page=True)
    passed('The copyable Trade summary describes the same complete snapshot, demo and unknown source flags, operator reference and UTC/display time without claiming measured viewers or sales')
    page.set_viewport_size({'width':390,'height':844})
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
    page.screenshot(path=str(output/'mixx-measure-mobile.png'),full_page=True)
    passed('MIXX MEASURE fits a 390px viewport with scroll-contained playback details')
    page.set_viewport_size({'width':1440,'height':1120})
    page.goto(base)
    settings=page.locator('nav [data-stream-settings]')
    expect(settings.locator('summary')).to_be_visible()
    if not settings.evaluate('(el)=>el.open'):
        settings.locator('summary').click()
    expect(page.locator('nav [data-screen-activity]')).to_be_visible()
    expect(page.locator('nav [data-screen-activity]')).to_have_text('Screen activity')
