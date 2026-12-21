"""Small keyless public search adapter for Relay. Never fetch result URLs here."""
import html
from http.client import HTTPException
import json
import re
import time
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from xml.etree import ElementTree as ET


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def _fetch(endpoint, params):
    req = Request(endpoint + "?" + urlencode(params), headers={
        "User-Agent": "RelayChat/1.0 (desktop browser research)"})
    # Ignore local netrc credentials and reject all redirects.
    with build_opener(_NoRedirect).open(req, timeout=6) as response:
        if response.status != 200:
            raise ValueError("search unavailable")
        data = bytearray()
        deadline = time.monotonic() + 7
        while chunk := response.read1(65536):
            data.extend(chunk)
            if len(data) > 1_000_000 or time.monotonic() > deadline:
                raise ValueError("unexpected search response")
        return data.decode("utf-8-sig")


def _clean(text):
    return " ".join(html.unescape(re.sub(r"<[^>]*>", " ", text or "")).split())


def _acceptable(url):
    if not isinstance(url, str) or len(url) > 2048 or re.search(r"[\s\\\x00-\x1f\x7f]", url):
        return False
    try:
        parsed = urlsplit(url)
        host = parsed.hostname or ""
        return (parsed.scheme == "https" and parsed.port in (443, None)
                and parsed.username is None
                and bool(re.fullmatch(r"(?:[a-z0-9-]+\.)+[a-z]{2,63}", host))
                and not host.endswith((".local", ".internal", ".localhost", ".home", ".lan")))
    except ValueError:
        return False


def _bing(query, chinese):
    data = _fetch("https://www.bing.com/search", {
        "q": query, "format": "rss", "cc": "tw" if chinese else "us"})
    if "<!DOCTYPE" in data or "<!ENTITY" in data:
        raise ValueError("unexpected XML")
    return [(item.findtext("title"), item.findtext("link"), item.findtext("description"))
            for item in ET.fromstring(data).findall("./channel/item")]


def _wiki(query, chinese):
    host = "https://zh.wikipedia.org" if chinese else "https://en.wikipedia.org"
    data = json.loads(_fetch(host + "/w/api.php", {
        "action": "query", "list": "search", "format": "json", "srsearch": query,
        "srlimit": 5, "utf8": 1}))
    return [(item["title"], host + "/?curid=" + str(int(item["pageid"])), item.get("snippet"))
            for item in data["query"]["search"]]


def _rank(query, candidates):
    norm = lambda s: s.casefold().replace("臺", "台")
    tokens = re.findall(r"[a-z0-9]+", norm(query))
    for part in re.findall(r"[一-鿿]+", norm(query)):
        tokens.extend(part[i:i+2] for i in range(max(1, len(part)-1)))
    results = {}
    for title, url, snippet in candidates:
        if not _acceptable(url) or url in results:
            continue
        title, snippet = _clean(title)[:180], _clean(snippet)[:440]
        if not title:
            continue
        headline, excerpt = norm(title), norm(snippet)
        score = sum(3 if t in headline else 1 if t in excerpt else 0 for t in set(tokens))
        if score or not tokens:
            results[url] = (score, {"title": title, "url": url, "snippet": snippet})
    return [r for _, r in sorted(results.values(), key=lambda p: -p[0])[:5]]


def search(query):
    """Return at most five HTTPS title/url/snippet records, without following links."""
    if not isinstance(query, str) or not query.strip() or len(query) > 250:
        raise ValueError("請輸入 1 至 250 字的搜尋關鍵字")
    query = " ".join(query.split())
    chinese = bool(re.search("[一-鿿]", query))
    succeeded = False
    for engine in (_bing, _wiki):
        try:
            results = _rank(query, engine(query, chinese))
            succeeded = True
            if results:
                return results
        except (OSError, HTTPException, ValueError, TypeError, KeyError, ET.ParseError):
            continue
    if not succeeded:
        raise RuntimeError("Bing 與維基百科搜尋暫時無法使用，請稍後再試。")
    return []
