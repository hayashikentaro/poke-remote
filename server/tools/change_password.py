import subprocess as sp, tempfile, os, time, pathlib, ssl, urllib.request, secrets
os.chdir(pathlib.Path(__file__).resolve().parent.parent)
def dialog(message,hidden=False):
    script='display dialog "'+message+'" with title "Poke · 接続パスワード変更" '
    if hidden:
        script='text returned of ('+script+'default answer "" with hidden answer buttons {"キャンセル","次へ"} default button "次へ" cancel button "キャンセル")'
    else:
        script+='buttons {"OK"} default button "OK"'
    r=sp.run(['/usr/bin/osascript','-e','activate','-e',script],capture_output=True)
    if r.returncode: raise SystemExit(1)
    return r.stdout.removesuffix(b'\n')
def verify(value):
    ip=sp.check_output(['/usr/sbin/ipconfig','getifaddr','en0'],text=True).strip()
    origin='https://'+ip+':8843'
    req=urllib.request.Request(origin+'/login',value,headers={'Origin':origin})
    with urllib.request.urlopen(req,context=ssl.create_default_context(cafile='private/ca.pem'),timeout=3) as r:
        assert r.status==200
def write(value):
    with tempfile.NamedTemporaryFile(dir='private',delete=False) as f:
        f.write(value+b'\n')
    os.replace(f.name,'private/password.txt')
def restart(value):
    sp.run(['/bin/launchctl','kickstart','-k','gui/'+str(os.getuid())+'/local.poke.pwa'],check=True)
    for _ in range(15):
        time.sleep(1)
        try: verify(value);return
        except Exception: pass
    raise RuntimeError()
old=pathlib.Path('private/password.txt').read_bytes().strip()
while True:
    new=dialog('新しいパスワードを入力してください。変更後は各端末で再ログインが必要です。',True)
    if not new or new.strip()!=new or len(new)>1024 or b'\n' in new or b'\r' in new:
        dialog('空欄、前後の空白、改行、1024バイト超は使用できません。');continue
    if secrets.compare_digest(new,old):
        dialog('現在と同じパスワードです。別のものを入力してください。');continue
    if secrets.compare_digest(new,dialog('確認のためもう一度入力してください。一致すると変更します。',True)):break
    dialog('一致しませんでした。最初から入力してください。')
try:
    verify(old)
except Exception:
    dialog('現在のサーバーを確認できないため変更しませんでした。');raise SystemExit(1)
write(new)
try:
    restart(new)
except Exception:
    write(old)
    try:restart(old)
    except Exception:pass
    dialog('変更できなかったため元のファイルに戻しました。接続状態を確認してください。');raise SystemExit(1)
dialog('変更とログイン確認が完了しました。各端末で新しいパスワードを入力してください。')
