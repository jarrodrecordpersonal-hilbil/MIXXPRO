"""Rendered invitation checks; physical camera distance and scan speed are not simulated."""
import re
from xml.etree import ElementTree
from playwright.sync_api import expect


def assert_qr_quiet_zone(svg):
    """Inspect the delivered encoder output, including its uncropped white border."""
    root=ElementTree.fromstring(svg)
    view=[float(value) for value in root.attrib['viewBox'].split()]
    assert view[:2]==[0,0] and view[2]==view[3],view
    namespace='{http://www.w3.org/2000/svg}'
    background=root.find(namespace+'rect')
    assert background is not None and background.attrib.get('fill')=='white'
    assert background.attrib.get('width')=='100%' and background.attrib.get('height')=='100%'
    modules=[]
    for path in root.findall(namespace+'path'):
        assert path.attrib.get('fill')=='black'
        modules.extend((float(x),float(y)) for x,y in re.findall(r'M([\d.]+),([\d.]+)h1v1h-1z',path.attrib['d']))
    assert modules,'The delivered QR must contain dark modules.'
    assert min(x for x,y in modules)>=4 and min(y for x,y in modules)>=4
    assert max(x+1 for x,y in modules)<=view[2]-4 and max(y+1 for x,y in modules)<=view[3]-4


def assert_invitation_bounds(page,panel_selector,qr_selector,minimum,keep_video_center=False):
    expect(page.locator(panel_selector)).to_be_visible()
    expect(page.locator(qr_selector)).to_be_visible()
    geometry=page.evaluate('''({panelSelector,qrSelector})=>{
        const panel=document.querySelector(panelSelector),qr=document.querySelector(qrSelector);
        const rect=element=>{const r=element.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height};};
        const style=getComputedStyle(qr),center=document.elementFromPoint(innerWidth/2,innerHeight/2);
        return {panel:rect(panel),qr:rect(qr),width:innerWidth,height:innerHeight,
            loaded:qr.complete&&qr.naturalWidth>0,filter:style.filter,opacity:style.opacity,
            centerIsVideo:center===document.getElementById('video')};
    }''',{'panelSelector':panel_selector,'qrSelector':qr_selector})
    panel,qr=geometry['panel'],geometry['qr']
    assert geometry['loaded'] and geometry['filter']=='none' and geometry['opacity']=='1',geometry
    assert qr['width']>=minimum and qr['height']>=minimum,geometry
    assert panel['left']>=0 and panel['top']>=0 and panel['right']<=geometry['width'] and panel['bottom']<=geometry['height'],geometry
    assert qr['left']>=panel['left'] and qr['top']>=panel['top'] and qr['right']<=panel['right'] and qr['bottom']<=panel['bottom'],geometry
    expect(page.locator('#qr-box:visible, #billboard-qr-box:visible, #game-qr-box:visible')).to_have_count(1)
    if keep_video_center:
        assert geometry['centerIsVideo'],geometry


def commerce_invitation_checks(player,out,passed,wait):
    original=player.viewport_size
    try:
        expect(player.locator('#qr-mode')).to_have_text('VENUE DETAILS')
        expect(player.locator('#qr-label')).to_have_text('Details & availability')
        expect(player.locator('#qr-box')).to_contain_text('Open on your phone')
        wait(player,'document.getElementById("qr").complete&&document.getElementById("qr").naturalWidth>0')
        for width,height,minimum in [(1280,720,200),(844,390,150)]:
            player.set_viewport_size({'width':width,'height':height})
            assert_invitation_bounds(player,'#qr-box','#qr',minimum,True)
            assert not player.locator('#video').evaluate('(video)=>video.paused')
            player.screenshot(path=str(out/f'commerce-invitation-{width}x{height}.png'),full_page=True)
        passed('Commerce invitations use factual details-and-availability copy, one large visible QR and a clear video center at 1280 by 720 and 844 by 390; no physical scan-distance claim is made')
    finally:
        player.set_viewport_size(original)
