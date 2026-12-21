"""Check the integrated host in a temporary directory without a tmux session."""
import asyncio
import importlib.util
import os
from pathlib import Path
import shutil
import tempfile
from unittest.mock import patch

from aiohttp.test_utils import TestClient, TestServer


async def check():
    repo = Path(__file__).resolve().parents[1]
    cwd = Path.cwd()
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        server = root / "server"
        private = server / "private"
        private.mkdir(parents=True)
        (private / "password.txt").write_text("fixture")
        (root / "web").symlink_to(repo / "web", target_is_directory=True)
        shutil.copy(repo / "server/server.py", server / "server.py")
        spec = importlib.util.spec_from_file_location("test_host", server / "server.py")
        host = importlib.util.module_from_spec(spec)
        try:
            with patch("subprocess.check_output", side_effect=["127.0.0.1", "test"]), \
                    patch("ssl.SSLContext.load_cert_chain"):
                spec.loader.exec_module(host)
            headers = {"Host": "127.0.0.1:8843", "Origin": "https://127.0.0.1:8843"}
            async with TestClient(TestServer(host.app), headers=headers) as client:
                with patch('builtins.print') as log:
                    await client.get('/app.js?v=27')
                    log.assert_not_called()
                    (private / 'frontend-trace').touch()
                    await client.get('/app.js?v=27&secret=hidden')
                    await client.get('/?frontend-check=123')
                    await client.get('/workspace')
                    await client.get('/workspace')
                    assert [call.args[4:] for call in log.call_args_list] == [
                        ('/app.js?v=27', 200), ('update-check', 200), ('/workspace', 401)]
                    (private / 'frontend-trace').unlink()
                for route, file in (("/", "index.html"), ("/app.js", "app.js"), ("/icon.png", "icon.png")):
                    response = await client.get(route)
                    assert response.status == 200
                    if route == "/":
                        version = host.frontend_version()
                        html = await response.text()
                        assert f'content="{version}"' in html
                        assert f'/app.js?v={version}' in html
                        assert response.headers['X-Poke-Frontend'] == version
                    else:
                        assert await response.read() == (root / "web" / file).read_bytes()
                for route in ["/", "/index.html", "/?frontend-check=123"]:
                    response = await client.get(route)
                    assert response.status == 200
                    assert response.headers["Cache-Control"] == "no-store"
                for route in ["/private/password.txt", "/server.py", "/server/private/password.txt"]:
                    assert (await client.get(route)).status == 404
                assert (await client.get("/workspace")).status == 401
                response = await client.post("/login", data=b"fixture")
                assert response.status == 200
                cookies = {k: v.value for k, v in response.cookies.items()}
                assert host.load_token() == cookies['__Host-poke']
                assert (private / 'auth-token.json').stat().st_mode & 0o777 == 0o600
                original_password = host.password
                host.password = b'changed'
                assert host.load_token() != cookies['__Host-poke']
                host.password = original_password
                assert host.load_token() != cookies['__Host-poke']
                state = dict(revision=0, order=["mugi"], labels={n: n for n in host.slots})
                assert (await client.put("/workspace", cookies=cookies, json=state)).status == 200
                assert (private / "workspace.json").is_file()
                assert (await client.put("/workspace", cookies=cookies, json=state)).status == 409
                with patch.object(host, "end_session") as end:
                    state.update(revision=1, order=["mugi", "sora"])
                    assert (await client.put("/workspace", cookies=cookies, json=state)).status == 200
                    close = dict(revision=2, close="mugi")
                    assert (await client.put("/workspace", json=close)).status == 401
                    end.assert_not_called()
                    response = await client.put("/workspace", cookies=cookies, json=close)
                    assert (await response.json())["order"] == ["sora"]
                    assert (await client.put("/workspace", cookies=cookies, json=close)).status == 409
                    end.assert_called_once_with("mugi")
                    close = dict(revision=3, close="sora")
                    response = await client.put("/workspace", cookies=cookies, json=close)
                    assert (await response.json())["order"] == ["sora"]
                    end.assert_called_with("sora")
        finally:
            os.chdir(cwd)


if __name__ == "__main__":
    asyncio.run(check())
    print("PASS")
