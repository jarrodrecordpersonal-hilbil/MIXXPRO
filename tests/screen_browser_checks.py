"""Native UI acceptance against the existing isolated native-browser fixture."""
from pathlib import Path
import colorsys
import re
import time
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
    page.goto(base + '/screens')
    expect(page).to_have_title('MIXX MEASURE · Screen activity')
    expect(page.get_by_role('link', name='MIXX MEASURE', exact=True)).to_be_visible()
    expect(page.get_by_role('heading', name='Every screen has a story.')).to_be_visible()
    expect(page.get_by_role('button', name='Whole network', exact=True)).to_be_visible()
    page.get_by_role('button', name='My venue', exact=True).click()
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
        r=owner.request.get(base+'/api/screen-activity?city=Springfield',headers=headers)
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
    with page.expect_download() as download_info:
        page.get_by_role('button',name='Export this page · CSV').click()
    assert download_info.value.suggested_filename.startswith('MIXX MEASURE-screen-activity-page-')
    path=download_info.value.path()
    csv=Path(path).read_text()
    assert 'Reported seconds' in csv and 'Springfield' in csv and 'Main Bar' in csv
    assert '100 Demo Clubhouse Road' not in csv
    page.screenshot(path=str(output/'mixx-measure-desktop.png'),full_page=True)
    passed('Native MIXX MEASURE UI saves venue location, filters actual playback, and exports a labelled CSV page')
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
    expect(page.locator('nav [data-screen-activity]')).to_have_text('MIXX MEASURE')
