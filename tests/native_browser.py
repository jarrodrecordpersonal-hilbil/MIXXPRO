"""Native CI/browser acceptance: no fetch bridge and no storage substitutes.
Creates its own loopback-only DEMO_MODE server and disposable database/profile.
Never point this test at a live venue or provider account.
"""
import json
import os
from pathlib import Path
import secrets
import sqlite3
import string
import subprocess
import tempfile
import time
import urllib.request
import uuid
from playwright.sync_api import sync_playwright, expect
from screen_browser_checks import screen_checks, console_checks
from environment_browser_checks import environment_checks
from curator_browser_checks import curator_checks
from game_browser_checks import game_checks
from game_account_browser_checks import account_game_checks
from billboard_browser_checks import billboard_checks
from invitation_browser_checks import commerce_invitation_checks
from public_discovery_browser_checks import public_discovery_checks
from long_copy_browser_checks import long_copy_checks

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'artifacts'
OUT.mkdir(exist_ok=True)
BASE = 'http://127.0.0.1:3361'
checks, errors = [], []
BROWSER = {'executable_path': os.environ['CHROMIUM']} if os.environ.get('CHROMIUM') else {}

def passed(label):
    checks.append(label)
    print('PASS:', label, flush=True)

def nav(page, name):
    target = page.locator(f'[data-page="{name}"]').first
    if not target.is_visible():
        menu = page.locator('[data-action="menu"]')
        if menu.is_visible():
            menu.click()
    if not target.is_visible():
        settings = target.locator('xpath=ancestor::details[@data-stream-settings]')
        if settings.count() and not settings.evaluate('(el)=>el.open'):
            settings.locator('summary').click()
    expect(target).to_be_visible()
    target.click()
    expect(target).to_have_attribute('aria-current', 'page')

def wait(page, expression, timeout=30000):
    """Poll via DevTools evaluation; do not weaken the app's no-unsafe-eval CSP."""
    deadline = time.monotonic() + timeout / 1000
    while time.monotonic() < deadline:
        if page.evaluate(expression):
            return
        page.wait_for_timeout(100)
    raise AssertionError('Timed out waiting for browser condition: ' + expression)

def records(page, store):
    return page.evaluate("async store => {const {all} = await import('/player/offline.mjs'); return (await all(store)).length;}", store)

