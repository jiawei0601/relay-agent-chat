"""Dedicated anonymous browser for one Relay agent and one assignment."""
import http.client
import ipaddress
import json
import socket
import ssl
import sys
import time
from urllib.parse import urlsplit, urljoin, quote

from playwright.sync_api import sync_playwright


def public_url(url):
    if not isinstance(url, str) or len(url)>3072 or '\\' in url or any(ord(c)<32 for c in url):
        raise ValueError('網址格式錯誤')
    p=urlsplit(url)
    if (p.scheme!='https' or p.port not in (None,443) or p.username is not None or
            not p.hostname or '.' not in p.hostname or p.hostname.endswith(('.local','.internal','.localhost'))):
        raise ValueError('只允許公開 HTTPS 網址與標準連接埠')
    return p


def public_ips(host):
    ips=list(dict.fromkeys(a[4][0] for a in socket.getaddrinfo(host,443,type=socket.SOCK_STREAM)))
    for value in ips:
        ip=ipaddress.ip_address(value)
        if (not ip.is_global or ip.is_multicast or ip.is_reserved or
                ip.version==6 and (ip.ipv4_mapped or ip.sixtofour or ip.teredo)):
            raise ValueError('禁止連線本機或內部網路')
    return sorted(ips,key=lambda ip:':' in ip)


def fetch(url):
    # Connect to the checked IP, retaining the original hostname for TLS and Host.
    for _ in range(6):
        p=public_url(url)
        host=p.hostname.encode('idna').decode()
        ip=public_ips(host)[0]
        conn=http.client.HTTPSConnection(host,timeout=7,context=ssl.create_default_context())
        conn._create_connection=lambda _,timeout,*args: socket.create_connection((ip,443),timeout)
        try:
            target=quote((p.path or '/')+('?' + p.query if p.query else ''),safe='/?:%;=&+,$@!~()*-._')
            conn.request('GET',target,headers={'User-Agent':'RelayChat/3.0 (public document reader)'})
            response=conn.getresponse()
            if response.status in (301,302,303,307,308):
                url=urljoin(url,response.getheader('Location') or '')
                continue
            if not 200<=response.status<300:
                raise ValueError('網站回應 HTTP '+str(response.status))
            mime=response.getheader('Content-Type','text/plain')
            data=response.read(3000001)
            if len(data)>3000000:
                raise ValueError('網頁超過 3 MB')
            return url,mime,data
        finally:
            conn.close()
    raise ValueError('重新導向次數過多')


