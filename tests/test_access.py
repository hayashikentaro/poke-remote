"""Run an isolated host and check who may connect, and how a new host starts.

Uses fixture credentials, a random port and a throwaway tmux socket. Requests
that would arrive through Tailscale Serve are imitated by adding its headers.
"""
import asyncio
import importlib.util
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import tempfile
from unittest.mock import patch

import aiohttp

REPO = Path(__file__).resolve().parents[1]
NAME = "mac.example.ts.net"
SERVE = {"Host": NAME, "Origin": "https://" + NAME, "X-Forwarded-For": "100.64.0.2",
         "X-Forwarded-Host": NAME, "X-Forwarded-Proto": "https", "Tailscale-User-Login": "me@example.com"}
REMOTE = {"host": NAME, "login": "Me@example.com"}


def free_port():
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


def load(tmp, remote, password="fixture"):
    """Import server.py from a temporary installation."""
    server = Path(tmp) / "server"
    server.mkdir()
    if password is not None:
        (server / "private").mkdir()
        (server / "private/password.txt").write_text(password)
    if remote is not None:
        (server / "private/remote.json").write_text(remote if isinstance(remote, str) else json.dumps(remote))
    (Path(tmp) / "web").symlink_to(REPO / "web", target_is_directory=True)
    for name in ("server.py", "touch-scroll.conf"):
        shutil.copy(REPO / "server" / name, server / name)
    spec = importlib.util.spec_from_file_location("isolated_host", server / "server.py")
    host = importlib.util.module_from_spec(spec)
    with patch("builtins.print"):
        spec.loader.exec_module(host)
    host.LOOPBACK_PORT = free_port()
    return host


async def status(client, url, headers, method="GET", path="/", **kwargs):
    async with client.request(method, url + path, headers=headers, **kwargs) as response:
        return response.status


def without(headers, *names):
    return {k: v for k, v in headers.items() if k not in names}


async def check_access(tmp):
    host = load(tmp, REMOTE)
    host.tmux_socket = f"poke-test-{os.getpid()}"
    url = f"http://127.0.0.1:{host.LOOPBACK_PORT}"
    local = {"Origin": url}
    with patch("builtins.print"):
        task = asyncio.create_task(host.serve())
        await asyncio.sleep(.3)
    try:
        async with aiohttp.ClientSession(cookie_jar=aiohttp.DummyCookieJar()) as client:
            assert await status(client, url, local) == 200
            assert await status(client, url, SERVE) == 200
            for name, headers in {
                "another account": SERVE | {"Tailscale-User-Login": "other@example.com"},
                "tagged device": without(SERVE, "Tailscale-User-Login"),
                "Funnel": without(SERVE, "Tailscale-User-Login") | {"Tailscale-Funnel-Request": "?1"},
                "Funnel with a login": SERVE | {"Tailscale-Funnel-Request": "?1"},
                "remote request posing as local": SERVE | {"Host": url[7:], "Origin": url},
                "remote name without Serve": {"Host": NAME, "Origin": "https://" + NAME},
                "DNS rebinding": {"Host": "evil.example", "Origin": "http://evil.example"},
            }.items():
                assert await status(client, url, headers) == 403, name
            # This Mac signs in with the password. Tailscale has already checked the account.
            assert await status(client, url, local, "POST", "/login", data="wrong") == 401
            for path in ("/session", "/workspace", "/term?tab=mugi"):
                assert await status(client, url, local, path=path) == 401
            async with client.post(url + "/login", headers=local, data="fixture") as response:
                assert response.status == 200
                local["Cookie"] = "__Host-poke=" + response.cookies["__Host-poke"].value
            # Without a prior visit there is already one tab, so any client can connect first.
            state = dict(revision=1, order=["mugi"], labels={n: n for n in host.slots})
            assert json.loads(host.state_file.read_text()) == state
            for headers in (local, SERVE):
                assert await status(client, url, headers, path="/session") == 204
                assert await status(client, url, headers, path="/workspace") == 200
                # Another site must not act through a browser that is already allowed in.
                for foreign in (headers | {"Origin": "https://evil.example"}, without(headers, "Origin")):
                    assert await status(client, url, foreign, "POST", "/login", data="fixture") == 403
                    assert await status(client, url, foreign, "PUT", "/workspace", json=state) == 403
                    assert await status(client, url, foreign, path="/term?tab=mugi") == 403
            assert await status(client, url, SERVE, "PUT", "/workspace", json=state) == 200
            # Both routes reach the same shell, on the throwaway tmux socket only.
            for headers, command, expected in ((SERVE, "POKE_TEST=42", b"POKE_TEST"),
                                               (local, "echo value=$POKE_TEST", b"value=42")):
                async with client.ws_connect(url + "/term?tab=mugi", headers=headers) as ws:
                    await ws.send_json({"cols": 90, "rows": 32})
                    await asyncio.sleep(.5)
                    await ws.send_json({"data": command + "\r"})
                    output = b""
                    while expected not in output:
                        output += await asyncio.wait_for(ws.receive_bytes(), 5)
            # Stopping the host must be quick and must not end the shell.
            async with client.ws_connect(url + "/term?tab=mugi", headers=local):
                os.kill(os.getpid(), 15)
                await asyncio.wait_for(task, 5)
        sessions = subprocess.run(["tmux", "-L", host.tmux_socket, "list-sessions"], capture_output=True, text=True)
        assert sessions.stdout.startswith("mugi:"), sessions
    finally:
        task.cancel()
        subprocess.run(["tmux", "-L", host.tmux_socket, "kill-server"], capture_output=True)
        # tmux leaves the socket file behind.
        base = os.environ.get("TMUX_TMPDIR") or "/tmp"
        Path(base, f"tmux-{os.getuid()}", host.tmux_socket).unlink(missing_ok=True)


