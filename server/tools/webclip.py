"""Offer the home screen icon for the tailnet URL to your own devices.

Adding the page from Safari loses the icon image on iPad, so the icon is
embedded in a profile. Stops by itself after an hour, or with Ctrl-C.
"""
import asyncio, json, os, plistlib, shutil, signal, subprocess, time, uuid
from pathlib import Path
from aiohttp import web

repo = Path(__file__).resolve().parents[2]
host = json.loads((repo / 'server/private/remote.json').read_text())['host']
cli = shutil.which('tailscale') or '/Applications/Tailscale.app/Contents/MacOS/Tailscale'
PORT, PUBLIC = 18846, 8443

def new_id():
    return str(uuid.uuid4()).upper()

# The identifiers match the profile for the old LAN URL, which this one updates.
profile = plistlib.dumps({
    'PayloadType': 'Configuration', 'PayloadVersion': 1, 'PayloadDisplayName': 'Poke',
    'PayloadIdentifier': 'local.poke.profile', 'PayloadUUID': new_id(),
    'PayloadContent': [{
        'PayloadType': 'com.apple.webClip.managed', 'PayloadVersion': 1, 'PayloadDisplayName': 'Poke',
        'PayloadIdentifier': 'local.poke.webclip', 'PayloadUUID': new_id(),
        'Label': 'Poke', 'URL': f'https://{host}/', 'FullScreen': True, 'IsRemovable': True,
        'Icon': (repo / 'web/apple-touch-icon-180-v2.png').read_bytes()}]})

async def download(req):
    if 'Tailscale-User-Login' not in req.headers:
        raise web.HTTPForbidden()
    agent = req.headers.get('User-Agent', '')
    print(time.strftime('%H:%M:%S'), 'downloaded:', 'iPhone' if 'iPhone' in agent else 'other', flush=True)
    return web.Response(body=profile, content_type='application/x-apple-aspen-config',
                        headers={'Cache-Control': 'no-store'})

async def main():
    stop = asyncio.Event()
    for name in (signal.SIGTERM, signal.SIGINT):
        asyncio.get_running_loop().add_signal_handler(name, stop.set)
    app = web.Application()
    app.router.add_get('/Poke.mobileconfig', download)
    runner = web.AppRunner(app)
    await runner.setup()
    await web.TCPSite(runner, '127.0.0.1', PORT).start()
    # Without --bg the route disappears together with this process.
    route = subprocess.Popen([cli, 'serve', f'--https={PUBLIC}', f'http://127.0.0.1:{PORT}'],
                             stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, start_new_session=True)
    print(f'https://{host}:{PUBLIC}/Poke.mobileconfig', flush=True)
    try:
        await asyncio.wait_for(stop.wait(), 3600)
    except TimeoutError:
        pass
    finally:
        # The CLI starts a child that keeps the route open.
        os.killpg(route.pid, signal.SIGTERM)
        route.wait()
        await runner.cleanup()
        print('stopped', flush=True)

asyncio.run(main())
