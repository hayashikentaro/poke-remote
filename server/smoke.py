import asyncio,ssl,aiohttp
from pathlib import Path
import server
async def main():
    url='https://'+server.ip+':8843'
    ctx=ssl.create_default_context(cafile='private/ca.pem')
    async with aiohttp.ClientSession(connector=aiohttp.TCPConnector(ssl=ctx),cookie_jar=aiohttp.CookieJar(unsafe=True),headers={'Origin':url}) as c:
        assert (await c.get(url+'/term?tab=kiku')).status==401
        assert (await c.post(url+'/login',data=server.password)).status==200
        for cmd,expected in [('export POKE_TEST=42; stty size; codex --version',b'codex-cli '),('echo value=$POKE_TEST',b'value=42')]:
            async with c.ws_connect(url+'/term?tab=kiku') as ws:
                await ws.send_json({'cols':90,'rows':32})
                await asyncio.sleep(.6)
                await ws.send_json({'data':cmd+'\r'})
                data=b''
                while expected not in data:
                    data+=await asyncio.wait_for(ws.receive_bytes(),5)
                print('OK',expected)
asyncio.run(main())