def watch_sign_in(browser, owner, venue_email, venue_id, moving, executive_code):
    # Keep the main operator session intact while testing a first visit on a phone.
    phone = browser.new_context(viewport={'width': 320, 'height': 568})
    try:
        page = phone.new_page()
        page.on('pageerror', lambda error: errors.append(str(error)))
        admin_requests = []
        def record_admin_request(request):
            if request.url.startswith(BASE + '/api/admin'):
                admin_requests.append(request.method)
        phone.on('request', record_admin_request)
        page.goto(BASE + '/#watch')
        gate = page.locator('form[data-form="executive"]')
        code = gate.get_by_label('Executive code', exact=True)
        choice_buttons = gate.get_by_role('radio')
        play = gate.get_by_role('button', name='Play feed', exact=True)
        admin = page.get_by_role('button', name='Admin sign in', exact=True)
        expect(code).to_be_visible()
        expect(code).to_have_attribute('name', 'code')
        expect(code).to_have_value('')
        expect(choice_buttons).to_have_count(3)
        expect(gate.locator('.watch-choice span')).to_have_text(['GOLF', 'CIGAR', 'GENERAL'])
        expect(gate.get_by_role('radio', name='GENERAL', exact=True)).to_be_checked()
        expect(page.locator('form[data-form="auth"], [data-form="pair"], .feed-preview')).to_have_count(0)
        for width, height in ((320, 568), (390, 844)):
            page.set_viewport_size({'width': width, 'height': height})
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), width
            for control in (code, *choice_buttons.all(), play, admin):
                expect(control).to_be_in_viewport(ratio=1)
        for choice in ('general', 'cigar', 'golf'):
            channel = gate.get_by_role('radio', name=choice.upper(), exact=True)
            channel.check()
            expect(channel).to_be_checked()
            code.fill(executive_code)
            with page.expect_response('**/api/watch/executive') as feed:
                play.click()
            assert feed.value.ok and feed.value.request.post_data_json.get('channel') == choice
            wait(page, moving, timeout=15000)
            assert phone.request.get(BASE + '/api/session').status == 401
            page.get_by_role('button', name='Close preview', exact=True).click()
            expect(page.locator('dialog.feed-preview')).to_have_count(0)
            expect(page).to_have_url(BASE + '/#watch')
            expect(code).to_be_visible()
            expect(code).to_have_value('')
        passed('Executive playback starts for GOLF, CIGAR and GENERAL')

        # A second browser page represents a temporary display, not a venue player.
        tv = phone.new_page()
        try:
            tv.on('pageerror', lambda error: errors.append(str(error)))
            tv.set_viewport_size({'width': 1280, 'height': 720})
            tv.goto(BASE + '/tv')
            has_screen_code = r"/^\d{6}$/.test(document.querySelector('[data-screen-code]')?.textContent.replace(/\s/g, '') || '')"
            wait(tv, has_screen_code, timeout=15000)
            digits = ''.join(tv.locator('[data-screen-code]').inner_text().split())
            page.bring_to_front()
            page.get_by_role('button', name='Play on TV', exact=True).click()
            screen_code = page.get_by_label('TV code', exact=True)
            expect(screen_code).to_have_attribute('name', 'screenCode')
            screen_code.fill(digits)
            code.fill(executive_code)
            page.get_by_role('button', name='Start TV', exact=True).click()
            tv.bring_to_front()
            wait(tv, moving, timeout=20000)
            # A saved display can restart and resume without another phone interaction.
            tv.reload()
            wait(tv, moving, timeout=20000)
            close_preview = tv.get_by_role('button', name='Close preview', exact=True)
            resume = tv.get_by_role('button', name='Resume', exact=True)
            disconnect = tv.get_by_role('button', name='Disconnect', exact=True)
            close_preview.click()
            expect(resume).to_be_visible()
            expect(disconnect).to_be_visible()
            resume.click()
            wait(tv, moving, timeout=20000)
            close_preview.click()
            disconnect.click()
            wait(tv, has_screen_code, timeout=15000)
            expect(tv.locator('[data-screen-code]')).to_be_visible()
            expect(tv.locator('dialog[open]')).to_have_count(0)
            expect(resume).not_to_be_visible()
            expect(disconnect).not_to_be_visible()
            passed('The display plays after reload, resumes after closing and returns to a six-digit code after Disconnect')
            page.bring_to_front()
            expect(page.locator('#app')).to_contain_text('Sent to TV')
            expect(page.locator('.feed-preview')).to_have_count(0)
            assert phone.request.get(BASE + '/api/session').status == 401
            venue = owner.request.get(BASE + '/api/venue', headers={'X-Venue-Id': venue_id})
            assert venue.ok and venue.json()['tvs'] == []
            page.get_by_role('button', name='Done', exact=True).click()
            expect(page).to_have_url(BASE + '/#watch')
            expect(screen_code).not_to_be_visible()
            expect(code).to_be_visible()
            expect(code).to_have_value('')
            expect(play).to_be_enabled()
            expect(play).to_be_visible()
        finally:
            tv.close()
        passed('Play on TV starts video on the temporary display without adding a venue screen and Done resets the phone')
        page.bring_to_front()
        page.get_by_role('button', name='Play on TV', exact=True).click()
        with phone.expect_page() as opened:
            page.get_by_role('link', name='Open test screen').click()
        test_screen = opened.value
        try:
            wait(test_screen, has_screen_code, timeout=15000)
            digits = ''.join(test_screen.locator('[data-screen-code]').inner_text().split())
            page.bring_to_front()
            expect(screen_code).to_have_value(digits)
            expect(code).to_have_value('')
            page.goto(BASE + '/#watch=' + digits)
            expect(page).to_have_url(BASE + '/#watch')
            expect(screen_code).to_have_value(digits)
            expect(code).to_have_value('')
            page.get_by_role('button', name='Play here instead').click()
            expect(play).to_be_visible()
        finally:
            test_screen.close()
        passed('Opening a test display and scanning a TV link both prefill only the six digits on the same watch page')
        assert phone.request.get(BASE + '/api/session').status == 401
        phone.remove_listener('request', record_admin_request)
        assert not admin_requests
        passed('The watch-only code plays video without signing in or calling admin tools and clears when the preview closes')

        admin.click()
        form = page.locator('form#auth-form[data-watch-login][data-form="auth"]')
        expect(form).to_be_visible()
        expect(page.locator('#app a[href], [data-action="auth-switch"], [data-form="pair"], .feed-preview')).to_have_count(0)
        email = form.get_by_label('Email', exact=True)
        password = form.get_by_label('Password', exact=True)
        show = form.get_by_role('button', name='Show password', exact=True)
        submit = form.get_by_role('button', name='Sign in & play', exact=True)
        expect(email).to_have_attribute('name', 'email')
        expect(email).to_have_attribute('autocomplete', 'username')
        expect(password).to_have_attribute('name', 'password')
        expect(password).to_have_attribute('autocomplete', 'current-password')
        expect(password).to_have_attribute('type', 'password')
        expect(form.locator('.form-error[role="alert"]')).to_have_count(1)
        for width, height in ((320, 568), (390, 844)):
            page.set_viewport_size({'width': width, 'height': height})
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), width
            for control in (email, password, show, submit):
                expect(control).to_be_visible()
                box = control.bounding_box()
                assert box['x'] >= 0 and box['x'] + box['width'] <= width + 1, (width, box)
                assert box['y'] >= 0 and box['y'] + box['height'] <= height + 1, (height, box)
        email.fill(venue_email)
        password.fill('native-browser-test-password-2026')
        show.click()
        expect(password).to_have_attribute('type', 'text')
        form.get_by_role('button', name='Hide password', exact=True).click()
        expect(password).to_have_attribute('type', 'password')
        with page.expect_response('**/api/auth/login') as login:
            submit.click()
        assert login.value.ok
        wait(page, moving, timeout=15000)
        venue = phone.request.get(BASE + '/api/venue', headers={'X-Venue-Id': venue_id})
        assert venue.ok and venue.json()['tvs'] == []
        passed('The signed-out watch link fits two phone widths, toggles password visibility and opens moving video without adding a TV')
    finally:
        phone.close()

