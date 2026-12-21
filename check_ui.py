"""Starts a disposable server. Requires Python Playwright, Chrome and local Ollama."""
import os
from pathlib import Path
import re
import socket
import subprocess
import tempfile
import time
import urllib.request
from contextlib import contextmanager
from playwright.sync_api import sync_playwright

@contextmanager
def test_server():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1",0))
        port = sock.getsockname()[1]
    url = f"http://127.0.0.1:{port}/"
    with tempfile.TemporaryDirectory() as data:
        env = dict(os.environ, RELAY_DATA=data, RELAY_PORT=str(port))
        process = subprocess.Popen(["node", "server.mjs"], env=env)
        try:
            for _ in range(50):
                if process.poll() is not None:
                    raise RuntimeError("Test server exited")
                try:
                    with urllib.request.urlopen(url+"health",timeout=.3) as r:
                        if r.status==200:
                            break
                except OSError:
                    time.sleep(.15)
            else:
                raise RuntimeError("Test server failed to start")
            yield url
        finally:
            process.terminate()
            process.wait()

with test_server() as url, sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", headless=True)
    page = browser.new_page(viewport={"width": 1366, "height": 820})
    page.set_default_timeout(4500)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(url)
    click = page.click
    fill = page.fill
    def snap(name):
        page.screenshot(path=os.path.join(os.environ["TEMP"], "relay-"+name+".png"))
    click("#new")
    fill('[name="name"]', "本機驗收")
    click("#confirm")
    page.wait_for_selector("#roomName span:text-is('本機驗收')")
    click("#add")
    for key, value in dict(name="Milo", role="校對", scope="修正錯字", traits="精簡").items():
        fill('[name="'+key+'"]',value)
    page.select_option("#provider", "agy")
    page.select_option("#modelChoice","gemini-4-neon-high")
    page.select_option("#provider", "codex")
    assert page.locator("#modelChoice option").count()>=2
    page.select_option("#provider", "claude")
    page.select_option('#modelChoice', label="Fable")
    snap("edit")
    click("#confirm")
    page.wait_for_selector(".identity:has-text('Milo')")
    assert page.locator(".identity:has-text('Milo')").inner_text().endswith("fable")
    click("#mention")
    click("#mentions button:has-text('Milo')")
    page.locator("#text").press_sequentially("hello")
    click("#send")
    page.wait_for_selector("dialog:has-text('確認傳送至雲端')")
    click("#back")
    click(".identity:has-text('Milo')")
    fill('[name="role"]', "文案")
    click("#confirm")
    click(".identity:has-text('文案')")
    click("#remove")
    click("#confirm")
    page.wait_for_selector(".identity:has-text('Milo')", state="detached")
    click("#mode")
    click("[data-mode=independent]")
    page.wait_for_selector("#mode:has-text('獨立回答')")
    click("#mode")
    click("[data-mode=relay]")
    page.wait_for_selector("#mode:has-text('接力討論')")
    print("CRUD, mentions, cloud confirmation and modes OK",flush=True)
    page.locator(".switch").last.click()
    page.wait_for_selector(".switch[aria-checked=false]")
    fill("#text","@Nova 請只選一種水果，僅輸出兩個字的果名。\n@Atlas 請重複第一位所選的水果名並加上「很好吃」。")
    click("#send")
    page.wait_for_selector(".thinking")
    page.reload()
    page.wait_for_selector("article:not(.user):not(.thinking)",timeout=190000)
    page.wait_for_selector("article",state="visible")
    page.wait_for_selector(".thinking",state="detached",timeout=380000)
    snap("chat")
    replies=page.locator("article:not(.user) .body").all_text_contents()
    print("Replies:",replies,flush=True)
    assert len(replies)==2 and not page.locator(".body.danger").count()
    print("First speaker met two-character requirement:", bool(re.fullmatch(r"[\u4e00-\u9fff]{2}",replies[0].strip("。"))))
    print("Second speaker reused the fruit:",replies[0][:2] in replies[1])
    with page.expect_download() as download:
        click("#export")
    assert "本機驗收" in download.value.suggested_filename
    fill("#text","@Atlas 請寫一千字描述小狗。")
    click("#send")
    page.wait_for_selector(".thinking")
    click("#send")
    page.wait_for_selector(".sys:has-text('已停止')",timeout=20000)
    page.set_viewport_size({"width":390,"height":844})
    click("#teamBtn")
    click("#closeTeam")
    click("#menu")
    click("nav button:has-text('團隊討論室')")
    page.wait_for_selector(".hero")
    snap("phone")
    page.set_viewport_size({"width":1366,"height":800})
    snap("desktop")
    with tempfile.TemporaryDirectory(prefix="RelayDemo-") as project:
        click("#project")
        fill("#root",project)
        snap("folder")
        click("#confirm")
        page.wait_for_selector("#mode:has-text('專案協作')")
        fill("#text","@Nova 請用 write 工具在專案根目錄建立 result.txt，完整內容必須是 HELLO，然後結束。")
        click("#send")
        page.wait_for_selector("#inspect",timeout=200000)
        page.reload()
        click("#inspect")
        snap("approve")
        assert page.locator(".review b").inner_text()=="新增 · result.txt"
        assert page.locator(".review pre").inner_text().strip()=="HELLO"
        assert not os.path.exists(os.path.join(project,"result.txt"))
        click("#confirm")
        page.wait_for_selector(".activity:has-text('協作結束')",timeout=200000)
        with open(os.path.join(project,"result.txt"),encoding="utf8") as f:
            assert f.read().strip()=="HELLO"
        snap("project")
        click("#project")
        click("#unlink")
        page.wait_for_selector("#mode:has-text('接力討論')")
        print("Project setup, reload, explicit approval, actual file and unlink OK")
    if os.getenv("RELAY_TEST_WEB")=="1":
        click("#new")
        fill('[name="name"]',"網路驗收")
        click("#confirm")
        page.wait_for_selector("#roomName:has-text('網路驗收')")
        click(".identity:has-text('Nova')")
        page.select_option("#network","browser")
        snap("web-setting")
        click("#confirm")
        page.wait_for_selector(".web-tag")
        page.reload()
        page.wait_for_selector(".web-tag")
        assert page.locator(".web-tag").count()==1
        fill("#text","@Nova 請先搜尋「台灣高鐵」，再閱讀搜尋結果中的官方網站，簡短介紹它並以 [1] 等標記引用實際來源。")
        click("#send")
        page.wait_for_selector(".refs summary",timeout=200000)
        click(".refs summary")
        page.wait_for_selector(".refs a")
        href=page.locator(".refs a").first.get_attribute("href")
        assert href.startswith("https://")
        snap("sources")
        with page.expect_download() as export:
            click("#export")
        assert href in Path(export.value.path()).read_text(encoding="utf8")
        print("Web permissions, research, source cards and export OK")
    click("#prefs")
    click("#shutdown")
    click("#confirm")
    page.wait_for_selector(".status:has-text('本機服務已停止')")
    assert not errors,errors
    print("Reload, export, cancel, phone OK")
    browser.close()