class Reader:
    def __init__(self,level):
        self.level=level
        self.engine=None
        self.page=None
        self.browser=None
        self.links=[]
        self.remaining=0

    def route(self,route):
        r=route.request
        try:
            if r.method!='GET' or r.resource_type not in ('document','script','stylesheet','xhr','fetch'):
                return route.abort()
            if r.resource_type=='document':
                if r.frame!=self.page.main_frame:
                    return route.abort()
            elif (self.level!='browser' or urlsplit(r.url).netloc!=urlsplit(self.page.url).netloc
                  or self.remaining<=0 or time.monotonic()>self.deadline):
                return route.abort()
            self.remaining-=1
            final,mime,data=fetch(r.url)
            if final!=r.url:
                return route.fulfill(status=302,headers={'location':final})
            if r.resource_type=='document' and mime.split(';')[0].lower() not in (
                    'text/html','text/plain','application/xhtml+xml','application/json','text/markdown'):
                raise ValueError('不支援此網頁格式')
            return route.fulfill(content_type=mime,body=data,headers={
                'Content-Security-Policy':"default-src 'self' 'unsafe-inline'; form-action 'none'; object-src 'none'; frame-src 'none'; base-uri 'self'"})
        except Exception as e:
            if r.resource_type=='document':
                self.failure=str(e)[:180]
            route.abort()

    def start(self):
        self.engine=sync_playwright().start()
        for channel in ('chrome','msedge'):
            try:
                self.browser=self.engine.chromium.launch(channel=channel,headless=True,
                    proxy={'server':'http://127.0.0.1:1','bypass':'<-loopback>'},
                    args=['--force-webrtc-ip-handling-policy=disable_non_proxied_udp'])
                break
            except Exception:
                if channel=='msedge':
                    raise ValueError('請確認已安裝 Chrome 或 Microsoft Edge')
        context=self.browser.new_context(service_workers='block',accept_downloads=False,
            java_script_enabled=self.level=='browser')
        self.page=context.new_page()
        context.on('page',lambda popup: popup.close())
        context.route('**/*',self.route)
        context.route_web_socket('**/*',lambda ws: ws.close())
        self.page.set_default_timeout(12000)

    def act(self,a):
        tool=a['tool']
        if tool=='search' and self.level in ('search','read','browser'):
            from search import search
            q=a['query'].strip()
            if not q or len(q)>200:
                raise ValueError('請用 200 字內關鍵字')
            results=[]
            for item in search(q):
                try:
                    public_url(item['url'])
                    public_ips(urlsplit(item['url']).hostname)
                    results.append(item)
                except (OSError,ValueError):
                    continue
            if not results:
                raise ValueError('未找到公開搜尋結果，請換關鍵字')
            return results[:5]
        if self.level not in ('read','browser') or (self.level=='read' and tool!='web'):
            raise ValueError('沒有網路權限')
        if not self.page:
            self.start()
        self.remaining=18
        self.deadline=time.monotonic()+12
        self.failure=''
        page=self.page
        try:
            if tool=='web':
                public_url(a['url'])
                page.goto(a['url'],wait_until='domcontentloaded')
            elif tool=='click':
                n=int(a['index'])-1
                if n<0 or n>=len(self.links):
                    raise ValueError('請選畫面上的編號')
                element=self.links[n]
                element.evaluate("el=>el.removeAttribute('target')")
                element.click(timeout=5000)
            elif tool=='scroll':
                page.mouse.wheel(0,650)
            elif tool=='back':
                page.go_back(wait_until='domcontentloaded')
            else:
                raise ValueError('不支援的操作')
            page.wait_for_timeout(450)
            public_url(page.url)
            text=page.locator('body').inner_text().strip()
            self.links=[]
            buttons=[]
            if self.level=='browser':
                for el in page.query_selector_all('a[href],button:not([type=submit]),summary,[role=tab]')[:200]:
                    if not el.evaluate("e=>{let r=e.getBoundingClientRect();return r.width&&r.height&&r.bottom>0&&r.top<innerHeight&&!e.closest('form')&&!e.download}"):
                        continue
                    label=(el.inner_text() or el.get_attribute('aria-label') or '').strip()
                    if not label or label in buttons:
                        continue
                    self.links.append(el)
                    buttons.append(label[:65])
                    if len(buttons)>=20:
                        break
                text=page.evaluate("""()=>{const r=document.createRange(),w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
                    let s=[],n;while(n=w.nextNode()){if(!n.textContent.trim())continue;r.selectNodeContents(n);
                    const b=r.getBoundingClientRect();if(b.height&&b.top<innerHeight&&b.bottom>0)s.push(n.textContent.trim())}return s.join(' ')}""") or text
            if not text:
                raise ValueError('沒有可讀文字')
            return [{'url':page.url,'title':page.title()[:180] or page.url,
                     'snippet':text[:3200],'controls':dict(enumerate(buttons,1))}]
        except Exception as e:
            raise ValueError(self.failure or str(e).splitlines()[0][:180]) from e

    def close(self):
        if self.browser:
            self.browser.close()
        if self.engine:
            self.engine.stop()


if __name__=='__main__':
    reader=Reader(sys.argv[1])
    try:
        for line in sys.stdin:
            try:
                result={'items':reader.act(json.loads(line))}
            except Exception as exc:
                result={'error':str(exc)[:200]}
            print(json.dumps(result),flush=True)
    finally:
        reader.close()
