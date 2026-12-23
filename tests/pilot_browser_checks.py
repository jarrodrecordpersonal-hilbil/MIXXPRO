"""First-use guidance with real saved state in the disposable pilot fixture."""
from playwright.sync_api import expect
import re
import sqlite3
import time


def pilot_checks(page, context, base, database, out, passed):
    setup=page.locator('[data-screen-console]')
    form=setup.locator('[data-form="pair"]')
    code=form.locator('input[name="code"]')
    name=form.locator('input[name="name"]')
    channel=form.locator('select[name="channelId"]')
    submit=form.locator('button[type="submit"]')
    expect(page.get_by_role('heading',name='Screens',exact=True)).to_be_visible()
    expect(code).to_be_visible()
    expect(code).to_have_attribute('inputmode','numeric')
    expect(name).to_have_value('TV 1')
    expect(channel).to_have_count(0)
    expect(page.locator('#dialog')).not_to_be_visible()
    expect(setup.locator('[data-action="screen-select"]')).to_have_count(0)
    expect(setup.locator('[data-action="screen-play"]')).to_have_count(0)
    expect(setup.locator('a[href="/player/"]')).to_be_visible()
    expect(page.locator('.room-control,.stats')).to_have_count(0)
    page.screenshot(path=str(out/'pilot-home-desktop.png'),full_page=True)
    page.locator('nav [data-page="mixx"]').click()
    # Empty channels explain their availability without offering a dead selection.
    empty_channels = page.locator('[data-action="world"]')
    assert empty_channels.count() > 0
    for empty_channel in empty_channels.all():
        expect(empty_channel).to_be_disabled()
        expect(empty_channel).to_contain_text('No videos available')
    expect(page.locator('[data-action="world"][data-id="bourbon"]')).to_have_attribute('aria-pressed','false')
    expect(page.locator('[data-action="apply-mix"]')).to_contain_text('Save & add screen')
    expect(page.locator('[data-action="apply-mix"]')).to_be_disabled()
    expect(page.locator('.main')).to_contain_text('No videos match the selected channels.')
    passed('Empty content channels are explicitly unavailable and cannot start a save-and-pair playback flow')
    # Metadata-only local fixture: no player is paired and no provider is contacted.
    # Keep the save/pair error path covered once eligible content exists.
    with sqlite3.connect(database) as db:
        db.execute("INSERT INTO content(id,title,worlds,tags,duration,provider,asset_id,status,ready,rights_confirmed,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            ('pilot-local-video','Synthetic metadata fixture','["bourbon","food"]','[]',60,'bunny','disposable-no-provider-request','published',1,1,int(time.time()*1000)))
    page.reload()
    page.locator('nav [data-page="mixx"]').click()
    expect(page.locator('[data-action="world"][data-id="bourbon"]')).to_be_enabled()
    expect(page.locator('[data-action="world"][data-id="golf"]')).to_be_disabled()
    page.locator('[data-action="world"][data-id="bourbon"]').click()
    expect(page.locator('[data-action="apply-mix"]')).to_be_enabled()
    page.route('**/api/venue',lambda route: route.fulfill(status=503,content_type='application/json',body='{"error":"Save temporarily unavailable."}') if route.request.method=='PATCH' else route.continue_())
    page.locator('[data-action="apply-mix"]').click()
    expect(page.locator('#toast')).to_contain_text('Save temporarily unavailable.')
    expect(page.locator('#dialog')).not_to_be_visible()
    expect(page.locator('[data-action="world"][data-id="bourbon"]')).to_have_attribute('aria-pressed','true')
    page.unroute('**/api/venue')
    page.locator('[data-action="apply-mix"]').click()
    expect(form).to_be_visible()
    expect(page.locator('#dialog')).not_to_be_visible()
    expect(channel).to_have_value('')
    expect(channel.locator('option[value=""]')).to_contain_text('Bourbon')
    expect(channel.locator('option[value="food"]')).to_have_count(1)
    expect(channel.locator('option[value="golf"]')).to_have_count(0)
    venue_id=page.evaluate("localStorage.getItem('mixx-venue')")
    expect(setup.locator('.playback-state')).to_have_count(0)
    saved=context.request.get(base+'/api/venue',headers={'X-Venue-Id':venue_id}).json()
    assert saved['venue']['mix']['worlds']=={'bourbon':'normal'} and saved['tvs']==[]
    passed('First-use Screens and Content lead to real actions; Save & add screen persists the chosen mix and a failed save preserves the draft')

    for width,height in ((320,568),(375,667),(430,932),(390,844)):
        page.set_viewport_size({'width':width,'height':height})
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),width
        for control in (code,name,channel,submit):
            expect(control).to_be_visible()
            rect=control.bounding_box()
            assert rect['x']>=0 and rect['x']+rect['width']<=width+1 and rect['height']>=44,(width,rect)
    expect(setup.locator('a[href="/player/"]')).to_have_attribute('target','_blank')
    expect(setup.locator('a[href^="/r/"]')).to_have_count(0)
    page.screenshot(path=str(out/'pilot-home-mobile.png'),full_page=True)
    page.locator('[data-action="menu"]').click()
    settings=page.locator('nav [data-stream-settings]')
    if not settings.evaluate('(el)=>el.open'):settings.locator('summary').click()
    page.locator('nav [data-page="home"]').click()
    expect(page.locator('.sidebar')).to_have_class('sidebar open')
    with page.expect_response('**/api/venue'):
        page.locator('[data-action="refresh-venue"]').click()
    expect(page.locator('[data-action="refresh-venue"]')).to_be_enabled()
    expect(page.locator('.sidebar')).to_have_class('sidebar open')
    expect(page.locator('nav [data-page="schedule"]')).to_be_visible()
    assert settings.evaluate('(el)=>el.open')
    page.locator('nav [data-page="mixx"]').click()
    expect(page.locator('nav [data-page="mixx"]')).to_have_attribute('aria-current','page')
    page.locator('[data-action="menu"]').click()
    page.locator('nav [data-page="home"]').click()
    expect(setup).to_be_visible()

    # No player has requested a code in this isolated database.
    code.fill('001234')
    name.fill('Patio')
    channel.select_option(value='food')
    group=form.locator('input[name="group"]')
    if not group.is_visible():
        form.locator('details').filter(has=page.locator('input[name="group"]')).locator('summary').click()
    group.fill('Outside')
    with page.expect_response('**/api/tvs/claim') as claim:
        submit.click()
    assert claim.value.status==400 and claim.value.request.post_data_json['code']=='001234'
    expect(form.locator('.form-error')).to_have_text(re.compile(r'\S'))
    expect(code).to_have_value('001234')
    expect(name).to_have_value('Patio')
    expect(group).to_have_value('Outside')
    expect(channel).to_have_value('food')
    expect(submit).to_be_enabled()
    expect(page.locator('#dialog')).not_to_be_visible()
    expect(setup.locator('.playback-state,[data-action="screen-play"]')).to_have_count(0)
    assert context.request.get(base+'/api/venue',headers={'X-Venue-Id':venue_id}).json()['tvs']==[]
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
    page.screenshot(path=str(out/'pilot-pairing-mobile.png'),full_page=True)
    passed('Phone setup fits four widths, keeps the menu open through refresh and retains every field after a rejected code')

    session=context.request.get(base+'/api/session').json()
    with sqlite3.connect(database) as db:db.execute("UPDATE members SET role='viewer' WHERE user_id=?",(session['user']['id'],))
    page.set_viewport_size({'width':1440,'height':1050});page.reload()
    expect(setup).to_be_visible()
    assert context.request.get(base+'/api/venue',headers={'X-Venue-Id':venue_id}).json()['role']=='viewer'
    expect(setup).to_contain_text(re.compile(r'view[ -]only',re.I))
    expect(form).to_have_count(0)
    for control in setup.locator('[data-action="pair"]').all():
        expect(control).to_be_disabled()
    page.locator('nav [data-page="mixx"]').click()
    for selector in ['[data-action="save-mix"]','[data-action="apply-mix"]','[data-action="world"][data-id="bourbon"]']:
        expect(page.locator(selector)).to_be_disabled()
    settings=page.locator('nav [data-stream-settings]')
    if not settings.evaluate('(el)=>el.open'):settings.locator('summary').click()
    page.locator('nav [data-page="tvs"]').click()
    expect(page.locator('[data-action="pair"]').first).to_be_disabled()
    with sqlite3.connect(database) as db:db.execute("UPDATE members SET role='owner' WHERE user_id=?",(session['user']['id'],))
    page.reload()
    settings=page.locator('nav [data-stream-settings]')
    if not settings.evaluate('(el)=>el.open'):settings.locator('summary').click()
    passed('Viewer first-use, MIXX and TV screens expose inspection without enabled pairing or playback mutation controls')
