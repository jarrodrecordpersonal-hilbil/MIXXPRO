"""Real venue editor, portrait media and short-lived billboard delivery in the isolated fixture."""
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
import re
import sqlite3
import time
from urllib.parse import parse_qs, quote, unquote, urlsplit
from playwright.sync_api import expect
from invitation_browser_checks import assert_invitation_bounds, assert_qr_quiet_zone
from public_discovery_browser_checks import assert_tappable


def billboard_checks(browser, owner, page, player, player2, base, headers, database, out, passed, nav, wait, errors):
    assert urlsplit(base).hostname in ('127.0.0.1', 'localhost', '::1')
    assert owner.request.get(base+'/api/config').json()['demo'] is True
    venue = owner.request.get(base+'/api/venue', headers=headers).json()
    main = next(t for t in venue['tvs'] if t['name']=='Main Bar')
    other = next(t for t in venue['tvs'] if t['name']=='Patio')
    audio = player.evaluate('({volume:video.volume,muted:video.muted})')
    with sqlite3.connect(database) as db:
        catalog = db.execute('SELECT id,status FROM content').fetchall()
        profiles = db.execute('SELECT tv_id,saved_mixx_id,updated_at FROM tv_profiles WHERE tv_id IN (?,?)', (main['id'],other['id'])).fetchall()
        environments = db.execute('SELECT tv_id,environment_id,updated_at FROM tv_environments WHERE tv_id IN (?,?)', (main['id'],other['id'])).fetchall()
        db.execute("UPDATE content SET status='draft'")
        db.execute("INSERT INTO content(id,title,worlds,tags,duration,provider,asset_id,status,ready,clean,rights_confirmed,created_at) VALUES('portrait-qa','The maker’s story','[\"golf\"]','[]',6,'demo','portrait','published',1,1,1,?)", (int(time.time()*1000),))
    owner.request.patch(base+'/api/tvs/'+other['id'],headers=headers,data={'group':'Patio TVs'})
    mix = {'mode':'single','worlds':{'golf':'normal'},'subcategories':{},'minutes':180,'seed':1}
    def profile(name, mode='full', qr=True):
        response=owner.request.post(base+'/api/saved-mixxes',headers=headers,data={'name':name,'mix':mix,'playbackMode':mode,'showQr':qr})
        assert response.status==201,response.text()
        return response.json()['id']
    full, no_qr, clean = profile('Billboard fixture'), profile('Billboard QR off','no-ads',False), profile('Billboard clean','clean')
    for tv in [main,other]:
        assert owner.request.post(base+'/api/tvs/'+tv['id']+'/profile',headers=headers,data={'savedMixxId':full}).status==200
    accept=lambda dialog:dialog.accept()
    page.on('dialog',accept)
    held=[]
    hold=lambda route:held.append(route)
    guest_context=None
    guest=None
    discovery_context=None
    discovery=None
    fallback_context=None
    fallback=None
    fallback_writes=[]
    guest_held=[]
    hold_guest=lambda route:guest_held.append(route)
    def open_saved_billboard(billboard_id):
        library=page.locator('.bb-library')
        if not library.evaluate('(element)=>element.open'):
            library.locator('summary').click()
        page.locator(f'[data-bb-open="{billboard_id}"]').click()
    def assert_account_restored():
        expect(guest.locator('#feedback + #account-panel > summary')).to_be_visible()
        assert guest.locator('#account-panel').evaluate('(panel)=>!!(panel.compareDocumentPosition(document.getElementById("play"))&Node.DOCUMENT_POSITION_FOLLOWING)')
    def assert_map_fallback(code, reason, viewports=((390,844),)):
        nonlocal fallback_context, fallback
        if fallback_context is None:
            # An ended invitation must remain useful without JavaScript, an
            # account, or the live Map service. Only Map navigation is fulfilled.
            fallback_context=browser.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,java_script_enabled=False)
            fallback_context.on('request',lambda request:fallback_writes.append(request) if request.method not in ('GET','HEAD','OPTIONS') else None)
            fallback_context.route('https://mixxmap.com/**',lambda route:route.fulfill(status=200,content_type='text/html',body='<!doctype html><title>Local Map navigation fixture</title><h1>Map destination reached</h1>'))
            fallback=fallback_context.new_page()
        with sqlite3.connect(database) as db:
            before={table:db.execute('SELECT COUNT(*) FROM '+table).fetchone()[0] for table in ('scans','orders','ledger')}
        for width,height in viewports:
            fallback.set_viewport_size({'width':width,'height':height})
            response=fallback.goto(base+'/b/'+quote(code,safe=''))
            assert response.status==200,response.text()
            assert response.headers['content-type'].startswith('text/html')
            assert response.headers['cache-control']=='no-store'
            assert 'set-cookie' not in response.headers
            expect(fallback.get_by_role('heading',name='Keep exploring.',exact=True)).to_be_visible()
            expect(fallback.locator('#venue-name')).to_have_text(venue['venue']['name'])
            link=fallback.get_by_role('link',name='Browse MIXX Map',exact=True)
            expect(link).to_have_attribute('href','https://mixxmap.com/')
            assert link.get_attribute('target') in (None,'','_self')
            assert fallback.locator('script,form').count()==0
            assert fallback.locator('a[href*="#area="]').count()==0
            body=fallback.locator('body').inner_text()
            assert map_headline not in body and map_description not in body,body
            assert 'LOCAL CHALLENGE' not in body and 'EXPLORE THIS VENUE' not in body,body
            assert fallback.evaluate('document.documentElement.scrollWidth<=innerWidth')
            fallback.screenshot(path=str(out/f'billboard-map-fallback-{reason}-{width}x{height}.png'),full_page=True)
            assert_tappable(link)
            link.tap()
            expect(fallback).to_have_url('https://mixxmap.com/')
            expect(fallback.get_by_role('heading',name='Map destination reached')).to_be_visible()
            assert len(fallback_context.pages)==1
        assert not fallback_writes
        with sqlite3.connect(database) as db:
            after={table:db.execute('SELECT COUNT(*) FROM '+table).fetchone()[0] for table in before}
        assert before==after,(before,after)
    try:
        wait(player,'video.videoHeight>video.videoWidth&&video.currentTime>.1&&!video.paused',timeout=20000)
        wait(player2,'video.videoHeight>video.videoWidth&&video.currentTime>.1&&!video.paused',timeout=20000)
        nav(page,'home')
        page.locator(f'[data-action="screen-select"][data-id="{main["id"]}"]').click()
        page.locator('.console-ecosystem [data-page="commerce"]').click()
        expect(page.locator('[data-bb-status]')).to_contain_text('Drafts are up to date')
        expect(page.get_by_role('heading',name='Guest experience.',exact=True)).to_be_visible()
        expect(page.locator('[name="target"]')).to_have_value('screen:'+main['id'])
        page.locator('[data-bb-template="store-pick"]').click()
        title='Friday discovery <img src=x>'
        page.get_by_label('Headline',exact=True).fill(title)
        page.get_by_label('Message',exact=True).fill('Our store pick. A new story. Ask the team and discover something worth sharing.')
        assert not page.locator('[data-bb-options]').evaluate('(el)=>el.open')
        expect(page.locator('[name="qrUrl"]')).to_be_visible()
        page.locator('[name="qrUrl"]').fill('https://example.test/billboard-qa')
        page.locator('[data-bb-options] summary').click()
        page.locator('[name="target"]').select_option('group:Bar TVs')
        info=owner.request.get(base+'/api/billboards',headers=headers).json()
        start=(datetime.now(ZoneInfo(info['timeZone']))-timedelta(minutes=1)).strftime('%Y-%m-%dT%H:%M')
        page.locator('[name=startsLocal]').fill(start)
        with page.expect_response(lambda r: '/api/billboards/' in r.url and r.request.method=='POST' and not r.url.endswith('/publish')) as first_save:
            page.get_by_role('button',name='Save draft',exact=True).click()
        expect(page.locator('[data-bb-status]')).to_contain_text('Draft saved')
        assert first_save.value.status in [200,201],first_save.value.text()
        billboard_id=first_save.value.json()['billboard']['id']
        expect(player.locator('#billboard')).to_be_hidden()
        page.reload();nav(page,'commerce')
        open_saved_billboard(billboard_id)
        expect(page.get_by_label('Headline',exact=True)).to_have_value(title)
        page.screenshot(path=str(out/'billboard-editor-desktop.png'),full_page=True)
        passed('Venue editor saves and reloads a template-based draft without publishing or changing TV playback')

        page.get_by_role('button',name='Publish billboard',exact=True).click()
        expect(page.locator('[data-bb-status]')).to_contain_text('Billboard published')
        expect(player.locator('#billboard')).to_be_visible(timeout=12000)
        expect(player.locator('#billboard-title')).to_have_text(title)
        expect(player2.locator('#billboard')).to_be_hidden()
        wait(player,'document.getElementById("billboard-qr").naturalWidth>0')
        assert player.locator('#billboard-title img').count()==0
        assert player.locator('video').count()==1
        assert player.evaluate('({volume:video.volume,muted:video.muted})')==audio
        bounds=player.evaluate('({v:video.getBoundingClientRect().right,b:document.getElementById("billboard").getBoundingClientRect().left})')
        assert bounds['v']<=bounds['b']+1
        player.screenshot(path=str(out/'billboard-portrait-short-tv.png'),full_page=True)
        with sqlite3.connect(database) as db:
            code=db.execute('SELECT qr_code FROM venue_billboards').fetchone()[0]
            assert db.execute('SELECT COUNT(*) FROM ledger').fetchone()[0]==0
        link=owner.request.get(base+'/b/'+code,max_redirects=0)
        assert link.status==302 and link.headers['location']=='https://example.test/billboard-qa'
        passed('One real portrait video plays beside the authorized store billboard and working QR; other TV groups and audio stay unchanged')
        nav(page,'home')
        expect(page.locator('[data-screen-console]')).to_be_visible()
        publication=owner.request.get(base+'/api/venue',headers=headers).json()['setup']['billboards']
        assert publication['published']==1, publication
        page.screenshot(path=str(out/'pilot-published-home-desktop.png'),full_page=True)
        nav(page,'commerce')
        open_saved_billboard(billboard_id)
        expect(page.get_by_label('Headline',exact=True)).to_have_value(title)

        page.get_by_label('Headline',exact=True).fill('The next store discovery.')
        page.get_by_role('button',name='Save draft',exact=True).click()
        expect(page.locator('[data-bb-status]')).to_contain_text('Draft saved')
        expect(player.locator('#billboard-title')).to_have_text(title)
        page.get_by_role('button',name='Publish billboard',exact=True).click()
        expect(player.locator('#billboard-title')).to_have_text('The next store discovery.',timeout=12000)
        assert owner.request.get(base+'/b/'+code,max_redirects=0).status==404
        passed('Editing a published billboard stays private until explicit publication; the old QR expires on replacement')

        owner.request.post(base+'/api/tvs/'+main['id']+'/profile',headers=headers,data={'savedMixxId':no_qr})
        expect(player.locator('#billboard')).to_be_visible(timeout=12000)
        expect(player.locator('#billboard-qr-box')).to_be_hidden(timeout=12000)
        owner.request.post(base+'/api/tvs/'+main['id']+'/profile',headers=headers,data={'savedMixxId':clean})
        expect(player.locator('#billboard')).to_be_hidden(timeout=12000)
        owner.request.post(base+'/api/tvs/'+main['id']+'/profile',headers=headers,data={'savedMixxId':full})
        expect(player.locator('#billboard')).to_be_visible(timeout=12000)
        expect(player.locator('#billboard-qr-box')).to_be_visible()
        passed('Billboards honor Clean Screen and QR-off; No Ads keeps the retailer’s own promotion')

        player.route('**/api/player/state',hold)
        expect(player.locator('#billboard')).to_be_hidden(timeout=18000)
        assert not player.locator('#video').evaluate('(video)=>video.paused')
        player.unroute('**/api/player/state',hold)
        for route in held:
            try:route.abort()
            except Exception:pass
        expect(player.locator('#billboard')).to_be_visible(timeout=20000)
        passed('A stalled state connection expires the billboard within its short lease while the cached film continues, then restores on reconnect')

        player.set_viewport_size({'width':720,'height':1280})
        expect(player.locator('#billboard')).to_be_visible()
        assert player.evaluate('video.getBoundingClientRect().bottom<=document.getElementById("billboard").getBoundingClientRect().top+1')
        assert player.evaluate('document.documentElement.scrollWidth<=innerWidth')
        player.screenshot(path=str(out/'billboard-vertical-tv.png'),full_page=True)
        page.set_viewport_size({'width':390,'height':844})
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
        page.screenshot(path=str(out/'billboard-editor-mobile.png'),full_page=True)
        page.get_by_role('button',name='Withdraw',exact=True).click()
        expect(page.locator('[data-bb-status]')).to_contain_text('Billboard withdrawn')
        expect(player.locator('#billboard')).to_be_hidden(timeout=12000)
        passed('The editor fits a phone, vertical TV layout preserves the short above the billboard, and withdrawal removes the display')

        # Both TVs now share a group. A selected-screen publication must still
        # leave the other TV alone. Map URLs remain synthetic local fixtures.
        page.set_viewport_size({'width':1440,'height':1120})
        player.set_viewport_size({'width':1280,'height':720})
        response=owner.request.patch(base+'/api/tvs/'+other['id'],headers=headers,data={'group':'Bar TVs'})
        assert response.status==200,response.text()
        with sqlite3.connect(database) as db:
            for content,status in catalog:db.execute('UPDATE content SET status=? WHERE id=?',(status,content))
            db.execute("UPDATE content SET status='draft' WHERE id='portrait-qa'")
        refresh=owner.request.post(base+'/api/commands',headers=headers,data={'kind':'shuffle','ids':[main['id'],other['id']]})
        assert refresh.status==200,refresh.text()
        for target in [player,player2]:
            wait(target,'video.videoWidth>video.videoHeight&&video.currentTime>.1&&!video.paused',timeout=20000)
            expect(target.locator('#qr-box')).to_be_visible()
        landscape=player.locator('#video').bounding_box()
        map_url='https://mixxmap.com/#area=washington&place=browser-fixture'
        map_headline='Explore the venue’s practice pairing and local challenge on your phone'
        map_description='Practice only: see the sample pairing, choose a local challenge, and save your own note. Literal label: <em>Preview</em>. No offer or reward is redeemable. Demo'
        assert len(map_headline)==70 and len(map_description)==160
        page.locator('[name="target"]').select_option('screen:'+main['id'])
        expect(page.locator('[data-bb-target-label]')).to_contain_text('Main Bar')
        page.get_by_label('Headline',exact=True).fill(map_headline)
        page.get_by_label('Message',exact=True).fill(map_description)
        expect(page.locator('[name="qrUrl"]')).to_be_visible()
        page.locator('[name="qrUrl"]').fill(map_url)
        page.get_by_role('button',name='Save draft',exact=True).click()
        expect(page.locator('[data-bb-status]')).to_contain_text('Draft saved')
        expect(page.locator('[name="destinationReviewed"]')).not_to_be_checked()
        expect(page.get_by_role('button',name='Publish Map experience',exact=True)).to_be_disabled()
        page.locator('[name="destinationReviewed"]').check()
        with page.expect_response(lambda r: r.url.endswith('/publish') and r.request.method=='POST') as publication:
            page.get_by_role('button',name='Publish Map experience',exact=True).click()
        assert publication.value.status==200,publication.value.text()
        reviewed=publication.value.request.post_data_json
        assert reviewed['destinationReviewed'] is True and reviewed['reviewedQrUrl']==map_url,reviewed
        expect(page.locator('[data-bb-status]')).to_contain_text('Billboard published')
        expect(player.locator('#billboard')).to_be_visible(timeout=12000)
        expect(player.locator('#billboard')).to_have_class(re.compile(r'\bmap-experience\b'))
        expect(player.locator('#stage')).to_have_class(re.compile(r'\bhas-map-experience\b'))
        expect(player.locator('#billboard-mode')).to_have_text('MIXX MAP · VENUE')
        expect(player.locator('#billboard-qr-label')).to_have_text('Explore this venue')
        expect(player.locator('#billboard-qr-box')).to_contain_text('Open on your phone')
        wait(player,'document.getElementById("billboard-qr").complete&&document.getElementById("billboard-qr").naturalWidth>0')
        assert_qr_quiet_zone(unquote(player.locator('#billboard-qr').get_attribute('src').split(',',1)[1]))
        assert_invitation_bounds(player,'#billboard','#billboard-qr',192,True)
        expect(player.locator('#qr-box')).to_be_hidden()
        expect(player2.locator('#billboard')).to_be_hidden()
        expect(player2.locator('#qr-box')).to_be_visible()
        assert player.locator('video').count()==1
        assert player.evaluate('({volume:video.volume,muted:video.muted})')==audio
        position=player.locator('#video').evaluate('(video)=>video.currentTime')
        wait(player,f'!video.paused&&Math.abs(video.currentTime-{position})>.1',timeout=10000)
        bounds=player.locator('#video').bounding_box()
        assert all(abs(bounds[key]-landscape[key])<1 for key in ['x','y','width','height']),(landscape,bounds)
        assert not player2.locator('#video').evaluate('(video)=>video.paused')
        with sqlite3.connect(database) as db:
            map_code=db.execute('SELECT qr_code FROM venue_billboards WHERE venue_id=?',(main['venue_id'],)).fetchone()[0]
            assert db.execute('SELECT COUNT(*) FROM ledger').fetchone()[0]==0
        redirect=owner.request.get(base+'/b/'+map_code,max_redirects=0)
        assert redirect.status==302 and redirect.headers['location']==map_url
        player.screenshot(path=str(out/'mixx-map-landscape-experience.png'),full_page=True)
        saved=publication.value.json()['billboard']
        assert saved['published']['target']=={'type':'screen','tvId':main['id']},saved
        passed('A reviewed Map destination publishes to the explicit selected screen, preserves the exact fragment and leaves a second TV in the same group playing its existing content and QR')

        # This is the real published projection on the disposable server, not
        # a fabricated link response. Only its external Map navigation is local.
        with sqlite3.connect(database) as db:
            content_code=db.execute('SELECT code FROM qr_links WHERE tv_id=? AND expires_at>? ORDER BY expires_at DESC LIMIT 1',(main['id'],int(time.time()*1000))).fetchone()[0]
            discovery_scan_count=db.execute('SELECT COUNT(*) FROM scans').fetchone()[0]
        discovery_url=base+'/r/'+quote(content_code,safe='')
        discovery_context=browser.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True)
        discovery_context.on('page',lambda new_page:new_page.on('pageerror',lambda error:errors.append('Published public discovery: '+str(error))))
        discovery_writes=[]
        def record_discovery_request(request):
            if request.method not in ('GET','HEAD','OPTIONS'):
                discovery_writes.append(request)
        discovery_context.on('request',record_discovery_request)
        discovery_context.route('https://mixxmap.com/**',lambda route:route.fulfill(status=200,content_type='text/html',body='<!doctype html><title>Local Map navigation fixture</title><h1>Map destination reached</h1>'))
        discovery=discovery_context.new_page()
        projection=discovery_context.request.get(base+'/api/public/link/'+quote(content_code,safe='')).json()['discovery']
        assert projection['headline']==map_headline and projection['description']==map_description,projection
        for width,height in [(320,568),(390,844),(430,932)]:
            discovery.set_viewport_size({'width':width,'height':height})
            discovery.goto(discovery_url)
            expect(discovery.locator('#discovery-headline')).to_have_text(map_headline)
            expect(discovery.locator('#discovery-description')).to_have_text(map_description)
            expect(discovery.locator('#discovery-mode')).to_have_text('EXPLORE THIS VENUE')
            expect(discovery.locator('#discovery-link')).to_have_attribute('href',map_url)
            expect(discovery.locator('#consent')).to_be_hidden()
            assert discovery.locator('#discovery-description em').count()==0
            assert discovery.evaluate('document.documentElement.scrollWidth<=innerWidth')
            discovery.evaluate('window.scrollTo(0,0)')
            assert_tappable(discovery.locator('#discovery-link'))
            discovery.screenshot(path=str(out/f'public-published-invitation-{width}x{height}.png'),full_page=True)
        discovery.locator('#discovery-link').tap()
        expect(discovery).to_have_url(map_url)
        expect(discovery.get_by_role('heading',name='Map destination reached')).to_be_visible()
        assert len(discovery_context.pages)==1 and not discovery_writes
        with sqlite3.connect(database) as db:
            assert db.execute('SELECT COUNT(*) FROM scans').fetchone()[0]==discovery_scan_count
        discovery.goto(discovery_url)
        passed('The real published headline and full message remain readable with a tappable exact Map CTA at three phone sizes; following it stays in one tab and writes no participation or commerce request')

        player.set_viewport_size({'width':844,'height':390})
        expect(player.locator('#billboard')).to_be_visible()
        wait(player,'document.getElementById("billboard-qr").complete&&document.getElementById("billboard-qr").naturalWidth>0')
        assert_invitation_bounds(player,'#billboard','#billboard-qr',132,True)
        assert not player.locator('#video').evaluate('(video)=>video.paused')
        player.screenshot(path=str(out/'mixx-map-landscape-844x390.png'),full_page=True)
        passed('The larger Map QR retains its four-module white border, stays inside its card and viewport, and leaves the video center clear at 1280 by 720 and 844 by 390')
        player.set_viewport_size({'width':1280,'height':720})

        map_url='https://mixxmap.com/#area=washington&challenge=browser-fixture'
        page.locator('[name="qrUrl"]').fill(map_url)
        expect(page.locator('[name="destinationReviewed"]')).not_to_be_checked()
        page.get_by_role('button',name='Save draft',exact=True).click()
        expect(page.locator('[data-bb-status]')).to_contain_text('Draft saved')
        expect(page.get_by_role('button',name='Publish Map experience',exact=True)).to_be_disabled()
        page.locator('[name="destinationReviewed"]').check()
        page.get_by_role('button',name='Publish Map experience',exact=True).click()
        expect(player.locator('#billboard-mode')).to_have_text('MIXX MAP · CHALLENGE',timeout=12000)
        expect(player.locator('#billboard-qr-label')).to_have_text('Open local challenge')
        expect(player2.locator('#billboard')).to_be_hidden()
        assert_map_fallback(map_code,'replaced')
        with sqlite3.connect(database) as db:
            map_code=db.execute('SELECT qr_code FROM venue_billboards WHERE venue_id=?',(main['venue_id'],)).fetchone()[0]
        redirect=owner.request.get(base+'/b/'+map_code,max_redirects=0)
        assert redirect.status==302 and redirect.headers['location']==map_url
        expect(discovery.locator('#discovery-link')).to_have_attribute('href',map_url,timeout=16000)
        expect(discovery.locator('#discovery-mode')).to_have_text('LOCAL CHALLENGE')
        expect(discovery.locator('#discovery-description')).to_have_text(map_description)
        player.screenshot(path=str(out/'mixx-map-challenge-1280x720.png'),full_page=True)
        page.screenshot(path=str(out/'reviewed-screen-invitation-desktop.png'),full_page=True)
        passed('Changing the Map address invalidates review, requires a new reviewed publication and automatically labels the challenge invitation')
        passed('A replaced Map QR opens a script-free generic discovery page with its saved venue name and no stale destination or commerce writes')

        # The normal player controls retain priority over the guest invitation.
        response=owner.request.post(base+'/api/commands',headers=headers,data={'kind':'pause','ids':[main['id']]})
        assert response.status==200,response.text()
        wait(player,'video.paused',timeout=12000)
        expect(player.locator('#overlay-title')).to_have_text('Paused from your venue remote.')
        expect(player.locator('#billboard')).to_be_hidden()
        response=owner.request.post(base+'/api/commands',headers=headers,data={'kind':'play','ids':[main['id']]})
        assert response.status==200,response.text()
        wait(player,'!video.paused&&video.currentTime>.1',timeout=12000)
        expect(player.locator('#billboard')).to_be_visible(timeout=12000)

        # One empty, local event proves that presentation hides the Map invitation
        # and restores it after stopping; no public event or guest is created.
        event_id='map-browser-priority'
        stamp=int(time.time()*1000)
        with sqlite3.connect(database) as db:
            db.execute("INSERT INTO tasting_events(id,code,name,status,created_at,updated_at) VALUES(?,?,?,'open',?,?)",(event_id,'MAPQA','Map priority fixture',stamp,stamp))
        response=owner.request.post(base+'/api/games/'+event_id+'/present',headers=headers,data={'groupName':'Bar TVs'})
        assert response.status==200,response.text()
        expect(player.locator('#game-stage')).to_be_visible(timeout=12000)
        expect(player.locator('#billboard')).to_be_hidden()
        expect(player2.locator('#game-stage')).to_be_visible(timeout=12000)
        expect(player.locator('#qr-box')).to_be_hidden()
        expect(player2.locator('#qr-box')).to_be_hidden()
        qr_path=urlsplit(player.locator('#game-qr').get_attribute('src'))
        venue_code=qr_path.path.split('/')[-1].removesuffix('.svg')
        assert parse_qs(qr_path.query)['t']==[main['id']]
        guest_query='?v='+venue_code+'&t='+main['id']
        guest_context=browser.new_context(viewport={'width':390,'height':844})
        guest_context.on('page',lambda new_page:new_page.on('pageerror',lambda error:errors.append(str(error))))
        # Follow the real link while fulfilling only this synthetic Map origin
        # locally. The test never contacts a live Map deployment.
        guest_context.route('https://mixxmap.com/**',lambda route:route.fulfill(status=200,content_type='text/html',body='<!doctype html><title>Local Map navigation fixture</title><h1>Map destination reached</h1>'))
        guest=guest_context.new_page()
        guest.goto(base+'/games/MAPQA'+guest_query)
        continuation=guest.locator('[data-keep-exploring]')
        continuation_description=guest.locator('[data-continuation-description]')
        expect(continuation).to_be_visible(timeout=12000)
        expect(continuation).to_have_attribute('href',map_url)
        expect(continuation).to_have_attribute('target','_blank')
        expect(continuation_description).to_have_text(map_description)
        assert continuation_description.locator('em').count()==0
        state=guest_context.request.get(base+'/api/public/games/MAPQA'+guest_query).json()
        assert state['continuation']['url']==map_url and state['continuation']['type']=='map-challenge',state
        assert state['continuation']['description']==map_description and state['participant'] is None,state
        assert owner.request.get(base+'/api/public/games/MAPQA?v='+venue_code+'&t='+other['id']).json()['continuation'] is None
        assert owner.request.get(base+'/api/public/games/MAPQA?v='+venue_code).json()['continuation'] is None
        guest.screenshot(path=str(out/'event-keep-exploring-mobile.png'),full_page=True)
        with guest.expect_popup() as opened_map:
            continuation.click()
        map_page=opened_map.value
        expect(map_page).to_have_url(map_url)
        expect(map_page.get_by_role('heading',name='Map destination reached')).to_be_visible()
        map_page.close()
        expect(guest.get_by_role('heading',name='Join the tasting')).to_be_visible()
        assert guest_context.request.get(base+'/api/public/games/MAPQA'+guest_query).json()['participant'] is None
        passed('The event QR carries the selected screen context; an anonymous guest can open the exact reviewed Map destination in a separate tab, while another screen and an unscoped venue link receive no continuation')

        # Joined consumers see the continuation immediately beneath their score,
        # before matchup cards, standings and device tools in results/final views.
        guest.locator('#guest-name').fill('Map pilot guest')
        guest.locator('#join-form button').click()
        expect(guest.locator('#player-strip')).to_be_visible()
        joined_id=guest_context.request.get(base+'/api/public/games/MAPQA'+guest_query).json()['participant']['id']
        try:
            for event_status,event_phase,expected_label in [('live','results','Results are in.'),('final','complete','Final results')]:
                with sqlite3.connect(database) as db:
                    db.execute('UPDATE tasting_events SET status=?,phase=?,state_revision=state_revision+1 WHERE id=?',(event_status,event_phase,event_id))
                for width,height in [(320,568),(390,844),(430,932)]:
                    guest.set_viewport_size({'width':width,'height':height})
                    guest.reload()
                    expect(guest.locator('#status')).to_have_text(expected_label)
                    expect(guest.locator('#player-strip + .game-continuation')).to_be_visible()
                    expect(continuation).to_have_attribute('href',map_url)
                    expect(continuation_description).to_have_text(map_description)
                    assert continuation_description.locator('em').count()==0
                    guest.evaluate('window.scrollTo(0,0)')
                    placement=guest.evaluate('''()=>{
                        const score=document.getElementById('player-strip'),panel=document.querySelector('.game-continuation'),link=panel.querySelector('[data-keep-exploring]'),matches=document.getElementById('matchups');
                        const blocks={};
                        for(const [name,selector] of Object.entries({hero:'.game-hero',connection:'.connection-bar',feedback:'#feedback',account:'#account-panel',score:'#player-strip',continuation:'.game-continuation'})){
                            const element=document.querySelector(selector),r=element?.getBoundingClientRect();
                            blocks[name]=r?{top:r.top,bottom:r.bottom,height:r.height,display:getComputedStyle(element).display}:null;
                        }
                        return {nextToScore:score.nextElementSibling===panel,beforeMatchups:!!(panel.compareDocumentPosition(matches)&Node.DOCUMENT_POSITION_FOLLOWING),linkBottom:link.getBoundingClientRect().bottom,height:innerHeight,width:innerWidth,blocks};
                    }''')
                    guest.screenshot(path=str(out/f'event-keep-exploring-{event_phase}-{width}x{height}.png'),full_page=True)
                    assert placement['nextToScore'] and placement['beforeMatchups'] and placement['linkBottom']<=placement['height'],placement
                    expect(guest.locator('.game-continuation + #account-panel > summary')).to_be_visible()
                    assert guest.locator('#account-panel #account-form').count()==1
                    assert guest.evaluate('document.documentElement.scrollWidth<=innerWidth')
                    assert_tappable(continuation)
                    assert guest_context.request.get(base+'/api/public/games/MAPQA'+guest_query).json()['participant']['id']==joined_id
        finally:
            with sqlite3.connect(database) as db:
                db.execute("UPDATE tasting_events SET status='open',phase='lobby',state_revision=state_revision+1 WHERE id=?",(event_id,))
            guest.set_viewport_size({'width':390,'height':844})
            guest.reload()
        expect(continuation).to_be_visible(timeout=12000)
        assert_account_restored()
        passed('Joined guests retain their participant and see the exact invitation with its full published message, a tappable CTA beneath their score, and no horizontal overflow at three phone sizes')

        with sqlite3.connect(database) as db:
            promotion_id,original_end=db.execute('SELECT id,ends_at FROM promotions WHERE id=(SELECT promotion_id FROM venue_billboards WHERE id=?)',(billboard_id,)).fetchone()
            short_end=int(time.time()*1000)+6000
            db.execute('UPDATE promotions SET ends_at=? WHERE id=?',(short_end,promotion_id))
        try:
            with guest.expect_response(lambda response:'/api/public/games/MAPQA?' in response.url and response.request.method=='GET') as short_lease:
                guest.reload()
            assert short_lease.value.json()['continuation']['expiresAt']==short_end
            expect(continuation).to_be_visible()
            guest.route('**/api/public/games/MAPQA*',hold_guest)
            expect(continuation).to_be_hidden(timeout=8000)
            expect(continuation_description).to_be_hidden()
            assert_account_restored()
            expect(guest.locator('body')).to_have_attribute('data-connected','true')
            assert_map_fallback(map_code,'expired',((320,568),(390,844),(430,932)))
        finally:
            with sqlite3.connect(database) as db:
                db.execute('UPDATE promotions SET ends_at=? WHERE id=?',(original_end,promotion_id))
            guest.unroute('**/api/public/games/MAPQA*',hold_guest)
            for route in guest_held:
                try:route.abort()
                except Exception:pass
            guest_held.clear()
        expect(continuation).to_be_visible(timeout=12000)
        passed('The guest Map link disappears at the real publication expiry while the guest remains connected, and reappears only after a fresh eligible publication window')
        passed('Reopening the same Map QR after actual publication expiry offers a tappable generic Map link at three phone sizes without JavaScript, stale copy, extra tabs or commerce writes')
        response=owner.request.post(base+'/api/games/'+event_id+'/stop-presenting',headers=headers,data={'groupName':'Bar TVs'})
        assert response.status==200,response.text()
        expect(player.locator('#game-stage')).to_be_hidden(timeout=12000)
        expect(player2.locator('#game-stage')).to_be_hidden(timeout=12000)
        expect(continuation).to_be_hidden(timeout=12000)
        expect(player.locator('#billboard')).to_be_visible(timeout=12000)
        expect(player2.locator('#qr-box')).to_be_visible()
        passed('Pausing a screen or presenting a live event hides the Map QR, and ordinary playback restores it after the higher-priority state ends')

        response=owner.request.post(base+'/api/tvs/'+main['id']+'/profile',headers=headers,data={'savedMixxId':no_qr})
        assert response.status==200,response.text()
        expect(player.locator('#billboard')).to_be_hidden(timeout=12000)
        expect(player.locator('#qr-box')).to_be_hidden()
        assert not player.locator('#video').evaluate('(video)=>video.paused')
        response=owner.request.post(base+'/api/tvs/'+main['id']+'/profile',headers=headers,data={'savedMixxId':full})
        assert response.status==200,response.text()
        expect(player.locator('#billboard')).to_be_visible(timeout=12000)
        expect(player.locator('#qr-box')).to_be_hidden()
        passed('QR-off suppresses the Map invitation and commerce QR without stopping the film; restoring QR settings brings back only the Map invitation')

        held.clear()
        player.route('**/api/player/state',hold)
        expect(player.locator('#billboard')).to_be_hidden(timeout=18000)
        expect(player.locator('#qr-box')).to_be_visible()
        assert not player.locator('#video').evaluate('(video)=>video.paused')
        player.unroute('**/api/player/state',hold)
        for route in held:
            try:route.abort()
            except Exception:pass
        held.clear()
        expect(player.locator('#billboard')).to_be_visible(timeout=20000)
        player.context.set_offline(True)
        expect(player.locator('#billboard')).to_be_hidden(timeout=5000)
        assert not player.locator('#video').evaluate('(video)=>video.paused')
        player.context.set_offline(False)
        expect(player.locator('#billboard')).to_be_visible(timeout=20000)
        response=owner.request.post(base+'/api/games/'+event_id+'/present',headers=headers,data={'groupName':'Bar TVs'})
        assert response.status==200,response.text()
        expect(player.locator('#game-stage')).to_be_visible(timeout=12000)
        expect(continuation).to_be_visible(timeout=12000)
        page.get_by_role('button',name='Withdraw',exact=True).click()
        expect(page.locator('[data-bb-status]')).to_contain_text('Billboard withdrawn')
        expect(continuation).to_be_hidden(timeout=12000)
        expect(continuation_description).to_be_hidden()
        assert_account_restored()
        assert guest_context.request.get(base+'/api/public/games/MAPQA'+guest_query).json()['continuation'] is None
        expect(discovery.locator('#discovery-link')).to_have_attribute('href','https://mixxmap.com/',timeout=16000)
        for selector in ['#discovery-headline','#discovery-description','#discovery-mode']:
            expect(discovery.locator(selector)).to_be_hidden()
            expect(discovery.locator(selector)).to_have_text('')
        assert not discovery_writes
        with sqlite3.connect(database) as db:
            assert db.execute('SELECT COUNT(*) FROM scans').fetchone()[0]==discovery_scan_count
        response=owner.request.post(base+'/api/games/'+event_id+'/stop-presenting',headers=headers,data={'groupName':'Bar TVs'})
        assert response.status==200,response.text()
        expect(player.locator('#game-stage')).to_be_hidden(timeout=12000)
        expect(player.locator('#billboard')).to_be_hidden(timeout=12000)
        expect(player.locator('#qr-box')).to_be_visible()
        assert_map_fallback(map_code,'withdrawn')
        missing=owner.request.get(base+'/b/'+map_code+'-missing',max_redirects=0)
        assert missing.status==404,missing.text()
        assert 'Browse MIXX Map' not in missing.text()
        passed('Map invitations expire during a stalled connection, disappear offline and withdraw from both TV and guest continuation; cached video continues and ordinary commerce QR returns')
        passed('A withdrawn Map QR still offers generic discovery, while an unknown short code remains unavailable and cannot inherit a venue destination')
    finally:
        if guest:
            guest.unroute('**/api/public/games/MAPQA*',hold_guest)
        for route in guest_held:
            try:route.abort()
            except Exception:pass
        if guest_context:guest_context.close()
        if discovery_context:discovery_context.close()
        if fallback_context:fallback_context.close()
        player.context.set_offline(False)
        player.unroute('**/api/player/state',hold)
        page.remove_listener('dialog',accept)
        page.set_viewport_size({'width':1440,'height':1120});player.set_viewport_size({'width':1440,'height':900})
        with sqlite3.connect(database) as db:
            for content,status in catalog:db.execute('UPDATE content SET status=? WHERE id=?',(status,content))
            db.execute("UPDATE content SET status='draft' WHERE id='portrait-qa'")
            db.execute('UPDATE tvs SET group_name=? WHERE id=?',(other['group_name'],other['id']))
            for tv in [main,other]:
                db.execute('DELETE FROM tv_profiles WHERE tv_id=?',(tv['id'],))
                db.execute('DELETE FROM tv_environments WHERE tv_id=?',(tv['id'],))
            for row in profiles:db.execute('INSERT INTO tv_profiles VALUES(?,?,?)',row)
            for row in environments:db.execute('INSERT INTO tv_environments VALUES(?,?,?)',row)
            db.execute("UPDATE event_presentations SET active=0 WHERE event_id='map-browser-priority'")
            db.execute("UPDATE tasting_events SET status='final',phase='complete' WHERE id='map-browser-priority'")
        owner.request.post(base+'/api/commands',headers=headers,data={'kind':'shuffle','ids':[main['id'],other['id']]})
    wait(player,'video.videoWidth>video.videoHeight&&video.currentTime>.1&&!video.paused',timeout=20000)
    expect(player.locator('#billboard')).to_be_hidden()
    assert player.evaluate('({volume:video.volume,muted:video.muted})')==audio
    passed('The venue returns to ordinary landscape playback with one media element and preserved audio preferences')
