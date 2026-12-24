"""Publish this host to your own tailnet and record who may connect.

Run after signing in to Tailscale on this Mac. Never enables Funnel.
"""
import json, os, pathlib, re, shutil, subprocess as sp, tempfile

server = pathlib.Path(__file__).resolve().parent.parent
config = server / 'private/remote.json'
port = re.search(r'^LOOPBACK_PORT = (\d+)$', (server / 'server.py').read_text(), re.M)[1]
target = 'http://127.0.0.1:' + port
cli = shutil.which('tailscale') or '/Applications/Tailscale.app/Contents/MacOS/Tailscale'

def read(*args):
    try:
        return json.loads(sp.check_output([cli, *args, '--json'], text=True) or 'null') or {}
    except FileNotFoundError:
        raise SystemExit('Tailscaleが見つかりません。インストールしてログインしてください。')
    except sp.CalledProcessError:
        raise SystemExit('Tailscaleの状態を取得できません。アプリを起動してログインしてください。')

status = read('status')
if status.get('BackendState') != 'Running':
    raise SystemExit('Tailscaleに接続していません。アプリでログインしてください。')
name = status['Self']['DNSName'].rstrip('.').lower()
login = status['User'][str(status['Self']['UserID'])]['LoginName'].lower()
if '@' not in login or not name.endswith('.ts.net'):
    raise SystemExit(f'個人のアカウントでログインし、MagicDNSを有効にしてください: {login} / {name}')

# Do not replace something else that is already published on this Mac.
handlers = [h for site in (read('serve', 'status').get('Web') or {}).values() for h in site['Handlers'].values()]
if any(h.get('Proxy') != target for h in handlers):
    raise SystemExit('別のTailscale Serve設定があります。tailscale serve status を確認してください。')

old = json.loads(config.read_text()) if config.exists() else {}
with tempfile.NamedTemporaryFile(mode='w', dir=config.parent, delete=False) as out:
    json.dump({'host': name, 'login': login, 'lan': old.get('lan', True)}, out, indent=2)
os.replace(out.name, config)
sp.run([cli, 'serve', '--bg', target], check=True)
print(f'\nURL: https://{name}/\n許可するアカウント: {login}\n次にホストを起動したときから有効になります。')
