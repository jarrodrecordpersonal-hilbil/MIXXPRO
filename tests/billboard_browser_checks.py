"""Real venue editor, portrait media and short-lived billboard delivery in the isolated fixture."""
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
import re
import sqlite3
import time
from playwright.sync_api import expect


def billboard_checks(owner, page, player, player2, base, headers, database, out, passed, nav, wait):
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
    try:
        wait(player,'video.videoHeight>video.videoWidth&&video.currentTime>.1&&!video.paused',timeout=20000)
        wait(player2,'video.videoHeight>video.videoWidth&&video.currentTime>.1&&!video.paused',timeout=20000)
        nav(page,'commerce')
        expect(page.locator('[data-bb-status]')).to_contain_text('Drafts are up to date')
        expect(page.get_by_role('heading',name='Guest experience.',exact=True)).to_be_visible()
        page.locator('[data-bb-template="store-pick"]').click()
        title='Friday discovery <img src=x>'
        page.get_by_label('Headline',exact=True).fill(title)
        page.get_by_label('Message',exact=True).fill('Our store pick. A new story. Ask the team and discover something worth sharing.')
        assert not page.locator('[data-bb-options]').evaluate('(el)=>el.open')
        expect(page.locator('[name="qrUrl"]')).to_be_visible()
        page.locator('[name="qrUrl"]').fill('https://example.test/billboard-qa')
        page.locator('[data-bb-options] summary').click()
        page.get_by_label('TV group',exact=True).select_option('Bar TVs')
        info=owner.request.get(base+'/api/billboards',headers=headers).json()
        start=(datetime.now(ZoneInfo(info['timeZone']))-timedelta(minutes=1)).strftime('%Y-%m-%dT%H:%M')
        page.locator('[name=startsLocal]').fill(start)
        page.get_by_role('button',name='Save draft',exact=True).click()
        expect(page.locator('[data-bb-status]')).to_contain_text('Draft saved')
        expect(player.locator('#billboard')).to_be_hidden()
        page.reload();nav(page,'commerce')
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

        # Reuse the real landscape films and the same selected group. The Map URL
        # is a synthetic route; inspect its local redirect without visiting Map.
        page.set_viewport_size({'width':1440,'height':1120})
        player.set_viewport_size({'width':1440,'height':900})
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
        page.get_by_label('Headline',exact=True).fill('Explore this venue in MIXX MAP')
        page.get_by_label('Message',exact=True).fill('Open the local practice experience on your phone.')
        expect(page.locator('[name="qrUrl"]')).to_be_visible()
        page.locator('[name="qrUrl"]').fill(map_url)
        page.get_by_role('button',name='Save draft',exact=True).click()
        expect(page.locator('[data-bb-status]')).to_contain_text('Draft saved')
        page.get_by_role('button',name='Publish Map experience',exact=True).click()
        expect(page.locator('[data-bb-status]')).to_contain_text('Billboard published')
        expect(player.locator('#billboard')).to_be_visible(timeout=12000)
        expect(player.locator('#billboard')).to_have_class(re.compile(r'\bmap-experience\b'))
        expect(player.locator('#stage')).to_have_class(re.compile(r'\bhas-map-experience\b'))
        expect(player.locator('#billboard-qr-label')).to_have_text('Explore on MIXX MAP')
        wait(player,'document.getElementById("billboard-qr").complete&&document.getElementById("billboard-qr").naturalWidth>0')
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
        passed('Guest experience publishes a loaded MIXX Map QR over one full-size playing landscape film, preserves the exact Map fragment and leaves the other TV unchanged')

        player.set_viewport_size({'width':844,'height':390})
        expect(player.locator('#billboard')).to_be_visible()
        wait(player,'document.getElementById("billboard-qr").complete&&document.getElementById("billboard-qr").naturalWidth>0')
        compact=player.evaluate('''()=>{
            const panel=document.getElementById('billboard').getBoundingClientRect();
            const qr=document.getElementById('billboard-qr').getBoundingClientRect();
            return {panel:{left:panel.left,top:panel.top,right:panel.right,bottom:panel.bottom},
                qr:{left:qr.left,top:qr.top,right:qr.right,bottom:qr.bottom},width:innerWidth,height:innerHeight};
        }''')
        assert compact['qr']['left']>=max(0,compact['panel']['left']),compact
        assert compact['qr']['top']>=max(0,compact['panel']['top']),compact
        assert compact['qr']['right']<=min(compact['width'],compact['panel']['right']),compact
        assert compact['qr']['bottom']<=min(compact['height'],compact['panel']['bottom']),compact
        assert not player.locator('#video').evaluate('(video)=>video.paused')
        player.screenshot(path=str(out/'mixx-map-landscape-844x390.png'),full_page=True)
        passed('The Map QR stays fully inside its visible card and the viewport on a short 844 by 390 landscape screen while the film plays')
        player.set_viewport_size({'width':1280,'height':720})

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
        expect(player2.locator('#game-stage')).to_be_hidden()
        response=owner.request.post(base+'/api/games/'+event_id+'/stop-presenting',headers=headers,data={'groupName':'Bar TVs'})
        assert response.status==200,response.text()
        expect(player.locator('#game-stage')).to_be_hidden(timeout=12000)
        expect(player.locator('#billboard')).to_be_visible(timeout=12000)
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
        page.get_by_role('button',name='Withdraw',exact=True).click()
        expect(page.locator('[data-bb-status]')).to_contain_text('Billboard withdrawn')
        expect(player.locator('#billboard')).to_be_hidden(timeout=12000)
        expect(player.locator('#qr-box')).to_be_visible()
        assert owner.request.get(base+'/b/'+map_code,max_redirects=0).status==404
        passed('Map invitations expire during a stalled connection, disappear offline and withdraw cleanly, while cached video continues and ordinary commerce QR returns')
    finally:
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
