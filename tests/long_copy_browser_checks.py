"""Read-only rendered-contract stress cases on the disposable native server.

Names are deliberately 100 characters (including an uninterrupted token),
above today's 80-character venue-input limit. No fixture is written to the DB.
Vertical scrolling is allowed; each primary action must fit and be uncovered
when scrolled into view. These cases do not test a live Map destination.
"""
import copy
import json
import time
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect
from public_discovery_browser_checks import assert_tappable


PHONE_SIZES = ((320, 568), (375, 667), (390, 844), (430, 932))
VENUE_NAMES = {
    'words': ('Oak and Ember Neighborhood Tasting Room ' * 3)[:100],
    'token': 'V' * 100,
}


def assert_no_overflow(page, label, width):
    bounds = page.evaluate('''() => ({
        document: document.documentElement.scrollWidth, viewport: innerWidth
    })''')
    assert bounds['viewport'] == width, (label, bounds)
    assert bounds['document'] <= bounds['viewport'], (label, bounds)


def scroll_to_action(action):
    # Minimal scrolling can leave a fractional pixel beyond the viewport edge.
    # Center the action, then keep the shared containment/hit test strict.
    action.evaluate("el => el.scrollIntoView({block:'center', inline:'nearest', behavior:'instant'})")


def long_copy_checks(browser, owner, base, headers, out, passed, nav, errors):
    assert urlsplit(base).hostname in ('127.0.0.1', 'localhost', '::1')
    assert owner.request.get(base + '/api/config').json()['demo'] is True
    session = owner.request.get(base + '/api/session').json()
    venue = owner.request.get(base + '/api/venue', headers=headers).json()
    settings = owner.request.get(base + '/api/billboards', headers=headers).json()
    screen_id = venue['tvs'][0]['id']
    screen_name, group_name = 'Screen ' + 'S' * 73, 'Group ' + 'G' * 74
    draft_title, published_title = 'Draft ' + 'D' * 64, 'Saved ' + 'P' * 64
    draft_message, published_message = 'Draft ' + 'd' * 154, 'Saved ' + 'p' * 154

    def map_url(target):
        prefix = 'https://mixxmap.com/?layout='
        suffix = '#area=layout-area&' + target + '=layout-destination'
        return prefix + 'L' * (1800 - len(prefix) - len(suffix)) + suffix

    draft_url, published_url = map_url('place'), map_url('challenge')
    assert all(len(value) == 100 for value in VENUE_NAMES.values())
    assert len(screen_name) == len(group_name) == 80
    assert len(draft_title) == len(published_title) == 70
    assert len(draft_message) == len(published_message) == 160
    assert len(draft_url) == len(published_url) == 1800
    fixture = {'name': VENUE_NAMES['words'], 'ended': False}
    writes, remote_requests = [], []

    def reply(route):
        request, path = route.request, urlsplit(route.request.url).path
        if request.method != 'GET':
            writes.append(request.method + ' ' + path)
            route.abort()
            return
        stamp = int(time.time() * 1000)
        if path == '/api/session':
            payload = copy.deepcopy(session)
            payload['venues'] = [v for v in payload['venues'] if v['id'] == headers['X-Venue-Id']]
            payload['venues'][0]['name'] = fixture['name']
        elif path == '/api/venue':
            payload = copy.deepcopy(venue)
            payload['venue']['name'] = fixture['name']
            payload['tvs'][0]['name'] = screen_name
        elif path == '/api/billboards':
            payload = copy.deepcopy(settings)
            payload.update(venueName=fixture['name'], canEdit=True,
                screens=[{'id': screen_id, 'name': screen_name}], groups=[group_name],
                templates=[], legacyPromotions=[])
            payload['billboards'] = [{
                'id': 'layout-billboard', 'revision': 2, 'publishedRevision': 1,
                'title': draft_title, 'description': draft_message, 'qrUrl': draft_url,
                'templateId': '', 'target': {'type': 'screen', 'tvId': screen_id},
                **payload['defaults'], 'status': 'published',
                'published': {'title': published_title, 'description': published_message,
                    'qrUrl': published_url, 'target': {'type': 'group', 'groupName': group_name},
                    'startsAt': stamp - 60000, 'endsAt': stamp + 3600000},
            }]
        elif path == '/api/public/link/layout-venue':
            payload = {'venueName': fixture['name'], 'shopReady': False, 'serverTime': stamp,
                'discovery': {'type': 'map-challenge', 'url': published_url,
                    'headline': published_title, 'description': published_message,
                    'expiresAt': stamp - 1 if fixture['ended'] else stamp + 15000}}
        elif path == '/api/public/games/LAYOUT':
            payload = {'serverTime': stamp, 'venue': {'id': 'layout-venue', 'name': fixture['name']},
                'event': {'code': 'LAYOUT', 'name': 'Layout fixture results',
                    'status': 'final', 'phase': 'complete', 'entries': [], 'matchups': [],
                    'outcomes': [], 'judges': []},
                'participant': {'id': 'layout-player', 'display_name': 'Layout guest'},
                'predictions': [], 'standings': [], 'account': {'enabled': False},
                'continuation': {'type': 'map-challenge', 'url': published_url,
                    'headline': published_title, 'description': published_message,
                    'expiresAt': stamp + 15000}}
        else:
            route.continue_()
            return
        route.fulfill(status=200, content_type='application/json', body=json.dumps(payload))

    def reject_remote(route):
        remote_requests.append(route.request.url)
        route.abort()

    operator = browser.new_context(storage_state=owner.storage_state(),
        viewport={'width': 320, 'height': 568}, is_mobile=True, has_touch=True)
    guest = browser.new_context(viewport={'width': 320, 'height': 568},
        is_mobile=True, has_touch=True)
    for context in (operator, guest):
        context.route(base + '/api/**', reply)
        context.route('https://mixxmap.com/**', reject_remote)
    page, public = operator.new_page(), guest.new_page()
    page.on('pageerror', lambda error: errors.append('Long-copy operator: ' + str(error)))
    public.on('pageerror', lambda error: errors.append('Long-copy guest: ' + str(error)))
    try:
        for kind, name in VENUE_NAMES.items():
            fixture['name'] = name
            for width, height in PHONE_SIZES:
                page.set_viewport_size({'width': width, 'height': height})
                page.goto(base)
                expect(page.locator('[data-screen-console]')).to_be_visible()
                screen = page.locator(f'[data-action="screen-select"][data-id="{screen_id}"]')
                expect(screen.locator('strong')).to_have_text(screen_name)
                screen.click()
                assert_no_overflow(page, f'screen picker {kind}', width)
                play = page.locator('[data-action="screen-play"]')
                scroll_to_action(play)
                assert_tappable(play)
                nav(page, 'commerce')
                expect(page.locator('.bb-toolbar > p')).to_have_text(name)
                expect(page.locator('[name="title"]')).to_have_value(draft_title)
                page.locator('.bb-phone-preview > summary').click()
                for source, title, message, target in [
                    ('draft', draft_title, draft_message, screen_name),
                    ('published', published_title, published_message, group_name),
                ]:
                    page.locator(f'[data-bb-phone-source="{source}"]').click()
                    expect(page.locator('[data-bb-phone-target]')).to_contain_text(target)
                    for mode in ('qr', 'event', 'ended'):
                        page.locator(f'[data-bb-phone-view="{mode}"]').click()
                        expect(page.locator(f'[data-bb-phone-view="{mode}"]')).to_have_attribute('aria-pressed', 'true')
                        card = page.locator('[data-bb-phone-card]')
                        if mode != 'ended':
                            expect(card.locator('.bb-phone-headline')).to_have_text(title)
                            expect(card.locator('.bb-phone-copy').filter(has_text=message)).to_have_text(message)
                        assert_no_overflow(page, f'preview {kind}/{source}/{mode}', width)
                        assert card.evaluate('(el) => el.scrollWidth <= el.clientWidth')
                        cta = card.locator('.bb-phone-cta')
                        scroll_to_action(cta)
                        assert_tappable(cta)
                        assert card.locator('a,button,input').count() == 0
                        expect(page.locator('[name="title"]')).to_have_value(draft_title)
                        expect(page.locator('[name="qrUrl"]')).to_have_value(draft_url)
                save = page.locator('[data-bb-save]')
                scroll_to_action(save)
                assert_tappable(save)
                assert not writes and not remote_requests

                public.set_viewport_size({'width': width, 'height': height})
                for ended in (False, True):
                    fixture['ended'] = ended
                    public.goto(base + '/r/layout-venue')
                    expect(public.locator('#venue-name')).to_have_text(name)
                    link = public.locator('#discovery-link')
                    expect(link).to_have_attribute('href', 'https://mixxmap.com/' if ended else published_url)
                    if not ended:
                        expect(public.locator('#discovery-headline')).to_have_text(published_title)
                        expect(public.locator('#discovery-description')).to_have_text(published_message)
                    assert_no_overflow(public, f'public QR {kind}/{ended}', width)
                    scroll_to_action(link)
                    assert_tappable(link)
                public.goto(base + '/games/LAYOUT?v=layout-venue&t=' + screen_id)
                expect(public.locator('#venue-context')).to_have_text('Joining through ' + name)
                expect(public.locator('.game-continuation')).to_be_visible()
                expect(public.locator('[data-continuation-description]')).to_have_text(published_message)
                assert_no_overflow(public, f'game continuation {kind}', width)
                link = public.locator('[data-keep-exploring]')
                expect(link).to_have_attribute('href', published_url)
                scroll_to_action(link)
                assert_tappable(link)
                if kind == 'token' and width == 320:
                    public.screenshot(path=str(Path(out) / 'long-copy-game-320x568.png'), full_page=True)
        passed('100-character venue names and maximum screen, group, headline, message and URL copy fit 320/375/390/430px operator views and all six draft/published phone-preview combinations')
        passed('Long-copy public QR, ended invitation and game continuation stay horizontally contained with reachable, uncovered 44px primary actions at all four phone sizes')
        assert not writes and not remote_requests, (writes, remote_requests)
        passed('Long-copy rendered fixtures preserve draft values and make no mutation or live Map requests')
    except BaseException:
        for view, label in ((page, 'operator'), (public, 'guest')):
            try:
                view.screenshot(path=str(Path(out) / f'long-copy-{label}-failure.png'), full_page=True)
            except Exception:
                pass
        raise
    finally:
        operator.close()
        guest.close()