def check_first_start():
    """A new folder gets its own password, readable only by its owner."""
    with tempfile.TemporaryDirectory() as tmp:
        host = load(tmp, None, password=None)
        private = Path(tmp) / "server/private"
        assert len(host.password) == 32 and (private / "password.txt").read_bytes().strip() == host.password
        assert (private / "password.txt").stat().st_mode & 0o777 == 0o600
        assert private.stat().st_mode & 0o777 == 0o700
        assert host.start_directory() == Path.home()
        for text, expected in (("/usr\n", Path("/usr")), ("~", Path.home()), ("", Path.home()), ("/missing", Path.home())):
            (private / "start-directory").write_text(text)
            assert host.start_directory() == expected, text
    with tempfile.TemporaryDirectory() as tmp:
        try:
            load(tmp, None, password="\n")
        except SystemExit:
            return
        raise AssertionError("an empty password was accepted")


def check_config():
    valid = {"host": NAME, "login": "me@example.com"}
    for remote, expected in (
        (None, {}),
        (REMOTE, valid),
        (REMOTE | {"lan": False}, valid),  # written by earlier versions
        (REMOTE | {"lan": True}, valid | {"lan": True}),
        ({"lan": True}, {"lan": True}),
        ({"lan": "yes"}, {}),
        ("{broken", {}),
        ({"host": NAME}, {}),
        ({"host": NAME, "login": ""}, {}),
        ({"host": "*", "login": "me@example.com"}, {}),
    ):
        with tempfile.TemporaryDirectory() as tmp:
            assert load(tmp, remote).remote == expected, remote


def check_lan_origin():
    class FakeTransport:
        def __init__(self, sockname):
            self._sockname = sockname
        def get_extra_info(self, key):
            return self._sockname if key == "sockname" else None

    class FakeHeaders(dict):
        def getall(self, key, default=()):
            return [self[key]] if key in self else list(default)

    class FakeReq:
        def __init__(self, host, remote_ip, sock_ip, port, headers=None):
            self.host = host
            self.remote = remote_ip
            self.transport = FakeTransport((sock_ip, port))
            self.headers = FakeHeaders(headers or {})

    with tempfile.TemporaryDirectory() as tmp:
        host = load(tmp, REMOTE | {"lan": True})
        host.lan_host = "studio-host.local"
        port = host.LOOPBACK_PORT
        # Private LAN IPv4 by IP or .local host is allowed with password auth (tailnet=False).
        assert host.allowed_origin(FakeReq(f"192.168.50.10:{port}", "192.168.50.20", "192.168.50.10", port)) == (f"http://192.168.50.10:{port}", False)
        assert host.allowed_origin(FakeReq(f"studio-host.local:{port}", "192.168.50.20", "192.168.50.10", port)) == (f"http://studio-host.local:{port}", False)
        # Spoofed Tailscale/proxy headers, CGNAT/public peers, and foreign Host headers are rejected.
        assert host.allowed_origin(FakeReq(f"192.168.50.10:{port}", "192.168.50.20", "192.168.50.10", port, {"Tailscale-User-Login": "me@example.com"})) == (None, False)
        assert host.allowed_origin(FakeReq(f"192.168.50.10:{port}", "100.64.0.2", "192.168.50.10", port)) == (None, False)
        assert host.allowed_origin(FakeReq(f"192.168.50.10:{port}", "8.8.8.8", "192.168.50.10", port)) == (None, False)
        assert host.allowed_origin(FakeReq(f"evil.example:{port}", "192.168.50.20", "192.168.50.10", port)) == (None, False)
        # Disabled LAN rejects non-loopback sockets.
        host.remote = {"host": NAME, "login": "me@example.com"}
        assert host.allowed_origin(FakeReq(f"192.168.50.10:{port}", "192.168.50.20", "192.168.50.10", port)) == (None, False)


if __name__ == "__main__":
    cwd = Path.cwd()
    try:
        check_config()
        check_lan_origin()
        check_first_start()
        with tempfile.TemporaryDirectory() as tmp:
            asyncio.run(check_access(tmp))
            os.chdir(cwd)
    finally:
        os.chdir(cwd)
    print("PASS")
