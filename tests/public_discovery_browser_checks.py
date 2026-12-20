"""Public /r acceptance on the disposable native-browser server only.

The default browse flow uses real venue data and HTTP responses. Map navigation
is intercepted locally. Lease and shop cases are explicitly rendered-contract
fixtures; they do not exercise a live Map catalogue or merchant.
"""
import json
import re
import sqlite3
import time
import uuid
from pathlib import Path
from urllib.parse import quote, urlsplit

from playwright.sync_api import expect


BROWSE = {
    'type': 'map-browse',
    'url': 'https://mixxmap.com/',
    'label': 'Browse MIXX Map',
}


def assert_tappable(link):
    bounds = link.evaluate("""el => {
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(
            r.left + r.width / 2, r.top + r.height / 2);
        return {left:r.left, right:r.right, top:r.top, bottom:r.bottom,
            width:r.width, height:r.height, vw:innerWidth, vh:innerHeight,
            uncovered:!!hit && (hit === el || el.contains(hit))};
    }""")
    assert bounds['left'] >= 0 and bounds['right'] <= bounds['vw'], bounds
    assert bounds['top'] >= 0 and bounds['bottom'] <= bounds['vh'], bounds
    assert bounds['width'] >= 44 and bounds['height'] >= 44, bounds
    assert bounds['uncovered'], bounds


