import time
import hashlib, hmac, ipaddress, re, tempfile
from functools import lru_cache
import json, asyncio, os, pty, struct, subprocess, termios, fcntl, secrets, signal
from pathlib import Path
from aiohttp import web, WSMsgType

root = Path(__file__).resolve().parent
web_root = root.parent / 'web'
os.chdir(root)
# The Mac itself, Tailscale Serve, and optional LAN HTTP clients use this port.
LOOPBACK_PORT = 8845

def load_remote():
    # Written by tools/setup_tailscale.py: {"host": "mac.example.ts.net", "login": "me@example.com"}
    # Optional "lan": true enables plain HTTP password-authenticated access on the local network.
    try:
        data = json.loads((root / 'private/remote.json').read_text())
        if not isinstance(data, dict):
            raise ValueError
        lan = data.get('lan', False)
        if type(lan) is not bool:
            raise ValueError
        result = {'lan': True} if lan else {}
        if 'host' in data or 'login' in data:
            name, login = data['host'].lower(), data['login'].lower()
            if not re.fullmatch(r'[a-z0-9-]+(\.[a-z0-9-]+)+', name) or not login:
                raise ValueError
            result.update(host=name, login=login)
        return result
    except FileNotFoundError:
        return {}
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        # Never widen access because of a typo.
        print('remote.json is invalid: only this Mac can connect', flush=True)
        return {}

def local_hostname():
    try:
        name = subprocess.check_output(['scutil', '--get', 'LocalHostName'], text=True).strip().lower()
        return name + '.local' if name else None
    except (OSError, subprocess.CalledProcessError):
        return None

def is_private_lan(address):
    try:
        ip = ipaddress.ip_address(address)
    except ValueError:
        return False
    return ip.version == 4 and ip.is_private and not ip.is_loopback and not ip.is_link_local

def load_password():
    path = root / 'private/password.txt'
    path.parent.mkdir(mode=0o700, exist_ok=True)
    if not path.exists():
        with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'w') as out:
            out.write(secrets.token_hex(16) + '\n')
    value = path.read_bytes().strip()
    if not value:
        raise SystemExit('private/password.txt is empty')
    return value

def start_directory():
    # New shells open in the home folder unless private/start-directory names another one.
    try:
        path = Path((root / 'private/start-directory').read_text().strip() or '~').expanduser()
    except OSError:
        path = Path.home()
    return path if path.is_dir() else Path.home()

remote = load_remote()
lan_host = local_hostname() if remote.get('lan') else None
password = load_password()
def token_record(value):
    return {'token': value, 'password_binding': hmac.new(bytes.fromhex(value), password, hashlib.sha256).hexdigest()}

def load_token():
    path = root / 'private/auth-token.json'
    try:
        record = json.loads(path.read_text())
        value = record['token']
        if len(value) == 64 and secrets.compare_digest(record['password_binding'], token_record(value)['password_binding']):
            return value
    except (OSError, ValueError, KeyError, TypeError):
        pass
    value = secrets.token_hex(32)
    with tempfile.NamedTemporaryFile(mode='w', dir=path.parent, delete=False) as out:
        json.dump(token_record(value), out)
        out.flush()
        os.fsync(out.fileno())
    os.replace(out.name, path)
    return value

token = load_token()

@lru_cache(maxsize=128)
def asset_digest(path, mtime, size):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def frontend_version():
    digest = hashlib.sha256()
    for path in sorted(web_root.rglob('*')):
        if path.is_file():
            stat = path.stat()
            digest.update(str(path.relative_to(web_root)).encode())
            digest.update(asset_digest(path, stat.st_mtime_ns, stat.st_size).encode())
    return digest.hexdigest()[:24]

def frontend_headers():
    return {'Cache-Control':'no-store', 'X-Poke-Frontend':frontend_version()}


# Opt-in local troubleshooting. Never log input, cookies or full URLs.
trace_until = root / 'private/frontend-trace'
last_poll = {}

async def trace_frontend(req, response):
    if req.path not in ('/', '/index.html', '/app.js', '/workspace', '/login'):
        return
    now = time.time()
    try:
        if now - trace_until.stat().st_mtime > 3600:
            return
    except OSError:
        return
    peer = req.remote.split('.')[-1]
    route = req.path
    if route == '/workspace':
        if now - last_poll.get(peer, 0) < 15:
            return
        last_poll[peer] = now
    if route == '/app.js':
        version = req.query.get('v', '')
        route += '?v=' + (version if re.fullmatch(r'[0-9a-f]{1,24}', version) else '?')
    elif 'frontend-check' in req.query:
        route = 'update-check'
    ua = req.headers.get('User-Agent','')
    device = 'iPad' if 'iPad' in ua else 'iPhone' if 'iPhone' in ua else 'other'
    print(time.strftime('%H:%M:%S'), 'frontend', peer, device, route, response.status, flush=True)