def connect_screen(page, name, number, code, channel='', scanned=False):
    form = page.locator('[data-screen-console] [data-form="pair"]')
    expect(form).to_be_visible()
    expect(page.locator('#dialog')).not_to_be_visible()
    pairing_code = form.locator('input[name="code"]')
    if scanned:
        expect(pairing_code).to_have_value(code)
        expect(page).to_have_url(BASE+'/')
    else:
        pairing_code.fill(code)
    screen_name = form.locator('input[name="name"]')
    expect(screen_name).to_have_value(f'TV {number}')
    screen_name.fill(name)
    choice = form.locator('select[name="channelId"]')
    if channel:
        choice.select_option(value=channel)
    else:
        expect(choice).to_have_value('')  # Keep the venue's saved rotation.
    group = form.locator('input[name="group"]')
    if not group.is_visible():
        form.locator('details').filter(has=page.locator('input[name="group"]')).locator('summary').click()
    group.fill('Bar TVs')
    with page.expect_response('**/api/tvs/claim') as claim:
        form.locator('button[type="submit"]').click()
    assert claim.value.status == 201, claim.value.text()
    tv_id = claim.value.json()['tvId']
    expect(form).not_to_be_visible(timeout=25000)
    expect(page.locator(f'[data-action="screen-select"][data-id="{tv_id}"]')).to_have_attribute('aria-pressed','true')
    return tv_id

report = {'checks': checks, 'errors': errors,
          'method': 'Real Chromium navigation/HTTP, native IndexedDB and service-worker caching, browser offline emulation, persistent-profile restart. Isolated demo media only.',
          'liveProvidersTested': False, 'physicalTvTested': False}