def public_discovery_checks(browser, owner, base, headers, database,
                            tv_id, out, passed, errors):
    assert urlsplit(base).hostname in ('127.0.0.1', 'localhost', '::1')
    assert owner.request.get(base + '/api/config').json()['demo'] is True
    out = Path(out)

    with sqlite3.connect(database) as db:
        venue = db.execute(
            'SELECT v.name,v.qr_code FROM venues v '
            'JOIN tvs t ON t.venue_id=v.id '
            'WHERE t.id=? AND v.id=? AND t.revoked=0',
            (tv_id, headers['X-Venue-Id']),
        ).fetchone()
    assert venue, 'The isolated fixture must contain the selected screen.'
    venue_name, code = venue
    public_url = base + '/r/' + quote(code, safe='')
    api_url = base + '/api/public/link/' + quote(code, safe='')

    def scan_count():
        with sqlite3.connect(database) as db:
            return db.execute('SELECT COUNT(*) FROM scans').fetchone()[0]

    before = scan_count()
    guest = browser.new_context(
        viewport={'width': 390, 'height': 844},
        is_mobile=True,
        has_touch=True,
    )
    page = guest.new_page()
    page.on('pageerror', lambda error: errors.append('Public discovery: ' + str(error)))
    scan_requests, map_requests = [], []
    expired_code = 'pd-expired-' + uuid.uuid4().hex[:12]
    expired_inserted = False

    def record_request(request):
        if urlsplit(request.url).path == '/api/public/scans':
            scan_requests.append(request)

    guest.on('request', record_request)

    def intercepted_map(route):
        map_requests.append(route.request)
        route.fulfill(
            status=200,
            content_type='text/html',
            body=(
                '<!doctype html><html><head><meta name="viewport" '
                'content="width=device-width,initial-scale=1">'
                '<link rel="icon" href="data:,"></head><body>'
                '<h1>Intercepted Map fixture</h1>'
                '<p>Local browser-test response. No live Map service was contacted.</p>'
                '</body></html>'
            ),
        )

    guest.route(
        re.compile(r'^https://(?:www\.)?mixxmap\.com(?:/|$)'),
        intercepted_map,
    )

    def assert_browse():
        expect(page.locator('#discovery-section')).to_be_visible()
        expect(page.locator('#discovery-link')).to_have_text(BROWSE['label'])
        expect(page.locator('#discovery-link')).to_have_attribute('href', BROWSE['url'])
        for selector in ['#discovery-headline', '#discovery-description', '#discovery-mode']:
            expect(page.locator(selector)).to_be_hidden()
            expect(page.locator(selector)).to_have_text('')
        assert page.locator('#discovery-link').evaluate('(el)=>el.tagName') == 'A'
        assert page.locator('#discovery-link').get_attribute('target') in (None, '', '_self')

    def follow_browse():
        assert len(guest.pages) == 1
        page.locator('#discovery-link').tap()
        expect(page).to_have_url(BROWSE['url'])
        expect(page.get_by_role('heading', name='Intercepted Map fixture')).to_be_visible()
        assert len(guest.pages) == 1, 'Map must open in the same tab.'
        assert not scan_requests
        assert scan_count() == before

    try:
        response = guest.request.get(api_url)
        assert response.status == 200, response.text()
        data = response.json()
        assert data['venueName'] == venue_name
        assert data['shopReady'] is False
        assert isinstance(data['serverTime'], (int, float))
        assert data['discovery'] == BROWSE
        assert 'set-cookie' not in response.headers
        assert scan_count() == before

        # A controlled failed lookup keeps CTAs closed; restoring the real
        # endpoint recovers without manually holding or reusing Route objects.
        failed_lookups = []
        def fail_lookup(route):
            failed_lookups.append(route.request.url)
            route.abort('failed')
        page.route(api_url, fail_lookup)
        page.goto(public_url)
        expect(page.locator('#error')).not_to_have_text('')
        expect(page.locator('#discovery-section')).to_be_hidden()
        expect(page.locator('#consent')).to_be_hidden()
        expect(page.locator('#retry-link')).to_have_text('Try again')
        expect(page.locator('#retry-link')).to_be_enabled()
        assert_tappable(page.locator('#retry-link'))
        document_origin = page.evaluate('performance.timeOrigin')
        attempts_before_wait = len(failed_lookups)
        assert attempts_before_wait > 0
        # Leave the failure active across a normal polling interval. Once the
        # page offers manual recovery, background polling must not take it away.
        page.wait_for_timeout(10500)
        expect(page.locator('#retry-link')).to_be_visible()
        expect(page.locator('#retry-link')).to_be_enabled()
        assert len(failed_lookups) == attempts_before_wait
        assert not scan_requests and scan_count() == before
        page.unroute(api_url, fail_lookup)
        with page.expect_response(lambda r: r.url == api_url and r.request.method == 'GET'):
            page.locator('#retry-link').tap()
        expect(page.locator('#discovery-link')).to_be_visible()
        expect(page.locator('#error')).to_have_text('')
        expect(page.locator('#retry-link')).to_be_hidden()
        expect(page.locator('#discovery-link')).to_be_focused()
        assert page.evaluate('performance.timeOrigin') == document_origin
        assert not scan_requests and scan_count() == before
        passed('A failed public lookup recovers through Try again in the same document without a scan write')

        for width, height in [(320, 568), (390, 844), (430, 932)]:
            page.set_viewport_size({'width': width, 'height': height})
            page.goto(public_url)
            expect(page.locator('h1#page-title')).to_have_text('Keep exploring.')
            expect(page.locator('#venue-name')).to_have_text(venue_name)
            expect(page.locator('#intro')).not_to_have_text('')
            assert_browse()
            expect(page.locator('#shop-section')).to_be_hidden()
            expect(page.locator('#consent')).to_be_hidden()
            expect(page.locator('#adult')).not_to_be_checked()
            expect(page.locator('#tracking')).not_to_be_checked()
            expect(page.locator('#error')).to_have_text('')
            page.evaluate('window.scrollTo(0, 0)')
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
            assert_tappable(page.locator('#discovery-link'))
            assert page.evaluate("""() =>
                parseFloat(getComputedStyle(document.querySelector('#venue-name')).fontSize)
                < parseFloat(getComputedStyle(document.querySelector('#page-title')).fontSize)
            """)
            page.screenshot(
                path=str(out / f'public-discovery-browse-{width}x{height}.png'),
                full_page=True,
            )

        assert not map_requests, 'The page must not contact Map before a guest follows the link.'
        follow_browse()
        assert len([r for r in map_requests if r.is_navigation_request()]) == 1
        assert not any(cookie['name'] == 'mixx_click' for cookie in guest.cookies())
        passed('Public venue QR offers a tappable Map link at three phone sizes, opens in the same tab without consent gating, and creates no scan from GET or Map navigation')

        # Create only an expired QR copy in this disposable DB; leave its source intact.
        with sqlite3.connect(database) as db:
            inserted = db.execute(
                'INSERT INTO qr_links '
                '(code,venue_id,tv_id,content_id,campaign_id,manifest_id,expires_at) '
                'SELECT ?,venue_id,tv_id,content_id,campaign_id,manifest_id,? '
                'FROM qr_links WHERE tv_id=? ORDER BY expires_at DESC LIMIT 1',
                (expired_code, int(time.time() * 1000) - 60000, tv_id),
            )
            expired_inserted = inserted.rowcount == 1
        assert expired_inserted, 'The real player must have issued a QR record.'

        for bad_code in ['pd-missing-' + uuid.uuid4().hex[:12], expired_code]:
            result = guest.request.get(base + '/api/public/link/' + bad_code)
            assert result.status == 404
            page.goto(base + '/r/' + bad_code)
            expect(page.locator('#error')).not_to_have_text('')
            expect(page.locator('#discovery-section')).to_be_hidden()
            expect(page.locator('#discovery-link')).to_be_hidden()
            expect(page.locator('#shop-section')).to_be_hidden()
            expect(page.locator('#consent')).to_be_hidden()
        assert not scan_requests and scan_count() == before
        passed('Missing and expired public QR links show an error without a venue discovery or shop CTA')

        # Rendered-contract fixtures below: no remote catalogue or merchant.
        def fixture_reply(route, discovery, shop_ready=False, server_time=None):
            payload = {
                **data,
                'venueName': 'Rendered contract fixture',
                'serverTime': int(time.time() * 1000) if server_time is None else server_time,
                'shopReady': shop_ready,
                'discovery': discovery,
            }
            route.fulfill(
                status=200,
                content_type='application/json',
                body=json.dumps(payload),
            )

        lease_code = 'pd-lease-render-fixture'
        lease_time = int(time.time() * 1000)
        leased = {
            'type': 'map-venue',
            'url': 'https://mixxmap.com/#area=fixture-area&place=fixture-venue',
            'headline': 'Rendered fixture: exact venue invitation',
            'description': 'Rendered fixture: a sample pairing and local challenge. <em>Practice only.</em>',
            'label': 'Explore this venue on MIXX Map',
            'expiresAt': lease_time + 5000,
        }
        guest.route(
            base + '/api/public/link/' + lease_code,
            lambda route: fixture_reply(route, leased, server_time=lease_time),
        )
        # Keep this clock isolated from the earlier real HTTP/retry checks.
        # Install before loading the application so no live timers are replaced.
        page.close()
        page = guest.new_page()
        page.on('pageerror', lambda error: errors.append('Public discovery: ' + str(error)))
        page.set_viewport_size({'width': 320, 'height': 568})
        page.clock.install(time=lease_time / 1000 - 1)
        page.clock.pause_at(lease_time / 1000)
        page.goto(base + '/r/' + lease_code)
        expect(page.locator('#discovery-link')).to_have_attribute('href', leased['url'])
        expect(page.locator('#discovery-headline')).to_have_text(leased['headline'])
        expect(page.locator('#discovery-description')).to_have_text(leased['description'])
        expect(page.locator('#discovery-mode')).to_have_text('EXPLORE THIS VENUE')
        assert page.locator('#discovery-description em').count() == 0
        expect(page.locator('#consent')).to_be_hidden()
        page.locator('#discovery-link').focus()
        before_expiry = page.evaluate("""() => {
            window.leaseAnchor = document.querySelector('#discovery-link');
            const maxScroll = Math.max(0, document.documentElement.scrollHeight - innerHeight);
            window.scrollTo(0, Math.min(48, maxScroll));
            return {scrollY, maxScroll, timeOrigin:performance.timeOrigin};
        }""")
        assert before_expiry['scrollY'] > 0, before_expiry
        expect(page.locator('#discovery-link')).to_be_focused()
        page.screenshot(path=str(out / 'public-discovery-lease-render-fixture.png'), full_page=True)
        page.clock.run_for(5001)
        expect(page.locator('#discovery-link')).to_have_attribute(
            'href', BROWSE['url'], timeout=9000,
        )
        assert_browse()
        after_expiry = page.evaluate("""() => ({
            sameAnchor:window.leaseAnchor === document.querySelector('#discovery-link'),
            focused:document.activeElement === window.leaseAnchor,
            scrollY,
            maxScroll:Math.max(0, document.documentElement.scrollHeight - innerHeight),
            timeOrigin:performance.timeOrigin
        })""")
        assert after_expiry['sameAnchor'] and after_expiry['focused'], after_expiry
        assert after_expiry['timeOrigin'] == before_expiry['timeOrigin'], after_expiry
        expected_scroll = min(before_expiry['scrollY'], after_expiry['maxScroll'])
        assert abs(after_expiry['scrollY'] - expected_scroll) <= 1, {
            'before': before_expiry, 'after': after_expiry, 'expectedScroll': expected_scroll,
        }
        assert_tappable(page.locator('#discovery-link'))
        assert not scan_requests and scan_count() == before
        page.clock.resume()
        follow_browse()
        passed('Rendered contract fixture: clock-advanced expiry clears stale invitation details, retains the same focused anchor and usable scroll position, and opens generic Map in the same tab without a scan write')

        shop_code = 'pd-shop-render-fixture'
        guest.route(
            base + '/api/public/link/' + shop_code,
            lambda route: fixture_reply(route, BROWSE, True),
        )
        guest.route(
            base + '/api/public/scans',
            lambda route: route.fulfill(
                status=200,
                content_type='application/json',
                body=json.dumps({'scanId': 'rendered-contract-fixture', 'url': None}),
            ),
        )
        page.goto(base + '/r/' + shop_code)
        assert_browse()
        expect(page.locator('#shop-section')).to_be_visible()
        expect(page.locator('#consent')).to_be_visible()
        follow_browse()
        page.goto(base + '/r/' + shop_code)
        expect(page.locator('#consent')).to_be_visible()

        adult = page.locator('#adult')
        tracking = page.locator('#tracking')
        button = page.locator('#continue')
        assert adult.evaluate('(el)=>el.required')
        assert tracking.evaluate('(el)=>el.required')

        for age_checked, tracking_checked in [(False, False), (True, False), (False, True)]:
            adult.set_checked(age_checked)
            tracking.set_checked(tracking_checked)
            assert not page.locator('#consent').evaluate('(form)=>form.checkValidity()')
            if button.is_enabled():
                button.click()
            page.wait_for_timeout(100)
            assert not scan_requests

        adult.check()
        tracking.check()
        expect(button).to_be_enabled()
        with page.expect_response(
            lambda r: r.url == base + '/api/public/scans' and r.request.method == 'POST'
        ) as submitted:
            button.click()
        assert submitted.value.status == 200
        assert len(scan_requests) == 1
        assert scan_requests[0].post_data_json == {
            'code': shop_code, 'age21': True, 'consent': True,
        }
        expect(button).to_be_enabled()
        assert scan_count() == before, 'The consent response is intercepted, not a real scan.'
        passed('Rendered contract fixture: optional shopping preserves both required consent checkboxes and Map remains independently accessible')

    except BaseException:
        try:
            page.screenshot(path=str(out / 'public-discovery-failure.png'), full_page=True)
        except Exception:
            pass
        raise
    finally:
        guest.close()
        if expired_inserted:
            with sqlite3.connect(database) as db:
                db.execute('DELETE FROM qr_links WHERE code=?', (expired_code,))