def allowed_origin(req):
    """Return the only Origin this request may use (None rejects it) and
    whether Tailscale has already verified the owner's account."""
    name = req.host.lower()
    sockname = req.transport.get_extra_info('sockname') if req.transport else None
    sock_ip = sockname[0] if sockname else '127.0.0.1'
    has_proxy_headers = any(key.lower().startswith(('x-forwarded-', 'tailscale-')) for key in req.headers)
    if sock_ip != '127.0.0.1':
        if not remote.get('lan') or has_proxy_headers or not is_private_lan(req.remote):
            return None, False
        allowed_hosts = {f'{sock_ip}:{LOOPBACK_PORT}'}
        if lan_host:
            allowed_hosts.add(f'{lan_host}:{LOOPBACK_PORT}')
        return ('http://' + req.host if name in allowed_hosts else None), False
    if has_proxy_headers:
        # Serve replaces these headers. Funnel and tagged devices have no login.
        logins = [value.lower() for value in req.headers.getall('Tailscale-User-Login', [])]
        if name == remote.get('host') and logins == [remote['login']] and 'Tailscale-Funnel-Request' not in req.headers:
            return 'https://'+req.host, True
        return None, False
    return ('http://'+req.host if name == f'127.0.0.1:{LOOPBACK_PORT}' else None), False

def authenticated(req):
    # Without a cookie, the Origin check in guard() is what stops other sites.
    return req['tailnet'] or secrets.compare_digest(req.cookies.get('__Host-poke','').encode(),token.encode())

@web.middleware
async def guard(req, handler):
    origin, req['tailnet'] = allowed_origin(req)
    if not origin:
        raise web.HTTPForbidden()
    if (req.path in ('/login','/term') or req.method=='PUT') and req.headers.get('Origin') != origin:
        raise web.HTTPForbidden()
    return await handler(req)

async def login(req):
    if not req['tailnet'] and not secrets.compare_digest(await req.read(), password):
        raise web.HTTPUnauthorized()
    res = web.Response(text='OK')
    res.set_cookie('__Host-poke',token,secure=True,httponly=True,samesite='Strict',max_age=2592000)
    return res

tmux_socket = 'poke-pwa'
slots = 'mugi sora yuzu nagi haru kiri rune void kiku'.split()
state_file = root / 'private/workspace.json'

def valid_state(data):
    if not isinstance(data, dict):
        return False
    labels, order = data.get('labels'), data.get('order')
    return (type(data.get('revision')) is int and isinstance(labels, dict)
            and set(labels) == set(slots)
            and all(v in slots for v in labels.values())
            and len(set(labels.values())) == len(slots)
            and isinstance(order, list) and 0 < len(order) <= len(slots)
            and all(v in slots for v in order) and len(set(order)) == len(order))

def end_session(name):
    # Exact matching prevents tmux from expanding a prefix to a different session.
    result = subprocess.run(
        ['tmux', '-L', tmux_socket, 'kill-session', '-t', '=' + name],
        capture_output=True, text=True, timeout=3, env={**os.environ, 'LC_ALL': 'C'})
    missing = result.stderr.startswith(("can't find session:", "no server running on ")) or (
        result.stderr.startswith("error connecting to ") and "No such file or directory" in result.stderr)
    if result.returncode and not missing:
        raise web.HTTPServiceUnavailable(text='tmux session could not be closed')


def store_state(data, closing=None):
    tmp = state_file.with_suffix('.tmp')
    with tmp.open('w') as out:
        os.fchmod(out.fileno(), 0o600)
        json.dump(data, out)
        out.flush()
        os.fsync(out.fileno())
    if closing:
        end_session(closing)
    tmp.replace(state_file)

async def workspace(req):
    if not authenticated(req):
        raise web.HTTPUnauthorized()
    incoming = None
    closing = None
    if req.method == 'PUT':
        try:
            incoming = await req.json()
        except ValueError:
            raise web.HTTPBadRequest()
        if isinstance(incoming, dict) and set(incoming) == {'revision', 'close'}:
            closing = incoming['close']
            if closing not in slots or type(incoming['revision']) is not int:
                raise web.HTTPBadRequest()
        elif not valid_state(incoming):
            raise web.HTTPBadRequest()
    # No awaits between revision check and atomic replacement (single event loop).
    current = json.loads(state_file.read_text()) if state_file.exists() else {'revision':0}
    status = 200
    if incoming is not None:
        if incoming['revision'] != current['revision']:
            status = 409
        elif closing:
            if closing not in current.get('order', []):
                raise web.HTTPBadRequest()
            # The final slot reconnects to a new shell after tmux closes its PTY.
            order = [name for name in current['order'] if name != closing]
            current = dict(current, revision=current['revision'] + 1, order=order or [closing])
            store_state(current, closing)
        else:
            current = dict(revision=current['revision']+1, labels=incoming['labels'], order=incoming['order'])
            store_state(current)
    return web.json_response(current, status=status, headers=frontend_headers())