with tempfile.TemporaryDirectory(prefix='mixxpro-native-') as temp:
    directory = Path(temp)
    database = directory / 'qa.sqlite'
    profile = directory / 'player-profile'
    # Keep the disposable guest code in this test process and pass only its hash to the server.
    executive_code = ''.join(secrets.choice(string.ascii_uppercase) for _ in range(12))
    executive_hash = subprocess.check_output(
        ['node', '--input-type=module', '-e',
         "import {readFileSync} from 'node:fs'; import {passwordHash} from './apps/server/security.mjs'; "
         "process.stdout.write(await passwordHash(readFileSync(0,'utf8')));"],
        cwd=ROOT, input=executive_code, text=True)
    environment = {**os.environ, 'NODE_ENV': 'test', 'DEMO_MODE': 'true',
        'SIGNUPS_ENABLED': 'true', 'PORT': '3361', 'HOST': '127.0.0.1',
        'APP_ORIGIN': BASE, 'APP_SECRET': 'native-ci-only-not-a-live-secret-2026',
        'EXECUTIVE_WATCH_HASH': executive_hash,
        'EXECUTIVE_WATCH_UNTIL': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(time.time()+3600)),
        'DB_PATH': str(database), 'COMMISSION_BPS': '0'}
    # This fixture must never inherit a provider account or retail destination.
    for key in list(environment):
        if key.startswith(('BUNNY_', 'R2_', 'STRIPE_', 'COMMERCE_')):
            environment.pop(key)
    with (OUT / 'native-server.log').open('w') as log:
        process = subprocess.Popen(['node', '--experimental-sqlite', 'apps/server/main.mjs'],
            cwd=ROOT, env=environment, stdout=log, stderr=subprocess.STDOUT)
        try:
            for attempt in range(60):
                try:
                    with urllib.request.urlopen(BASE + '/api/config', timeout=1) as response:
                        assert json.load(response)['demo'] is True
                    break
                except (OSError, ValueError):
                    if process.poll() is not None:
                        raise RuntimeError('Isolated test server exited; see native-server.log')
                    time.sleep(.2)
            else:
                raise RuntimeError('Isolated test server did not start')
            with sync_playwright() as p:
                browser = p.chromium.launch(**BROWSER, headless=True, args=['--no-sandbox'])
                owner = browser.new_context(viewport={'width': 1440, 'height': 1120})
                page = owner.new_page()
                page.on('pageerror', lambda error: errors.append(str(error)))
                player_context = None
                player = None
                player2_context = None
                player2 = None
                try:
                    page.goto(BASE)
                    expect(page.get_by_role('heading', name='Venue sign in', exact=True)).to_be_visible()
                    expect(page.locator('input[name="name"]')).to_have_count(0)
                    for width, height in ((320,568),(375,667),(390,844),(430,932)):
                        page.set_viewport_size({'width':width,'height':height})
                        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
                        for label, href in [('Join a live event','/play'),('Pair a screen','/player/'),('MIXX access','https://bourbongames.com/access')]:
                            link=page.locator('.access-links').get_by_role('link',name=label,exact=True)
                            expect(link).to_have_attribute('href',href)
                            assert link.bounding_box()['height']>=44
                    page.get_by_role('link',name='Join a live event',exact=True).click()
                    expect(page.get_by_label('Live event code',exact=True)).to_be_visible()
                    expect(page.get_by_role('link',name='Venue sign in',exact=True)).to_have_attribute('href','/')
                    page.get_by_role('link',name='Venue sign in',exact=True).click()
                    expect(page.get_by_role('heading',name='Venue sign in',exact=True)).to_be_visible()
                    passed('WAVE opens at Venue sign in and clearly routes event guests, screen pairing and MIXX access at four phone widths')
                    page.set_viewport_size({'width':1440,'height':1120})
                    page.get_by_role('button', name='Create a venue', exact=True).click()
                    page.locator('input[name="name"]').fill('Jordan')
                    page.locator('input[name="venueName"]').fill('Oak & Ember QA')
                    venue_email='native-' + uuid.uuid4().hex[:10] + '@example.test'
                    page.locator('input[name="email"]').fill(venue_email)
                    page.locator('input[name="password"]').fill('native-browser-test-password-2026')
                    page.locator('[data-form="auth"] button[type=submit]').click()
                    expect(page.get_by_role('heading', name='Screens', exact=True)).to_be_visible()
                    page.locator('.nav-footer [data-action="logout"]').click()
                    expect(page.get_by_role('heading',name='Venue sign in',exact=True)).to_be_visible()
                    expect(page.locator('input[name="name"]')).to_have_count(0)
                    page.goto(BASE + '/#pair=001234')
                    expect(page.locator('.auth-form')).to_contain_text('Your TV code is ready')
                    expect(page).to_have_url(BASE+'/')
                    page.get_by_label('Venue account email',exact=True).fill(venue_email)
                    page.get_by_label('Venue account password',exact=True).fill('native-browser-test-password-2026')
                    page.get_by_role('button',name='Sign in to venue',exact=True).click()
                    expect(page.get_by_role('heading',name='Screens',exact=True)).to_be_visible()
                    expect(page.locator('[data-form="pair"] input[name="code"]')).to_have_value('001234')
                    passed('A scanned code survives sign-in without automatically claiming a screen')
                    passed('Creating a venue remains explicit and Sign out returns to the existing-account sign-in form')
                    for primary in ['home','mixx','games']:
                        expect(page.locator(f'[data-page="{primary}"]').first).to_be_visible()
                    assert page.locator('[data-stream-settings]').count() == 1
                    assert page.locator('[data-page="billing"],[data-page="themes"],[data-go="themes"]').count() == 0
                    for secondary in ['tvs','revenue']:
                        expect(page.locator(f'nav [data-stream-settings] [data-page="{secondary}"]')).to_have_count(1)
                    passed('Venue shell exposes Screens, Content and Live events; management and reports remain in Settings')
                    session = owner.request.get(BASE + '/api/session').json()
                    venue_id = session['venues'][0]['id']
                    headers = {'X-Venue-Id': venue_id, 'X-CSRF-Token': session['csrf']}
                    passed('Browser signup creates a real server session and venue')
                    # Operator fixture setup in this disposable DB only, not a public promotion API.
                    with sqlite3.connect(database) as connection:
                        connection.execute("UPDATE users SET platform_role='admin' WHERE id=?", (session['user']['id'],))
                    response = owner.request.post(BASE + '/api/admin/demo-content', headers=headers, data={})
                    assert response.status == 201, response.text()

                    # A real preview should show moving frames on one device and
                    # use the same read-only feed as the curator, never a TV seat.
                    expect(page.locator('[data-action="play-here"]')).to_have_count(0)
                    moving="document.querySelector('.feed-preview video')?.currentTime > .2 && !document.querySelector('.feed-preview video').paused"
                    watch_sign_in(browser, owner, venue_email, venue_id, moving, executive_code)
                    page.set_viewport_size({'width':390,'height':844})
                    page.reload()
                    launch=page.get_by_role('button',name='Play here',exact=True)
                    expect(launch).to_be_visible()
                    page.locator('[data-form="pair"] select[name="channelId"]').select_option('bourbon')
                    with page.expect_response(lambda r:r.url.endswith('/api/admin/environments/preview')) as preview:
                        launch.click()
                    assert preview.value.ok
                    assert preview.value.json()['mix']['worlds']=={'bourbon':'normal'}
                    wait(page,moving,timeout=10000)
                    page.get_by_role('button',name='Close preview').click()
                    expect(page.locator('dialog.feed-preview')).to_have_count(0)
                    expect(page.locator('[data-form="pair"] select[name="channelId"]')).to_have_value('bourbon')
                    page.goto(BASE+'/#watch')
                    wait(page,moving,timeout=10000)
                    assert page.locator('.feed-preview video').evaluate('(v)=>v.muted && v.playsInline')
                    page.locator('.feed-preview video').evaluate('(v)=>{v.dataset.started="yes";v.addEventListener("ended",()=>v.dataset.started="advanced");v.currentTime=v.duration-.15;}')
                    wait(page,"document.querySelector('.feed-preview video')?.dataset.started==='advanced'",timeout=10000)
                    wait(page,moving,timeout=10000)
                    page.keyboard.press('Escape')
                    expect(page.locator('dialog.feed-preview')).to_have_count(0)
                    expect(page).to_have_url(BASE+'/')
                    assert owner.request.get(BASE+'/api/venue', headers=headers).json()['tvs']==[]
                    passed('Play here and the direct watch link play video, advance to another clip and return to setup without pairing any TVs')
                    page.set_viewport_size({'width':1440,'height':1120})

                    # Preserve an existing venue look while the UI only edits programming.
                    response = owner.request.patch(BASE + '/api/venue', headers=headers, data={'theme':'speakeasy'})
                    assert response.status == 200, response.text()
                    page.reload()
                    expect(page.get_by_role('heading', name='Screens', exact=True)).to_be_visible()
                    nav(page, 'mixx')
                    page.locator('[data-mode="blend"]').click()
                    page.locator('[data-action="world"][data-id="bourbon"]').click()
                    page.locator('[data-action="world"][data-id="travel"]').click()
                    page.locator('[data-action="weight"][data-world="golf"][data-weight="more"]').click()
                    with page.expect_response(lambda r: r.url.endswith('/api/venue') and r.request.method == 'PATCH'):
                        page.locator('[data-action="save-mix"]').click()
                    saved = owner.request.get(BASE + '/api/venue', headers=headers).json()
                    assert saved['venue']['mix']['worlds'] == {'golf': 'more', 'bourbon': 'normal', 'travel': 'normal'}
                    assert saved['venue']['theme'] == 'speakeasy'
                    passed('Saving a weighted MIXX preserves the existing venue theme without an appearance setup step')

                    player_context = p.chromium.launch_persistent_context(str(profile), **BROWSER, headless=True,
                        viewport={'width': 1440, 'height': 900}, args=['--no-sandbox','--autoplay-policy=user-gesture-required'])
                    player = player_context.pages[0]
                    player.on('pageerror', lambda error: errors.append(str(error)))
                    player.goto(BASE + '/player/')
                    wait(player, "/^\\d{6}$/.test(document.getElementById('pair-code').textContent)")
                    code = player.locator('#pair-code').inner_text()
                    nav(page, 'mixx')
                    page.locator('[data-action="weight"][data-world="golf"][data-weight="normal"]').click()
                    page.locator('[data-action="apply-mix"]').click()
                    main_id = connect_screen(page, 'Main Bar', 1, code)
                    expect(page.get_by_role('heading', name='Screens', exact=True)).to_be_visible()
                    wait(player, "document.getElementById('video').currentTime>.2&&!document.getElementById('video').paused", timeout=25000)
                    expect(page.locator('.console-monitor .playback-state')).to_contain_text('Playing',timeout=20000)
                    wait(player, "async()=>{const {all}=await import('/player/offline.mjs');return (await all('media')).some(m=>m.blob instanceof Blob&&m.blob.size>0);}", timeout=20000)
                    player.evaluate('navigator.serviceWorker.ready')
                    wait(player, 'navigator.serviceWorker.controller !== null')
                    passed('Six-digit UI pairing starts actual MP4 playback and native IndexedDB Blob caching')
                    saved = owner.request.get(BASE+'/api/venue',headers=headers).json()
                    assert saved['venue']['mix']['worlds']['golf']=='normal'
                    assert saved['venue']['theme']=='speakeasy'
                    nav(page,'home')
                    for _ in range(40):
                        telemetry=owner.request.get(BASE+'/api/venue',headers=headers).json()
                        main_screen=next(tv for tv in telemetry['tvs'] if tv['name']=='Main Bar')
                        if main_screen['online'] and main_screen['playing']:
                            break
                        time.sleep(.25)
                    assert main_screen['id']==main_id and main_screen['online'] and main_screen['playing'], main_screen
                    assert main_screen['programming']['mix']['worlds']==saved['venue']['mix']['worlds']
                    with page.expect_response(lambda r: r.url.endswith('/api/venue') and r.request.method=='GET') as refreshed:
                        page.locator('[data-action="refresh-venue"]').click()
                    fresh_screen=next(tv for tv in refreshed.value.json()['tvs'] if tv['id']==main_screen['id'])
                    expect(page.locator(f'[data-action="screen-select"][data-id="{main_screen["id"]}"]')).to_have_attribute('aria-pressed','true')
                    expect(page.locator('.console-monitor .playback-state')).to_contain_text('Playing',timeout=20000)
                    expect(page.locator('.console-monitor > h3')).to_have_text(fresh_screen['current_title'])
                    page.screenshot(path=str(OUT/'pilot-playing-home-desktop.png'),full_page=True)
                    nav(page,'tvs')
                    passed('Save & pair returns to Screens with the selected player and actual heartbeat-reported playback')
                    assert player.locator('.player-sound').count() == 0
                    expect(player.locator('#sound-activate')).to_be_hidden()
                    passed('Normal playback has no persistent sound-control strip')
                    commerce_invitation_checks(player,OUT,passed,wait)

                    # Pair a second real player so remote targeting can prove isolation and group/all behavior.
                    profile2 = directory / 'player-profile-2'
                    player2_context = p.chromium.launch_persistent_context(str(profile2), **BROWSER, headless=True,
                        viewport={'width': 1280, 'height': 800}, args=['--no-sandbox','--autoplay-policy=user-gesture-required'])
                    player2 = player2_context.pages[0]
                    player2.on('pageerror', lambda error: errors.append(str(error)))
                    player2.goto(BASE + '/player/')
                    wait(player2, "/^\\d{6}$/.test(document.getElementById('pair-code').textContent)")
                    code2 = player2.locator('#pair-code').inner_text()
                    page.locator('[data-action="pair"]').first.click()
                    expect(page.locator('[data-screen-console] [data-form="pair"]')).to_be_visible()
                    expect(page.locator('#dialog')).not_to_be_visible()
                    # Open the scan destination in a fresh document with the operator's session.
                    page.goto('about:blank')
                    page.set_viewport_size({'width':390,'height':844})
                    page.goto(BASE + '/#pair=' + code2)
                    patio_id = connect_screen(page, 'Patio', 2, code2, channel='food', scanned=True)
                    wait(player2, "document.getElementById('video').currentTime>.2&&!document.getElementById('video').paused", timeout=25000)
                    expect(page.get_by_role('heading', name='Screens', exact=True)).to_be_visible()
                    expect(page.locator('.console-monitor .playback-state')).to_contain_text('Playing',timeout=20000)
                    expect(page.locator('.console-monitor > h3')).to_contain_text('Food',timeout=20000)
                    after = owner.request.get(BASE+'/api/venue',headers=headers).json()
                    screens = {tv['id']:tv for tv in after['tvs']}
                    assert set(screens)=={main_id, patio_id}
                    assert screens[patio_id]['programming']['mix']['worlds']=={'food':'normal'}
                    assert screens[main_id]['programming']['mix']==main_screen['programming']['mix']
                    assert after['venue']['mix']==saved['venue']['mix']
                    passed('The phone scan link prefills the TV code, clears the fragment and plays Food on Patio while Main Bar keeps the venue rotation')
                    page.set_viewport_size({'width':1440,'height':1120})
                    console_checks(owner, page, player, player2, BASE, headers, OUT, passed, nav, wait)
                    nav(page,'tvs')

                    # Selected TV remote: volume changes the actual HTMLMediaElement and does not touch the other TV.
                    page.locator('[data-action="tv-remote"]').filter(has=page.locator('xpath=..')).first if False else None
                    cards = page.locator('.tv-card')
                    main_card = cards.filter(has_text='Main Bar')
                    main_card.locator('[data-action="tv-remote"]').click()
                    dialog = page.locator('#dialog')
                    dialog.locator('[data-player-volume]').fill('35')
                    dialog.locator('[data-action="audio-volume"]').click()
                    wait(player, "Math.abs(document.getElementById('video').volume-.35)<.001", timeout=12000)
                    expect(dialog.locator('[data-audio-status]')).to_contain_text('Applied')
                    assert abs(player2.locator('#video').evaluate('(v)=>v.volume') - .7) < .001
                    page.screenshot(path=str(OUT / 'native-remote-audio-desktop.png'), full_page=True)
                    passed('Selected-TV Player Volume changes actual video.volume without changing another TV')

                    dialog.locator('[data-action="audio-mute"][data-muted="true"]').click()
                    wait(player, "document.getElementById('video').muted", timeout=12000)
                    expect(dialog.locator('[data-audio-status]')).to_contain_text('Applied')
                    dialog.locator('[data-action="audio-mute"][data-muted="false"]').click()
                    # A browser may require local activation before allowing audible autoplay.
                    wait(player, "document.getElementById('sound-activate').classList.contains('hidden')===false || document.getElementById('video').muted===false", timeout=12000)
                    if player.locator('#sound-activate').is_visible():
                        expect(dialog.locator('[data-audio-status]')).to_contain_text('Blocked')
                        player.locator('#sound-activate').click()
                        wait(player, "!document.getElementById('video').muted&&!document.getElementById('video').paused", timeout=12000)
                        # Local TV activation leaves the owner's remote dialog open.
                        dialog.locator('[data-action="audio-mute"][data-muted="false"]').click()
                    wait(player, "!document.getElementById('video').muted", timeout=12000)
                    expect(dialog.locator('[data-audio-status]')).to_contain_text('Applied')
                    assert abs(player.locator('#video').evaluate('(v)=>v.volume') - .35) < .001
                    passed('Mute/unmute changes actual video.muted and preserves Player Volume, with truthful browser-blocked status')

                    # Group selection targets both authorized Bar TVs.
                    page.locator('#dialog').get_by_label('Close dialog').click()
                    page.get_by_role('button', name='Bar TVs').click()
                    audio = page.locator('.player-audio-remote').first
                    audio.locator('[data-player-volume]').fill('55')
                    audio.locator('[data-action="audio-volume"]').click()
                    wait(player, "Math.abs(document.getElementById('video').volume-.55)<.001", timeout=12000)
                    wait(player2, "Math.abs(document.getElementById('video').volume-.55)<.001", timeout=12000)
                    expect(audio.locator('[data-audio-status]')).to_contain_text('Applied')
                    passed('Group Player Volume affects both authorized group members')

                    # Individual Patio change must not restore/change Main Bar.
                    page.locator('.tv-card').filter(has_text='Patio').locator('[data-action="tv-remote"]').click()
                    dialog = page.locator('#dialog')
                    dialog.locator('[data-player-volume]').fill('80')
                    dialog.locator('[data-action="audio-volume"]').click()
                    wait(player2, "Math.abs(document.getElementById('video').volume-.8)<.001", timeout=12000)
                    assert abs(player.locator('#video').evaluate('(v)=>v.volume') - .55) < .001
                    page.locator('#dialog').get_by_label('Close dialog').click()

                    # All-TV scope mutes both; volume survives track changes.
                    page.locator('#all-tvs').check()
                    audio = page.locator('.player-audio-remote').first
                    audio.locator('[data-action="audio-mute"][data-muted="true"]').click()
                    wait(player, "document.getElementById('video').muted", timeout=12000)
                    wait(player2, "document.getElementById('video').muted", timeout=12000)
                    page.locator('.tv-card').filter(has_text='Main Bar').locator('[data-action="tv-remote"]').click()
                    page.locator('#dialog [data-action="quick-command"][data-kind="next"]').click()
                    player.wait_for_timeout(1500)
                    assert abs(player.locator('#video').evaluate('(v)=>v.volume') - .55) < .001
                    assert player.locator('#video').evaluate('(v)=>v.muted')
                    passed('All-TV mute applies to authorized TVs and audio settings survive track changes')

                    page.locator('[data-action="tv-remote"]').first.click()
                    page.locator('[data-action="quick-command"][data-kind="pause"]').click()
                    wait(player, "document.getElementById('video').paused", timeout=12000)
                    expect(player.locator('#overlay-title')).to_have_text('Paused from your venue remote.')
                    page.locator('[data-action="tv-remote"]').first.click()
                    page.locator('[data-action="quick-command"][data-kind="play"]').click()
                    wait(player, "!document.getElementById('video').paused", timeout=12000)
                    passed('Cloud pause and play control the native video element')
                    # Drop exactly one device ACK to simulate a completed remote action
                    # whose acknowledgment was lost on the network.
                    tvs = owner.request.get(BASE + '/api/venue', headers=headers).json()['tvs']
                    main_tv_id = next(tv['id'] for tv in tvs if tv['name'] == 'Main Bar')
                    public_discovery_checks(
                        browser, owner, BASE, headers, database, main_tv_id,
                        OUT, passed, errors)
                    player.evaluate("""() => {
                        const realFetch=window.fetch.bind(window);
                        let dropped=false;
                        window.fetch=(resource, options) => {
                          if(!dropped && String(resource).endsWith('/api/player/ack') && options?.method==='POST'){
                            dropped=true;window.__ackTestDropped=true;
                            return Promise.reject(new TypeError('Simulated lost command acknowledgment'));
                          }
                          return realFetch(resource, options);
                        };
                    }""")
                    command_response = owner.request.post(BASE + '/api/commands', headers=headers,
                        data={'kind':'volume','ids':[main_tv_id],'volume':63})
                    assert command_response.status == 200, command_response.text()
                    command_id = command_response.json()['commands'][0]['id']
                    wait(player, "Math.abs(document.getElementById('video').volume-.63)<.001", timeout=12000)
                    wait(player, "window.__ackTestDropped===true", timeout=12000)
                    wait(player, "async()=>{const {get}=await import('/player/offline.mjs');return (await get('kv','pendingAck'))?.value?.id==="+str(command_id)+";}", timeout=12000)
                    result = None
                    for _ in range(45):
                        result = owner.request.get(BASE + '/api/commands/status?ids=' + str(command_id), headers=headers).json()['commands'][0]
                        if result['status'] == 'applied':
                            break
                        time.sleep(.5)
                    assert result['status'] == 'applied', result
                    assert result['detail'] == 'Player Volume 63%', result
                    wait(player, "async()=>{const {get}=await import('/player/offline.mjs');return !(await get('kv','pendingAck'));}", timeout=12000)
                    restore = owner.request.post(BASE + '/api/commands', headers=headers,
                        data={'kind':'volume','ids':[main_tv_id],'volume':55})
                    assert restore.status == 200, restore.text()
                    wait(player, "Math.abs(document.getElementById('video').volume-.55)<.001", timeout=12000)
                    passed('Lost remote acknowledgment is retried without downgrading the applied result')
                    player.screenshot(path=str(OUT / 'native-player.png'))
                    player.screenshot(path=str(OUT / 'native-player-audio.png'))
                    credential = player.evaluate("async()=>{const {get}=await import('/player/offline.mjs');return (await get('kv','credential')).value;}")
                    assert credential
                    player_context.set_offline(True)
                    player.wait_for_timeout(12500)
                    assert player.locator('#video').evaluate('(v)=>!v.paused&&v.readyState>=2')
                    queued = records(player, 'events')
                    assert queued > 0
                    passed('Downloaded media continues offline and telemetry persists in real IndexedDB')
                    player_context.close()
                    player_context = p.chromium.launch_persistent_context(str(profile), **BROWSER, headless=True,
                        viewport={'width': 1440, 'height': 900}, offline=True, args=['--no-sandbox'])
                    player = player_context.pages[0]
                    player.on('pageerror', lambda error: errors.append(str(error)))
                    player.goto(BASE + '/player/', wait_until='domcontentloaded')
                    wait(player, "document.getElementById('video').currentTime>.2&&!document.getElementById('video').paused", timeout=20000)
                    restored = player.evaluate("async()=>{const {get}=await import('/player/offline.mjs');return (await get('kv','credential')).value;}")
                    assert restored == credential
                    assert records(player, 'media') > 0
                    assert records(player, 'events') >= queued
                    assert abs(player.locator('#video').evaluate('(v)=>v.volume') - .55) < .001
                    assert player.locator('#video').evaluate('(v)=>v.muted')
                    passed('A persistent browser profile restarts offline with pairing, cache, outbox and audio preferences intact')
                    player_context.set_offline(False)
                    wait(player, "async()=>{const {all}=await import('/player/offline.mjs');return (await all('events')).length===0;}", timeout=20000)
                    saved = owner.request.get(BASE + '/api/venue', headers=headers).json()
                    assert saved['metrics']['seconds'] > 0
                    assert saved['metrics']['dwell'] is None
                    passed('Reconnection drains the outbox into device-reported playback analytics, not human dwell')

                    curator_checks(owner,player,BASE,headers,OUT,passed,nav,wait)
                    environment_checks(owner,page,player,player2,player_context,BASE,headers,OUT,passed,nav,wait)

                    game_checks(browser,owner,player,BASE,headers,database,OUT,passed,wait,errors,nav)
                    account_game_checks(browser,owner,player,BASE,headers,database,OUT,passed,wait,errors,nav)

                    billboard_checks(browser,owner,page,player,player2,BASE,headers,database,OUT,passed,nav,wait,errors)
                    long_copy_checks(browser,owner,BASE,headers,OUT,passed,nav,errors)

                    screen_checks(owner,page,player,BASE,headers,OUT,passed)
                    nav(page, 'home')
                    page.screenshot(path=str(OUT / 'native-home-desktop.png'), full_page=True)
                    page.set_viewport_size({'width': 390, 'height': 844})
                    for view in ['home', 'mixx', 'tvs', 'schedule', 'commerce', 'revenue']:
                        nav(page, view)
                        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'), view + ' overflows'
                        if view == 'mixx':
                            page.screenshot(path=str(OUT / 'native-mixx-mobile.png'), full_page=True)
                        if view == 'tvs':
                            page.screenshot(path=str(OUT / 'native-remote-audio-mobile.png'), full_page=True)
                    passed('Six real venue pages have no horizontal overflow at 390px')

                    player_context.set_offline(True)
                    # Exercise the existing lease-expiry guard using a disposable fixture lease.
                    player.evaluate("async()=>{const {get,put}=await import('/player/offline.mjs');const saved=await get('kv','manifest');saved.value.expiresAt=Date.now()-60000;await put('kv',saved);}")
                    player.reload(wait_until='domcontentloaded')
                    expect(player.locator('#overlay-title')).to_have_text('Reconnect to refresh your MIXX.', timeout=12000)
                    assert player.locator('#video').evaluate('(v)=>v.paused')
                    passed('An expired persisted playback lease stops offline video after reload')
                    assert not errors, errors
                    passed('No uncaught JavaScript errors during the native acceptance flow')
                    report['passed'] = True
                except BaseException as error:
                    report['passed'] = False
                    report['failure'] = str(error)
                    try:
                        page.screenshot(path=str(OUT / 'native-owner-failure.png'), full_page=True)
                        if player:
                            player.screenshot(path=str(OUT / 'native-player-failure.png'), full_page=True)
                    except Exception:
                        pass
                    raise
                finally:
                    if player2_context:
                        player2_context.close()
                    if player_context:
                        player_context.close()
                    browser.close()
        finally:
            process.terminate()
            try:
                process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                process.kill()
            report['count'] = len(checks)
            (OUT / 'native-browser-report.json').write_text(json.dumps(report, indent=2))
