"""Isolated headless-browser helper. Receives public search terms only, no DB/key."""
import base64
import json
import sys
import signal
from urllib.parse import urlencode,urlsplit,parse_qs

def destination(url):
    p=urlsplit(url)
    if p.hostname and (p.hostname=='bing.com' or p.hostname.endswith('.bing.com')):
        encoded=parse_qs(p.query).get('u',[''])[0]
        if encoded.startswith('a1'):
            try:return base64.b64decode(encoded[2:]+'===').decode('utf-8')
            except (ValueError,UnicodeError):pass
    return url

def search(queries):
    from playwright.sync_api import sync_playwright
    pages=[]
    with sync_playwright() as pw:
        browser=pw.chromium.launch(headless=True,chromium_sandbox=True)
        context=browser.new_context(locale='zh-CN',accept_downloads=False,service_workers='block')
        def route(request_route):
            request=request_route.request;p=urlsplit(request.url);host=p.hostname or ''
            allowed=any(host==d or host.endswith('.'+d) for d in ('bing.com','bing.net','microsoft.com','msn.com'))
            if p.scheme not in ('https','http') or not allowed or request.resource_type in ('image','media','font'):
                request_route.abort()
            else:request_route.continue_()
        context.route('**/*',route)
        page=context.new_page()
        for query in queries[:2]:
            url='https://cn.bing.com/search?'+urlencode({'q':query})
            response=page.goto(url,wait_until='domcontentloaded',timeout=35000)
            if response and response.status in (403,429):raise RuntimeError('browser_search_blocked')
            page.wait_for_timeout(1800)
            try:page.locator('#b_results li.b_algo h2').first.wait_for(state='visible',timeout=4000)
            except Exception:pass
            text=page.locator('body').inner_text(timeout=10000)
            if any(w in text.lower() for w in ('verify you are human','solve the challenge','请输入验证码','验证您是真人','完成验证以继续')):
                raise RuntimeError('browser_search_challenge')
            links=page.locator('#b_results li.b_algo h2 a').evaluate_all('(nodes)=>nodes.map(n=>({title:n.innerText,url:n.href}))')
            links=[link for link in links if link['title'].strip()]
            for link in links:link['url']=destination(link['url'])
            pages.append({'query':query,'page_url':page.url,'title':page.title(),'text':text[:18000],'sources':links[:10]})
        browser.close()
    return pages

if __name__=='__main__':
    try:
        def deadline(*args):raise TimeoutError('browser_search_timeout')
        signal.signal(signal.SIGALRM,deadline)
        signal.alarm(90)
        data=json.loads(sys.stdin.read(16000))
        print(json.dumps({'pages':search(data['queries'])},ensure_ascii=False))
    except Exception as exc:
        message=str(exc)
        code=next((c for c in ('browser_search_challenge','browser_search_blocked') if c in message),'browser_search_failed')
        print(json.dumps({'error':code,'exception':type(exc).__name__,'detail':message[:400]}))
        sys.exit(1)