async def terminal(req):
    if not authenticated(req):
        raise web.HTTPUnauthorized()
    name = req.query.get('tab')
    if name not in slots:
        raise web.HTTPBadRequest()
    ws = web.WebSocketResponse(heartbeat=20,max_msg_size=65536)
    await ws.prepare(req)
    # A stale client may reconnect before its next workspace poll.
    # New tabs may attach just before the PUT that adds them.
    for _ in range(20):
        if state_file.exists() and name in json.loads(state_file.read_text())['order']:
            break
        await asyncio.sleep(0.05)
    else:
        await ws.close(code=1008)
        return ws
    folder = start_directory()
    pid, fd = pty.fork()
    if not pid:
        os.environ['TERM']='xterm-256color'
        os.chdir(folder)
        os.execvp('tmux', ['tmux', '-L', tmux_socket, 'new-session', '-A', '-s', name,
                           ';', 'source-file', str(root / 'touch-scroll.conf')])
    loop = asyncio.get_running_loop()
    async def output():
        while True:
            ready = asyncio.Event()
            loop.add_reader(fd,ready.set)
            try:
                await ready.wait()
            finally:
                loop.remove_reader(fd)
            try:
                data = os.read(fd,16384)
            except OSError:
                break
            if not data:
                break
            await ws.send_bytes(data)
        await ws.close()
    task = asyncio.create_task(output())
    try:
        async for msg in ws:
            if msg.type != WSMsgType.TEXT:
                break
            obj = msg.json()
            if 'cols' in obj:
                size = [max(2,min(500,int(obj[k]))) for k in ('rows','cols')]
                fcntl.ioctl(fd,termios.TIOCSWINSZ,struct.pack('HHHH',*size,0,0))
            else:
                buf = obj['data'].encode()
                while buf:
                    n = await asyncio.to_thread(os.write,fd,buf[:4096])
                    buf = buf[n:]
    finally:
        task.cancel()
        await asyncio.gather(task,return_exceptions=True)
        os.close(fd)
        try:
            os.kill(pid,signal.SIGHUP)
        except ProcessLookupError:
            pass
        await asyncio.to_thread(os.waitpid,pid,0)
    return ws

async def index(req):
    version = frontend_version()
    html = (web_root / 'index.html').read_text()
    html = html.replace('content="frontend-version"', f'content="{version}"')
    # Version every linked local asset, including the libraries and CSS.
    html = re.sub(r'(src|href)="(/[^"?]+)(?:\?[^"]*)?"',
                  lambda m: f'{m[1]}="{m[2]}?v={version}"', html)
    return web.Response(text=html, content_type='text/html', headers=frontend_headers())

async def session(req):
    return web.Response(status=204 if authenticated(req) else 401)
app = web.Application(middlewares=[guard],client_max_size=1024)
app.on_response_prepare.append(trace_frontend)
app.router.add_get("/session",session)
app.router.add_get('/workspace',workspace)
app.router.add_put('/workspace',workspace)
app.router.add_post('/login',login)
app.router.add_get('/term',terminal)
app.router.add_get('/',index)
app.router.add_get('/index.html',index)
app.router.add_static('/',web_root)

async def serve():
    stop = asyncio.Event()
    for name in (signal.SIGTERM, signal.SIGINT):
        asyncio.get_running_loop().add_signal_handler(name, stop.set)
    if not state_file.exists():
        # Any client can be the first one to connect to a new host.
        store_state({'revision': 1, 'labels': {name: name for name in slots}, 'order': slots[:1]})
    # Open terminals would otherwise delay a restart. Their tmux sessions survive.
    runner = web.AppRunner(app, shutdown_timeout=2)
    await runner.setup()
    try:
        bind_host = '0.0.0.0' if remote.get('lan') else '127.0.0.1'
        await web.TCPSite(runner, bind_host, LOOPBACK_PORT).start()
        lan_note = ' (LAN HTTP enabled)' if remote.get('lan') else ''
        print(f'Listening on http://{bind_host}:{LOOPBACK_PORT}{lan_note} for', remote.get('host', 'this Mac only'), flush=True)
        await stop.wait()
    finally:
        await runner.cleanup()

if __name__ == "__main__":
    asyncio.run(serve())
