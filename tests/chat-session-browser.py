"""Run locally with Playwright, CHROME_BIN and a local copy of TAILWIND_JS (3.4.17)."""
import os
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from playwright.sync_api import sync_playwright, expect

html = Path(__file__).resolve().parents[1] / "ujang.html"
auth = """
let notify;
const session=()=>{const id=localStorage.fixtureOwner;return id?{user:{id,email:id+'@fixture.invalid'},access_token:'fixture'}:null};
window.fixtureLogin=id=>{localStorage.fixtureOwner=id;notify('SIGNED_IN',session())};
const auth={getSession:async()=>({data:{session:session()}}),onAuthStateChange:cb=>{notify=cb},
 signOut:async()=>{delete localStorage.fixtureOwner;notify('SIGNED_OUT',null)},
 signInWithPassword:async({email})=>{fixtureLogin(email.split('@')[0]);return {}}};
const client={auth,from(table){let single=false;const q=new Proxy({}, {get(_,k){
 if(k==='then')return (ok,fail)=>Promise.resolve({data:table==='ujang_settings'?{emergency_stopped:false}:single?null:[]}).then(ok,fail);
 return ()=>{if(k==='single'||k==='maybeSingle')single=true;return q}
 }});return q}};
window.supabase={createClient:()=>client};
"""
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ['CHROME_BIN'], args=['--no-sandbox'])
    page = browser.new_page(viewport={'width':1440,'height':1000}, service_workers='block')
    page.set_default_timeout(5000)
    held = []
    searches = []
    pending_gates = []
    operations = []
    approvals = []
    hold_gate = False
    search_url = 'https://isp-fixture.invalid/helpdesk'
    def allow_search_gate(r):
        body = r.request.post_data_json
        r.fulfill(json={'ok': True, 'allowed': body['action'] in {'web_search','marketing_brief'}, 'execution_id': body['execution_id']})
    def route(r):
        url = r.request.url
        if url == 'http://localhost/ujang.html': r.fulfill(path=str(html),content_type='text/html')
        elif 'cdn.tailwindcss.com' in url: r.fulfill(path=os.environ['TAILWIND_JS'],content_type='application/javascript')
        elif 'supabase-js' in url: r.fulfill(body=auth,content_type='application/javascript')
        elif url=='http://localhost/api/ai': held.append(r)
        elif url=='http://localhost/api/policy-gate':
            if hold_gate: pending_gates.append(r)
            else: allow_search_gate(r)
        elif url.startswith('http://localhost/api/search?'):
            searches.append(parse_qs(urlsplit(url).query)['q'][0])
            r.fulfill(json={'ok': True, 'results': [{'title':'Contoh helpdesk ISP', 'url':search_url, 'snippet':'Dokumen fixture'}]})
        elif url=='http://localhost/api/operations':
            operations.append(r.request.post_data_json)
            r.fulfill(json={'ok':True,'status':'DRAFT_ONLY','text':'Draf internal NexaFlow; tidak dikirim.'})
        elif url=='http://localhost/api/platform-adapters':
            approvals.append(r.request.post_data_json)
            r.fulfill(status=201,json={'ok':True,'status':'WAITING APPROVAL','approval_id':'fixture-only'})
        else: r.abort()
    page.route('**/*',route)
    page.goto('http://localhost/ujang.html')
    def login(owner):
        page.locator('#loginEmail').fill(owner+'@fixture.invalid')
        page.locator('#loginPass').fill('fixture')
        page.locator('#loginForm').evaluate('(f)=>f.requestSubmit()')
        expect(page.locator('#appShell')).to_be_visible()
    def chat():
        page.locator('[data-dtab="chat"]').first.evaluate('(b)=>b.click()')
        page.locator('#toggleOpModeBtn').select_option('friend')
    def submit(prompt):
        page.locator('#chatInput').fill(prompt)
        page.locator('#chatForm').evaluate('(f)=>f.requestSubmit()')
        return next_ai()
    def next_ai():
        for i in range(100):
            if held: return held.pop()
            page.wait_for_timeout(20)
        raise AssertionError('AI fixture not reached')
    login('a')
    chat()
    r=submit('Halo fixture');expect(page.locator('#ujangThinkingRoad')).to_be_visible()
    r.fulfill(json={'ok':True,'text':'Halo Owner, saya siap.'})
    expect(page.locator('#ujangChatOutcome')).to_have_text('Jawaban selesai.')
    expect(page.locator('#chatMessages')).to_contain_text('Halo Owner, saya siap.')
    page.locator('#btnThemeToggle').evaluate('(b)=>b.click()')
    theme=page.locator('body').get_attribute('data-nf-theme')
    page.reload()
    expect(page.locator('#appShell')).to_be_visible()
    chat()
    expect(page.locator('#chatMessages')).to_contain_text('Halo Owner, saya siap.')
    page.locator('#btnThemeToggle').evaluate('(b)=>b.click()')
    assert {page.locator('body').get_attribute('data-nf-theme'),theme}=={'dark','light'}
    r=submit('Gagal fixture');r.fulfill(status=503,json={'reason':'{"private":"internal"}'})
    expect(page.locator('#ujangChatOutcome')).to_have_text('Proses gagal.')
    expect(page.locator('#chatMessages')).not_to_contain_text('private')
    r=submit('STOP fixture')
    page.evaluate('state.emergencyStopped=true')
    r.fulfill(json={'ok':True,'text':'stale-stop'})
    expect(page.locator('#ujangChatOutcome')).to_have_text('Proses dihentikan.')
    expect(page.locator('#chatMessages')).not_to_contain_text('stale-stop')
    page.evaluate('state.emergencyStopped=false')
    r=submit('Tunda fixture')
    page.evaluate('state.supabase.auth.signOut()')
    expect(page.locator('#loginView')).to_be_visible()
    login('b');chat()
    r.fulfill(json={'ok':True,'text':'stale-session'})
    expect(page.locator('#chatMessages')).not_to_contain_text('Halo Owner')
    expect(page.locator('#chatMessages')).not_to_contain_text('stale-session')
    page.evaluate('state.supabase.auth.signOut()')
    page.reload();expect(page.locator('#loginView')).to_be_visible()
    login('a');chat()
    expect(page.locator('#chatMessages')).to_contain_text('Halo Owner, saya siap.')
    expect(page.locator('#chatMessages')).not_to_contain_text('stale-session')
    page.locator('#toggleOpModeBtn').select_option('agent')
    r=submit('Carikan sumber tentang helpdesk pelanggan ISP kecil.')
    r.fulfill(json={'ok':True,'text':'{"tool":"web_search","args":{"query":"helpdesk ISP kecil"}}'})
    r=next_ai()
    r.fulfill(json={'ok':True,'text':'Ini contoh referensi helpdesk ISP kecil.'})
    expect(page.locator('#ujangChatOutcome')).to_have_text('Jawaban selesai.')
    expect(page.locator('#chatMessages')).to_contain_text('Ini contoh referensi helpdesk ISP kecil.')
    expect(page.locator('#chatMessages')).to_contain_text(search_url)
    expect(page.locator('#chatMessages')).not_to_contain_text('{"tool":')
    assert searches == ['helpdesk ISP kecil']
    hold_gate = True
    r=submit('Cari referensi lain untuk prospek ISP.')
    r.fulfill(json={'ok':True,'text':'{"tool":"web_search","args":{"query":"hasil sesi lama"}}'})
    for i in range(100):
        if pending_gates: break
        page.wait_for_timeout(20)
    assert len(pending_gates) == 1
    page.evaluate('state.supabase.auth.signOut()')
    expect(page.locator('#loginView')).to_be_visible()
    login('a'); chat()
    with page.expect_response('http://localhost/api/policy-gate'):
        allow_search_gate(pending_gates.pop())
    page.wait_for_timeout(150)
    assert searches == ['helpdesk ISP kecil']
    expect(page.locator('#chatMessages')).not_to_contain_text('hasil sesi lama')
    hold_gate = False
    page.locator('#toggleOpModeBtn').select_option('agent')
    r=submit('Buat draf kampanye helpdesk untuk ISP.')
    r.fulfill(json={'ok':True,'text':'{"tool":"marketing_brief","args":{"offer":"Helpdesk","audience":"ISP"}}'})
    r=next_ai()
    r.fulfill(json={'ok':True,'text':'Ini draf internal NexaFlow; belum dikirim.'})
    expect(page.locator('#ujangChatOutcome')).to_have_text('Jawaban selesai.')
    expect(page.locator('#chatMessages')).to_contain_text('Ini draf internal NexaFlow; belum dikirim.')
    assert operations==[{'action':'marketing_brief','args':{'offer':'Helpdesk','audience':'ISP'}}]
    page.locator('[data-dtab="tasks"]').first.evaluate('(b)=>b.click()')
    page.locator('[data-tsub="approvals"]').click()
    page.locator('#isolatedTestSuite').select_option('worker_fixture')
    page.locator('#isolatedTestRevision').fill('1'*40)
    with page.expect_response('http://localhost/api/platform-adapters'):
        page.locator('#isolatedTestForm').evaluate('(f)=>f.requestSubmit()')
    assert approvals==[{'action':'request_approval','requested_action':'ujang_isolated_validation','args':{'suite':'worker_fixture','environment':'development_isolated','revision':'1'*40}}]
    print('PASS Chromium: login, reload, both themes, chat, failure, STOP, late response and Owner isolation')
    print('PASS Chromium: natural chat -> policy -> single Web Search -> sources and natural answer')
    print('PASS Chromium: natural chat -> policy -> marketing draft without sending')
    print('PASS Chromium: isolated test approval form submits a bound request only')
